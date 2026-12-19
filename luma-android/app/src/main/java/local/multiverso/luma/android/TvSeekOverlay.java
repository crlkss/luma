package local.multiverso.luma.android;

import android.animation.ValueAnimator;
import android.content.Context;
import android.view.Gravity;
import android.view.View;
import android.widget.LinearLayout;
import android.widget.TextView;

final class TvSeekOverlay extends LinearLayout {
    private final TextView position;
    private final TextView delta;
    private final TvTimeline progress;
    private final float density;

    TvSeekOverlay(Context context) {
        super(context);
        density=getResources().getDisplayMetrics().density;
        setGravity(Gravity.CENTER_VERTICAL);
        setPadding(dp(16),0,dp(16),0);
        setBackground(PlayerControls.shape(context,0xe618181a,16));
        setFocusable(false);
        setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS);
        setVisibility(GONE);

        position=PlayerControls.label(context,"",16,true);
        position.setSingleLine(true);
        position.setFontFeatureSettings("tnum");
        addView(position,new LayoutParams(LayoutParams.WRAP_CONTENT,LayoutParams.WRAP_CONTENT));

        progress=new TvTimeline(context,3);
        progress.setMax(1000);
        var bar=new LayoutParams(0,dp(14),1);
        bar.setMarginStart(dp(12));
        addView(progress,bar);

        delta=PlayerControls.label(context,"",14,false);
        delta.setTextColor(0xffc7c7ce);
        delta.setSingleLine(true);
        delta.setFontFeatureSettings("tnum");
        var offset=new LayoutParams(LayoutParams.WRAP_CONTENT,LayoutParams.WRAP_CONTENT);
        offset.setMarginStart(dp(12));
        addView(delta,offset);
    }

    void show(String time,String offset,int played) {
        position.setText(time);
        progress.setProgress(played);
        delta.setText(offset);
        delta.setVisibility(offset.isEmpty()?GONE:VISIBLE);
        animate().cancel();
        if(getVisibility()!=VISIBLE){
            setAlpha(0f);
            setVisibility(VISIBLE);
        }
        if(ValueAnimator.areAnimatorsEnabled()&&getAlpha()<1f){
            animate().alpha(1f).setDuration(100).start();
        }else setAlpha(1f);
    }

    void hide(boolean animated,Runnable onHidden) {
        animate().cancel();
        if(getVisibility()!=VISIBLE)return;
        if(animated&&ValueAnimator.areAnimatorsEnabled()){
            animate().alpha(0f).setDuration(150).withEndAction(()->{
                setVisibility(GONE);
                onHidden.run();
            }).start();
        }else{
            setVisibility(GONE);
            onHidden.run();
        }
    }

    private int dp(int value) {
        return Math.round(value*density);
    }
}
