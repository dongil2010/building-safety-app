package kr.buildingsafety.inspection.relay;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.DataInputStream;
import java.io.DataOutputStream;
import java.nio.charset.StandardCharsets;
import org.junit.Test;

/** 2026-10-19 SnapSync 규격 호환(바이트 단위)과 크기·이름 제한. */
public class SnapProtocolTest {

    /** SnapSync PhotoClient 가 쓰는 그대로의 바이트(MAGIC, int 이름길이, 이름, long 크기, 본문). */
    private static byte[] snapSyncFrame(String name, byte[] body) throws Exception {
        ByteArrayOutputStream bos = new ByteArrayOutputStream();
        DataOutputStream dos = new DataOutputStream(bos);
        dos.write(new byte[] { 'S', 'N', 'A', 'P' });
        byte[] n = name.getBytes(StandardCharsets.UTF_8);
        dos.writeInt(n.length);
        dos.write(n);
        dos.writeLong(body.length);
        dos.write(body);
        dos.flush();
        return bos.toByteArray();
    }

    @Test
    public void readsSnapSyncFrame() throws Exception {
        byte[] body = new byte[100000];
        for (int i = 0; i < body.length; i++) body[i] = (byte) (i * 31);
        DataInputStream in = new DataInputStream(new ByteArrayInputStream(snapSyncFrame("SNAP_20261019_101010.jpg", body)));
        SnapProtocol.Header h = SnapProtocol.readHeader(in);
        assertEquals("SNAP_20261019_101010.jpg", h.fileName);
        assertEquals(body.length, h.size);
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        SnapProtocol.copyExactly(in, out, h.size);
        assertArrayEquals(body, out.toByteArray());
    }

    @Test
    public void writerMatchesSnapSyncBytes() throws Exception {
        byte[] body = "hello".getBytes(StandardCharsets.UTF_8);
        ByteArrayOutputStream bos = new ByteArrayOutputStream();
        DataOutputStream dos = new DataOutputStream(bos);
        SnapProtocol.writeHeader(dos, "SNAP_1.jpg", body.length);
        dos.write(body);
        assertArrayEquals(snapSyncFrame("SNAP_1.jpg", body), bos.toByteArray());
        assertEquals(1, SnapProtocol.ACK_SUCCESS);
        assertEquals(0, SnapProtocol.ACK_FAILURE);
        assertEquals(8888, SnapProtocol.DEFAULT_PORT);
        assertEquals(8889, SnapProtocol.DISCOVERY_PORT);
    }

    @Test
    public void rejectsHugeNameAndSize() throws Exception {
        ByteArrayOutputStream bos = new ByteArrayOutputStream();
        DataOutputStream dos = new DataOutputStream(bos);
        dos.write(SnapProtocol.MAGIC);
        dos.writeInt(10_000_000);
        try {
            SnapProtocol.readHeader(new DataInputStream(new ByteArrayInputStream(bos.toByteArray())));
            fail("name length cap");
        } catch (SnapProtocol.ProtocolException expected) { }

        bos.reset();
        dos.write(SnapProtocol.MAGIC);
        dos.writeInt(3);
        dos.write("a.j".getBytes(StandardCharsets.UTF_8));
        dos.writeLong(SnapProtocol.MAX_FILE_BYTES + 1);
        try {
            SnapProtocol.readHeader(new DataInputStream(new ByteArrayInputStream(bos.toByteArray())));
            fail("size cap");
        } catch (SnapProtocol.ProtocolException expected) { }

        try {
            SnapProtocol.readHeader(new DataInputStream(new ByteArrayInputStream("HTTP".getBytes(StandardCharsets.UTF_8))));
            fail("bad magic");
        } catch (SnapProtocol.ProtocolException expected) { }

        try {
            SnapProtocol.readHeader(new DataInputStream(new ByteArrayInputStream(new byte[0])));
            fail("empty");
        } catch (SnapProtocol.EmptyConnectionException expected) { }
    }

    @Test
    public void truncatedBodyFails() throws Exception {
        byte[] frame = snapSyncFrame("x.jpg", new byte[5000]);
        byte[] cut = java.util.Arrays.copyOf(frame, frame.length - 10);
        DataInputStream in = new DataInputStream(new ByteArrayInputStream(cut));
        SnapProtocol.Header h = SnapProtocol.readHeader(in);
        try {
            SnapProtocol.copyExactly(in, new ByteArrayOutputStream(), h.size);
            fail("must throw");
        } catch (java.io.EOFException expected) { }
    }

