package local.multiverso.luma.android;

import android.os.Bundle;
import androidx.activity.OnBackPressedCallback;
import com.getcapacitor.BridgeActivity;

public final class CapacitorActivity extends BridgeActivity {
    private final LumaUpdates updates = new LumaUpdates(this);

    @Override public void onCreate(Bundle state) {
        registerPlugin(LumaAndroidPlugin.class);
        super.onCreate(state);
        Services.from(this).artwork.execute(()->TorrentPlayback.purgeOld(getApplicationContext()));
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override public void handleOnBackPressed() {
                getBridge().getWebView().evaluateJavascript("window.lumaAndroidBack?.()", null);
            }
        });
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

