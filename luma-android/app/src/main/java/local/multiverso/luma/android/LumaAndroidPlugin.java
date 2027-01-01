package local.multiverso.luma.android;

import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.*;
import com.getcapacitor.annotation.*;
import org.json.JSONArray;
import org.json.JSONObject;
import java.util.NoSuchElementException;

@CapacitorPlugin(name="LumaAndroid")
public final class LumaAndroidPlugin extends Plugin {
    @PluginMethod public void interfaceMode(PluginCall call) {
        call.resolve(new JSObject().put("television",CapacitorActivity.isTelevision(getContext())));
    }

    @PluginMethod public void checkForUpdates(PluginCall call) {
        if(!(getActivity() instanceof CapacitorActivity activity)){call.reject("Actualizador no disponible.");return;}
        activity.runOnUiThread(()->{
            activity.requestUpdateCheck();
            call.resolve();
        });
    }

    @PluginMethod public void tvDiagnostic(PluginCall call) {
        if(!CapacitorActivity.isTelevision(getContext())){call.reject("Disponible en TV.");return;}
        var report=new TvDiagnostics(getContext());
        String action=call.getString("action","");
        String value=call.getString("value","");
        if(action.equals("stage"))report.stage(value);
        if(action.equals("error"))report.webError(value,call.getString("frame",""));
        if(action.equals("show")){
            getActivity().runOnUiThread(()->{
                if(!getActivity().isFinishing())new android.app.AlertDialog.Builder(getActivity())
                    .setTitle("Diagnóstico de Luma TV").setMessage(report.report())
                    .setNegativeButton("Cerrar",null)
                    .setPositiveButton("Copiar",(dialog,which)->{
                        var clipboard=(ClipboardManager)getContext().getSystemService(Context.CLIPBOARD_SERVICE);
                        if(clipboard!=null)clipboard.setPrimaryClip(ClipData.newPlainText("Luma TV",report.report()));
                    }).show();
                call.resolve();
            });
            return;
        }
        call.resolve();
    }

    @PluginMethod public void remoteFeedback(PluginCall call) {
        if(!(getActivity() instanceof CapacitorActivity activity)){call.resolve();return;}
        activity.runOnUiThread(()->{
            activity.playTvFeedback(Boolean.TRUE.equals(call.getBoolean("confirm")));
            call.resolve();
        });
    }

    @PluginMethod public void tapFeedback(PluginCall call) {
        getActivity().runOnUiThread(()->{
            getActivity().getWindow().getDecorView().performHapticFeedback(android.view.HapticFeedbackConstants.CLOCK_TICK);
            call.resolve();
        });
    }

    @PluginMethod public void readClipboard(PluginCall call) {
        try {
            ClipboardManager clipboard=(ClipboardManager)getContext().getSystemService(Context.CLIPBOARD_SERVICE);
            ClipData data=clipboard==null?null:clipboard.getPrimaryClip();
            CharSequence text=data==null||data.getItemCount()==0?"":data.getItemAt(0).coerceToText(getContext());
            call.resolve(new JSObject().put("text",text==null?"":text.toString()));
        } catch (Exception error) {
            call.reject("No se pudo pegar el texto del portapapeles.");
        }
    }

    @PluginMethod public void writeClipboard(PluginCall call) {
        String text=call.getString("text","");
        if(text.length()>20_000){call.reject("El texto es demasiado largo para copiarlo.");return;}
        try {
            ClipboardManager clipboard=(ClipboardManager)getContext().getSystemService(Context.CLIPBOARD_SERVICE);
            if(clipboard==null){call.reject("El portapapeles no está disponible.");return;}
            clipboard.setPrimaryClip(ClipData.newPlainText("Luma",text));
            call.resolve();
        } catch (Exception error) {
            call.reject("No se pudo copiar el texto.");
        }
    }
    private MobileApi api;

    private synchronized MobileApi api() throws Exception {
        if(api==null)api=new MobileApi(getContext().getApplicationContext());
        return api;
    }

    @PluginMethod public void request(PluginCall call) {
        Services app=Services.from(getContext());
        String method=call.getString("method","GET"), raw=call.getString("body","");
        if(raw.length()>1_000_000){reply(call,413,"application/json","{\"error\":\"La solicitud excede el tamaño permitido.\"}");return;}
        app.io.execute(()->{
            try {
                String path=call.getString("path","");
                Uri uri=Uri.parse(path);
                if(!java.util.Set.of("GET","POST","DELETE").contains(method)||path.length()>8192||uri.isAbsolute()||uri.getAuthority()!=null||uri.getFragment()!=null||uri.getPath()==null||!uri.getPath().startsWith("/api/")||uri.getPathSegments().stream().anyMatch(part->part.equals("..")||part.equals(".")))
                    throw new IllegalArgumentException("Solicitud local inválida.");
                JSONObject body=raw.isBlank()?new JSONObject():new JSONObject(raw);
                if(method.equals("POST")&&"/api/resolve".equals(uri.getPath())&&
                    ("movie".equals(body.optString("type"))||"tv".equals(body.optString("type"))&&
                    body.optInt("episode")>0&&body.optInt("season",-1)>=0)){
                    api().startPlayback(body,rows->reply(call,200,"application/x-ndjson",
                        new JSONObject().put("done",true).put("sources",rows).put("errors",new JSONArray())+"\n"));
                    return;
                }
                Object result=api().handle(method,uri,body);
                boolean resolve="/api/resolve".equals(uri.getPath());
                reply(call,200,resolve?"application/x-ndjson":"application/json",result.toString()+(resolve?"\n":""));
            } catch (Exception error) {
                String message=(error instanceof IllegalArgumentException||error instanceof NoSuchElementException||
                    ("/api/family".equals(Uri.parse(call.getString("path","")).getPath()) && error instanceof java.io.IOException))
                    ? error.getMessage() : "No se pudo completar esta operación. Intenta de nuevo.";
                try {reply(call,error instanceof NoSuchElementException?404:400,"application/json",
                    new JSONObject().put("error",message).toString());}
                catch (Exception serialization) {call.reject("No se pudo completar esta operación.");}
            }
        });
    }