    @Test
    public void sanitizesNames() {
        assertEquals("passwd.jpg", SnapProtocol.sanitizeFileName("../../etc/passwd"));
        assertEquals("a_b.jpg", SnapProtocol.sanitizeFileName("a:b.jpg"));
        assertEquals("evil.JPG", SnapProtocol.sanitizeFileName("C:\\x\\..evil.JPG"));
        String longName = SnapProtocol.sanitizeFileName(new String(new char[300]).replace('\0', '가') + ".jpeg");
        assertTrue(longName.length() <= SnapProtocol.MAX_SAVED_NAME_CHARS);
        assertTrue(longName.endsWith(".jpeg"));
        assertTrue(SnapProtocol.sanitizeFileName("").startsWith("photo_"));
        assertTrue(SnapProtocol.sanitizeFileName("\u0000\u0001").endsWith(".jpg"));
    }

    @Test
    public void beaconsAndWifiQr() {
        String b = SnapProtocol.beacon("SM-X|200", "192.168.49.1", 8888);
        assertEquals("SNAP_SYNC_SERVER|SM-X_200|192.168.49.1|8888", b);
        String[] p = SnapProtocol.parseBeacon(b);
        assertEquals("192.168.49.1", p[1]);
        assertEquals("8888", p[2]);
        assertNull(SnapProtocol.parseBeacon("SNAP_SYNC_SERVER|x|not.an.ip|8888"));
        assertNull(SnapProtocol.parseBeacon("HELLO"));

        // SnapSync 수신 화면 QR(이스케이프 없음)
        String[] w = SnapProtocol.parseWifiQr("WIFI:S:AndroidShare_1234;T:WPA;P:abcd1234;;");
        assertEquals("AndroidShare_1234", w[0]);
        assertEquals("abcd1234", w[1]);
        assertEquals("WPA", w[2]);
        // 이스케이프 왕복
        String qr = SnapProtocol.wifiQr("현장;A", "p:w\\d");
        String[] back = SnapProtocol.parseWifiQr(qr);
        assertEquals("현장;A", back[0]);
        assertEquals("p:w\\d", back[1]);
        assertNull(SnapProtocol.parseWifiQr("https://example.com"));
        assertEquals("", SnapProtocol.parseWifiQr("WIFI:S:open;T:nopass;P:;;")[1]);
    }
    @Test
    public void samsungHotspotQrAndSecurity() {
        // 삼성 「모바일 핫스팟」 화면 QR 순서(T 먼저, H 붙음)
        String[] w = SnapProtocol.parseWifiQr("WIFI:T:WPA;S:Galaxy Tab S9 1234;P:abcd1234;H:false;;");
        assertEquals("Galaxy Tab S9 1234", w[0]);
        assertEquals("abcd1234", w[1]);
        assertEquals("WIFI:S:A;T:SAE;P:abcd1234;;", SnapProtocol.wifiQr("A", "abcd1234", "SAE"));
        assertEquals("WIFI:S:A;T:WPA;P:abcd1234;;", SnapProtocol.wifiQr("A", "abcd1234", "WPA"));
        assertEquals("WIFI:S:A;T:nopass;P:;;", SnapProtocol.wifiQr("A", "", "SAE"));
        assertEquals("SAE", SnapProtocol.parseWifiQr(SnapProtocol.wifiQr("A", "abcd1234", "SAE"))[2]);
        assertNull(SnapProtocol.checkHotspotInput("Galaxy", "abcd1234"));
        assertNull(SnapProtocol.checkHotspotInput("Galaxy", ""));
        assertTrue(SnapProtocol.checkHotspotInput("", "abcd1234") != null);
        assertTrue(SnapProtocol.checkHotspotInput("Galaxy", "short") != null);
        assertTrue(SnapProtocol.checkHotspotInput("Galaxy", "비밀번호1234").contains("한글 불가"));
        assertTrue(SnapProtocol.checkHotspotInput("가가가가가가가가가가가", "abcd1234").contains("한글 약 10자"));
        assertTrue(SnapProtocol.checkHotspotInput(new String(new char[11]).replace('\0', '가'), "abcd1234") != null);
    }

