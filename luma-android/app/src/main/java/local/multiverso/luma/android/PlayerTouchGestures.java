package local.multiverso.luma.android;

import android.app.Activity;
import android.view.MotionEvent;
import android.view.View;
import androidx.media3.common.Player;
import java.util.function.BooleanSupplier;
import java.util.function.Consumer;
import java.util.function.Supplier;

final class PlayerTouchGestures implements View.OnTouchListener {
    private final Activity activity;
    private final Supplier<Player> player;
    private final BooleanSupplier blocked;
    private final Consumer<String> feedback;
    private float startX,startY;
    private float startBrightness,startVolume;
    private long startPosition, gesturePosition;
    private int gesture;

    PlayerTouchGestures(Activity activity,Supplier<Player> player,BooleanSupplier blocked,Consumer<String> feedback){
        this.activity=activity;
        this.player=player;
        this.blocked=blocked;
        this.feedback=feedback;
    }

    @Override public boolean onTouch(View view,MotionEvent event) {
        Player current=player.get();
        if(blocked.getAsBoolean()||activity.isInPictureInPictureMode()||current==null)return false;
        switch(event.getActionMasked()){
            case MotionEvent.ACTION_DOWN:
                startX=event.getX();startY=event.getY();gesture=0;startPosition=current.getCurrentPosition();gesturePosition=startPosition;
                startVolume=current.getVolume();startBrightness=activity.getWindow().getAttributes().screenBrightness;
                if(startBrightness<0)startBrightness=.5f;
                return true;
            case MotionEvent.ACTION_MOVE:
                float x=event.getX()-startX,y=event.getY()-startY;
                if(gesture==0&&Math.max(Math.abs(x),Math.abs(y))>Math.round(18*view.getResources().getDisplayMetrics().density))
                    gesture=Math.abs(x)>Math.abs(y)?1:startX>view.getWidth()/2f?2:3;
                if(gesture==1&&current.isCurrentMediaItemSeekable()){
                    gesturePosition=Math.max(0,Math.min(current.getDuration(),startPosition+(long)(x/Math.max(1,view.getWidth())*120000)));
                    feedback.accept(PlayerActivity.formatTime(gesturePosition));
                }
                if(gesture==2){
                    current.setVolume(Math.max(0,Math.min(1,startVolume-y/Math.max(1,view.getHeight()))));
                    feedback.accept("Volumen "+Math.round(current.getVolume()*100)+" %");
                }
                if(gesture==3){
                    var layout=activity.getWindow().getAttributes();layout.screenBrightness=Math.max(.05f,Math.min(1,startBrightness-y/Math.max(1,view.getHeight())));
                    activity.getWindow().setAttributes(layout);
                    feedback.accept("Brillo "+Math.round(layout.screenBrightness*100)+" %");
                }
                return true;
            case MotionEvent.ACTION_UP:
                if(gesture==1&&gesturePosition!=startPosition)current.seekTo(gesturePosition);
                if(gesture==0)view.performClick();
                return true;
            case MotionEvent.ACTION_CANCEL:gesture=0;return true;
            default:return true;
        }
    }

}