    private static void reply(PluginCall call,int status,String type,String body) {
        JSObject result=new JSObject();
        result.put("status",status);result.put("type",type);result.put("body",body);
        call.resolve(result);
    }

    @androidx.annotation.OptIn(markerClass=androidx.media3.common.util.UnstableApi.class)
    @PluginMethod public void play(PluginCall call) {
        long elapsed=call.getData().optLong("searchElapsedMs",-1);
        long playRequestedAt=elapsed>=0&&elapsed<120_000?android.os.SystemClock.elapsedRealtime()-elapsed:-1;
        Services app=Services.from(getContext());
        app.io.execute(()->{
            try {
                JSONObject media=call.getObject("media"), episode=media.optJSONObject("playbackEpisode");
                JSONArray candidates=call.getArray("candidates");
                JSONArray playable=new JSONArray();
                JSONObject preferred=null;
                String preferredId=call.getString("preferred","");
                for(int i=0;i<candidates.length();i++) {
                    JSONObject candidate=candidates.optJSONObject(i);
                    if(candidate==null)continue;
                    boolean p2p="torrent".equals(candidate.optString("kind"));
                    Uri torrent=p2p?TorrentPlayback.uri(candidate):null;
                    if(candidate.has("offlineId"))candidate.put("url",OfflineDownloads.from(getContext()).playback(candidate.getString("offlineId")).toString());
                    else if(p2p&&torrent!=null) candidate.put("url",torrent.toString());
                    else {
                        String mediaUrl=Catalog.playbackUrl(candidate.optString("url"));
                        if(mediaUrl.isBlank())continue;
                        candidate.put("url",mediaUrl);
                    }
                    if(preferredId.equals(candidate.optString("id")))preferred=candidate;
                    if(playable.length()<25)playable.put(candidate);
                }
                if(playable.length()==0) {
                    call.reject("Los proveedores no devolvieron una fuente que Media3 pueda abrir.");
                    return;
                }
                JSONArray diverse=playable.length()==1?playable:new JSONArray(app.core().call("diverse-sources",playable));
                JSONObject first=preferred!=null?preferred:diverse.getJSONObject(0);
                JSONArray ordered=new JSONArray().put(first);
                for(int i=0;i<diverse.length()&&ordered.length()<25;i++){
                    JSONObject candidate=diverse.getJSONObject(i);
                    if(!candidate.optString("id").equals(first.optString("id")))ordered.put(candidate);
                }
                String url=first.getString("url");
                int season=episode==null?-1:episode.optInt("season_number",-1), number=episode==null?-1:episode.optInt("episode_number",-1);
                if(season<0&&"tv".equals(media.optString("type"))) {
                    String[] key=call.getString("playKey","").split(":");
                    if(key.length==4){season=Integer.parseInt(key[2]);number=Integer.parseInt(key[3]);}
                }
                String profile=api().profileNamespace(call.getString("profile","default"));
                JSONObject party=call.getObject("party"), room=party==null?null:party.optJSONObject("room");
                String host=room==null?"":room.optString("host");
                Intent intent=new Intent(getContext(),PlayerActivity.class).setData(Uri.parse(url))
                    .putExtra("androidSearch",first.optString("androidSearch"))
                    .putExtra("playRequestedAt",playRequestedAt)
                    .putExtra("media",media.toString()).putExtra("sources",ordered.toString()).putExtra("profile",profile)
                    .putExtra("television",CapacitorActivity.isTelevision(getContext()))
                    .putExtra("host",host)
                    .putExtra("hostName",room==null?"":room.optString("hostName","Anfitrión"))
                    .putExtra("partyStartsPaused",room!=null&&!profile.equals(host)&&room.optBoolean("paused",true))
                    .putExtra("interfaceSounds",Boolean.TRUE.equals(call.getBoolean("interfaceSounds",true)))
                    .putExtra("audioLanguages",languageArray(call.getData().optJSONArray("audioLanguages")))
                    .putExtra("subtitleLanguages",languageArray(call.getData().optJSONArray("subtitleLanguages")))
                    .putExtra("position",Math.round(call.getData().optDouble("resume",0)*1000)).putExtra("season",season).putExtra("episode",number);
                getActivity().runOnUiThread(()->{
                    if(getActivity().isFinishing())call.reject("Luma se está cerrando.");
                    else startActivityForResult(call,intent,"played");
                });
            } catch (Exception error){call.reject("No se pudo abrir esta reproducción.");}
        });
    }

    private static String[] languageArray(JSONArray values) {
        var result=new java.util.ArrayList<String>();
        for(int i=0;values!=null&&i<Math.min(4,values.length());i++){
            String code=values.optString(i);
            if(code.matches("(?i)[a-z]{2,3}(-[a-z0-9]{2,8})?"))result.add(code);
        }
        return result.toArray(new String[0]);
    }

    @ActivityCallback private void played(PluginCall call,ActivityResult activity) {
        if(call==null)return;
        JSObject result=new JSObject();
        Intent data=activity.getData();
        if(data!=null) {
            int next=data.getIntExtra("nextEpisode",-1);
            if(next>0){result.put("nextEpisode",next);result.put("nextSeason",data.getIntExtra("nextSeason",1));}
            String progress=data.getStringExtra("progress");
            if(progress!=null)try{result.put("progress",new JSONObject(progress));}catch(Exception ignored){}
        }
        call.resolve(result);
    }
}