    @Test
    public void lanQrRoundTrip() {
        String t = SnapProtocol.lanQr("192.168.0.23", 8890, "TB-J616F", "Office;5G");
        assertEquals("BSARELAY:H:192.168.0.23;P:8890;N:TB-J616F;S:Office\\;5G;;", t);
        String[] r = SnapProtocol.parseLanQr(t);
        assertEquals("192.168.0.23", r[0]);
        assertEquals("8890", r[1]);
        assertEquals("TB-J616F", r[2]);
        assertEquals("Office;5G", r[3]);
        assertEquals("8888", SnapProtocol.parseLanQr("bsarelay:H:10.0.0.5;;")[1]);
        assertNull(SnapProtocol.parseLanQr("BSARELAY:H:999.1.1.1;P:8888;;"));
        assertNull(SnapProtocol.parseLanQr("BSARELAY:H:10.0.0.5;P:abc;;"));
        assertNull(SnapProtocol.parseLanQr("WIFI:S:A;T:WPA;P:abcd1234;;"));
        assertNull(SnapProtocol.parseWifiQr(t));
        assertEquals(8888, SnapProtocol.SERVER_PORTS[0]);
        for (int p : SnapProtocol.SERVER_PORTS) assertTrue(p != SnapProtocol.DISCOVERY_PORT);
    }

    @Test
    public void hiddenAndQuotedWifiQr() {
        String[] w = SnapProtocol.parseWifiQr("WIFI:S:Hide\\;Me;T:SAE;P:\"pa\\;ss\";H:true;;");
        assertEquals("Hide;Me", w[0]);
        assertEquals("pa;ss", w[1]);
        assertEquals("SAE", w[2]);
        assertEquals("true", w[3]);
        assertEquals("false", SnapProtocol.parseWifiQr("WIFI:S:A;T:WPA;P:abcd1234;;")[3]);
    }

    @Test
    public void senderAttemptPlan() {
        // 검색 정보 없음: QR 방식 → 반대 방식
        java.util.List<SenderHub.Attempt> p = SenderHub.buildPlan("abcd1234", "WPA", null, null);
        assertEquals(2, p.size());
        assertEquals("WPA", p.get(0).auth);
        assertEquals("SAE", p.get(1).auth);
        // WPA3 전용으로 보이면 WPA3 먼저, BSSID 변형 추가
        p = SenderHub.buildPlan("abcd1234", "WPA", "[RSN-SAE-CCMP][ESS]", "aa:bb:cc:dd:ee:ff");
        assertEquals("SAE", p.get(0).auth);
        assertEquals("aa:bb:cc:dd:ee:ff", p.get(p.size() - 1).bssid);
        // 전환 모드(PSK+SAE): 둘 다
        p = SenderHub.buildPlan("abcd1234", "SAE", "[WPA2-PSK-CCMP][RSN-SAE-CCMP]", null);
        assertEquals("WPA", p.get(0).auth);
        assertEquals(2, p.size());
        // 암호 없음
        p = SenderHub.buildPlan("", "nopass", null, null);
        assertEquals("nopass", p.get(0).auth);
        assertEquals("5GHz", SenderHub.bandOf(5180));
        assertEquals("2.4GHz", SenderHub.bandOf(2437));
    }

    // ---- 2026-12-03 보안 진단 A-7: 1회용 토큰·사진 내용 검사 ----

    @Test
    public void tokenFrameRoundTripAndCheck() throws Exception {
        String tok = SnapProtocol.newToken();
        assertTrue(SnapProtocol.isTokenHex(tok));
        byte[] key = SnapProtocol.tokenBytes(tok);
        ByteArrayOutputStream bos = new ByteArrayOutputStream();
        DataOutputStream dos = new DataOutputStream(bos);
        byte[] body = new byte[] { (byte) 0xFF, (byte) 0xD8, (byte) 0xFF, 1, 2, 3 };
        SnapProtocol.writeHeader(dos, "a.jpg", body.length, key);
        dos.write(body);
        dos.flush();
        byte[] frame = bos.toByteArray();
        assertEquals('B', frame[0]);
        SnapProtocol.Header h = SnapProtocol.readHeader(new DataInputStream(new ByteArrayInputStream(frame)));
        assertEquals("a.jpg", h.fileName);
        assertEquals(body.length, h.size);
        assertArrayEquals(key, h.token);
        assertTrue("맞는 토큰", SnapProtocol.acceptConnection(h, key, false));
        assertFalse("다른 받기의 토큰", SnapProtocol.acceptConnection(h, SnapProtocol.tokenBytes(SnapProtocol.newToken()), true));
    }

