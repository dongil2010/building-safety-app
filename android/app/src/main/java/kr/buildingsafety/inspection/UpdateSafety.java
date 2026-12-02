package kr.buildingsafety.inspection;

import java.net.URI;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Arrays;
import java.util.Collection;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;

/**
 * 2026-12-03 보안 진단 A-2: 앱 업데이트(APK) 내려받기·설치 전 검사. Android 클래스를 쓰지 않아 PC JUnit 으로 시험한다.
 * 예전엔 받은 주소가 어디든(http·남의 서버·리다이렉트) 받아서 바로 설치 화면을 열었다.
 */
public final class UpdateSafety {
    /** 이 앱 Firebase Storage 버킷 */
    public static final List<String> BUCKETS = Arrays.asList(
            "building-safety-app-46821.firebasestorage.app",
            "building-safety-app-46821.appspot.com");
    /** 업데이트 파일은 Storage releases/ 아래에만 둔다(scripts/mobile-release-lib.js APK_OBJECT) */
    public static final String RELEASE_PREFIX = "releases/";
    /** 이보다 크면 받다가 멈춘다(지금 APK는 수십 MB) */
    public static final long MAX_APK_BYTES = 300L * 1024L * 1024L;

    private UpdateSafety() { }

    /** 문제 없으면 null, 있으면 이유. */
    public static String checkApkUrl(String raw) {
        if (raw == null || raw.trim().isEmpty()) return "주소 없음";
        URI u;
        try {
            u = new URI(raw.trim());
        } catch (Exception e) {
            return "주소 형식 오류";
        }
        if (!"https".equalsIgnoreCase(u.getScheme())) return "https 주소만 받습니다";
        if (u.getRawUserInfo() != null) return "주소에 계정 정보가 있습니다";
        if (u.getPort() != -1 && u.getPort() != 443) return "허용되지 않은 포트";
        String host = u.getHost() == null ? "" : u.getHost().toLowerCase(Locale.ROOT);
        String rawPath = u.getRawPath() == null ? "" : u.getRawPath();
        String bucket;
        String object;
        if ("firebasestorage.googleapis.com".equals(host)) {
            // /v0/b/<버킷>/o/<객체(인코딩)>
            String[] seg = rawPath.split("/", -1);
            if (seg.length != 6 || !seg[0].isEmpty() || !"v0".equals(seg[1]) || !"b".equals(seg[2]) || !"o".equals(seg[4])) {
                return "Storage 다운로드 주소가 아닙니다";
            }
            bucket = decode(seg[3]);
            object = decode(seg[5]);
        } else if ("storage.googleapis.com".equals(host)) {
            // /<버킷>/<객체>
            String p = rawPath.startsWith("/") ? rawPath.substring(1) : rawPath;
            int slash = p.indexOf('/');
            if (slash <= 0) return "Storage 다운로드 주소가 아닙니다";
            bucket = decode(p.substring(0, slash));
            object = decode(p.substring(slash + 1));
        } else {
            return "앱 저장소(Firebase Storage)가 아닌 곳: " + host;
        }
        if (bucket == null || object == null) return "주소 해석 오류";
        if (!BUCKETS.contains(bucket.toLowerCase(Locale.ROOT))) return "다른 저장소(버킷): " + bucket;
        if (!object.startsWith(RELEASE_PREFIX) || object.contains("..") || object.contains("\\")) {
            return "업데이트 폴더(releases/)가 아닌 파일";
        }
        if (!object.toLowerCase(Locale.ROOT).endsWith(".apk")) return "APK 파일이 아님";
        return null;
    }

    private static String decode(String s) {
        try {
            return URLDecoder.decode(s.replace("+", "%2B"), "UTF-8");
        } catch (Exception e) {
            return null;
        }
    }

    /** 64자리 16진수만 허용(소문자로). 아니면 null. */
    public static String normalizeSha256(String s) {
        if (s == null) return null;
        String t = s.trim().toLowerCase(Locale.ROOT);
        return t.matches("[0-9a-f]{64}") ? t : null;
    }

    public static String hex(byte[] b) {
        StringBuilder sb = new StringBuilder(b.length * 2);
        for (byte x : b) sb.append(String.format(Locale.ROOT, "%02x", x & 0xff));
        return sb.toString();
    }

    public static String sha256Hex(byte[] data) throws Exception {
        return hex(MessageDigest.getInstance("SHA-256").digest(data));
    }

    /** 길이가 같을 때 끝까지 비교(시간으로 새지 않게) */
    public static boolean sameHex(String a, String b) {
        if (a == null || b == null) return false;
        return MessageDigest.isEqual(a.getBytes(StandardCharsets.US_ASCII), b.getBytes(StandardCharsets.US_ASCII));
    }

    /**
     * 서명 인증서 확인. installed: 설치된 앱의 지금 서명 인증서(SHA-256), archive: 받은 APK의 서명 인증서와 그 이전(키 교체 이력).
     * 받은 APK의 이력에 설치된 앱 인증서가 하나라도 있어야 한다(Android 가 덮어쓰기를 허락하는 조건과 같다).
     * 어느 쪽이든 정보를 못 얻었으면 null(판단 못 함 — 같은 패키지면 Android 설치기가 서명을 다시 확인한다).
     */
    public static Boolean signerTrusted(Collection<String> installed, Collection<String> archive) {
        if (installed == null || installed.isEmpty() || archive == null || archive.isEmpty()) return null;
        Set<String> a = new HashSet<>(archive);
        for (String s : installed) if (a.contains(s)) return Boolean.TRUE;
        return Boolean.FALSE;
    }
}
