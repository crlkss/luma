package local.multiverso.luma.android;

import android.content.res.Configuration;
import android.os.Bundle;
import android.view.KeyEvent;
import androidx.activity.OnBackPressedCallback;
import com.getcapacitor.BridgeActivity;

public final class CapacitorActivity extends BridgeActivity {
    private final LumaUpdates updates = new LumaUpdates(this);
    private boolean television;

    static boolean isTelevision(android.content.Context context) {
        var packageManager=context.getPackageManager();
        return (context.getResources().getConfiguration().uiMode & Configuration.UI_MODE_TYPE_MASK)
            == Configuration.UI_MODE_TYPE_TELEVISION
            || packageManager.hasSystemFeature("android.software.leanback")
            || packageManager.hasSystemFeature("android.software.leanback_only")
            || packageManager.hasSystemFeature("android.hardware.type.television");
    }

    @Override public void onCreate(Bundle state) {
        television=isTelevision(this);
        var appContext=getApplicationContext();
        java.util.concurrent.CompletableFuture.runAsync(()->{
            var services=Services.from(appContext);
            services.store.getReadableDatabase();
            TorrentPlayback.purgeOld(appContext);
        });
        registerPlugin(LumaAndroidPlugin.class);
        super.onCreate(state);
        if(television)getBridge().getWebView().requestFocus();
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override public void handleOnBackPressed() {
                getBridge().getWebView().evaluateJavascript("window.lumaAndroidBack?.()",value->{
                    if(television&&"\"exit\"".equals(value))finish();
                });
            }
        });
    }

    @Override public boolean dispatchKeyEvent(KeyEvent event) {
        if(!television||getBridge()==null)return super.dispatchKeyEvent(event);
        return TvRemote.dispatch(getBridge().getWebView(),event)||super.dispatchKeyEvent(event);
    }

    @Override public void onResume() {
        super.onResume();
        var appContext=getApplicationContext();
        java.util.concurrent.CompletableFuture.runAsync(()->Services.from(appContext).syncIfDue());
        updates.resume();
    }

    @Override public void onPause() {
        updates.pause();
        super.onPause();
    }

    @Override public void onDestroy() {
        updates.close();
        super.onDestroy();
    }
}

