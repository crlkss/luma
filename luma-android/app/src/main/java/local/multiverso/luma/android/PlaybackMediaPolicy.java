package local.multiverso.luma.android;

import android.net.Uri;
import androidx.media3.common.MimeTypes;
import org.json.JSONObject;

final class PlaybackMediaPolicy {
    private PlaybackMediaPolicy(){}
    static boolean isPlayableUri(android.content.Context context,Uri uri) {
        if(uri==null)return false;
        if("https".equals(uri.getScheme())||"http".equals(uri.getScheme()))return uri.getHost()!=null&&uri.getUserInfo()==null;
        if("content".equals(uri.getScheme()))return uri.getAuthority()!=null;
        if("luma-p2p".equals(uri.getScheme()))return uri.getHost()!=null&&uri.getHost().matches("[0-9a-f]{40}");
        if(!"file".equals(uri.getScheme())||uri.getPath()==null)return false;
        try{
            String file=new java.io.File(uri.getPath()).getCanonicalPath();
            return file.startsWith(context.getCacheDir().getCanonicalPath()+java.io.File.separator)||file.startsWith(new java.io.File(context.getFilesDir(),"offline-downloads").getCanonicalPath()+java.io.File.separator);
        }catch(java.io.IOException error){return false;}
    }

    static String subtitleMimeType(Uri uri) {
        String path=uri.getPath()==null?"":uri.getPath().toLowerCase(java.util.Locale.ROOT);
        if(path.endsWith(".ass")||path.endsWith(".ssa"))return MimeTypes.TEXT_SSA;
        if(path.endsWith(".vtt")||("commons.wikimedia.org".equals(uri.getHost())&&"/w/api.php".equals(path)
            &&"timedtext".equals(uri.getQueryParameter("action"))&&"vtt".equals(uri.getQueryParameter("trackformat"))))
            return MimeTypes.TEXT_VTT;
        return MimeTypes.APPLICATION_SUBRIP;
    }

    static String subtitleCode(JSONObject entry){
        String language=entry.optString("lang",entry.optString("language")).replace('_','-');
        return SubtitlePreference.normalize(language);
    }

    static JSONObject castPayload(JSONObject media,String playKey,double seconds) throws Exception{
        JSONObject payload=new JSONObject().put("title",media.optString("title"));
        if(media.optBoolean("live")){
            JSONObject channel=media.getJSONObject("liveChannel");
            return payload.put("type","live").put("providerId",channel.getString("providerId"))
                .put("channelId",channel.getString("channelId")).put("channelType",channel.getString("channelType"))
                .put("providerName",channel.optString("providerName"));
        }
        String type=media.optString("type");
        payload.put("type",type).put("id",media.getLong("id")).put("seconds",Math.min(seconds,999999))
            .put("imdb",media.optString("imdb")).put("year",media.optString("year"))
            .put("metadataSource",media.optString("metadataSource"));
        if(type.equals("tv")){
            JSONObject episode=media.optJSONObject("playbackEpisode");
            String[] parts=playKey.split(":");
            if(episode!=null)payload.put("season",episode.getInt("season_number")).put("episode",episode.getInt("episode_number"));
            else if(parts.length==4)payload.put("season",Integer.parseInt(parts[2])).put("episode",Integer.parseInt(parts[3]));
            else throw new IllegalArgumentException("Selecciona un episodio.");
        }
        return payload;
    }

}
