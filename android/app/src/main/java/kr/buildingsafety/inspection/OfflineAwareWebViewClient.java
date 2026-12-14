package kr.buildingsafety.inspection;

import android.content.Context;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.Uri;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;

import com.getcapacitor.Bridge;
import com.getcapacitor.BridgeWebViewClient;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.lang.reflect.Field;
import java.lang.reflect.Method;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;

/**
 * 2026-10-16 (1.3.11) offline boot, same origin (https://dongil2010.github.io).
 *
 * Capacitor with server.url fetches app HTML natively; offline that throws -> errorPath (offline.html).
 * The Service Worker can't help because that native fetch bypasses it, and the app also loads
 * Firebase / CDN scripts synchronously from other hosts.
 *
 * This client keeps its own copy of every static file the app loads:
 *  - online: download it ourselves, save a copy in app files (net-cache/), serve it
 *            (HTML gets the Capacitor bridge script injected exactly like Capacitor does)
 *  - offline or download failed: serve the saved copy; for app files fall back to the copy bundled in the APK
 * API calls (Firestore, Auth, Storage, POST etc.) are never touched.
 */
public class OfflineAwareWebViewClient extends BridgeWebViewClient {
    private static final String APP_HOST = "dongil2010.github.io";
    private static final String APP_BASE = "/building-safety-app/";
    private static final int FAST_CONNECT_MS = 2500;
    private static final int FAST_READ_MS = 6000;
    /** 2026-12-03 보안 진단 D-4: 한 파일 최대 크기(app.js 약 5MB) — 넘으면 저장하지 않고 WebView 에 맡긴다(메모리 폭주 방지) */
    static final int MAX_BODY_BYTES = 20 * 1024 * 1024;
    /** 바깥 서버로 넘겨도 되는 요청 머리글만(쿠키·인증 정보는 넘기지 않는다) */
    private static final java.util.Set<String> FORWARD_HEADERS = new java.util.HashSet<>(java.util.Arrays.asList(
            "accept", "accept-language", "user-agent", "referer", "origin", "sec-fetch-dest", "sec-fetch-mode", "sec-fetch-site"));
    private final Context ctx;
    private final Bridge bridge;
    private final File cacheDir;
    /** 2026-12-14 [B58] 이 APK를 설치(업데이트)한 시각 — 그보다 먼저 저장한 앱 파일 사본은 APK 내장본보다 뒤로 미룬다 */
    private final long apkInstalledAt;

    public OfflineAwareWebViewClient(Bridge bridge, Context ctx) {
        super(bridge);
        this.bridge = bridge;
        this.ctx = ctx.getApplicationContext();
        this.cacheDir = new File(this.ctx.getFilesDir(), "net-cache");
        //noinspection ResultOfMethodCallIgnored
        cacheDir.mkdirs();
        long t = 0;
        try {
            t = this.ctx.getPackageManager().getPackageInfo(this.ctx.getPackageName(), 0).lastUpdateTime;
        } catch (Exception ignored) { }
        this.apkInstalledAt = t;
    }

