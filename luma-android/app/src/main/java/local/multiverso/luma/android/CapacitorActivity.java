package local.multiverso.luma.android;

import android.content.res.Configuration;
import android.os.Bundle;
import android.os.SystemClock;
import android.view.KeyEvent;
import android.view.ViewGroup;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebView;
import androidx.activity.OnBackPressedCallback;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.WebViewListener;

public final class CapacitorActivity extends BridgeActivity {
    private final LumaUpdates updates = new LumaUpdates(this);
    private final TvRemote remote = new TvRemote();
    private static long lastTvRendererLoss=-60_000;
    private boolean television;
    private TvFeedback tvFeedback;
    private boolean rendererLost;

    static boolean isTelevision(android.content.Context context) {
        var packageManager=context.getPackageManager();
        return (context.getResources().getConfiguration().uiMode & Configuration.UI_MODE_TYPE_MASK)
            == Configuration.UI_MODE_TYPE_TELEVISION
            || packageManager.hasSystemFeature("android.software.leanback")
            || packageManager.hasSystemFeature("android.software.leanback_only")
            || packageManager.hasSystemFeature("android.hardware.type.television");
    }

    @androidx.annotation.OptIn(markerClass=androidx.media3.common.util.UnstableApi.class)
    @Override public void onCreate(Bundle state) {
        television=isTelevision(this);
        var appContext=getApplicationContext();
        if(television)TvDiagnostics.install(appContext);
        java.util.concurrent.CompletableFuture.runAsync(()->{
            var services=Services.from(appContext);
            services.store.getReadableDatabase();
            TorrentPlayback.purgeOld(appContext);
        });
        registerPlugin(LumaAndroidPlugin.class);
        if(television)bridgeBuilder.addWebViewListener(new WebViewListener(){
            @Override public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail){
                rendererLost=true;
                new TvDiagnostics(appContext).rendererGone(detail.didCrash());
                android.util.Log.w("LumaTV","WebView renderer lost; crashed="+detail.didCrash()
                    +", priority="+detail.rendererPriorityAtExit());
                if(view.getParent() instanceof ViewGroup parent)parent.removeView(view);
                view.destroy();
                if(!isFinishing()&&!isDestroyed()){
                    long now=SystemClock.elapsedRealtime();
                    boolean retry=now-lastTvRendererLoss>=60_000;
                    lastTvRendererLoss=now;
                    if(retry)getWindow().getDecorView().post(CapacitorActivity.this::recreate);
                    else showRendererRecovery();
                }
                return true;
            }
        });
        super.onCreate(state);
        if(television){
            tvFeedback=new TvFeedback(this);
            if(getBridge()!=null)getBridge().getWebView().requestFocus();
        }
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override public void handleOnBackPressed() {
                if(rendererLost||getBridge()==null){finish();return;}
                getBridge().getWebView().evaluateJavascript("window.lumaAndroidBack?.()",value->{
                    if(television&&"\"exit\"".equals(value))finish();
                });
            }
        });
    }

    private void showRendererRecovery(){
        android.widget.Button retry=new android.widget.Button(this);
        retry.setText("Volver a abrir Luma");
        retry.setOnClickListener(view->recreate());
        android.widget.Button report=new android.widget.Button(this);
        report.setText("Ver diagnóstico");
        report.setOnClickListener(view->new android.app.AlertDialog.Builder(this)
            .setTitle("Diagnóstico de Luma TV").setMessage(new TvDiagnostics(this).report())
            .setPositiveButton("Cerrar",null).show());
        android.widget.FrameLayout screen=new android.widget.FrameLayout(this);
        screen.setBackgroundColor(android.graphics.Color.BLACK);
        android.widget.LinearLayout actions=new android.widget.LinearLayout(this);
        actions.setOrientation(android.widget.LinearLayout.VERTICAL);
        actions.addView(retry);
        actions.addView(report);
        screen.addView(actions,new android.widget.FrameLayout.LayoutParams(-2,-2,android.view.Gravity.CENTER));
        setContentView(screen);
        retry.requestFocus();
    }

    @Override public boolean dispatchKeyEvent(KeyEvent event) {
        if(!television||rendererLost||getBridge()==null)return super.dispatchKeyEvent(event);
        return remote.dispatch(getBridge().getWebView(),event)||super.dispatchKeyEvent(event);
    }

    @Override public void onResume() {
        super.onResume();
        var appContext=getApplicationContext();
        if(!television)java.util.concurrent.CompletableFuture.runAsync(()->Services.from(appContext).syncIfDue());
        updates.resume();
    }

    void requestUpdateCheck() {
        updates.requestCheck();
    }

    void playTvFeedback(boolean confirm) {
        if(tvFeedback!=null&&hasWindowFocus())tvFeedback.play(confirm);
    }

    @Override public void onPause() {
        updates.pause();
        super.onPause();
    }

    @Override public void onDestroy() {
        updates.close();
        if(tvFeedback!=null){tvFeedback.release();tvFeedback=null;}
        super.onDestroy();
    }
}

