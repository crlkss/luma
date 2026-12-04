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
        return (context.getResources().getConfiguration().uiMode & Configuration.UI_MODE_TYPE_MASK)
            == Configuration.UI_MODE_TYPE_TELEVISION
            || context.getPackageManager().hasSystemFeature("android.software.leanback_only");
    }

    @Override public void onCreate(Bundle state) {
        television=isTelevision(this);
        registerPlugin(LumaAndroidPlugin.class);
        super.onCreate(state);
        if(television)getBridge().getWebView().requestFocus();
        Services.from(this).artwork.execute(()->TorrentPlayback.purgeOld(getApplicationContext()));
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
        Services.from(this).syncIfDue();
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

