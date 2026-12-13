package kr.buildingsafety.inspection.relay;

import java.io.DataInputStream;
import java.io.DataOutputStream;
import java.io.EOFException;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.regex.Pattern;

/**
 * 2026-10-19 SnapSync(resilient-meitner) 사진 전송 규격을 그대로 따른다 — 그 앱과 서로 주고받을 수 있게.
 * 한 장 = TCP 연결 하나: "SNAP" 4바이트 → 파일 이름 길이(int, big-endian) → 이름(UTF-8) → 크기(long) → JPEG 바이트.
 * 받는 쪽은 다 받은 뒤 1바이트로 답한다(0x01 성공, 0x00 실패).
 * 찾기: 받는 기기가 UDP 8889 로 "SNAP_SYNC_SERVER|기기이름|IP|포트" 를 2초마다 뿌린다. 보내는 쪽은 "SNAP_SYNC_DISCOVER" 로 물을 수 있다.
 * Android 클래스를 쓰지 않아 PC JUnit 으로 바로 시험한다.
 */
public final class SnapProtocol {
    public static final int DEFAULT_PORT = 8888;
    public static final int DISCOVERY_PORT = 8889;
    /** 8888 을 다른 앱이 쓰고 있으면 차례로 시도(알림·같은 Wi-Fi QR 에 실제 포트를 실어 보낸다). 8889 는 알림용이라 뺀다. */
    public static final int[] SERVER_PORTS = { 8888, 8890, 8891, 8892, 8893, 8894 };
    /** 핫스팟 없이 같은 Wi-Fi(공유기)로 받을 때의 QR: BSARELAY:H:192.168.0.12;P:8888;N:기기이름;S:와이파이이름;; */
    public static final String LAN_QR_PREFIX = "BSARELAY:";
    public static final byte[] MAGIC = { 'S', 'N', 'A', 'P' };
    /**
     * 2026-12-03 보안 진단 A-7: 우리 앱끼리는 "BSA1" + 1회용 토큰(16바이트)을 붙여 보낸다.
     * 토큰은 받는 기기가 받기를 시작할 때마다 새로 만들고 「같은 Wi-Fi」 QR(K:)로만 건넨다 — 같은 Wi-Fi 의 다른 사람은 모른다.
     * 토큰이 틀린 연결은 받지 않는다. 받는 기기의 알림(비콘)에도 토큰 증명(K:)을 붙여, 토큰을 가진 보내는 기기는
     * 증명이 맞는 알림만 믿는다(가짜 알림으로 사진을 가로채지 못하게).
     */
    public static final byte[] MAGIC_AUTH = { 'B', 'S', 'A', '1' };
    public static final int TOKEN_BYTES = 16;
    /**
     * 토큰 없는 SnapSync 규격 연결도 받을까(외부 SnapSync 앱·QR 없이 찾은 연결·휴대폰 핫스팟 QR 연결).
     * true = 호환 유지(지금). false 로 바꾸면 토큰을 가진 우리 앱 연결만 받는다 — 핫스팟 QR 에도 토큰을 실어야 한다.
     */
    public static final boolean ALLOW_UNTOKENED = true;
    public static final int ACK_SUCCESS = 0x01;
    public static final int ACK_FAILURE = 0x00;
    /**
     * 2026-12-13 [B47] 거절(0x00) 뒤에 붙는 사유 바이트. 옛 SnapSync 보내는 쪽은 첫 바이트만 읽고 끊으니 호환된다.
     * 사유가 없으면(옛 받는 기기) 보내는 쪽은 사유 모름으로 다룬다.
     */
    public static final int REJECT_TOKEN = 0x10;      // 이번 받기 토큰과 다름 — QR 다시 찍기 전엔 계속 거절
    public static final int REJECT_BAD_FILE = 0x11;   // 사진이 아니거나 머리가 깨짐 — 다시 보내도 소용없음
    public static final int REJECT_NO_SPACE = 0x12;   // 받는 기기 저장 공간 부족 — 비우면 다시
    /** 사유 모르는 명시적 거절이 이 횟수만큼 이어지면 그 사진을 줄 맨 뒤로 보내 뒤 사진을 먼저 보낸다. */
    public static final int MAX_REJECTS_BEFORE_ROTATE = 3;
    public static final String BEACON_PREFIX = "SNAP_SYNC_SERVER|";
    public static final String PROBE_PREFIX = "SNAP_SYNC_DISCOVER";