    @Override
    public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
        try {
            if (request != null && "GET".equalsIgnoreCase(request.getMethod()) && isCacheable(request.getUrl())) {
                WebResourceResponse r = handle(request);
                if (r != null) return r;
            }
        } catch (Throwable ignored) { }
        return super.shouldInterceptRequest(view, request);
    }

    private boolean isAppUrl(Uri u) {
        return u != null && APP_HOST.equalsIgnoreCase(u.getHost()) && u.getPath() != null && u.getPath().startsWith(APP_BASE);
    }

    private boolean isCacheable(Uri u) {
        // 2026-12-03 보안 진단 D-4: https 만 저장한다 — http 응답이 같은 저장 키로 https 사본을 덮어쓰지 못하게(캐시 오염)
        if (u == null || u.getScheme() == null || !"https".equalsIgnoreCase(u.getScheme())) return false;
        String host = u.getHost() == null ? "" : u.getHost().toLowerCase(Locale.ROOT);
        if (isAppUrl(u)) {
            String p = u.getPath();
            // never cache the version file (it must say "unknown" when offline)
            return !p.endsWith("/web-version.json");
        }
        if (host.equals("www.gstatic.com") || host.equals("cdnjs.cloudflare.com") || host.equals("cdn.jsdelivr.net")
            || host.equals("fonts.googleapis.com") || host.equals("fonts.gstatic.com") || host.equals("unpkg.com")) {
            return true;
        }
        return false;
    }

    private boolean isHtml(Uri u, String mime) {
        if (mime != null && mime.toLowerCase(Locale.ROOT).contains("text/html")) return true;
        String p = u.getPath() == null ? "" : u.getPath();
        return p.endsWith("/") || p.endsWith(".html");
    }

    private String keyFor(Uri u) {
        // ignore query (?v=, ?_r=) so offline lookups always hit
        String p = u.getPath() == null ? "/" : u.getPath();
        if (p.endsWith("/")) p = p + "index.html";
        String s = u.getHost() + p;
        try {
            MessageDigest md = MessageDigest.getInstance("SHA-1");
            byte[] d = md.digest(s.getBytes("UTF-8"));
            StringBuilder sb = new StringBuilder();
            for (byte b : d) sb.append(String.format("%02x", b));
            return sb.toString();
        } catch (Exception e) {
            return String.valueOf(s.hashCode());
        }
    }

    private WebResourceResponse handle(WebResourceRequest request) throws Exception {
        Uri u = request.getUrl();
        String key = keyFor(u);
        File body = new File(cacheDir, key);
        File meta = new File(cacheDir, key + ".mime");
        if (hasInternet()) {
            HttpURLConnection c = null;
            try {
                c = (HttpURLConnection) new URL(u.toString()).openConnection();
                // 2026-11-06 saved copy exists: don't make a weak signal hold up app start, use the copy
                // 2026-12-13 [B23] ...but only if the copy is the version the page asked for (?v=).
                //   A new index.html asks app.js?v=NEW; if the saved app.js is from ?v=OLD, cutting the 5MB download
                //   at FAST_READ_MS on a weak signal served the old app.js under the new HTML (version mix-up errors).
                //   So a known-stale copy gets the full timeouts.
                String[] old = readMeta(meta);
                String wantVer = versionOf(u);
                boolean copyIsCurrent = body.exists() && (wantVer.isEmpty() || wantVer.equals(old[3]));
                c.setConnectTimeout(copyIsCurrent ? FAST_CONNECT_MS : 8000);
                c.setReadTimeout(copyIsCurrent ? FAST_READ_MS : 20000);
                c.setInstanceFollowRedirects(true);
                for (Map.Entry<String, String> h : request.getRequestHeaders().entrySet()) {
                    String k = h.getKey();
                    if (k == null || !FORWARD_HEADERS.contains(k.toLowerCase(Locale.ROOT))) continue;
                    c.setRequestProperty(k, h.getValue());
                }
                if (body.exists() && old[1].length() > 0) c.setRequestProperty("If-None-Match", old[1]);
                if (body.exists() && old[2].length() > 0) c.setRequestProperty("If-Modified-Since", old[2]);
                int code = c.getResponseCode();
                if (code == 304 && body.exists()) {
                    // the server says the saved copy IS this version — remember that
                    if (!wantVer.isEmpty() && !wantVer.equals(old[3])) {
                        writeMeta(meta, old[0], old[1], old[2], wantVer);
                    }
                    // 2026-12-14 [B58] 지금 확인된 사본 — APK 업데이트 뒤에도 최신이라고 표시(파일 시각)
                    //noinspection ResultOfMethodCallIgnored
                    body.setLastModified(System.currentTimeMillis());
                    return respond(u, readAll(new FileInputStream(body)), old[0]);
                }
                if (code == 200) {
                    String mime = c.getContentType();
                    if (c.getContentLength() > MAX_BODY_BYTES) return null; // 너무 크면 WebView 가 직접 받게
                    byte[] data = readAll(c.getInputStream(), MAX_BODY_BYTES);
                    if (data == null) return null;
                    save(body, meta, data, mime, c.getHeaderField("ETag"), c.getHeaderField("Last-Modified"), wantVer);
                    return respond(u, data, mime);
                }
                if (code >= 400 && code < 500) return null; // let the WebView show the real error
            } catch (Exception ignored) {
                // network flaked -> fall through to saved copy
            } finally {
                if (c != null) c.disconnect();
            }
        }
        // 2026-12-14 [B58] 앱 파일은 저장 사본이 「틀린 판」이면 APK 내장본을 먼저 쓴다:
        //  - 페이지가 ?v=NEW 를 달라는데 사본은 ?v=OLD(새 HTML + 옛 app.js 섞임)
        //  - 사본이 이 APK 설치(업데이트) 전에 저장한 것(옛 APK 시절 사본이 새 APK 내장본을 덮음)
        // 내장본이 없으면(새로 생긴 파일 등) 예전처럼 사본이라도 쓴다.
        boolean preferBundled = false;
        if (isAppUrl(u) && body.exists()) {
            String wantVer = versionOf(u);
            String savedVer = readMeta(meta)[3];
            preferBundled = preferBundledCopy(wantVer, savedVer, body.lastModified(), apkInstalledAt);
        }
        if (body.exists() && !preferBundled) {
            String mime = readMeta(meta)[0];
            return respond(u, readAll(new FileInputStream(body)), mime.length() > 0 ? mime : null);
        }
        if (isAppUrl(u)) {
            String rel = u.getPath().substring(APP_BASE.length());
            if (rel.isEmpty() || rel.endsWith("/")) rel = rel + "index.html";
            try {
                byte[] data = readAll(ctx.getAssets().open("public/" + rel));
                return respond(u, data, guessMime(rel));
            } catch (Exception ignored) { }
            if (body.exists()) {
                String mime = readMeta(meta)[0];
                return respond(u, readAll(new FileInputStream(body)), mime.length() > 0 ? mime : null);
            }
        } else if (u.getHost() != null && u.getPath() != null) {
            // 2026-11-06 external library never downloaded on this device (new install): copy bundled in the APK
            try {
                byte[] data = readAll(ctx.getAssets().open("public/_cdn/" + u.getHost().toLowerCase(Locale.ROOT) + u.getPath()));
                return respond(u, data, guessMime(u.getPath()));
            } catch (Exception ignored) { }
        }
        return null;
    }

    private WebResourceResponse respond(Uri u, byte[] data, String mimeFull) {
        String mime = mimeFull == null ? guessMime(u.getPath()) : mimeFull.split(";")[0].trim();
        if (mime.isEmpty() || "application/octet-stream".equals(mime)) mime = guessMime(u.getPath());
        InputStream in = new ByteArrayInputStream(data);
        if (isAppUrl(u) && isHtml(u, mime)) {
            mime = "text/html";
            in = inject(in);
        }
        // 2026-12-13 [B23] 글자 파일만 UTF-8 — .hwpx·.woff2·.png·.wasm 같은 바이너리에 문자 인코딩을 붙이지 않는다
        String enc = isTextMime(mime) ? "UTF-8" : null;
        Map<String, String> headers = new HashMap<>();
        headers.put("Cache-Control", "no-cache");
        // 앱 자기 파일은 같은 출처라 필요 없다. 바깥 라이브러리(CDN)는 원래 서버도 * 를 주고, 글꼴·모듈은 이게 있어야 읽힌다.
        if (!isAppUrl(u)) headers.put("Access-Control-Allow-Origin", "*");
        return new WebResourceResponse(mime, enc, 200, "OK", headers, in);
    }

    /** Same bridge script injection Capacitor does for its own pages (so plugins keep working). */
    private InputStream inject(InputStream in) {
        try {
            Object server = bridge.getLocalServer();
            Field f = server.getClass().getDeclaredField("jsInjector");
            f.setAccessible(true);
            Object inj = f.get(server);
            if (inj == null) return in;
            Method m = inj.getClass().getDeclaredMethod("getInjectedStream", InputStream.class);
            m.setAccessible(true);
            return (InputStream) m.invoke(inj, in);
        } catch (Throwable t) {
            return in;
        }
    }

    static boolean isTextMime(String mime) {
        String m = mime == null ? "" : mime.toLowerCase(Locale.ROOT);
        return m.startsWith("text/") || m.endsWith("/json") || m.endsWith("+json") || m.endsWith("/xml") || m.endsWith("+xml")
            || m.equals("application/javascript") || m.equals("application/x-javascript") || m.equals("application/ecmascript");
    }

    /**
     * 2026-12-14 [B58] 오프라인·받기 실패 때 앱 파일의 저장 사본(net-cache) 대신 APK 내장본을 먼저 쓸지.
     * 버전을 달라는데(?v=) 사본 버전이 다르거나, 사본이 APK 설치·업데이트 시각보다 먼저 저장됐으면 true.
     */
    static boolean preferBundledCopy(String wantVer, String savedVer, long savedAt, long apkInstalledAt) {
        String w = wantVer == null ? "" : wantVer;
        if (!w.isEmpty() && !w.equals(savedVer == null ? "" : savedVer)) return true;
        return apkInstalledAt > 0 && savedAt > 0 && savedAt < apkInstalledAt;
    }

    /** ?v= 값(배포 버전 토큰). 없으면 "" */
    static String versionOf(Uri u) {
        try {
            String v = u == null ? null : u.getQueryParameter("v");
            return v == null ? "" : v.trim();
        } catch (Exception e) {
            return "";
        }
    }

    static String guessMime(String path) {
        String p = path == null ? "" : path.toLowerCase(Locale.ROOT);
        if (p.endsWith("/") || p.endsWith(".html")) return "text/html";
        if (p.endsWith(".js") || p.endsWith(".mjs")) return "application/javascript";
        if (p.endsWith(".css")) return "text/css";
        if (p.endsWith(".json")) return "application/json";
        if (p.endsWith(".png")) return "image/png";
        if (p.endsWith(".jpg") || p.endsWith(".jpeg")) return "image/jpeg";
        if (p.endsWith(".svg")) return "image/svg+xml";
        if (p.endsWith(".webp")) return "image/webp";
        if (p.endsWith(".woff2")) return "font/woff2";
        if (p.endsWith(".woff")) return "font/woff";
        if (p.endsWith(".ttf")) return "font/ttf";
        if (p.endsWith(".wasm")) return "application/wasm";
        if (p.endsWith(".pdf")) return "application/pdf";
        if (p.endsWith(".xlsx")) return "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
        if (p.endsWith(".xls")) return "application/vnd.ms-excel";
        if (p.endsWith(".gif")) return "image/gif";
        if (p.endsWith(".ico")) return "image/x-icon";
        if (p.endsWith(".txt")) return "text/plain";
        if (p.endsWith(".xml")) return "application/xml";
        if (p.endsWith(".hwpx") || p.endsWith(".zip")) return "application/octet-stream";
        return "application/octet-stream";
    }

    /** mime, etag, last-modified, ?v= of the saved copy (2026-12-13: 4th line; older metas have 3 → "") */
    private static String[] readMeta(File meta) {
        String[] out = new String[] { "", "", "", "" };
        try {
            if (!meta.exists()) return out;
            String[] parts = new String(readAll(new FileInputStream(meta)), "UTF-8").split("\n", -1);
            for (int i = 0; i < 4 && i < parts.length; i++) out[i] = parts[i].trim();
        } catch (Exception ignored) { }
        return out;
    }

    /**
     * 2026-12-03 보안 진단 D-4: 예전엔 고정 이름(.tmp)에 써서 같은 파일을 동시에 받으면 서로 덮어 사본이 깨졌고,
     * 이름 바꾸기 실패도 보지 않았다. 요청마다 다른 임시 이름에 다 쓴 뒤 바꾼다(실패하면 임시 파일을 지우고 예전 사본 유지).
     */
    static void save(File body, File meta, byte[] data, String mime, String etag, String lastMod) {
        save(body, meta, data, mime, etag, lastMod, "");
    }

    static void save(File body, File meta, byte[] data, String mime, String etag, String lastMod, String ver) {
        if (!writeAtomically(body, data)) return; // body not replaced → keep the old meta that describes it
        writeMeta(meta, mime, etag, lastMod, ver);
    }

    static void writeMeta(File meta, String mime, String etag, String lastMod, String ver) {
        try {
            writeAtomically(meta, ((mime == null ? "" : mime) + "\n" + (etag == null ? "" : etag) + "\n"
                + (lastMod == null ? "" : lastMod) + "\n" + (ver == null ? "" : ver)).getBytes("UTF-8"));
        } catch (Exception ignored) { }
    }

    static boolean writeAtomically(File target, byte[] data) {
        File tmp = new File(target.getPath() + "." + java.util.UUID.randomUUID() + ".tmp");
        try {
            try (FileOutputStream o = new FileOutputStream(tmp)) { o.write(data); }
            if (tmp.renameTo(target)) return true;
            // 일부 기기는 있는 파일 위로 이름 바꾸기가 안 된다 — 지우고 한 번 더
            //noinspection ResultOfMethodCallIgnored
            target.delete();
            return tmp.renameTo(target);
        } catch (Exception e) {
            return false;
        } finally {
            if (tmp.exists()) //noinspection ResultOfMethodCallIgnored
                tmp.delete();
        }
    }

    private static byte[] readAll(InputStream in) throws java.io.IOException {
        return readAll(in, Integer.MAX_VALUE);
    }

    /** 최대 max 바이트까지. 넘으면 null(그 응답은 저장·가로채기 안 함). */
    static byte[] readAll(InputStream in, int max) throws java.io.IOException {
        try (InputStream i = in; ByteArrayOutputStream bo = new ByteArrayOutputStream()) {
            byte[] buf = new byte[16384];
            int n;
            long total = 0;
            while ((n = i.read(buf)) >= 0) {
                total += n;
                if (total > max) return null;
                bo.write(buf, 0, n);
            }
            return bo.toByteArray();
        }
    }

    private boolean hasInternet() {
        try {
            ConnectivityManager cm = (ConnectivityManager) ctx.getSystemService(Context.CONNECTIVITY_SERVICE);
            if (cm == null) return true;
            Network n = cm.getActiveNetwork();
            if (n == null) return false;
            NetworkCapabilities nc = cm.getNetworkCapabilities(n);
            if (nc == null) return false;
            return nc.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
                && nc.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED);
        } catch (Exception e) {
            return true;
        }
    }
}