package local.multiverso.luma.android;

import android.app.Activity;
import android.app.Dialog;
import android.graphics.Color;
import android.net.Uri;
import android.view.Gravity;
import android.view.Window;
import android.view.WindowManager;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import androidx.webkit.WebViewAssetLoader;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;
import java.util.Set;
import org.json.JSONObject;

/** In-player host for the same chat UI rendered by the Luma shell. */
final class RoomChatDialog {
    private static final String ORIGIN="https://appassets.androidplatform.net";

    static Dialog show(Activity activity,String profile,String host,String leader,String key){
        if(!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER))return null;
        var dialog=new Dialog(activity);
        dialog.requestWindowFeature(Window.FEATURE_NO_TITLE);
        var web=new WebView(activity);
        web.setBackgroundColor(0xff131313);
        var settings=web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        var assets=new WebViewAssetLoader.AssetsPathHandler(activity);
        web.setWebViewClient(new WebViewClient(){
            @Override public boolean shouldOverrideUrlLoading(WebView view,WebResourceRequest request){return true;}
            @Override public WebResourceResponse shouldInterceptRequest(WebView view,WebResourceRequest request){
                Uri url=request.getUrl();
                if(!"https".equals(url.getScheme())||!"appassets.androidplatform.net".equals(url.getHost()))return null;
                String path=url.getPath();
                if("/luma-room.html".equals(path))return assets.handle("public/index.html");
                if(path!=null&&path.matches("/assets/[a-zA-Z0-9._-]+"))return assets.handle("public"+path);
                return null;
            }
        });
        var app=Services.from(activity);
        WebViewCompat.addWebMessageListener(web,"LumaRoom",Set.of(ORIGIN),(view,message,origin,main,reply)->{
            if(!main||!ORIGIN.equals(origin.toString())||!app.together.isUnlocked(profile))return;
            try{
                String value=message.getData();
                if(value==null||value.length()>1800)return;
                JSONObject input=new JSONObject(value);
                String action=input.optString("action");
                if(action.equals("ready")){
                    reply.postMessage(new JSONObject().put("profile",profile).put("sounds",activity.getIntent().getBooleanExtra("interfaceSounds",true)).put("room",new JSONObject()
                        .put("host",host).put("hostName",leader).put("playKey",key)).toString());
                    return;
                }
                if(!action.equals("state")&&!action.equals("send")&&!action.equals("react"))return;
                var payload=new JSONObject().put("host",host).put("playKey",key);
                if(action.equals("send")){
                    payload.put("text",input.optString("text"));
                    if(input.has("reply"))payload.put("reply",input.optString("reply"));
                }
                if(action.equals("react"))payload.put("message",input.optString("message")).put("emoji",input.optString("emoji"));
                app.io.execute(()->{
                    var response=new JSONObject();
                    try{
                        response.put("id",input.optInt("id"));
                        if(!app.together.isUnlocked(profile))throw new IllegalStateException("Abre el perfil con su PIN.");
                        response.put("result",app.together.action("party-room-"+action,payload));
                    }catch(Exception error){
                        try{response.put("error","No se pudo actualizar el chat.");}catch(Exception ignored){}
                    }
                    activity.runOnUiThread(()->{if(dialog.isShowing())reply.postMessage(response.toString());});
                });
            }catch(Exception ignored){}
        });
        dialog.setContentView(web);
        boolean television=activity.getIntent().getBooleanExtra("television",false);
        if(television){
            var remote=new TvRemote();
            dialog.setOnKeyListener((window,code,event)->remote.dispatch(web,event));
            web.requestFocus();
        }
        dialog.setOnDismissListener(ignored->{web.stopLoading();web.destroy();});
        dialog.show();
        Window window=dialog.getWindow();
        if(window!=null){
            window.setBackgroundDrawableResource(android.R.color.transparent);
            window.setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE);
            int width=activity.getResources().getDisplayMetrics().widthPixels;
            int height=activity.getResources().getDisplayMetrics().heightPixels;
            window.setLayout(Math.min(width-PlayerControls.dp(activity,20),PlayerControls.dp(activity,420)),
                Math.min(Math.round(height*.8f),PlayerControls.dp(activity,520)));
            window.setGravity(width>height?Gravity.RIGHT|Gravity.CENTER_VERTICAL:Gravity.CENTER);
        }
        web.loadUrl(ORIGIN+"/luma-room.html"+(television?"?tv=1":""));
        return dialog;
    }
}