    /** 이름이 이보다 길면 받지 않는다(이상한 길이로 메모리를 크게 잡지 않게). */
    public static final int MAX_NAME_BYTES = 512;
    /** 한 장 최대 크기. 폰 원본 사진은 보통 3~15MB. */
    public static final long MAX_FILE_BYTES = 40L * 1024L * 1024L;
    /** 저장할 때 쓰는 이름 최대 글자 수. */
    public static final int MAX_SAVED_NAME_CHARS = 80;

    private static final Pattern IPV4 = Pattern.compile("^(25[0-5]|2[0-4]\\d|1?\\d?\\d)(\\.(25[0-5]|2[0-4]\\d|1?\\d?\\d)){3}$");

    private SnapProtocol() { }

    public static final class Header {
        public final String fileName;
        public final long size;
        /** BSA1 연결이면 토큰, SnapSync(SNAP) 연결이면 null */
        public final byte[] token;
        public Header(String fileName, long size) { this(fileName, size, null); }
        public Header(String fileName, long size, byte[] token) { this.fileName = fileName; this.size = size; this.token = token; }
    }

    /** 새 1회용 토큰(16진수 32자) */
    public static String newToken() {
        byte[] b = new byte[TOKEN_BYTES];
        new java.security.SecureRandom().nextBytes(b);
        return toHex(b);
    }

    public static boolean isTokenHex(String s) {
        return s != null && s.matches("[0-9a-fA-F]{" + (TOKEN_BYTES * 2) + "}");
    }

    public static byte[] tokenBytes(String hex) {
        if (!isTokenHex(hex)) return null;
        byte[] out = new byte[TOKEN_BYTES];
        for (int i = 0; i < TOKEN_BYTES; i++) out[i] = (byte) Integer.parseInt(hex.substring(i * 2, i * 2 + 2), 16);
        return out;
    }

    /** 시간으로 새지 않는 비교 */
    public static boolean tokenMatches(byte[] a, byte[] b) {
        return a != null && b != null && a.length == TOKEN_BYTES && java.security.MessageDigest.isEqual(a, b);
    }

    /**
     * 받는 기기가 이 연결을 받아도 되는가. expected: 이번 받기의 토큰.
     * 토큰이 붙어 왔으면 반드시 맞아야 하고, 안 붙었으면 ALLOW_UNTOKENED 일 때만.
     */
    public static boolean acceptConnection(Header h, byte[] expected, boolean allowUntokened) {
        if (h == null) return false;
        if (h.token != null) return tokenMatches(h.token, expected);
        return allowUntokened;
    }

    /** 받은 파일 앞부분이 사진(JPEG·PNG·WEBP·HEIC/HEIF)인가 */
    public static boolean looksLikeImage(byte[] head, int n) {
        if (head == null || n < 4) return false;
        int b0 = head[0] & 0xff, b1 = head[1] & 0xff, b2 = head[2] & 0xff, b3 = head[3] & 0xff;
        if (b0 == 0xFF && b1 == 0xD8 && b2 == 0xFF) return true;                       // JPEG
        if (b0 == 0x89 && b1 == 'P' && b2 == 'N' && b3 == 'G') return true;            // PNG
        if (n >= 12 && b0 == 'R' && b1 == 'I' && b2 == 'F' && b3 == 'F'
                && head[8] == 'W' && head[9] == 'E' && head[10] == 'B' && head[11] == 'P') return true; // WEBP
        if (n >= 12 && head[4] == 'f' && head[5] == 't' && head[6] == 'y' && head[7] == 'p') {
            String brand = new String(head, 8, 4, StandardCharsets.US_ASCII);
            return brand.startsWith("hei") || brand.startsWith("hev") || brand.equals("mif1") || brand.equals("msf1") || brand.equals("avif");
        }
        return false;
    }

    static String toHex(byte[] b) {
        StringBuilder sb = new StringBuilder(b.length * 2);
        for (byte x : b) sb.append(String.format(java.util.Locale.ROOT, "%02x", x & 0xff));
        return sb.toString();
    }

    /** 알림용 토큰 증명: HMAC-SHA256(토큰, "ip|port") 앞 16자 */
    public static String beaconProof(String tokenHex, String ip, int port) {
        byte[] key = tokenBytes(tokenHex);
        if (key == null) return "";
        try {
            javax.crypto.Mac mac = javax.crypto.Mac.getInstance("HmacSHA256");
            mac.init(new javax.crypto.spec.SecretKeySpec(key, "HmacSHA256"));
            return toHex(mac.doFinal((ip + "|" + port).getBytes(StandardCharsets.UTF_8))).substring(0, 16);
        } catch (Exception e) {
            return "";
        }
    }

