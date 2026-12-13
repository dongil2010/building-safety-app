package kr.buildingsafety.inspection;

import android.Manifest;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.media.MediaScannerConnection;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Base64;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.io.File;
import java.io.FileOutputStream;
import java.io.OutputStream;

/**
 * 2026-10-16 사진을 휴대폰 갤러리(사진/스마트안전점검)에 저장한다.
 * Android 10+ : MediaStore(권한 필요 없음). Android 9 이하 : 저장소 쓰기 권한을 물은 뒤 파일 + 미디어 스캔.
 * JS: Capacitor.Plugins.BsaGallery.saveImage({ data: 'data:image/jpeg;base64,...', fileName: 'x.jpg' })
 */
@CapacitorPlugin(
    name = "BsaGallery",
    permissions = { @Permission(strings = { Manifest.permission.WRITE_EXTERNAL_STORAGE }, alias = "storage") }
)
public class GallerySaverPlugin extends Plugin {
    private static final String ALBUM = "스마트안전점검";

    @PluginMethod
    public void saveImage(PluginCall call) {
        if (call.getString("data") == null) { call.reject("저장할 사진 데이터가 없습니다."); return; }
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q && getPermissionState("storage") != PermissionState.GRANTED) {
            requestPermissionForAlias("storage", call, "storagePermCallback");
            return;
        }
        doSave(call);
    }

    @PermissionCallback
    private void storagePermCallback(PluginCall call) {
        if (getPermissionState("storage") == PermissionState.GRANTED) doSave(call);
        else call.reject("저장소 권한이 거부되었습니다. 설정에서 저장 권한을 허용해 주세요.");
    }

    private void doSave(PluginCall call) {
        try {
            String data = call.getString("data");
            String name = call.getString("fileName", "bsa_" + System.currentTimeMillis() + ".jpg");
            name = name.replaceAll("[\\\\/:*?\"<>|]", "_");
            // 2026-12-13 [B25] PNG·WebP·JPEG를 구분하고, 파일 이름 확장자도 실제 형식에 맞춘다
            String mime = mimeOf(data);
            name = withExtension(name, mime);
            int comma = data.indexOf(',');
            byte[] bytes = Base64.decode(comma >= 0 ? data.substring(comma + 1) : data, Base64.DEFAULT);
            String uriStr;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                ContentResolver resolver = getContext().getContentResolver();
                ContentValues v = new ContentValues();
                v.put(MediaStore.Images.Media.DISPLAY_NAME, name);
                v.put(MediaStore.Images.Media.MIME_TYPE, mime);
                v.put(MediaStore.Images.Media.RELATIVE_PATH, Environment.DIRECTORY_PICTURES + "/" + ALBUM);
                v.put(MediaStore.Images.Media.IS_PENDING, 1);
                Uri uri = resolver.insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, v);
                if (uri == null) throw new Exception("MediaStore insert failed");
                try {
                    try (OutputStream os = resolver.openOutputStream(uri)) {
                        if (os == null) throw new Exception("open failed");
                        os.write(bytes);
                    }
                    v.clear();
                    v.put(MediaStore.Images.Media.IS_PENDING, 0);
                    resolver.update(uri, v, null, null);
                } catch (Exception writeErr) {
                    // 2026-12-13 [B25] 쓰다 실패(저장 공간 부족 등)하면 IS_PENDING=1 빈 기록이 갤러리 DB에 남지 않게 지운다
                    try { resolver.delete(uri, null, null); } catch (Exception ignored) { }
                    throw writeErr;
                }
                uriStr = uri.toString();
            } else {
                File dir = new File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_PICTURES), ALBUM);
                if (!dir.exists() && !dir.mkdirs()) throw new Exception("mkdir failed");
                File f = new File(dir, name);
                try (FileOutputStream fos = new FileOutputStream(f)) {
                    fos.write(bytes);
                } catch (Exception writeErr) {
                    //noinspection ResultOfMethodCallIgnored
                    f.delete(); // 반쯤 쓴 파일을 남기지 않는다
                    throw writeErr;
                }
                MediaScannerConnection.scanFile(getContext(), new String[] { f.getAbsolutePath() }, new String[] { mime }, null);
                uriStr = Uri.fromFile(f).toString();
            }
            JSObject r = new JSObject();
            r.put("uri", uriStr);
            call.resolve(r);
        } catch (Exception e) {
            // 2026-12-13 [T13] 영문 예외 문구를 그대로 보이지 않는다(원인은 로그로)
            android.util.Log.w("BsaGallery", "save failed", e);
            call.reject(friendlyError(e));
        }
    }

    static String mimeOf(String data) {
        String head = data == null ? "" : data.substring(0, Math.min(data.length(), 40)).toLowerCase(java.util.Locale.ROOT);
        if (head.startsWith("data:image/png")) return "image/png";
        if (head.startsWith("data:image/webp")) return "image/webp";
        return "image/jpeg";
    }

    static String withExtension(String name, String mime) {
        String ext = "image/png".equals(mime) ? ".png" : ("image/webp".equals(mime) ? ".webp" : ".jpg");
        String base = name == null ? "" : name;
        int dot = base.lastIndexOf('.');
        String cur = dot >= 0 ? base.substring(dot).toLowerCase(java.util.Locale.ROOT) : "";
        boolean ok = ext.equals(cur) || (".jpg".equals(ext) && ".jpeg".equals(cur));
        if (ok) return base;
        if (dot > 0 && (cur.equals(".jpg") || cur.equals(".jpeg") || cur.equals(".png") || cur.equals(".webp"))) {
            base = base.substring(0, dot);
        }
        return (base.isEmpty() ? "bsa_" + System.currentTimeMillis() : base) + ext;
    }

    static String friendlyError(Exception e) {
        String m = e == null || e.getMessage() == null ? "" : e.getMessage().toLowerCase(java.util.Locale.ROOT);
        if (m.contains("enospc") || m.contains("no space")) return "휴대폰 저장 공간이 부족해 갤러리에 저장하지 못했습니다.";
        if (e instanceof SecurityException || m.contains("permission")) return "저장 권한이 없어 갤러리에 저장하지 못했습니다.";
        if (e instanceof IllegalArgumentException) return "사진 데이터가 올바르지 않아 갤러리에 저장하지 못했습니다.";
        return "갤러리에 저장하지 못했습니다. 잠시 뒤 다시 시도해 주세요.";
    }
}
