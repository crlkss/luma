package local.multiverso.luma.android;

import android.content.Context;
import android.graphics.drawable.GradientDrawable;
import android.text.TextUtils;
import android.view.Gravity;
import android.view.View;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;
import org.json.JSONObject;

final class TvPauseCard extends FrameLayout {
    TvPauseCard(Context context,JSONObject media,int season,int episode) {
        super(context);
        setVisibility(GONE);
        setFocusable(false);
        setBackground(new GradientDrawable(GradientDrawable.Orientation.LEFT_RIGHT,
            new int[]{0xf2080809,0xd6080809,0x68080809,0x24080809}));
        var copy=new LinearLayout(context);
        copy.setOrientation(LinearLayout.VERTICAL);
        int width=getResources().getConfiguration().screenWidthDp;
        var layout=new LayoutParams(dp(Math.min(560,Math.max(280,width*57/100))),LayoutParams.WRAP_CONTENT,
            Gravity.CENTER_VERTICAL|Gravity.START);
        layout.setMarginStart(dp(Math.max(32,width*6/100)));
        addView(copy,layout);
        var label=add(copy,"Estás viendo",16,true,1,0);
        label.setTextColor(0xffc6c6cc);
        add(copy,media.optString("title","Luma"),40,true,2,8);
        JSONObject entry=media.optJSONObject("playbackEpisode");
        if(episode>0){
            String line=(season>=0?"Temporada "+season+" · ":"")+"Episodio "+episode;
            var episodeLabel=add(copy,line,17,true,1,12);
            episodeLabel.setTextColor(0xffdedee2);
            if(entry!=null&&!entry.optString("name").isBlank())
                add(copy,entry.optString("name"),21,true,2,5);
        }
        String overview=entry==null?"":entry.optString("overview");
        if(overview.isBlank())overview=media.optString("overview");
        if(!overview.isBlank()){
            var description=add(copy,overview,17,false,4,12);
            description.setTextColor(0xffe1e1e4);
        }
    }

    private TextView add(LinearLayout parent,String text,int size,boolean bold,int lines,int space){
        var view=PlayerControls.label(getContext(),text,size,bold);
        view.setMaxLines(lines);
        view.setEllipsize(TextUtils.TruncateAt.END);
        var layout=new LinearLayout.LayoutParams(LayoutParams.MATCH_PARENT,LayoutParams.WRAP_CONTENT);
        layout.topMargin=dp(space);
        parent.addView(view,layout);
        return view;
    }

    void show(boolean visible){
        if((getVisibility()==VISIBLE)==visible)return;
        animate().cancel();
        if(!visible){setVisibility(GONE);return;}
        setVisibility(VISIBLE);
        if(android.animation.ValueAnimator.areAnimatorsEnabled()){
            setAlpha(0);
            animate().alpha(1).setDuration(220).start();
        }else setAlpha(1);
    }

    private int dp(int value){return Math.round(value*getResources().getDisplayMetrics().density);}
}