    public static boolean beaconProofOk(String tokenHex, String ip, int port, String proof) {
        String want = beaconProof(tokenHex, ip, port);
        if (want.isEmpty() || proof == null || proof.length() != want.length()) return false;
        return java.security.MessageDigest.isEqual(want.getBytes(StandardCharsets.US_ASCII), proof.toLowerCase(java.util.Locale.ROOT).getBytes(StandardCharsets.US_ASCII));
    }

    /** 규격에 안 맞는 연결. 실패 답(0x00)을 보내고 끊는다. */
    public static final class ProtocolException extends IOException {
        public ProtocolException(String message) { super(message); }
    }

    /** 아무것도 안 보내고 끊은 연결(찾기용으로 포트만 두드려 본 경우). 조용히 무시한다. */
    public static final class EmptyConnectionException extends IOException {
        public EmptyConnectionException() { super("empty connection"); }
    }

    public static void writeHeader(DataOutputStream out, String fileName, long size) throws IOException {
        writeHeader(out, fileName, size, null);
    }

    /** token 이 있으면 BSA1+토큰(우리 앱끼리), 없으면 SnapSync 규격 그대로 */
    public static void writeHeader(DataOutputStream out, String fileName, long size, byte[] token) throws IOException {
        if (size <= 0 || size > MAX_FILE_BYTES) throw new ProtocolException("size out of range: " + size);
        if (token != null && token.length != TOKEN_BYTES) throw new ProtocolException("bad token");
        byte[] name = sanitizeFileName(fileName).getBytes(StandardCharsets.UTF_8);
        if (token != null) {
            out.write(MAGIC_AUTH);
            out.write(token);
        } else {
            out.write(MAGIC);
        }
        out.writeInt(name.length);
        out.write(name);
        out.writeLong(size);
    }

    public static Header readHeader(DataInputStream in) throws IOException {
        byte[] magic = new byte[MAGIC.length];
        int first = in.read();
        if (first < 0) throw new EmptyConnectionException();
        magic[0] = (byte) first;
        try {
            in.readFully(magic, 1, MAGIC.length - 1);
        } catch (EOFException e) {
            throw new ProtocolException("short magic");
        }
        byte[] token = null;
        if (Arrays.equals(magic, MAGIC_AUTH)) {
            token = new byte[TOKEN_BYTES];
            try {
                in.readFully(token);
            } catch (EOFException e) {
                throw new ProtocolException("short token");
            }
        } else if (!Arrays.equals(magic, MAGIC)) {
            throw new ProtocolException("bad magic");
        }
        int len = in.readInt();
        if (len <= 0 || len > MAX_NAME_BYTES) throw new ProtocolException("bad name length: " + len);
        byte[] nameBytes = new byte[len];
        in.readFully(nameBytes);
        long size = in.readLong();
        if (size <= 0 || size > MAX_FILE_BYTES) throw new ProtocolException("bad size: " + size);
        return new Header(sanitizeFileName(new String(nameBytes, StandardCharsets.UTF_8)), size, token);
    }

    /** 정확히 size 바이트를 옮긴다. 모자라면 EOFException. */
    public static void copyExactly(InputStream in, OutputStream out, long size) throws IOException {
        byte[] buf = new byte[64 * 1024];
        long left = size;
        while (left > 0) {
            int n = in.read(buf, 0, (int) Math.min(buf.length, left));
            if (n < 0) throw new EOFException("connection closed with " + left + " bytes left");
            out.write(buf, 0, n);
            left -= n;
        }
    }

    /** 경로·특수문자·제어문자를 빼고, 너무 길면 줄이고, 확장자가 없으면 .jpg 를 붙인다. */
    public static String sanitizeFileName(String raw) {
        String s = raw == null ? "" : raw;
        int slash = Math.max(s.lastIndexOf('/'), s.lastIndexOf('\\'));
        if (slash >= 0) s = s.substring(slash + 1);
        s = s.replaceAll("[\\\\/:*?\"<>|\\p{Cntrl}]", "_").trim();
        while (s.startsWith(".")) s = s.substring(1);
        String lower = s.toLowerCase();
        String ext = "";
        int dot = s.lastIndexOf('.');
        if (dot > 0 && lower.substring(dot).matches("\\.(jpe?g|png|webp|heic)")) {
            ext = s.substring(dot);
            s = s.substring(0, dot);
        }
        if (s.isEmpty()) s = "photo_" + System.currentTimeMillis();
        if (ext.isEmpty()) ext = ".jpg";
        int room = MAX_SAVED_NAME_CHARS - ext.length();
        if (s.length() > room) s = s.substring(0, room);
        return s + ext;
    }

