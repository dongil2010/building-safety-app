package kr.buildingsafety.inspection;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.os.Build;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * 2026-11-24 충전 중 백그라운드 올리기(UploadKeepAliveService)의 웹 쪽 창구.
 * JS: Capacitor.Plugins.BsaBackgroundUpload.setPending({ count }) → { running, charging }
 */
@CapacitorPlugin(name = "BsaBackgroundUpload")
public class BackgroundUploadPlugin extends Plugin {
    private int lastCount;
    private BroadcastReceiver powerReceiver;

    /** 2026-12-15 [I43] 충전기를 빼서 서비스가 내려간 뒤 다시 꽂으면 바로 다시 띄운다(앱이 뒤에 있어 막히면 돌아올 때) */
    @Override
    public void load() {
        powerReceiver = new BroadcastReceiver() {
            @Override
            public void onReceive(Context ctx, Intent i) {
                if (lastCount > 0) UploadKeepAliveService.update(getContext(), lastCount);
            }
        };
        IntentFilter f = new IntentFilter(Intent.ACTION_POWER_CONNECTED);
        try {
            if (Build.VERSION.SDK_INT >= 33) getContext().registerReceiver(powerReceiver, f, Context.RECEIVER_NOT_EXPORTED);
            else getContext().registerReceiver(powerReceiver, f);
        } catch (Throwable ignored) { powerReceiver = null; }
    }

    @Override
    protected void handleOnDestroy() {
        if (powerReceiver != null) {
            try { getContext().unregisterReceiver(powerReceiver); } catch (Throwable ignored) { }
            powerReceiver = null;
        }
        super.handleOnDestroy();
    }

    @PluginMethod
    public void setPending(PluginCall call) {
        int count = call.getInt("count", 0);
        lastCount = count;
        boolean running = UploadKeepAliveService.update(getContext(), count);
        JSObject r = new JSObject();
        r.put("running", running);
        r.put("charging", UploadKeepAliveService.isCharging(getContext()));
        call.resolve(r);
    }

    /** 앱이 뒤로 가는 순간(아직 전경으로 쳐 주는 동안) 한 번 더 — 그때 충전기를 꽂아 둔 경우 */
    @Override
    protected void handleOnPause() {
        super.handleOnPause();
        if (lastCount > 0) UploadKeepAliveService.update(getContext(), lastCount);
    }

    /** 앱으로 돌아올 때 — 뒤에서 충전기를 꽂아 못 띄웠던 경우 */
    @Override
    protected void handleOnResume() {
        super.handleOnResume();
        if (lastCount > 0) UploadKeepAliveService.update(getContext(), lastCount);
    }
}
