package local.multiverso.luma.android;

import android.os.Handler;
import android.view.KeyEvent;
import android.view.View;
import android.widget.ProgressBar;
import android.widget.TextView;
import androidx.media3.common.C;
import androidx.media3.common.Player;
import java.util.function.BooleanSupplier;
import java.util.function.Consumer;
import java.util.function.LongConsumer;
import java.util.function.Supplier;

final class TvPlaybackTransport {
    private final Handler handler;
    private final Supplier<Player> player;
    private final BooleanSupplier menuOpen,controlsVisible;
    private final View playButton,skip,next;
    private final ProgressBar timeline;
    private final TextView tvSeekHint,tvControlLabel;
    private final TvSeekOverlay tvSeekOverlay;
    private final Runnable togglePlayback,scheduleHide,updateLowerChrome,hideTvSeek;
    private final Consumer<Boolean> setControls;
    private final LongConsumer updateClock;
    private final Runnable commitTvSeek=this::finishTvSeek;
    private long tvSeekPosition=C.TIME_UNSET;
    private long tvSeekOrigin;
    private int tvCapturedKey=KeyEvent.KEYCODE_UNKNOWN;

    TvPlaybackTransport(Handler handler,Supplier<Player> player,BooleanSupplier menuOpen,BooleanSupplier controlsVisible,
                        View playButton,View skip,View next,ProgressBar timeline,TextView tvSeekHint,TextView tvControlLabel,
                        TvSeekOverlay tvSeekOverlay,Runnable togglePlayback,Consumer<Boolean> setControls,
                        Runnable scheduleHide,LongConsumer updateClock,Runnable updateLowerChrome){
        this.handler=handler;
        this.player=player;
        this.menuOpen=menuOpen;
        this.controlsVisible=controlsVisible;
        this.playButton=playButton;
        this.skip=skip;
        this.next=next;
        this.timeline=timeline;
        this.tvSeekHint=tvSeekHint;
        this.tvControlLabel=tvControlLabel;
        this.tvSeekOverlay=tvSeekOverlay;
        this.togglePlayback=togglePlayback;
        this.setControls=setControls;
        this.scheduleHide=scheduleHide;
        this.updateClock=updateClock;
        this.updateLowerChrome=updateLowerChrome;
        hideTvSeek=()->tvSeekOverlay.hide(true,updateLowerChrome);
    }

    boolean isSeeking(){return tvSeekPosition!=C.TIME_UNSET;}

    void clearCapturedKey(){tvCapturedKey=KeyEvent.KEYCODE_UNKNOWN;}

    boolean handleKey(KeyEvent event){
        Player current=player.get();
        if(current==null)return false;
        int key=event.getKeyCode();
        if(event.getAction()==KeyEvent.ACTION_UP&&key==tvCapturedKey){
            tvCapturedKey=KeyEvent.KEYCODE_UNKNOWN;
            if(tvSeekPosition!=C.TIME_UNSET)finishTvSeek();
            return true;
        }
        if(menuOpen.getAsBoolean())return false;
        if(event.getAction()==KeyEvent.ACTION_DOWN){
            boolean shortcutFocused=skip.hasFocus()||next.hasFocus();
            switch(key){
                case KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE,KeyEvent.KEYCODE_MEDIA_PLAY,KeyEvent.KEYCODE_MEDIA_PAUSE -> {
                    if(event.getRepeatCount()==0){
                        if(key==KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE)togglePlayback.run();
                        else current.setPlayWhenReady(key==KeyEvent.KEYCODE_MEDIA_PLAY);
                        revealTvControls(playButton);
                    }
                    return captureTvKey(key);
                }
                case KeyEvent.KEYCODE_MEDIA_REWIND,KeyEvent.KEYCODE_MEDIA_FAST_FORWARD -> {
                    previewTvSeek(key==KeyEvent.KEYCODE_MEDIA_REWIND?-tvSeekStep(event):tvSeekStep(event));
                    return captureTvKey(key);
                }
                case KeyEvent.KEYCODE_DPAD_LEFT,KeyEvent.KEYCODE_DPAD_RIGHT -> {
                    if((!controlsVisible.getAsBoolean()&&!shortcutFocused)||tvCapturedKey==key){
                        previewTvSeek(key==KeyEvent.KEYCODE_DPAD_LEFT?-tvSeekStep(event):tvSeekStep(event));
                        return captureTvKey(key);
                    }
                }
                case KeyEvent.KEYCODE_DPAD_UP,KeyEvent.KEYCODE_DPAD_DOWN -> {
                    View shortcut=skip.isShown()?skip:next.isShown()?next:null;
                    if(key==KeyEvent.KEYCODE_DPAD_UP&&shortcut!=null&&!shortcutFocused){
                        shortcut.requestFocus();
                        scheduleHide.run();
                        return captureTvKey(key);
                    }
                    if(!controlsVisible.getAsBoolean()){
                        revealTvControls(playButton);
                        return captureTvKey(key);
                    }
                }
                case KeyEvent.KEYCODE_DPAD_CENTER,KeyEvent.KEYCODE_ENTER -> {
                    if(event.getRepeatCount()>0)return true;
                    if(!controlsVisible.getAsBoolean()&&!shortcutFocused){
                        if(tvSeekPosition!=C.TIME_UNSET)finishTvSeek();
                        else togglePlayback.run();
                        revealTvControls(playButton);
                        return captureTvKey(key);
                    }
                }
            }
            scheduleHide.run();
        }
        return false;
    }

