package local.multiverso.luma.android;

import android.net.Uri;
import android.os.SystemClock;
import androidx.media3.common.C;
import androidx.media3.common.PlaybackException;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.datasource.DataSource;
import androidx.media3.datasource.DataSpec;
import androidx.media3.datasource.TransferListener;
import androidx.media3.exoplayer.ExoPlayer;
import org.json.JSONArray;
import org.json.JSONObject;

@UnstableApi
final class PlayerDiagnostics {
    private PlayerDiagnostics() {}

    static String sourceIdentity(JSONObject selected,Uri source){
        String label=selected==null?"":selected.optString("provider").trim();
        if(label.isEmpty()&&selected!=null)label=selected.optString("name").trim();
        if(label.isEmpty()&&source!=null)label=source.getHost();
        if(label.isEmpty())label="La fuente";
        label=label.replaceAll("[\\r\\n\\t]"," ").trim();
        return label.length()>56?label.substring(0,56):label;
    }

    static String describePlaybackError(PlaybackException error,String sourceIdentity){
        String reason="error de Media3 "+error.errorCode;
        Throwable cause=error;
        for(int depth=0;cause!=null&&depth<8;depth++,cause=cause.getCause()){
            if(cause instanceof androidx.media3.datasource.HttpDataSource.InvalidResponseCodeException response){
                int code=response.responseCode;
                reason=switch(code){
                    case 401,403 -> "el servidor rechazó la solicitud (HTTP "+code+")";
                    case 404 -> "el servidor no encontró el archivo (HTTP 404)";
                    case 416 -> "el servidor rechazó el rango solicitado (HTTP 416)";
                    case 429 -> "el servidor limitó las solicitudes (HTTP 429)";
                    default -> "respuesta HTTP "+code;
                };
                break;
            }
            if(cause instanceof java.net.UnknownHostException){reason="no se pudo resolver el servidor";break;}
            if(cause instanceof javax.net.ssl.SSLException){reason="falló la conexión TLS";break;}
            if(cause instanceof java.net.SocketTimeoutException||cause instanceof java.io.InterruptedIOException){
                reason="se agotó el tiempo de conexión o lectura";break;
            }
            if(cause instanceof androidx.media3.common.ParserException){
                reason="Media3 no pudo interpretar el contenedor o manifiesto";break;
            }
            if(cause instanceof java.io.EOFException){reason="la respuesta llegó incompleta";break;}
        }
        return sourceIdentity+": "+reason+".";
    }

    static JSONObject readPlaybackFacts(ExoPlayer player,JSONObject selected){
        var video=player.getVideoFormat();
        if(video==null||video.width<=0||video.height<=0||video.width>16384||video.height>16384)return null;
        var audioLanguages=new java.util.TreeSet<String>();
        var subtitleLanguages=new java.util.TreeSet<String>();
        try{
            for(var group:player.getCurrentTracks().getGroups()){
                var languages=switch(group.getType()){
                    case C.TRACK_TYPE_AUDIO -> audioLanguages;
                    case C.TRACK_TYPE_TEXT -> subtitleLanguages;
                    default -> null;
                };
                if(languages==null)continue;
                for(int i=0;i<group.length&&languages.size()<16;i++){
                    String code=group.getTrackFormat(i).language;
                    if(code!=null&&!"und".equals(code)&&code.matches("(?i)[a-z]{2,3}(?:-[a-z0-9]{2,8})?"))languages.add(code);
                }
            }
            String kind=selected==null?"http":selected.optString("kind","http");
            if(!java.util.Set.of("http","hls","dash","torrent").contains(kind))kind="http";
            String mime=video.sampleMimeType;
            String codec= mime==null ? "" : switch(mime){
                case "video/avc" -> "h264";
                case "video/hevc" -> "hevc";
                default -> mime.substring(mime.indexOf('/')+1);
            };
            var facts=new JSONObject().put("transport",kind).put("width",video.width).put("height",video.height)
                .put("audio",new JSONArray(audioLanguages)).put("subtitles",new JSONArray(subtitleLanguages));
            if(codec.matches("(?i)[a-z0-9_.-]{1,32}"))facts.put("codec",codec);
            return facts;
        }catch(org.json.JSONException invalid){return null;}
    }

    static final class InitialMediaTransfer implements TransferListener {
        private final Uri initialUri;
        private final java.util.function.Consumer<String> trace;
        private final java.util.Set<String> traced=new java.util.HashSet<>();
        private long requestedAt=-1;
        private volatile long firstByteMs=-1;
        private volatile long lastNetworkByteAt=-1;

        InitialMediaTransfer(Uri uri) {this(uri,null);}
        InitialMediaTransfer(Uri uri,java.util.function.Consumer<String> trace) {initialUri=uri;this.trace=trace;}

        @Override public void onTransferInitializing(DataSource data,DataSpec request,boolean network) {
            if(network&&requestedAt<0&&initialUri.equals(request.uri))requestedAt=SystemClock.elapsedRealtime();
        }
        @Override public void onTransferStart(DataSource data,DataSpec request,boolean network) {}
        @Override public void onBytesTransferred(DataSource data,DataSpec request,boolean network,int bytes) {
            if(network&&bytes>0){
                long now=SystemClock.elapsedRealtime();
                lastNetworkByteAt=now;
                if(trace!=null){String path=request.uri.getPath();String stage=initialUri.equals(request.uri)?"first_byte":path!=null&&path.endsWith(".vtt")?"subtitle_first_byte":null;if(stage!=null&&traced.add(stage))trace.accept(stage);}
                if(requestedAt>=0&&firstByteMs<0&&initialUri.equals(request.uri))firstByteMs=now-requestedAt;
            }
        }
        @Override public void onTransferEnd(DataSource data,DataSpec request,boolean network) {if(trace!=null&&network&&request.uri.getPath()!=null&&request.uri.getPath().endsWith(".vtt"))trace.accept("subtitle_download_complete");}
        long firstByteMs(){return firstByteMs;}
        boolean hasRecentNetworkProgress(long now,long withinMs){return lastNetworkByteAt>0&&now-lastNetworkByteAt<withinMs;}
    }
}