    @Test
    public void untokenedSnapSyncFollowsCompatSwitch() throws Exception {
        byte[] body = new byte[] { (byte) 0xFF, (byte) 0xD8, (byte) 0xFF, 0 };
        SnapProtocol.Header h = SnapProtocol.readHeader(new DataInputStream(new ByteArrayInputStream(snapSyncFrame("x.jpg", body))));
        assertNull(h.token);
        byte[] key = SnapProtocol.tokenBytes(SnapProtocol.newToken());
        assertTrue("호환 켜짐", SnapProtocol.acceptConnection(h, key, true));
        assertFalse("호환 꺼짐", SnapProtocol.acceptConnection(h, key, false));
        // 토큰 없이 쓰면 SnapSync 규격 그대로(바이트 단위 같음)
        ByteArrayOutputStream bos = new ByteArrayOutputStream();
        DataOutputStream dos = new DataOutputStream(bos);
        SnapProtocol.writeHeader(dos, "x.jpg", body.length);
        dos.write(body);
        dos.flush();
        assertArrayEquals(snapSyncFrame("x.jpg", body), bos.toByteArray());
    }

    @Test
    public void shortTokenIsProtocolError() throws Exception {
        byte[] bad = new byte[] { 'B', 'S', 'A', '1', 1, 2, 3 };
        try {
            SnapProtocol.readHeader(new DataInputStream(new ByteArrayInputStream(bad)));
            fail("짧은 토큰");
        } catch (SnapProtocol.ProtocolException expected) { /* ok */ }
    }

    @Test
    public void lanQrCarriesToken() {
        String tok = SnapProtocol.newToken();
        String qr = SnapProtocol.lanQr("192.168.0.12", 8888, "Tab", "Site", tok);
        String[] r = SnapProtocol.parseLanQr(qr);
        assertEquals("192.168.0.12", r[0]);
        assertEquals(tok, r[4]);
        // 옛 QR(토큰 없음)도 읽힘
        assertEquals("", SnapProtocol.parseLanQr(SnapProtocol.lanQr("192.168.0.12", 8888, "Tab", "Site"))[4]);
        // 이상한 토큰은 무시
        assertEquals("", SnapProtocol.parseLanQr("BSARELAY:H:192.168.0.12;P:8888;K:xyz;;")[4]);
    }

    @Test
    public void beaconProof() {
        String tok = SnapProtocol.newToken();
        String b = SnapProtocol.beacon("Tab", "192.168.0.12", 8888, tok);
        String[] p = SnapProtocol.parseBeacon(b);
        assertEquals("192.168.0.12", p[1]);
        assertTrue(SnapProtocol.beaconProofOk(tok, p[1], 8888, p[3]));
        assertFalse("다른 토큰", SnapProtocol.beaconProofOk(SnapProtocol.newToken(), p[1], 8888, p[3]));
        assertFalse("주소 바꿔치기", SnapProtocol.beaconProofOk(tok, "192.168.0.66", 8888, p[3]));
        String[] plain = SnapProtocol.parseBeacon(SnapProtocol.beacon("Tab", "192.168.0.12", 8888));
        assertEquals("", plain[3]);
        assertFalse("증명 없는 알림", SnapProtocol.beaconProofOk(tok, plain[1], 8888, plain[3]));
        // SnapSync 처럼 앞 세 칸만 읽어도 그대로
        assertTrue(b.startsWith("SNAP_SYNC_SERVER|Tab|192.168.0.12|8888"));
    }

    @Test
    public void imageMagicCheck() {
        assertTrue(SnapProtocol.looksLikeImage(new byte[] { (byte) 0xFF, (byte) 0xD8, (byte) 0xFF, (byte) 0xE0 }, 4));
        assertTrue(SnapProtocol.looksLikeImage(new byte[] { (byte) 0x89, 'P', 'N', 'G' }, 4));
        assertTrue(SnapProtocol.looksLikeImage("RIFF0000WEBP".getBytes(StandardCharsets.US_ASCII), 12));
        assertTrue(SnapProtocol.looksLikeImage("0000ftypheic".getBytes(StandardCharsets.US_ASCII), 12));
        assertFalse(SnapProtocol.looksLikeImage("<html><script>".getBytes(StandardCharsets.US_ASCII), 14));
        assertFalse(SnapProtocol.looksLikeImage("PK\u0003\u0004apk...".getBytes(StandardCharsets.US_ASCII), 12));
        assertFalse(SnapProtocol.looksLikeImage(new byte[] { 1, 2 }, 2));
    }
}