    public static String beacon(String deviceName, String ip, int port) {
        return beacon(deviceName, ip, port, null);
    }

    /** tokenHex 가 있으면 끝에 |K:증명 — SnapSync 는 앞 세 칸만 읽어 그대로 호환 */
    public static String beacon(String deviceName, String ip, int port, String tokenHex) {
        String name = deviceName == null || deviceName.trim().isEmpty() ? "Android" : deviceName.replace('|', '_').trim();
        String base = BEACON_PREFIX + name + "|" + ip + "|" + port;
        String proof = tokenHex == null ? "" : beaconProof(tokenHex, ip, port);
        return proof.isEmpty() ? base : base + "|K:" + proof;
    }

    /** {이름, IP, 포트} 또는 null. */
    public static String[] parseBeacon(String message) {
        if (message == null || !message.startsWith(BEACON_PREFIX)) return null;
        String[] parts = message.substring(BEACON_PREFIX.length()).split("\\|");
        if (parts.length < 3) return null;
        String ip = parts[1].trim();
        if (!IPV4.matcher(ip).matches()) return null;
        int port;
        try { port = Integer.parseInt(parts[2].trim()); } catch (NumberFormatException e) { port = DEFAULT_PORT; }
        if (port <= 0 || port > 65535) port = DEFAULT_PORT;
        String proof = "";
        if (parts.length > 3 && parts[3].startsWith("K:")) proof = parts[3].substring(2).trim();
        // {이름, IP, 포트, 토큰 증명(없으면 "")}
        return new String[] { parts[0], ip, String.valueOf(port), proof };
    }

    public static boolean isIpv4(String s) {
        return s != null && IPV4.matcher(s).matches();
    }

    /** 표준 Wi-Fi QR: WIFI:S:<ssid>;T:<WPA|SAE|WEP|nopass>;P:<암호>;; (\ ; , : " 는 \ 로 이스케이프) */
    public static String wifiQr(String ssid, String password) {
        return wifiQr(ssid, password, "WPA");
    }

    /** security: WPA / SAE(WPA3 전용) / nopass. 암호가 없으면 nopass. */
    public static String wifiQr(String ssid, String password, String security) {
        boolean open = password == null || password.isEmpty() || "nopass".equalsIgnoreCase(security);
        String t = open ? "nopass" : ("SAE".equalsIgnoreCase(security) ? "SAE" : "WPA");
        return "WIFI:S:" + escape(ssid) + ";T:" + t + ";P:" + (open ? "" : escape(password)) + ";;";
    }

    /** 휴대폰 핫스팟 이름·암호 검사. 문제 없으면 null, 있으면 고칠 말. */
    public static String checkHotspotInput(String ssid, String password) {
        if (ssid == null || ssid.trim().isEmpty()) return "핫스팟 이름을 넣어 주세요.";
        // 2026-12-13 [T14] 이름 한도는 32바이트 — 한글은 한 자에 3바이트라 10자까지만 들어간다
        if (ssid.trim().getBytes(StandardCharsets.UTF_8).length > 32) return "핫스팟 이름이 너무 깁니다(영문 32자, 한글 약 10자까지).";
        if (password != null && !password.isEmpty()) {
            // WPA2 암호는 영문·숫자·기호(ASCII) 8~63자 — 한글·이모지는 쓸 수 없다
            for (int i = 0; i < password.length(); i++) {
                char ch = password.charAt(i);
                if (ch < 0x20 || ch > 0x7e) return "암호에는 영문·숫자·기호만 쓸 수 있습니다(한글 불가).";
            }
            if (password.length() < 8 || password.length() > 63) return "암호는 영문·숫자·기호 8~63자입니다.";
        }
        return null;
    }

