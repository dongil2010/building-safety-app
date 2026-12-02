package kr.buildingsafety.inspection;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import java.util.Arrays;
import java.util.Collections;
import org.junit.Test;

/** 2026-12-03 보안 진단 A-2: 앱 업데이트 받기 전·설치 전 검사. */
public class UpdateSafetyTest {
    private static final String B = "building-safety-app-46821.firebasestorage.app";

    @Test
    public void acceptsOurReleaseApk() {
        assertNull(UpdateSafety.checkApkUrl("https://firebasestorage.googleapis.com/v0/b/" + B + "/o/releases%2Fbuilding-safety.apk?alt=media"));
        assertNull(UpdateSafety.checkApkUrl("https://firebasestorage.googleapis.com/v0/b/building-safety-app-46821.appspot.com/o/releases%2Fbuilding-safety.apk?alt=media&token=abc"));
        assertNull(UpdateSafety.checkApkUrl("https://storage.googleapis.com/" + B + "/releases/building-safety.apk"));
    }

    @Test
    public void rejectsEverythingElse() {
        assertNotNull("http", UpdateSafety.checkApkUrl("http://firebasestorage.googleapis.com/v0/b/" + B + "/o/releases%2Fa.apk?alt=media"));
        assertNotNull("남의 서버", UpdateSafety.checkApkUrl("https://evil.example/releases/a.apk"));
        assertNotNull("남의 버킷", UpdateSafety.checkApkUrl("https://firebasestorage.googleapis.com/v0/b/evil.appspot.com/o/releases%2Fa.apk?alt=media"));
        assertNotNull("releases 밖", UpdateSafety.checkApkUrl("https://firebasestorage.googleapis.com/v0/b/" + B + "/o/companies%2Fx%2Fa.apk?alt=media"));
        assertNotNull("경로 올라가기", UpdateSafety.checkApkUrl("https://firebasestorage.googleapis.com/v0/b/" + B + "/o/releases%2F..%2Fcompanies%2Fa.apk?alt=media"));
        assertNotNull("apk 아님", UpdateSafety.checkApkUrl("https://firebasestorage.googleapis.com/v0/b/" + B + "/o/releases%2Flatest.json?alt=media"));
        assertNotNull("계정 정보", UpdateSafety.checkApkUrl("https://u:p@firebasestorage.googleapis.com/v0/b/" + B + "/o/releases%2Fa.apk"));
        assertNotNull("포트", UpdateSafety.checkApkUrl("https://firebasestorage.googleapis.com:8443/v0/b/" + B + "/o/releases%2Fa.apk"));
        assertNotNull("비슷한 호스트", UpdateSafety.checkApkUrl("https://firebasestorage.googleapis.com.evil.example/v0/b/" + B + "/o/releases%2Fa.apk"));
        assertNotNull("빈 값", UpdateSafety.checkApkUrl(""));
        assertNotNull("null", UpdateSafety.checkApkUrl(null));
    }

    @Test
    public void sha256() throws Exception {
        assertEquals("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad", UpdateSafety.sha256Hex("abc".getBytes("UTF-8")));
        assertEquals("ab".repeat(32), UpdateSafety.normalizeSha256("AB".repeat(32)));
        assertNull(UpdateSafety.normalizeSha256("abc"));
        assertTrue(UpdateSafety.sameHex("ab".repeat(32), "ab".repeat(32)));
        assertFalse(UpdateSafety.sameHex("ab".repeat(32), "ac".repeat(32)));
    }

    @Test
    public void signerLineage() {
        // 설치된 앱이 옛 디버그 키 → 새 APK 이력(디버그 → 정식)에 있으면 믿음
        assertEquals(Boolean.TRUE, UpdateSafety.signerTrusted(Collections.singletonList("debug"), Arrays.asList("debug", "release")));
        assertEquals(Boolean.TRUE, UpdateSafety.signerTrusted(Collections.singletonList("release"), Arrays.asList("debug", "release")));
        assertEquals(Boolean.FALSE, UpdateSafety.signerTrusted(Collections.singletonList("release"), Collections.singletonList("attacker")));
        assertNull("정보 없음", UpdateSafety.signerTrusted(Collections.<String>emptyList(), Collections.singletonList("x")));
    }
}
