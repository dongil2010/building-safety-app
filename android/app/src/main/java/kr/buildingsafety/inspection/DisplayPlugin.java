package kr.buildingsafety.inspection;

import android.content.Context;
import android.content.SharedPreferences;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * 2026-12-13 [U16] 화면 글자 크기: 기본(85%) / 크게(100%) / 아주 크게(115%).
 * 레이아웃을 맞추려고 WebView 글자 배율을 85%로 고정해 왔는데, 햇빛 아래·시력이 약한 점검자에겐 작았다.
 * 고른 값은 기기에 기억하고(SharedPreferences) MainActivity 가 시작·복귀 때마다 다시 건다.
 * JS: Capacitor.Plugins.BsaDisplay.setTextZoom({ zoom: 100 }) / getTextZoom() → { zoom }
 */
@CapacitorPlugin(name = "BsaDisplay")
public class DisplayPlugin extends Plugin {
    static final String PREFS = "bsa_display";
    static final String KEY_ZOOM = "textZoom";
    static final int DEFAULT_ZOOM = 85;

    /** 허용 값만(85·100·115). 그 밖은 기본 */
    static int normalize(int zoom) {
        return (zoom == 100 || zoom == 115) ? zoom : DEFAULT_ZOOM;
    }

    static int storedZoom(Context c) {
        try {
            SharedPreferences p = c.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
            return normalize(p.getInt(KEY_ZOOM, DEFAULT_ZOOM));
        } catch (Throwable e) {
            return DEFAULT_ZOOM;
        }
    }

    @PluginMethod
    public void getTextZoom(PluginCall call) {
        JSObject r = new JSObject();
        r.put("zoom", storedZoom(getContext()));
        call.resolve(r);
    }

    @PluginMethod
    public void setTextZoom(PluginCall call) {
        final int zoom = normalize(call.getInt("zoom", DEFAULT_ZOOM));
        getContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putInt(KEY_ZOOM, zoom).apply();
        getActivity().runOnUiThread(() -> {
            try {
                if (getBridge() != null && getBridge().getWebView() != null) {
                    getBridge().getWebView().getSettings().setTextZoom(zoom);
                }
            } catch (Throwable ignored) { }
        });
        JSObject r = new JSObject();
        r.put("zoom", zoom);
        call.resolve(r);
    }
}