    private boolean captureTvKey(int key){
        tvCapturedKey=key;
        return true;
    }

    private void revealTvControls(View focus){
        if(!controlsVisible.getAsBoolean())setControls.accept(true);
        focus.requestFocus();
        scheduleHide.run();
    }

    private static long tvSeekStep(KeyEvent event){
        return event.getRepeatCount()>=7?30000:10000;
    }

    private void previewTvSeek(long by){
        Player current=player.get();
        if(current==null)return;
        long duration=current.getDuration();
        if(!current.isCurrentMediaItemSeekable()||duration<=0)return;
        if(tvSeekPosition==C.TIME_UNSET)tvSeekOrigin=current.getCurrentPosition();
        long base=tvSeekPosition==C.TIME_UNSET?tvSeekOrigin:tvSeekPosition;
        tvSeekPosition=Math.max(0,Math.min(duration,base+by));
        int played=(int)(1000*tvSeekPosition/duration);
        long delta=tvSeekPosition-tvSeekOrigin;
        String offset=delta==0?"":(delta<0?"−":"+")+PlayerActivity.formatTime(Math.abs(delta));
        if(controlsVisible.getAsBoolean()){
            timeline.setProgress(played);
            updateClock.accept(tvSeekPosition);
            tvSeekHint.setVisibility(delta==0?View.GONE:View.VISIBLE);
            tvControlLabel.setVisibility(delta==0?View.VISIBLE:View.INVISIBLE);
            tvSeekHint.setText(offset);
            scheduleHide.run();
        }else{
            handler.removeCallbacks(hideTvSeek);
            tvSeekOverlay.show(PlayerActivity.formatTime(tvSeekPosition),offset,played);
            updateLowerChrome.run();
        }
        handler.removeCallbacks(commitTvSeek);
        handler.postDelayed(commitTvSeek,850);
    }

    private void finishTvSeek(){
        long position=tvSeekPosition;
        clearSeek();
        Player current=player.get();
        if(current!=null&&position!=C.TIME_UNSET&&current.isCurrentMediaItemSeekable())current.seekTo(position);
        if(tvSeekOverlay.getVisibility()==View.VISIBLE){
            handler.removeCallbacks(hideTvSeek);
            handler.postDelayed(hideTvSeek,1600);
        }
        scheduleHide.run();
    }

    void clearSeek(){
        handler.removeCallbacks(commitTvSeek);
        tvSeekPosition=C.TIME_UNSET;
        tvSeekHint.setText("");
        tvSeekHint.setVisibility(View.GONE);
        tvControlLabel.setVisibility(View.VISIBLE);
    }

    void dismissOverlay(){
        handler.removeCallbacks(hideTvSeek);
        tvSeekOverlay.hide(false,updateLowerChrome);
    }

}
