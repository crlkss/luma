package local.multiverso.luma.android;

import android.graphics.Color;
import android.graphics.Typeface;
import android.text.SpannableString;
import android.text.Spanned;
import android.text.TextPaint;
import android.text.style.*;
import android.view.View;
import android.view.ViewGroup;
import androidx.media3.common.text.Cue;
import androidx.media3.ui.CaptionStyleCompat;
import androidx.media3.ui.PlayerView;
import androidx.media3.ui.SubtitleView;
import java.util.List;

/** Luma's centered subtitle shadow and typography, with the cue's own placement. */
@androidx.media3.common.util.UnstableApi
final class LumaSubtitles {
    static final float TEXT_FRACTION=.048f;
    private LumaSubtitles(){}

    static SubtitleView attach(PlayerView player){
        SubtitleView nativeView=player.getSubtitleView();
        if(nativeView==null||!(nativeView.getParent() instanceof ViewGroup parent))return nativeView;
        var view=new SubtitleView(player.getContext());
        view.setStyle(new CaptionStyleCompat(Color.WHITE,Color.TRANSPARENT,Color.TRANSPARENT,
            CaptionStyleCompat.EDGE_TYPE_NONE,Color.TRANSPARENT,Typeface.create("sans-serif",Typeface.BOLD)));
        view.setFractionalTextSize(TEXT_FRACTION);
        view.setBottomPaddingFraction(.074f);
        view.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        nativeView.setVisibility(View.GONE);
        parent.addView(view,parent.indexOfChild(nativeView)+1,nativeView.getLayoutParams());
        return view;
    }

    static List<Cue> style(List<Cue> cues){
        return cues.stream().map(cue->{
            if(cue.text==null||cue.text.length()==0)return cue;
            var text=new SpannableString(cue.text);
            for(var span:text.getSpans(0,text.length(),CharacterStyle.class)){
                if(span instanceof ForegroundColorSpan||span instanceof BackgroundColorSpan||
                    span instanceof TypefaceSpan||span instanceof AbsoluteSizeSpan)text.removeSpan(span);
            }
            text.setSpan(new CharacterStyle(){
                @Override public void updateDrawState(TextPaint paint){
                    paint.setColor(Color.WHITE);
                    paint.setFakeBoldText(true);
                    paint.setShadowLayer(Math.max(1f,paint.getTextSize()*.115f),0,0,0xb3000000);
                }
            },0,text.length(),Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
            return cue.buildUpon().setText(text).clearWindowColor().build();
        }).collect(java.util.stream.Collectors.toList());
    }
}
