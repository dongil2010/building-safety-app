package kr.buildingsafety.inspection;

import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.content.pm.SigningInfo;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;

import androidx.core.content.FileProvider;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * 앱 내부에서 APK를 내려받아 설치 화면을 연다 (사이드로드/사내 배포용).
 */
@CapacitorPlugin(name = "AppUpdate")
public class AppUpdatePlugin extends Plugin {

    @PluginMethod
    public void getVersion(PluginCall call) {
        try {
            Activity activity = getActivity();
            PackageManager pm = activity.getPackageManager();
            PackageInfo info = pm.getPackageInfo(activity.getPackageName(), 0);
            JSObject ret = new JSObject();
            ret.put("versionName", info.versionName != null ? info.versionName : "1.0");
            long code;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                code = info.getLongVersionCode();
            } else {
                code = info.versionCode;
            }
            ret.put("versionCode", code);
            ret.put("packageName", activity.getPackageName());
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("앱 버전 정보를 읽지 못했습니다.", e);
        }
    }

    @PluginMethod
    public void canRequestPackageInstalls(PluginCall call) {
        JSObject ret = new JSObject();
        boolean allowed = true;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            allowed = getContext().getPackageManager().canRequestPackageInstalls();
        }
        ret.put("allowed", allowed);
        call.resolve(ret);
    }

    @PluginMethod
    public void openUnknownSourcesSettings(PluginCall call) {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                Intent intent = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES);
                intent.setData(Uri.parse("package:" + getContext().getPackageName()));
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                getContext().startActivity(intent);
            } else {
                Intent intent = new Intent(Settings.ACTION_SECURITY_SETTINGS);
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                getContext().startActivity(intent);
            }
            call.resolve();
        } catch (Exception e) {
            call.reject("설정 화면을 열 수 없습니다. 휴대폰 설정에서 직접 「알 수 없는 앱 설치」를 허용해 주세요.", e);
        }
    }

    /** 한 번에 하나만 받는다(버튼을 여러 번 눌러도 파일이 섞이지 않게) */
    private final AtomicBoolean downloading = new AtomicBoolean(false);

    /**
     * 2026-12-03 보안 진단 A-2: 받기 전·설치 전 검사.
     * ① 주소: https · 이 앱 Storage 버킷 · releases/ 아래 .apk 만(UpdateSafety.checkApkUrl), 리다이렉트 안 따라감
     * ② 크기 상한, 받은 파일 SHA-256 이 매니페스트(sha256)와 같아야 함(매니페스트에 있을 때)
     * ③ 받은 APK 의 패키지 이름이 이 앱과 같고, 버전이 설치본보다 높아야 함
     * ④ 서명 인증서: 받은 APK 의 서명(키 교체 이력 포함)에 설치된 앱 인증서가 있어야 함(정보가 있을 때)
     */
    @PluginMethod
    public void downloadAndInstall(PluginCall call) {
        String apkUrl = call.getString("url");
        String urlProblem = UpdateSafety.checkApkUrl(apkUrl);
        if (urlProblem != null) {
            call.reject("업데이트 주소를 믿을 수 없어 받지 않습니다: " + urlProblem, "UNTRUSTED_URL");
            return;
        }
        String rawSha = call.getString("sha256");
        String wantSha = UpdateSafety.normalizeSha256(rawSha);
        if (rawSha != null && !rawSha.trim().isEmpty() && wantSha == null) {
            call.reject("업데이트 파일 검증값(SHA-256) 형식이 올바르지 않습니다.", "BAD_SHA256");
            return;
        }
        // 2026-12-13 [I13] 검증값이 없으면 받지 않는다 — 예전엔 없으면 검사를 건너뛰어, 매니페스트에서 값이 빠지면
        // (형식 오류로 버려진 경우 포함) 무결성 확인 없이 설치됐다. 배포 스크립트(upload-mobile-release.js)는 늘 넣는다.
        if (wantSha == null) {
            call.reject("업데이트 정보에 파일 검증값(SHA-256)이 없어 받지 않습니다. 관리자에게 알려 주세요.", "MISSING_SHA256");
            return;
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            if (!getContext().getPackageManager().canRequestPackageInstalls()) {
                call.reject("알 수 없는 앱 설치 권한이 필요합니다 (NEED_INSTALL_PERMISSION)");
                return;
            }
        }
        if (!downloading.compareAndSet(false, true)) {
            call.reject("이미 업데이트를 받는 중입니다", "BUSY");
            return;
        }

        final String urlFinal = apkUrl.trim();
        new Thread(() -> {
            HttpURLConnection conn = null;
            File dir = new File(getContext().getCacheDir(), "updates");
            File tmp = null;
            try {
                if (!dir.exists()) //noinspection ResultOfMethodCallIgnored
                    dir.mkdirs();
                URL url = new URL(urlFinal);
                conn = (HttpURLConnection) url.openConnection();
                conn.setConnectTimeout(30000);
                conn.setReadTimeout(120000);
                conn.setInstanceFollowRedirects(false);
                conn.connect();
                int code = conn.getResponseCode();
                if (code < 200 || code >= 300) {
                    call.reject("업데이트 파일을 받지 못했습니다(서버 응답 " + code + "). 잠시 뒤 다시 시도해 주세요.");
                    return;
                }
                long declared = Build.VERSION.SDK_INT >= Build.VERSION_CODES.N ? conn.getContentLengthLong() : conn.getContentLength();
                if (declared > UpdateSafety.MAX_APK_BYTES) {
                    call.reject("APK가 너무 큽니다.", "TOO_LARGE");
                    return;
                }

                tmp = new File(dir, "bsa-update-" + UUID.randomUUID() + ".part");
                MessageDigest md = MessageDigest.getInstance("SHA-256");
                long total = 0;
                try (InputStream in = conn.getInputStream();
                     FileOutputStream out = new FileOutputStream(tmp)) {
                    byte[] buf = new byte[64 * 1024];
                    int n;
                    while ((n = in.read(buf)) >= 0) {
                        total += n;
                        if (total > UpdateSafety.MAX_APK_BYTES) throw new ApkTooLargeException();
                        md.update(buf, 0, n);
                        out.write(buf, 0, n);
                    }
                    out.flush();
                }
                final String gotSha = UpdateSafety.hex(md.digest());
                if (wantSha != null && !UpdateSafety.sameHex(wantSha, gotSha)) {
                    call.reject("받은 APK가 업데이트 정보와 다릅니다(SHA-256 불일치) — 설치하지 않습니다.", "SHA256_MISMATCH");
                    return;
                }
                String apkProblem = checkArchive(tmp);
                if (apkProblem != null) {
                    call.reject("받은 APK를 설치하지 않습니다: " + apkProblem, "UNTRUSTED_APK");
                    return;
                }
                final File outFile = new File(dir, "bsa-update.apk");
                if (outFile.exists()) //noinspection ResultOfMethodCallIgnored
                    outFile.delete();
                if (!tmp.renameTo(outFile)) throw new java.io.IOException("임시 파일 이름 바꾸기 실패");
                tmp = null;

                Activity activity = getActivity();
                if (activity == null || activity.isFinishing()) {
                    call.reject("앱 화면이 닫혀 설치 화면을 열지 못했습니다");
                    return;
                }
                activity.runOnUiThread(() -> {
                    try {
                        installApkFile(outFile);
                        JSObject ret = new JSObject();
                        ret.put("ok", true);
                        ret.put("path", outFile.getAbsolutePath());
                        ret.put("sha256", gotSha);
                        call.resolve(ret);
                    } catch (Exception e) {
                        call.reject("설치 화면을 열지 못했습니다. 앱을 다시 연 뒤 업데이트를 눌러 주세요.", e);
                    }
                });
            } catch (Exception e) {
                call.reject(downloadErrorMessage(e), e);
            } finally {
                if (conn != null) conn.disconnect();
                if (tmp != null) //noinspection ResultOfMethodCallIgnored
                    tmp.delete();
                downloading.set(false);
            }
        }).start();
    }

    /** 받는 중 크기 상한을 넘었다는 표시 */
    static final class ApkTooLargeException extends java.io.IOException {
        ApkTooLargeException() { super("APK too large"); }
    }

    /**
     * 2026-12-13 [T13] 받기 실패를 사람 말로 — 예전엔 "다운로드 실패: Unable to resolve host …"처럼 영문 예외를 그대로 보였다.
     * 원래 예외는 call.reject(…, e)로 같이 넘겨 로그에는 남는다.
     */
    static String downloadErrorMessage(Exception e) {
        if (e instanceof ApkTooLargeException) return "APK가 너무 큽니다.";
        if (e instanceof java.net.UnknownHostException || e instanceof java.net.ConnectException
                || e instanceof java.net.NoRouteToHostException) {
            return "인터넷에 연결되지 않아 업데이트 파일을 받지 못했습니다. 와이파이나 데이터 연결을 확인한 뒤 다시 시도해 주세요.";
        }
        if (e instanceof java.net.SocketTimeoutException) {
            return "인터넷 신호가 약해 업데이트 파일 받기가 멈췄습니다. 신호가 좋은 곳에서 다시 시도해 주세요.";
        }
        if (e instanceof javax.net.ssl.SSLException) {
            return "보안 연결을 만들지 못해 업데이트 파일을 받지 못했습니다. 휴대폰 날짜·시간이 맞는지 확인해 주세요.";
        }
        String m = e == null || e.getMessage() == null ? "" : e.getMessage().toLowerCase(java.util.Locale.ROOT);
        if (m.contains("enospc") || m.contains("no space")) {
            return "휴대폰 저장 공간이 부족해 업데이트 파일을 받지 못했습니다. 공간을 비운 뒤 다시 시도해 주세요.";
        }
        return "업데이트 파일을 받지 못했습니다. 잠시 뒤 다시 시도해 주세요.";
    }

    /** 받은 APK 검사. 문제 없으면 null. */
    private String checkArchive(File apk) {
        PackageManager pm = getContext().getPackageManager();
        String myPkg = getContext().getPackageName();
        @SuppressWarnings("deprecation")
        int flags = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P
                ? PackageManager.GET_SIGNING_CERTIFICATES
                : PackageManager.GET_SIGNATURES;
        PackageInfo archive = pm.getPackageArchiveInfo(apk.getAbsolutePath(), flags);
        if (archive == null) return "APK를 읽을 수 없습니다(파일 손상)";
        if (!myPkg.equals(archive.packageName)) return "다른 앱의 설치 파일입니다(" + archive.packageName + ")";
        try {
            PackageInfo installed = pm.getPackageInfo(myPkg, flags);
            if (versionCodeOf(archive) <= versionCodeOf(installed)) return "설치된 버전보다 새 버전이 아닙니다";
            Boolean trusted = UpdateSafety.signerTrusted(signerHashes(installed, false), signerHashes(archive, true));
            if (Boolean.FALSE.equals(trusted)) return "서명 인증서가 이 앱과 다릅니다";
        } catch (Exception e) {
            return "설치된 앱 정보를 읽지 못했습니다";
        }
        return null;
    }

    @SuppressWarnings("deprecation")
    private static long versionCodeOf(PackageInfo info) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) return info.getLongVersionCode();
        return info.versionCode;
    }

    /** 서명 인증서 SHA-256 목록. withHistory: 받은 APK 는 키 교체 이력(옛 디버그 키 → 정식 키)까지 넣는다. 못 얻으면 빈 목록. */
    @SuppressWarnings("deprecation")
    private static List<String> signerHashes(PackageInfo info, boolean withHistory) {
        List<String> out = new ArrayList<>();
        try {
            Signature[] sigs = null;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P && info.signingInfo != null) {
                SigningInfo si = info.signingInfo;
                if (si.hasMultipleSigners()) sigs = si.getApkContentsSigners();
                else sigs = withHistory ? si.getSigningCertificateHistory() : si.getApkContentsSigners();
            } else if (info.signatures != null) {
                sigs = info.signatures;
            }
            if (sigs == null) return out;
            for (Signature s : sigs) out.add(UpdateSafety.sha256Hex(s.toByteArray()));
        } catch (Exception ignored) {
            out.clear();
        }
        return out;
    }

    private void installApkFile(File apkFile) {
        Uri uri = FileProvider.getUriForFile(
                getContext(),
                getContext().getPackageName() + ".fileprovider",
                apkFile
        );
        Intent intent = new Intent(Intent.ACTION_VIEW);
        intent.setDataAndType(uri, "application/vnd.android.package-archive");
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        getContext().startActivity(intent);
    }
}
