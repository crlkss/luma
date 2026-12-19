package local.multiverso.luma.android;

import android.content.Context;
import android.text.TextUtils;
import android.view.View;
import android.view.ViewGroup;
import android.widget.LinearLayout;
import android.widget.TextView;
import org.json.JSONObject;

final class TvPlaybackLayout {
    private TvPlaybackLayout() {}

    static LinearLayout heading(Context context,JSONObject media,int season,int episode){
        var heading=new LinearLayout(context);
        heading.setOrientation(LinearLayout.VERTICAL);
        heading.setPadding(0,0,PlayerControls.dp(context,14),0);
        var title=PlayerControls.label(context,media.optString("title","Luma"),26,true);
        title.setSingleLine();
        title.setEllipsize(TextUtils.TruncateAt.END);
        androidx.core.view.ViewCompat.setAccessibilityHeading(title,true);
        heading.addView(title);
        if(season>=0&&episode>=0){
            var position=PlayerControls.label(context,"Temporada "+season+" · Episodio "+episode,14,false);
            position.setSingleLine();
            position.setEllipsize(TextUtils.TruncateAt.END);
            position.setTextColor(0xffc7c7cb);
            heading.addView(position);
        }
        return heading;
    }

    static TextView episodeCaption(Context context,JSONObject media,int season,int number){
        JSONObject episode=media.optJSONObject("playbackEpisode");
        String name=episode!=null&&episode.optInt("season_number",-1)==season&&
            episode.optInt("episode_number",-1)==number?episode.optString("name"):"";
        var caption=PlayerControls.label(context,name,16,true);
        caption.setMaxLines(2);
        caption.setEllipsize(TextUtils.TruncateAt.END);
        caption.setTextColor(0xffd8d8dc);
        updateEpisodeCaption(caption,name);
        return caption;
    }

    static void updateEpisodeCaption(TextView caption,String name){
        caption.setText(name);
        caption.setVisibility(name.isBlank()?View.INVISIBLE:View.VISIBLE);
    }

    static void allowFocusScale(ViewGroup view){
        view.setClipChildren(false);
        view.setClipToPadding(false);
    }
}