    /** {ssid, 암호(없으면 ""), 방식} 또는 null. 기존 SnapSync 처럼 이스케이프 없는 QR 도 읽는다. */
    public static String[] parseWifiQr(String content) {
        if (content == null) return null;
        String c = content.trim();
        if (!c.regionMatches(true, 0, "WIFI:", 0, 5)) return null;
        String ssid = null, pass = "", type = "", hidden = "false";
        for (String f : splitFields(c.substring(5))) {
            if (f.length() < 2 || f.charAt(1) != ':') continue;
            char k = Character.toUpperCase(f.charAt(0));
            String v = f.substring(2);
            if (k == 'S') ssid = v;
            else if (k == 'P') pass = v;
            else if (k == 'T') type = v;
            else if (k == 'H') hidden = "true".equalsIgnoreCase(v.trim()) ? "true" : "false";
        }
        if (ssid == null || ssid.isEmpty()) return null;
        if (ssid.length() >= 2 && ssid.startsWith("\"") && ssid.endsWith("\"")) ssid = ssid.substring(1, ssid.length() - 1);
        if (pass.length() >= 2 && pass.startsWith("\"") && pass.endsWith("\"") && !pass.matches("\"[0-9A-Fa-f]{64}\"")) pass = pass.substring(1, pass.length() - 1);
        // {ssid, 암호, 방식(WPA/SAE/nopass…), 숨김 "true"/"false"}
        return new String[] { ssid, pass, type, hidden };
    }

    /** 「같은 Wi-Fi」 QR. name·wifiSsid 는 화면 안내용(없어도 됨). */
    public static String lanQr(String ip, int port, String name, String wifiSsid) {
        return lanQr(ip, port, name, wifiSsid, null);
    }

    /** token: 이번 받기의 1회용 토큰(16진수). 보내는 우리 앱이 이걸로 받는 기기를 확인하고 보낼 때 붙인다. */
    public static String lanQr(String ip, int port, String name, String wifiSsid, String token) {
        StringBuilder b = new StringBuilder(LAN_QR_PREFIX);
        b.append("H:").append(escape(ip)).append(";P:").append(port).append(';');
        if (token != null && isTokenHex(token)) b.append("K:").append(token).append(';');
        if (name != null && !name.isEmpty()) b.append("N:").append(escape(name)).append(';');
        if (wifiSsid != null && !wifiSsid.isEmpty()) b.append("S:").append(escape(wifiSsid)).append(';');
        return b.append(';').toString();
    }

    /** {ip, port, name, ssid} 또는 null(우리 QR 이 아니거나 주소가 이상함). */
    public static String[] parseLanQr(String content) {
        if (content == null) return null;
        String c = content.trim();
        if (!c.regionMatches(true, 0, LAN_QR_PREFIX, 0, LAN_QR_PREFIX.length())) return null;
        String ip = null, name = "", ssid = "", token = "";
        int port = DEFAULT_PORT;
        for (String f : splitFields(c.substring(LAN_QR_PREFIX.length()))) {
            if (f.length() < 2 || f.charAt(1) != ':') continue;
            char k = Character.toUpperCase(f.charAt(0));
            String v = f.substring(2);
            if (k == 'H') ip = v.trim();
            else if (k == 'P') {
                try { port = Integer.parseInt(v.trim()); } catch (NumberFormatException e) { return null; }
            } else if (k == 'N') name = v;
            else if (k == 'S') ssid = v;
            else if (k == 'K') token = isTokenHex(v.trim()) ? v.trim().toLowerCase(java.util.Locale.ROOT) : "";
        }
        if (!isIpv4(ip) || port < 1 || port > 65535) return null;
        // {ip, port, name, ssid, 토큰(없으면 "")}
        return new String[] { ip, String.valueOf(port), name, ssid, token };
    }

    private static java.util.List<String> splitFields(String body) {
        java.util.List<String> fields = new java.util.ArrayList<>();
        StringBuilder cur = new StringBuilder();
        for (int i = 0; i < body.length(); i++) {
            char ch = body.charAt(i);
            if (ch == '\\' && i + 1 < body.length()) {
                cur.append(body.charAt(++i));
            } else if (ch == ';') {
                fields.add(cur.toString());
                cur.setLength(0);
            } else {
                cur.append(ch);
            }
        }
        if (cur.length() > 0) fields.add(cur.toString());
        return fields;
    }

    private static String escape(String s) {
        if (s == null) return "";
        StringBuilder b = new StringBuilder();
        for (char ch : s.toCharArray()) {
            if (ch == '\\' || ch == ';' || ch == ',' || ch == ':' || ch == '"') b.append('\\');
            b.append(ch);
        }
        return b.toString();
    }
}
