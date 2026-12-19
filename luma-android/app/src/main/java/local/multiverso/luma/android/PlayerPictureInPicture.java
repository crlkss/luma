package local.multiverso.luma.android;

import android.app.Activity;
import android.app.PendingIntent;
import android.app.PictureInPictureParams;
import android.app.RemoteAction;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.graphics.Rect;
import android.util.Rational;
import android.view.View;
import androidx.core.content.ContextCompat;
import androidx.media3.common.Player;
import androidx.media3.common.VideoSize;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.ui.PlayerView;
import java.util.function.BooleanSupplier;
import java.util.function.Supplier;

@UnstableApi
final class PlayerPictureInPicture {
    private final Activity activity;
    private final Supplier<Player> player;
    private final Supplier<PlayerView> surface;
    private final BooleanSupplier television,offerSkip,offerNext;
    private final Supplier<String> skipLabel;
    private final Runnable togglePlayback,skip,playNext;

    PlayerPictureInPicture(Activity activity,Supplier<Player> player,Supplier<PlayerView> surface,
                            BooleanSupplier television,BooleanSupplier offerSkip,BooleanSupplier offerNext,
                            Supplier<String> skipLabel,Runnable togglePlayback,Runnable skip,Runnable playNext){
        this.activity=activity;
        this.player=player;
        this.surface=surface;
        this.television=television;
        this.offerSkip=offerSkip;
        this.offerNext=offerNext;
        this.skipLabel=skipLabel;
        this.togglePlayback=togglePlayback;
        this.skip=skip;
        this.playNext=playNext;
    }

    private static final String PIP_ACTION="local.multiverso.luma.android.PIP_CONTROL";
    private boolean receiverRegistered;
    private final BroadcastReceiver pipReceiver=new BroadcastReceiver(){
        @Override public void onReceive(Context context,Intent intent){
            if(player.get()==null||!activity.isInPictureInPictureMode())return;
            switch(intent.getIntExtra("control",0)){
                case 1 -> togglePlayback.run();
                case 2 -> {if(offerSkip.getAsBoolean())skip.run();}
                case 3 -> {if(offerNext.getAsBoolean())playNext.run();}
            }
        }
    };

    void register(){
        if(activity.getPackageManager().hasSystemFeature("android.software.picture_in_picture")){
            ContextCompat.registerReceiver(activity,pipReceiver,new IntentFilter(PIP_ACTION),
                ContextCompat.RECEIVER_NOT_EXPORTED);
            receiverRegistered=true;
        }
    }

    void close(){
        if(receiverRegistered)activity.unregisterReceiver(pipReceiver);
        receiverRegistered=false;
    }

    void enter(){
        Player current=player.get();
        if(television.getAsBoolean()||current==null||!activity.getPackageManager().hasSystemFeature("android.software.picture_in_picture")||activity.isInPictureInPictureMode())return;
        try{
            activity.enterPictureInPictureMode(pipParams(current));
        }catch(IllegalStateException|IllegalArgumentException ignored){}
    }

    private PictureInPictureParams pipParams(Player current){
        PlayerView surfaceView=surface.get();
        Rect area=new Rect();
        VideoSize size=current.getVideoSize();
        float aspect=size.width>0&&size.height>0?(size.width*size.pixelWidthHeightRatio)/size.height:16f/9;
        int ratio=Math.round(Math.max(.43f,Math.min(2.38f,aspect))*1000);
        View video=surfaceView.getVideoSurfaceView();
        (video==null?surfaceView:video).getGlobalVisibleRect(area);
        var options=new java.util.ArrayList<RemoteAction>();
        boolean playing=current.getPlayWhenReady();
        options.add(pipAction(1,playing?"Pausar":"Reproducir",playing?android.R.drawable.ic_media_pause:android.R.drawable.ic_media_play));
        if(offerSkip.getAsBoolean())options.add(pipAction(2,skipLabel.get(),android.R.drawable.ic_media_ff));
        if(offerNext.getAsBoolean())options.add(pipAction(3,"Siguiente episodio",android.R.drawable.ic_media_next));
        PictureInPictureParams.Builder parameters=new PictureInPictureParams.Builder()
            .setAspectRatio(new Rational(ratio,1000)).setActions(options);
        if(!area.isEmpty())parameters.setSourceRectHint(area);
        return parameters.build();
    }

    private RemoteAction pipAction(int control,String label,int icon){
        Intent intent=new Intent(PIP_ACTION).setPackage(activity.getPackageName()).putExtra("control",control);
        var pending=PendingIntent.getBroadcast(activity,control,intent,PendingIntent.FLAG_UPDATE_CURRENT|PendingIntent.FLAG_IMMUTABLE);
        return new RemoteAction(android.graphics.drawable.Icon.createWithResource(activity,icon),label,label,pending);
    }

    void refresh(){
        Player current=player.get();
        if(current==null)return;
        try{activity.setPictureInPictureParams(pipParams(current));}
        catch(IllegalStateException|IllegalArgumentException ignored){}
    }
}
