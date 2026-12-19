package local.multiverso.luma.android;

import android.app.*;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.res.Configuration;
import android.graphics.Color;
import android.graphics.Rect;
import android.net.Uri;
import android.os.*;
import android.util.Rational;
import android.view.*;
import android.widget.*;
import androidx.media3.common.*;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.datasource.DataSource;
import androidx.media3.datasource.DataSpec;
import androidx.media3.datasource.DefaultDataSource;
import androidx.media3.datasource.TransferListener;
import androidx.media3.datasource.okhttp.OkHttpDataSource;
import androidx.media3.exoplayer.*;
import androidx.media3.exoplayer.source.*;
import androidx.media3.exoplayer.mediacodec.MediaCodecSelector;
import androidx.media3.ui.PlayerView;
import io.github.anilbeesetti.nextlib.media3ext.ffdecoder.FfmpegLibrary;
import io.github.anilbeesetti.nextlib.media3ext.ffdecoder.NextRenderersFactory;
import org.json.JSONArray;
import org.json.JSONObject;

@UnstableApi
public final class PlayerActivity extends Activity implements Player.Listener {
    private final Handler handler=new Handler(Looper.getMainLooper());
    private final java.util.HashSet<String> tried=new java.util.HashSet<>();
    private Services app;
    private ExoPlayer player;
    private PlayerView surface;
    private androidx.media3.ui.SubtitleView subtitles;
    private FrameLayout root;
    private LinearLayout actions, transport, toolbar, primaryControls, secondaryControls;
    private TextView skip, next, clock, remainingClock, tvSeekHint, tvControlLabel, gestureFeedback;
    private LinearLayout tvHeading;
    private PlayerControls.Icon lock, playButton, muteButton;
    private View episodesButton;
    private ProgressBar timeline;
    private View countdown;
    private Dialog activeMenu;
    private Dialog roomChatDialog;
    private PlayerControls.Icon roomChatButton;
    private final java.util.Set<String> roomDepartures=new java.util.HashSet<>();
    private boolean roomPresenceReady;
    private long roomPresenceAt;
    private String lastRoomMessage="";
    private int roomUnread;
    private android.media.ToneGenerator chatTone;
    private long partySentAt;
    private double partySentSeconds;
    private boolean partySentPaused;
    private boolean controlsVisible = true, scrubbing;
    private long tvSeekPosition=C.TIME_UNSET;
    private long tvSeekOrigin;
    private TvSeekOverlay tvSeekOverlay;
    private TvPauseCard tvPauseCard;
    private final android.graphics.Rect subtitleBounds=new android.graphics.Rect();
    private int subtitleTextHeight;
    private int tvCapturedKey=KeyEvent.KEYCODE_UNKNOWN;
    private final Runnable commitTvSeek=this::finishTvSeek;
    private final Runnable hideTvSeek=()->tvSeekOverlay.hide(true,this::updateTvLowerChrome);
    private final Runnable hideControls = () -> setControls(false);
    private static final String PIP_ACTION="local.multiverso.luma.android.PIP_CONTROL";
    private boolean offerSkip,offerNext,pipReceiverRegistered;
    private final BroadcastReceiver pipReceiver=new BroadcastReceiver(){
        @Override public void onReceive(Context context,Intent intent){
            if(player==null||!isInPictureInPictureMode())return;
            switch(intent.getIntExtra("control",0)){
                case 1 -> togglePlayback();
                case 2 -> {if(offerSkip)player.seekTo(skipTarget);}
                case 3 -> {if(offerNext)playNext();}
            }
        }
    };
    private JSONObject following;
    private JSONArray episodeList;
    private java.util.Map<Long,Double> episodeProgress=java.util.Map.of();
    private ProgressBar loading;
    private TextView status;
    private JSONObject media,segments,room;
    private JSONArray alternatives;
    private JSONObject finalProgress;
    private JSONObject playbackFacts;
    private volatile TorrentPlayback torrent;
    private Uri source,subtitle,subtitleOriginal,audio;
    private String externalSubtitleLanguage;
    private java.io.File adjustedSubtitle;
    private java.io.File subsenseSubtitle;
    private String subsenseSelection="";
    private JSONArray subsenseTracks;
    private String activeProfile, key, host;
    private long firstFrameSince,lastSaved,roomAt,skipTarget;
    private InitialMediaTransfer initialTransfer;
    private int season,episode,retries;
    private boolean locked,stopped,partyPending,segmentRequested,rendered,userPaused;
    private boolean skipExternalSubtitles,providerNotice;
    private int attempts;
    private int sourceGeneration;
    private String playbackSample="";
    private int healthyTicks,stalls;
    private Boolean recordedStable;
    private long stalledAt,ignoreStallsUntil;
    private long sourceStartPosition;
    private long recoveryPosition;
    private boolean resumeOnRecovery;
    private String playbackFailure="";
    private volatile boolean softwarePreferred;
    private final java.util.Set<String> retriedCodecs=java.util.concurrent.ConcurrentHashMap.newKeySet();
    private final Runnable hideGesture=()->gestureFeedback.setVisibility(View.GONE);
    private final Runnable startupTimeout=this::onStartupTimeout;
    private void onStartupTimeout(){
        if(player!=null&&!stopped&&!rendered&&player.getPlayWhenReady()){
            long elapsed=SystemClock.elapsedRealtime()-firstFrameSince;
            long maximum=torrent==null?60_000:120_000;
            if(elapsed<maximum&&initialTransfer!=null&&initialTransfer.hasRecentNetworkProgress(
                SystemClock.elapsedRealtime(),7_000)){
                handler.postDelayed(startupTimeout,5_000);
                return;
            }
            playbackFailure=sourceIdentity()+" no entregó imagen tras "+Math.max(1,elapsed/1000)+" s.";
            recordSourceHealth(false);
            recover(sourceStartPosition,true);
        }
    }
    private final Runnable bufferTimeout=()->{
        if(player==null||stopped||!rendered||!player.getPlayWhenReady()||
            player.getPlaybackState()!=Player.STATE_BUFFERING||attempts>=4)return;
        long position=player.getCurrentPosition();
        recordSourceHealth(false);
        if(tryAnother(position,true)){attempts++;retries++;}
    };
    private float startX,startY;
    private float startBrightness,startVolume;
    private long startPosition, gesturePosition;
    private int gesture;
    private boolean television;
    private boolean live;
    private DefaultMediaSourceFactory mediaFactory;

    @Override public void onCreate(Bundle bundle) {
        super.onCreate(bundle);
        television=getIntent().getBooleanExtra("television",false);
        source=getIntent().getData();
        if(source==null&&BuildConfig.DEBUG&&getIntent().hasExtra("fixturePath"))
            source=Uri.fromFile(new java.io.File(getIntent().getStringExtra("fixturePath")));
        if(!isPlayableUri(source)){finish();return;}
        try{
            media=new JSONObject(getIntent().getStringExtra("media"));
            alternatives=new JSONArray(getIntent().getStringExtra("sources"));
        }catch(Exception error){finish();return;}
        live=media.optBoolean("live");
        app=Services.from(this);
        activeProfile=getIntent().getStringExtra("profile");
        if(activeProfile==null)activeProfile=app.together.profile();
        season=getIntent().getIntExtra("season",-1);episode=getIntent().getIntExtra("episode",-1);
        key=Catalog.key(media,season,episode);
        host=getIntent().getStringExtra("host");if(host==null)host="";
        root=new FrameLayout(this);root.setBackgroundColor(Color.BLACK);
        surface=new PlayerView(this);surface.setShowBuffering(PlayerView.SHOW_BUFFERING_NEVER);
        surface.setUseController(false);surface.setKeepScreenOn(true);
        subtitles=LumaSubtitles.attach(surface);
        root.addView(surface,new FrameLayout.LayoutParams(-1,-1));
        if(television&&!live){
            tvPauseCard=new TvPauseCard(this,media,season,episode);
            root.addView(tvPauseCard,new FrameLayout.LayoutParams(-1,-1));
        }
        loading=new ProgressBar(this);
        root.addView(loading,new FrameLayout.LayoutParams(dp(42),dp(42),Gravity.CENTER));
        status=new TextView(this);status.setTextColor(Color.WHITE);status.setGravity(Gravity.CENTER);status.setVisibility(View.GONE);
        root.addView(status,new FrameLayout.LayoutParams(-1,-1));
        buildControls();
        root.setOnApplyWindowInsetsListener((view,insets)->{
            if(Build.VERSION.SDK_INT>=30){
                var safe=insets.getInsets(WindowInsets.Type.systemBars()|WindowInsets.Type.displayCutout());
                int side=dp(television?40:8);
                actions.setPadding(side+safe.left,safe.top,side+safe.right,0);
                FrameLayout.LayoutParams header=(FrameLayout.LayoutParams)actions.getLayoutParams();
                int height=dp(television?72:60)+safe.top;
                if(header.height!=height){header.height=height;actions.setLayoutParams(header);}
                int transportSide=dp(television?0:14);
                transport.setPadding(transportSide+safe.left,dp(television?22:0),transportSide+safe.right,dp(television?18:7)+safe.bottom);
                if(television){
                    var seekLayout=(FrameLayout.LayoutParams)tvSeekOverlay.getLayoutParams();
                    seekLayout.bottomMargin=dp(24)+safe.bottom;
                    tvSeekOverlay.setLayoutParams(seekLayout);
                    updateTvShortcuts();
                }
            } else {
                int side=dp(television?40:8);
                actions.setPadding(side,insets.getSystemWindowInsetTop(),side,0);
            }
            return insets;
        });
        setContentView(root);
        if(television)playButton.requestFocus();
        Window window=getWindow();window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        if(Build.VERSION.SDK_INT>=30){
            var controller=window.getInsetsController();
            if(controller!=null){controller.hide(WindowInsets.Type.systemBars());controller.setSystemBarsBehavior(WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);}
        }else root.setSystemUiVisibility(5894);
        surface.setOnClickListener(view->setControls(!controlsVisible));
        if(!television)surface.setOnTouchListener(this::handleGesture);
        else surface.setFocusable(false);
        softwarePreferred=BuildConfig.DEBUG&&getIntent().getBooleanExtra("softwareFixture",false);
        var renderers=new NextRenderersFactory(this);
        renderers.setExtensionRendererMode(DefaultRenderersFactory.EXTENSION_RENDERER_MODE_ON);
        renderers.setEnableDecoderFallback(true);
        renderers.setMediaCodecSelector((mime,secure,tunneling)->
            !secure&&!tunneling&&(softwarePreferred||retriedCodecs.contains(mime))&&FfmpegLibrary.supportsFormat(mime)
                ? java.util.Collections.emptyList()
                : MediaCodecSelector.DEFAULT.getDecoderInfos(mime,secure,tunneling));
        player=new ExoPlayer.Builder(this,renderers)
            .setLoadControl(new DefaultLoadControl.Builder().setBufferDurationsMs(8000,35000,750,2200).build())
            .build();
        player.setAudioAttributes(AudioAttributes.DEFAULT,true);
        var preferences=player.getTrackSelectionParameters().buildUpon();
        preferences.setPreferredAudioRoleFlags(C.ROLE_FLAG_MAIN);
        String[] audioLanguages=getIntent().getStringArrayExtra("audioLanguages");
        String[] subtitleLanguages=getIntent().getStringArrayExtra("subtitleLanguages");
        if(audioLanguages!=null&&audioLanguages.length>0)preferences.setPreferredAudioLanguages(audioLanguages);
        preferences.setPreferredTextLanguages(subtitleLanguages==null?
            new String[]{"es-419","es","es-ES"}:subtitleLanguages);
        player.setTrackSelectionParameters(preferences.build());
        surface.setPlayer(player);player.addListener(this);
        if(getPackageManager().hasSystemFeature("android.software.picture_in_picture")){
            androidx.core.content.ContextCompat.registerReceiver(this,pipReceiver,new IntentFilter(PIP_ACTION),
                androidx.core.content.ContextCompat.RECEIVER_NOT_EXPORTED);
            pipReceiverRegistered=true;
        }
        long position=bundle==null?getIntent().getLongExtra("position",0):bundle.getLong("position");
        boolean start=bundle==null?!getIntent().getBooleanExtra("partyStartsPaused",false):bundle.getBoolean("playing",true);
        if(television&&start){
            controlsVisible=false;
            actions.setVisibility(View.INVISIBLE);
            transport.setVisibility(View.INVISIBLE);
        }
        load(position,start);
        var search=app.episodeSearch(getIntent().getStringExtra("androidSearch"),key);
        if(search!=null)search.thenAccept(rows->runOnUiThread(()->appendAlternatives(rows)));
        handler.post(tick);
    }

    private void appendAlternatives(JSONArray rows){
        if(player==null||isDestroyed()||isFinishing())return;
        var positions=new java.util.HashMap<String,Integer>();
        for(int i=0;i<alternatives.length();i++)positions.put(alternatives.optJSONObject(i).optString("url"),i);
        for(int i=0;i<rows.length();i++){
            JSONObject row=rows.optJSONObject(i);
            if(row==null)continue;
            boolean torrentRow="torrent".equals(row.optString("kind"));
            Uri uri=torrentRow?TorrentPlayback.uri(row):Uri.parse(Catalog.playbackUrl(row.optString("url")));
            if(uri==null||!isPlayableUri(uri))continue;
            String address=uri.toString();
            Integer existing=positions.get(address);
            try{
                if(existing==null&&alternatives.length()<25){
                    positions.put(address,alternatives.length());
                    alternatives.put(new JSONObject(row.toString()).put("url",address));
                }else if(existing!=null&&alternatives.getJSONObject(existing).optJSONObject("presentation")==null
                    &&row.optJSONObject("presentation")!=null){
                    alternatives.put(existing,new JSONObject(row.toString()).put("url",address));
                }
            }
            catch(org.json.JSONException ignored){}
        }
        if(status.getVisibility()==View.VISIBLE&&attempts<5&&hasAlternative()){
            status.setVisibility(View.GONE);
            tryAnother(recoveryPosition,resumeOnRecovery);
        }
    }

    private void buildControls(){
        actions=new LinearLayout(this);
        actions.setGravity(Gravity.CENTER_VERTICAL);
        actions.setPadding(dp(television?40:8),0,dp(television?40:8),0);
        if(!television || !host.isEmpty()){
            actions.setBackground(new android.graphics.drawable.GradientDrawable(
                android.graphics.drawable.GradientDrawable.Orientation.TOP_BOTTOM,new int[]{0xc9000000,0x00000000}));
        }
        if(television){
            actions.addView(new android.view.View(this),new LinearLayout.LayoutParams(0,1,1));
        }else{
            icon(actions,"back","Volver",this::finish);
            actions.addView(playbackHeading(),new LinearLayout.LayoutParams(0,-2,1));
        }
        if(!host.isEmpty())roomChatButton=icon(actions,"chat","Chat de la sala",this::openRoomChat);
        if(!television){
            if(host.isEmpty()&&(!media.optBoolean("live")||media.optJSONObject("liveChannel")!=null))
                icon(actions,"cast","Transmitir a Luma",this::openCast);
            icon(actions,"network","Conexión y fuentes",this::chooseSource);
        }
        root.addView(actions,new FrameLayout.LayoutParams(-1,dp(television?72:60),Gravity.TOP));

        transport=new LinearLayout(this);
        transport.setOrientation(LinearLayout.VERTICAL);
        transport.setPadding(dp(television?0:14),dp(television?22:0),dp(television?0:14),dp(television?18:7));
        transport.setBackground(new android.graphics.drawable.GradientDrawable(
            android.graphics.drawable.GradientDrawable.Orientation.BOTTOM_TOP,
            television?new int[]{0xfa050506,0xd808080a,0x7208080a,0x00000000}:new int[]{0xed000000,0x88000000,0x00000000}));
        if(television){
            tvHeading=playbackHeading();
            transport.addView(tvHeading,transportRow());
        }
        timeline=television?new TvTimeline(this):new SeekBar(this);
        timeline.setMax(1000);
        timeline.setContentDescription("Posición de reproducción");
        timeline.setProgressTintList(android.content.res.ColorStateList.valueOf(Color.WHITE));
        timeline.setSecondaryProgressTintList(android.content.res.ColorStateList.valueOf(0x88ffffff));
        timeline.setProgressBackgroundTintList(android.content.res.ColorStateList.valueOf(0x45ffffff));
        timeline.setPadding(dp(television?13:8),0,dp(television?13:8),0);
        if(television&&live)timeline.setVisibility(View.GONE);
        if(timeline instanceof SeekBar seekBar){
            seekBar.setThumb(PlayerControls.shape(this,Color.TRANSPARENT,0));
            seekBar.setSplitTrack(false);
            seekBar.setOnSeekBarChangeListener(new SeekBar.OnSeekBarChangeListener(){
                @Override public void onStartTrackingTouch(SeekBar bar){scrubbing=true;handler.removeCallbacks(hideControls);}
                @Override public void onProgressChanged(SeekBar bar,int value,boolean user){
                    if(!user||player==null||player.getDuration()<=0)return;
                    long position=player.getDuration()*value/1000;
                    updateClock(position);
                    if(!scrubbing&&player.isCurrentMediaItemSeekable())player.seekTo(position);
                }
                @Override public void onStopTrackingTouch(SeekBar bar){
                    scrubbing=false;
                    if(player!=null&&player.getDuration()>0&&player.isCurrentMediaItemSeekable())
                        player.seekTo(player.getDuration()*bar.getProgress()/1000);
                    scheduleHide();
                }
            });
        }
        transport.addView(timeline,new LinearLayout.LayoutParams(-1,dp(television?27:30)));
        toolbar=new LinearLayout(this);
        toolbar.setGravity(Gravity.CENTER_VERTICAL);
        primaryControls=new LinearLayout(this);
        primaryControls.setGravity(Gravity.CENTER_VERTICAL);
        secondaryControls=new LinearLayout(this);
        secondaryControls.setGravity(Gravity.END|Gravity.CENTER_VERTICAL);
        playButton=television?tvIcon(primaryControls,"pause","Pausar",this::togglePlayback):
            icon(primaryControls,"pause","Pausar",this::togglePlayback);
        if(television){
            playButton.setId(View.generateViewId());
            PlayerControls.pressable(playButton,0x48242426,23);
        }else{
            icon(primaryControls,"rewind","Retroceder 10 segundos",()->seekBy(-10000));
            icon(primaryControls,"forward","Avanzar 10 segundos",()->seekBy(10000));
            muteButton=icon(primaryControls,"audio","Silenciar",this::toggleMute);
        }
        clock=PlayerControls.label(this,"0:00",television?15:13,true);
        clock.setSingleLine();clock.setEllipsize(android.text.TextUtils.TruncateAt.END);
        if(!television)clock.setPadding(dp(4),0,dp(4),0);
        if(television){
            LinearLayout times=new LinearLayout(this);
            times.setGravity(Gravity.CENTER_VERTICAL);
            if(live){
                clock.setText("●  En vivo");
                clock.setTextColor(0xffededee);
                times.setPadding(0,dp(5),0,dp(2));
            }
            times.addView(clock,new LinearLayout.LayoutParams(0,-2,1));
            tvSeekHint=PlayerControls.label(this,"",15,true);
            tvSeekHint.setTextColor(0xffe8e8ed);
            var center=new FrameLayout(this);
            tvControlLabel=PlayerControls.label(this,"",14,true);
            tvControlLabel.setTextColor(0xffd6d6da);
            tvControlLabel.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
            var centerLabel=new FrameLayout.LayoutParams(-2,-2,Gravity.CENTER);
            center.addView(tvControlLabel,centerLabel);
            tvSeekHint.setBackground(PlayerControls.shape(this,0xde242429,10));
            tvSeekHint.setPadding(dp(12),dp(3),dp(12),dp(3));
            tvSeekHint.setVisibility(View.GONE);
            center.addView(tvSeekHint,new FrameLayout.LayoutParams(-2,-2,Gravity.CENTER));
            times.addView(center,new LinearLayout.LayoutParams(0,dp(25),2));
            remainingClock=PlayerControls.label(this,"",15,true);
            remainingClock.setTextColor(0xffdadadd);
            remainingClock.setGravity(Gravity.END);
            times.addView(remainingClock,new LinearLayout.LayoutParams(0,-2,1));
            transport.addView(times,transportRow());
        }else primaryControls.addView(clock,new LinearLayout.LayoutParams(0,-2,1));
        if(television){
            if(season>=0){
                episodesButton=tvIcon(secondaryControls,"episodes","Episodios",()->chooseEpisode(season));
                episodesButton.setEnabled(false);episodesButton.setAlpha(.4f);
            }
            tvIcon(secondaryControls,"tracks","Audio",()->tracks(C.TRACK_TYPE_AUDIO));
            tvIcon(secondaryControls,"subtitles","Subtítulos",()->tracks(C.TRACK_TYPE_TEXT));
            tvIcon(secondaryControls,"options","Opciones",this::tvOptions);
        }else{
            if(host.isEmpty())icon(secondaryControls,"speed","Velocidad",this::speeds);
            if(season>=0){
                episodesButton=icon(secondaryControls,"episodes","Episodios",()->chooseEpisode(season));
                episodesButton.setEnabled(false);episodesButton.setAlpha(.4f);
            }
            icon(secondaryControls,"tracks","Audio",()->tracks(C.TRACK_TYPE_AUDIO));
            icon(secondaryControls,"subtitles","Subtítulos",()->tracks(C.TRACK_TYPE_TEXT));
            if(getPackageManager().hasSystemFeature("android.software.picture_in_picture"))
                icon(secondaryControls,"pip","Ventana flotante",this::pip);
            icon(secondaryControls,"expand","Pantalla y calidad",this::displayOptions);
        }
        toolbar.addView(primaryControls);
        toolbar.addView(secondaryControls);
        arrangeToolbar(false);
        transport.addView(toolbar,television?transportRow():new LinearLayout.LayoutParams(-1,-2));
        root.addOnLayoutChangeListener((view,l,t,r,b,ol,ot,or,ob)->{
            boolean wide=r-l>=dp(television?440:615);
            if((toolbar.getOrientation()==LinearLayout.HORIZONTAL)!=wide)arrangeToolbar(wide);
        });
        JSONObject entry=media.optJSONObject("playbackEpisode");
        if(!television&&entry!=null&&!entry.optString("name").isBlank()){
            TextView episodeTitle=PlayerControls.label(this,entry.optString("name"),13,false);
            episodeTitle.setTextColor(0xffc4c4c6);episodeTitle.setGravity(Gravity.CENTER);
            episodeTitle.setMaxLines(2);
            transport.addView(episodeTitle,new LinearLayout.LayoutParams(-1,-2));
        }
        root.addView(transport,new FrameLayout.LayoutParams(-1,-2,Gravity.BOTTOM));

        LinearLayout shortcuts=new LinearLayout(this);
        shortcuts.setGravity(Gravity.END|Gravity.CENTER_VERTICAL);
        shortcuts.setOrientation(television?LinearLayout.HORIZONTAL:LinearLayout.VERTICAL);
        skip=PlayerControls.pill(this,"Saltar intro",()->{if(player!=null)player.seekTo(skipTarget);});
        next=PlayerControls.pill(this,"Siguiente episodio",this::playNext);
        skip.setVisibility(View.GONE);next.setVisibility(View.GONE);
        shortcuts.addView(skip);
        LinearLayout.LayoutParams nextParams=new LinearLayout.LayoutParams(-2,-2);
        if(television){
            skip.setTextSize(15);next.setTextSize(15);
            skip.setMinHeight(dp(43));next.setMinHeight(dp(43));
            skip.setPadding(dp(15),0,dp(15),0);next.setPadding(dp(15),0,dp(15),0);
            PlayerControls.pressable(skip,0xea27272a,12);
            PlayerControls.pressable(next,0xea27272a,12);
            nextParams.setMarginStart(dp(8));
        }else nextParams.topMargin=dp(6);
        shortcuts.addView(next,nextParams);
        FrameLayout.LayoutParams corner=new FrameLayout.LayoutParams(-2,-2,Gravity.END|Gravity.BOTTOM);
        corner.setMargins(0,0,dp(television?26:16),dp(16));
        root.addView(shortcuts,corner);
        if(!television)transport.addOnLayoutChangeListener((view,l,t,r,b,ol,ot,or,ob)->{
            int bottom=b-t+dp(8);
            if(corner.bottomMargin!=bottom){corner.bottomMargin=bottom;shortcuts.setLayoutParams(corner);}
        });
        lock=new PlayerControls.Icon(this,"lock","Desbloquear controles",this::toggleLock);
        PlayerControls.pressable(lock,0xbb202022,24);
        lock.setVisibility(View.GONE);
        FrameLayout.LayoutParams lockPosition=new FrameLayout.LayoutParams(dp(48),dp(48),Gravity.TOP|Gravity.CENTER_HORIZONTAL);
        lockPosition.topMargin=dp(10);
        root.addView(lock,lockPosition);
        gestureFeedback=PlayerControls.label(this,"",16,true);
        gestureFeedback.setGravity(Gravity.CENTER);
        gestureFeedback.setPadding(dp(16),dp(10),dp(16),dp(10));
        gestureFeedback.setBackground(PlayerControls.shape(this,0xe3202022,16));
        gestureFeedback.setVisibility(View.GONE);
        root.addView(gestureFeedback,new FrameLayout.LayoutParams(-2,-2,Gravity.CENTER));
        countdown=shortcuts;
        if(television){
            tvSeekOverlay=new TvSeekOverlay(this);
            var seekLayout=new FrameLayout.LayoutParams(dp(360),dp(40),Gravity.BOTTOM|Gravity.CENTER_HORIZONTAL);
            seekLayout.bottomMargin=dp(24);
            root.addView(tvSeekOverlay,seekLayout);
            root.addOnLayoutChangeListener((view,l,t,r,b,ol,ot,or,ob)->{
                int width=Math.min(dp(480),(r-l)/2);
                if(width>0&&seekLayout.width!=width){
                    seekLayout.width=width;
                    tvSeekOverlay.setLayoutParams(seekLayout);
                }
            });
            tvSeekOverlay.addOnLayoutChangeListener((view,l,t,r,b,ol,ot,or,ob)->updateTvLowerChrome());
            timeline.addOnLayoutChangeListener((view,l,t,r,b,ol,ot,or,ob)->updateTvShortcuts());
            shortcuts.addOnLayoutChangeListener((view,l,t,r,b,ol,ot,or,ob)->updateTvShortcuts());
            transport.addOnLayoutChangeListener((view,l,t,r,b,ol,ot,or,ob)->updateTvLowerChrome());
            if(subtitles!=null)subtitles.addOnLayoutChangeListener((view,l,t,r,b,ol,ot,or,ob)->updateSubtitleSpace());
        }
    }

    private LinearLayout.LayoutParams transportRow(){
        var layout=new LinearLayout.LayoutParams(-1,-2);
        layout.setMarginStart(dp(32));
        layout.setMarginEnd(dp(32));
        return layout;
    }

    private void showTvControlLabel(View control){
        if(tvControlLabel==null)return;
        CharSequence description=control==null?"":control.getContentDescription();
        tvControlLabel.setText(description==null?"":description);
    }

    private LinearLayout playbackHeading(){
        LinearLayout title=new LinearLayout(this);
        title.setOrientation(LinearLayout.VERTICAL);
        TextView name=PlayerControls.label(this,media.optString("title","Luma"),television?24:17,true);
        name.setMaxLines(1);
        name.setEllipsize(android.text.TextUtils.TruncateAt.END);
        title.addView(name);
        if(season>=0){
            JSONObject entry=media.optJSONObject("playbackEpisode");
            String label="T"+season+" · E"+episode;
            if(television&&entry!=null&&!entry.optString("name").isBlank())label+="  ·  "+entry.optString("name");
            else if(!television)label="Temporada "+season+" · Episodio "+episode;
            TextView episodeLabel=PlayerControls.label(this,label,television?16:12,false);
            episodeLabel.setTextColor(0xffceced0);
            episodeLabel.setSingleLine();
            episodeLabel.setEllipsize(android.text.TextUtils.TruncateAt.END);
            title.addView(episodeLabel);
        }
        return title;
    }

    private void arrangeToolbar(boolean wide){
        toolbar.setOrientation(wide?LinearLayout.HORIZONTAL:LinearLayout.VERTICAL);
        primaryControls.setLayoutParams(new LinearLayout.LayoutParams(wide?0:-1,-2,wide?1:0));
        secondaryControls.setLayoutParams(new LinearLayout.LayoutParams(wide?-2:-1,-2));
        secondaryControls.setGravity((wide?Gravity.END:Gravity.CENTER_HORIZONTAL)|Gravity.CENTER_VERTICAL);
    }

    private PlayerControls.Icon icon(LinearLayout row,String icon,String label,Runnable action){
        PlayerControls.Icon button=new PlayerControls.Icon(this,icon,label,action);
        row.addView(button,new LinearLayout.LayoutParams(dp(television?53:44),dp(television?55:48)));
        return button;
    }

    private PlayerControls.Icon tvIcon(LinearLayout row,String icon,String label,Runnable action){
        var button=new PlayerControls.Icon(this,icon,label,action);
        button.setOnFocusChangeListener((view,focused)->{
            if(focused)showTvControlLabel(view);
            else if(tvControlLabel!=null)showTvControlLabel(null);
        });
        var layout=new LinearLayout.LayoutParams(dp(48),dp(48));
        if(row==secondaryControls)layout.setMarginStart(dp(4));
        row.addView(button,layout);
        return button;
    }

    private void tvOptions(){
        var choices=new java.util.ArrayList<PlayerControls.Choice>();
        choices.add(new PlayerControls.Choice("Pantalla y calidad",false,this::displayOptions));
        if(host.isEmpty()&&!live)choices.add(new PlayerControls.Choice("Velocidad",false,this::speeds));
        choices.add(new PlayerControls.Choice("Conexión y fuentes",false,this::chooseSource));
        menu("Opciones de reproducción",choices);
    }

    private void togglePlayback(){if(player!=null){if(player.getPlayWhenReady())player.pause();else player.play();}}

    private void toggleMute(){
        if(player==null)return;
        if(player.getVolume()>0){volumeBeforeMute=player.getVolume();player.setVolume(0);}
        else player.setVolume(volumeBeforeMute);
        scheduleHide();
    }

    @Override public void onVolumeChanged(float volume){
        if(muteButton!=null)muteButton.update(volume==0?"muted":"audio",volume==0?"Activar sonido":"Silenciar");
    }

    private void seekBy(long offset){
        if(player==null||!player.isCurrentMediaItemSeekable())return;
        player.seekTo(Math.max(0,Math.min(player.getDuration(),player.getCurrentPosition()+offset)));
        scheduleHide();
    }

    private void updateClock(long position){
        if(television&&live)return;
        long duration=player.getDuration();
        long remaining=duration>0?Math.max(0,duration-position):0;
        long endSecond=television?(duration>0?(remaining+999)/1000:-1):duration/1000;
        if(position/1000==shownSecond&&endSecond==shownEndSecond)return;
        shownSecond=position/1000;
        shownEndSecond=endSecond;
        if(television){
            clock.setText(formatTime(position));
            String formatted=endSecond>=0?"−"+formatTime(endSecond*1000):"";
            if(!formatted.contentEquals(remainingClock.getText()))remainingClock.setText(formatted);
        }else clock.setText(duration>0?formatTime(position)+" / "+formatTime(duration):formatTime(position));
    }

    private long shownSecond=Long.MIN_VALUE, shownEndSecond=Long.MIN_VALUE;

    private static String formatTime(long time){
        long seconds=Math.max(0,time/1000);
        return seconds>=3600?String.format(java.util.Locale.ROOT,"%d:%02d:%02d",seconds/3600,seconds/60%60,seconds%60):
            String.format(java.util.Locale.ROOT,"%d:%02d",seconds/60,seconds%60);
    }

    private void scheduleHide(){
        handler.removeCallbacks(hideControls);
        if(!stopped&&controlsVisible&&player!=null&&activeMenu==null&&!scrubbing){
            if(pauseCardReady())handler.postDelayed(hideControls,2400);
            else if(player.isPlaying())handler.postDelayed(hideControls,television?6500:3300);
        }
    }

    @Override public boolean dispatchKeyEvent(android.view.KeyEvent event){
        if(!television||player==null)return super.dispatchKeyEvent(event);
        int key=event.getKeyCode();
        if(event.getAction()==KeyEvent.ACTION_UP&&key==tvCapturedKey){
            tvCapturedKey=KeyEvent.KEYCODE_UNKNOWN;
            if(tvSeekPosition!=C.TIME_UNSET)finishTvSeek();
            return true;
        }
        if(activeMenu!=null)return super.dispatchKeyEvent(event);
        if(event.getAction()==KeyEvent.ACTION_DOWN){
            boolean shortcutFocused=skip.hasFocus()||next.hasFocus();
            switch(key){
                case KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE,KeyEvent.KEYCODE_MEDIA_PLAY,KeyEvent.KEYCODE_MEDIA_PAUSE -> {
                    if(event.getRepeatCount()==0){
                        if(key==KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE)togglePlayback();
                        else player.setPlayWhenReady(key==KeyEvent.KEYCODE_MEDIA_PLAY);
                        revealTvControls(playButton);
                    }
                    return captureTvKey(key);
                }
                case KeyEvent.KEYCODE_MEDIA_REWIND,KeyEvent.KEYCODE_MEDIA_FAST_FORWARD -> {
                    previewTvSeek(key==KeyEvent.KEYCODE_MEDIA_REWIND?-tvSeekStep(event):tvSeekStep(event));
                    return captureTvKey(key);
                }
                case KeyEvent.KEYCODE_DPAD_LEFT,KeyEvent.KEYCODE_DPAD_RIGHT -> {
                    if((!controlsVisible&&!shortcutFocused)||tvCapturedKey==key){
                        previewTvSeek(key==KeyEvent.KEYCODE_DPAD_LEFT?-tvSeekStep(event):tvSeekStep(event));
                        return captureTvKey(key);
                    }
                }
                case KeyEvent.KEYCODE_DPAD_UP,KeyEvent.KEYCODE_DPAD_DOWN -> {
                    View shortcut=skip.isShown()?skip:next.isShown()?next:null;
                    if(key==KeyEvent.KEYCODE_DPAD_UP&&shortcut!=null&&!shortcutFocused){
                        shortcut.requestFocus();
                        scheduleHide();
                        return captureTvKey(key);
                    }
                    if(!controlsVisible){
                        revealTvControls(playButton);
                        return captureTvKey(key);
                    }
                }
                case KeyEvent.KEYCODE_DPAD_CENTER,KeyEvent.KEYCODE_ENTER -> {
                    if(event.getRepeatCount()>0)return true;
                    if(!controlsVisible&&!shortcutFocused){
                        if(tvSeekPosition!=C.TIME_UNSET)finishTvSeek();
                        else togglePlayback();
                        revealTvControls(playButton);
                        return captureTvKey(key);
                    }
                }
            }
            scheduleHide();
        }
        return super.dispatchKeyEvent(event);
    }

    private boolean captureTvKey(int key){
        tvCapturedKey=key;
        return true;
    }

    private void revealTvControls(View focus){
        if(!controlsVisible)setControls(true);
        focus.requestFocus();
        scheduleHide();
    }

    private static long tvSeekStep(KeyEvent event){
        return event.getRepeatCount()>=7?30000:10000;
    }

    private void previewTvSeek(long by){
        long duration=player.getDuration();
        if(!player.isCurrentMediaItemSeekable()||duration<=0)return;
        if(tvSeekPosition==C.TIME_UNSET)tvSeekOrigin=player.getCurrentPosition();
        long base=tvSeekPosition==C.TIME_UNSET?tvSeekOrigin:tvSeekPosition;
        tvSeekPosition=Math.max(0,Math.min(duration,base+by));
        int played=(int)(1000*tvSeekPosition/duration);
        long delta=tvSeekPosition-tvSeekOrigin;
        String offset=delta==0?"":(delta<0?"−":"+")+formatTime(Math.abs(delta));
        if(controlsVisible){
            timeline.setProgress(played);
            updateClock(tvSeekPosition);
            tvSeekHint.setVisibility(delta==0?View.GONE:View.VISIBLE);
            tvControlLabel.setVisibility(delta==0?View.VISIBLE:View.INVISIBLE);
            tvSeekHint.setText(offset);
            scheduleHide();
        }else{
            handler.removeCallbacks(hideTvSeek);
            tvSeekOverlay.show(formatTime(tvSeekPosition),offset,played);
            updateTvLowerChrome();
        }
        handler.removeCallbacks(commitTvSeek);
        handler.postDelayed(commitTvSeek,850);
    }

    private void finishTvSeek(){
        long position=tvSeekPosition;
        clearTvSeek();
        if(player!=null&&position!=C.TIME_UNSET&&player.isCurrentMediaItemSeekable())player.seekTo(position);
        if(tvSeekOverlay.getVisibility()==View.VISIBLE){
            handler.removeCallbacks(hideTvSeek);
            handler.postDelayed(hideTvSeek,1600);
        }
        scheduleHide();
    }

    private void clearTvSeek(){
        handler.removeCallbacks(commitTvSeek);
        tvSeekPosition=C.TIME_UNSET;
        tvSeekHint.setText("");
        tvSeekHint.setVisibility(View.GONE);
        tvControlLabel.setVisibility(View.VISIBLE);
    }

    private void dismissTvSeekOverlay(){
        handler.removeCallbacks(hideTvSeek);
        tvSeekOverlay.hide(false,this::updateTvLowerChrome);
    }

    @Override public void onBackPressed(){
        if(television&&tvSeekOverlay.getVisibility()==View.VISIBLE){
            clearTvSeek();
            dismissTvSeekOverlay();
            return;
        }
        if(television&&controlsVisible&&rendered&&player!=null&&player.isPlaying()){
            setControls(false);
            return;
        }
        super.onBackPressed();
    }

    private void setControls(boolean show){
        controlsVisible=show&&!locked&&!isInPictureInPictureMode();
        if(television&&controlsVisible)dismissTvSeekOverlay();
        for(View view:new View[]{actions,transport}){
            view.animate().cancel();
            boolean tvMotion=television&&view==transport&&android.animation.ValueAnimator.areAnimatorsEnabled();
            if(controlsVisible){
                boolean hidden=view.getVisibility()!=View.VISIBLE;
                view.setVisibility(View.VISIBLE);
                if(tvMotion){
                    if(hidden){view.setAlpha(0);view.setTranslationY(dp(9));}
                    view.animate().alpha(1).translationY(0).setDuration(170).start();
                }else if(hidden&&android.animation.ValueAnimator.areAnimatorsEnabled()){
                    view.setAlpha(0);
                    view.animate().alpha(1).setDuration(160).start();
                }else view.setAlpha(1);
            }else if(tvMotion&&view.getVisibility()==View.VISIBLE){
                view.animate().alpha(0).translationY(dp(9)).setDuration(120).withEndAction(()->{
                    if(!controlsVisible){view.setVisibility(View.INVISIBLE);updateSubtitleSpace();}
                }).start();
            }else view.setVisibility(View.INVISIBLE);
        }
        countdown.setVisibility(locked||isInPictureInPictureMode()?View.GONE:View.VISIBLE);
        if(television){
            showTvControlLabel(controlsVisible?getCurrentFocus():null);
            updateTvLowerChrome();
        }
        handler.removeCallbacks(updateTransport);
        if(controlsVisible&&!stopped)handler.post(updateTransport);
        scheduleHide();
    }

    private boolean pauseCardReady(){
        return tvPauseCard!=null&&player!=null&&rendered&&!stopped&&!locked&&!providerNotice&&
            !player.getPlayWhenReady()&&player.getPlaybackState()==Player.STATE_READY&&!isInPictureInPictureMode();
    }

    private void updateTvPauseCard(){
        if(tvPauseCard!=null)tvPauseCard.show(pauseCardReady()&&!controlsVisible&&activeMenu==null&&
            roomChatDialog==null&&tvSeekOverlay.getVisibility()!=View.VISIBLE);
    }

    private void updateTvLowerChrome(){
        updateTvPauseCard();
        updateTvShortcuts();
        updateSubtitleSpace();
    }

    private void updateTvShortcuts(){
        if(countdown==null)return;
        var corner=(FrameLayout.LayoutParams)countdown.getLayoutParams();
        int margin=transport.getPaddingBottom()+dp(7);
        if(controlsVisible&&timeline.getTop()>0)margin=transport.getHeight()-timeline.getTop()+dp(4);
        else if(tvSeekOverlay.getVisibility()==View.VISIBLE){
            var seekLayout=(FrameLayout.LayoutParams)tvSeekOverlay.getLayoutParams();
            if(countdown.getWidth()+corner.rightMargin>(root.getWidth()-seekLayout.width)/2)
                margin=seekLayout.bottomMargin+seekLayout.height+dp(8);
        }
        if(corner.bottomMargin!=margin){corner.bottomMargin=margin;countdown.setLayoutParams(corner);}
        int titleInset=countdown.getMeasuredWidth();
        if(titleInset>0)titleInset+=dp(10);
        if(tvHeading.getPaddingEnd()!=titleInset)tvHeading.setPaddingRelative(0,0,titleInset,0);
    }

    private void updateSubtitleSpace(){
        if(subtitles==null||subtitles.getHeight()==0||root.getHeight()==0)return;
        int height=subtitles.getHeight();
        if(height!=subtitleTextHeight){
            subtitleTextHeight=height;
            subtitles.setFixedTextSize(android.util.TypedValue.COMPLEX_UNIT_PX,height*LumaSubtitles.TEXT_FRACTION);
        }
        int inset=0;
        int chromeTop=root.getHeight();
        if(transport.getVisibility()==View.VISIBLE){
            chromeTop-=transport.getHeight()+dp(8);
        }else if(television&&tvSeekOverlay.getVisibility()==View.VISIBLE){
            var seekLayout=(FrameLayout.LayoutParams)tvSeekOverlay.getLayoutParams();
            chromeTop-=seekLayout.bottomMargin+seekLayout.height+dp(6);
        }
        if(chromeTop<root.getHeight()){
            subtitleBounds.set(0,0,subtitles.getWidth(),height);
            root.offsetDescendantRectToMyCoords(subtitles,subtitleBounds);
            inset=Math.max(0,Math.min(height*2/3,subtitleBounds.bottom-chromeTop));
        }
        if(subtitles.getPaddingBottom()!=inset)subtitles.setPadding(0,0,0,inset);
    }

    private void findNext() {
        app.io.execute(()->{
            try{
                JSONArray episodes=app.catalog.details(media).optJSONArray("episodes");
                JSONObject candidate=null;
                long current=(long)season*100000+episode, nearest=Long.MAX_VALUE;
                for(int i=0;episodes!=null&&i<episodes.length();i++){
                    JSONObject item=episodes.optJSONObject(i);
                    int seriesSeason=item.optInt("season"),number=item.optInt("episode");
                    long key=(long)seriesSeason*100000+number;
                    if(key>current&&key<nearest){nearest=key;candidate=item;}
                }
                JSONObject found=candidate;
                var watched=readEpisodeProgress();
                runOnUiThread(()->{
                    if(isDestroyed())return;
                    if(host.isEmpty())following=found;
                    episodeList=episodes;
                    episodeProgress=watched;
                    if(episodesButton!=null){
                        boolean available=host.isEmpty()&&episodes!=null&&episodes.length()>0;
                        episodesButton.setEnabled(available);
                        episodesButton.setAlpha(available?1f:.4f);
                    }
                });
            }catch(Exception ignored){}
        });
    }

    private void playNext() {
        if(following==null)return;
        save(true);
        returnToCatalog(new Intent().putExtra("nextMedia",media.toString()).putExtra("nextSeason",following.optInt("season"))
            .putExtra("nextEpisode",following.optInt("episode")));
    }

    @Override public void finish() {returnToCatalog(new Intent());}

    private void returnToCatalog(Intent result) {
        if(host!=null&&!host.isEmpty()){
            String leader=host;
            app.io.execute(()->{
                try{app.together.action("party-room-leave",new JSONObject().put("host",leader).put("playKey",key));}
                catch(Exception ignored){}
            });
        }
        save(true);
        if(finalProgress!=null)result.putExtra("progress",finalProgress.toString());
        setResult(RESULT_OK,result);
        super.finish();
    }

    private boolean isPlayableUri(Uri uri) {
        if(uri==null)return false;
        if("https".equals(uri.getScheme())||"http".equals(uri.getScheme())||"content".equals(uri.getScheme()))return true;
        if("luma-p2p".equals(uri.getScheme()))return uri.getHost()!=null&&uri.getHost().matches("[0-9a-f]{40}");
        if(!"file".equals(uri.getScheme())||uri.getPath()==null)return false;
        try{
            return new java.io.File(uri.getPath()).getCanonicalPath()
                .startsWith(getCacheDir().getCanonicalPath()+java.io.File.separator);
        }catch(java.io.IOException error){return false;}
    }

    @Override protected void onSaveInstanceState(Bundle out) {
        super.onSaveInstanceState(out);
        if(player!=null){out.putLong("position",player.getCurrentPosition());out.putBoolean("playing",player.getPlayWhenReady());}
    }

    private void load(long position,boolean autoplay) {
        if(player==null)return;
        if(television){
            clearTvSeek();
            dismissTvSeekOverlay();
        }
        sourceGeneration++;
        providerNotice=false;
        playbackSample=java.util.UUID.randomUUID().toString();
        healthyTicks=0;stalls=0;stalledAt=0;recordedStable=null;ignoreStallsUntil=0;
        sourceStartPosition=position;
        handler.removeCallbacks(startupTimeout);
        handler.removeCallbacks(bufferTimeout);
        tried.add(source.toString());
        try{updateTorrent();}
        catch(org.json.JSONException invalid){recover(position,autoplay);return;}
        final TorrentPlayback current=torrent;
        // Media servers often redirect a secure resolver URL to an HTTP CDN.
        // Keep this policy local to playback; catalog/API clients still require HTTPS.
        okhttp3.HttpUrl origin=okhttp3.HttpUrl.parse(source.toString());
        var mediaBuilder=app.net.client.newBuilder().followRedirects(true).followSslRedirects(true);
        JSONObject selected=selectedSource();
        JSONObject headers=selected==null?null:selected.optJSONObject("requestHeaders");
        String configuredPlexToken="";
        if(selected!=null&&PlexLibrary.ID.equals(selected.optString("providerId")))
            try{configuredPlexToken=app.plex.fileToken(okhttp3.HttpUrl.parse(source.toString()));}catch(Exception ignored){}
        final String plexToken=configuredPlexToken;
        if(!plexToken.isEmpty()&&origin!=null)mediaBuilder=app.net.plexTransport(origin)
            .followRedirects(true).followSslRedirects(true);
        if((headers!=null||!plexToken.isEmpty())&&origin!=null){
            mediaBuilder.addNetworkInterceptor(chain->{
                var request=chain.request().newBuilder();
                var target=chain.request().url();
                if(target.scheme().equals(origin.scheme())&&target.host().equals(origin.host())&&target.port()==origin.port()){
                    if(!plexToken.isEmpty()&&target.equals(origin))request.header("X-Plex-Token",plexToken).header("X-Plex-Client-Identifier","LumaAndroid");
                    if(headers!=null)for(var names=headers.keys();names.hasNext();){
                        String name=names.next(),value=headers.optString(name);
                        if(java.util.Set.of("accept","user-agent","referer","origin").contains(name.toLowerCase(java.util.Locale.ROOT))&&
                            value.length()<=512&&value.matches("[ -~]+"))request.header(name,value);
                    }
                }else{
                    // OkHttp can carry custom headers into a cross-origin redirect. Strip
                    // source credentials and provider headers before the redirected request.
                    request.removeHeader("Authorization").removeHeader("Cookie")
                        .removeHeader("X-Plex-Token").removeHeader("X-Plex-Client-Identifier");
                    if(headers!=null)for(var names=headers.keys();names.hasNext();)request.removeHeader(names.next());
                }
                return chain.proceed(request.build());
            });
        }
        var network=new OkHttpDataSource.Factory(mediaBuilder.build());
        initialTransfer=new InitialMediaTransfer(source);
        network.setTransferListener(initialTransfer);
        var factory=new DefaultDataSource.Factory(this,network);
        mediaFactory=new DefaultMediaSourceFactory(()->current==null?factory.createDataSource():
            new PlaybackDataSource(factory.createDataSource(),current.dataSource()));
        firstFrameSince=SystemClock.elapsedRealtime();rendered=false;playbackFacts=null;
        updateTvPauseCard();
        if(subtitles!=null)subtitles.setCues(java.util.Collections.emptyList());
        try{
            MediaItem.Builder item=new MediaItem.Builder().setUri(source);
            Uri subtitle=skipExternalSubtitles?null:selectedSubtitle();
            if(subtitle!=null){
                item.setSubtitleConfigurations(java.util.Collections.singletonList(new MediaItem.SubtitleConfiguration.Builder(subtitle)
                    .setMimeType(subtitleMimeType(subtitle)).setLanguage(subtitleLanguage(subtitle)).setSelectionFlags(C.SELECTION_FLAG_DEFAULT).build()));
            }
            if(selected!=null){
                String kind=selected.optString("kind");
                if(kind.equals("hls"))item.setMimeType(MimeTypes.APPLICATION_M3U8);
                if(kind.equals("dash"))item.setMimeType(MimeTypes.APPLICATION_MPD);
            }
            MediaSource base=mediaFactory.createMediaSource(item.build());
            if(audio!=null)base=new MergingMediaSource(base,mediaFactory.createMediaSource(MediaItem.fromUri(audio)));
            player.setMediaSource(base,Math.max(0,position));player.setPlayWhenReady(autoplay);
            loading.setVisibility(View.VISIBLE);status.setVisibility(View.GONE);player.prepare();
            if(autoplay){
                boolean fallback=hasAlternative();
                long startupWindow=current==null?(fallback?(television?15_000:12_000):25_000)
                    :(fallback?30_000:45_000);
                handler.postDelayed(startupTimeout,startupWindow);
            }
        }catch(Exception invalid){recover(position,autoplay);}
    }

    private String sourceIdentity(){
        JSONObject selected=selectedSource();
        String label=selected==null?"":selected.optString("provider").trim();
        if(label.isEmpty()&&selected!=null)label=selected.optString("name").trim();
        if(label.isEmpty()&&source!=null)label=source.getHost();
        if(label.isEmpty())label="La fuente";
        label=label.replaceAll("[\\r\\n\\t]"," ").trim();
        return label.length()>56?label.substring(0,56):label;
    }

    private String describePlaybackError(PlaybackException error){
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
        return sourceIdentity()+": "+reason+".";
    }

    private JSONObject selectedSource(){
        for(int i=0;i<alternatives.length();i++){
            JSONObject candidate=alternatives.optJSONObject(i);
            if(candidate!=null&&source.toString().equals(candidate.optString("url")))return candidate;
        }
        return null;
    }

    private Uri selectedSubtitle(){
        if(subtitle!=null)return subtitle;
        JSONObject selected=selectedSource();
        JSONArray tracks=selected==null?null:selected.optJSONArray("subtitles");
        String[] preferences=getIntent().getStringArrayExtra("subtitleLanguages");
        if(preferences==null)preferences=new String[]{"es-419","es","es-ES"};
        int best=Integer.MAX_VALUE;
        Uri match=null;
        for(int i=0;tracks!=null&&i<tracks.length();i++){
            JSONObject track=tracks.optJSONObject(i);
            if(track==null||track.optBoolean("forced"))continue;
            int rank=SubtitlePreference.rank(preferences,subtitleCode(track));
            if(rank>=best)continue;
            String address=Catalog.artwork(track.optString("url"));
            if(address.isEmpty())continue;
            best=rank;
            match=Uri.parse(address);
        }
        return match;
    }

    private String subtitleLanguage(Uri trackUri){
        if(subtitle!=null&&subtitle.equals(trackUri))return externalSubtitleLanguage;
        JSONArray tracks=selectedSource()==null?null:selectedSource().optJSONArray("subtitles");
        for(int i=0;tracks!=null&&i<tracks.length();i++){
            JSONObject entry=tracks.optJSONObject(i);
            if(entry!=null&&trackUri.toString().equals(Catalog.artwork(entry.optString("url"))))
                return subtitleCode(entry);
        }
        return null;
    }

    private static String subtitleMimeType(Uri uri) {
        String path=uri.getPath()==null?"":uri.getPath().toLowerCase(java.util.Locale.ROOT);
        if(path.endsWith(".ass")||path.endsWith(".ssa"))return MimeTypes.TEXT_SSA;
        if(path.endsWith(".vtt")||("commons.wikimedia.org".equals(uri.getHost())&&"/w/api.php".equals(path)
            &&"timedtext".equals(uri.getQueryParameter("action"))&&"vtt".equals(uri.getQueryParameter("trackformat"))))
            return MimeTypes.TEXT_VTT;
        return MimeTypes.APPLICATION_SUBRIP;
    }

    private static String subtitleCode(JSONObject entry){
        String language=entry.optString("lang",entry.optString("language")).replace('_','-');
        return SubtitlePreference.normalize(language);
    }

    private void updateTorrent() throws org.json.JSONException {
        if(torrent!=null) {
            TorrentPlayback previous=torrent;
            previous.cancel();
            app.artwork.execute(previous::close);
        }
        JSONObject selected=selectedSource();
        JSONObject position=new JSONObject().put("mediaId",media.optLong("id"));
        if(season>=0)position.put("season",season).put("episode",episode);
        torrent="luma-p2p".equals(source.getScheme())?
            new TorrentPlayback(this,"",selected==null?null:selected.optJSONArray("trackers"),selected,position):null;
    }

    @Override public void onPlaybackStateChanged(int state){
        if(player==null)return;
        loading.setVisibility(state==Player.STATE_BUFFERING||state==Player.STATE_IDLE&&!rendered?View.VISIBLE:View.GONE);
        monitorBuffer();
        updateTvPauseCard();
        scheduleHide();
        if(state==Player.STATE_READY){
            int generation=sourceGeneration;
            if(nuveNotice(selectedSource(),player.getDuration())){
                if(!providerNotice){
                    providerNotice=true;
                    boolean autoplay=player.getPlayWhenReady();
                    player.pause();
                    playbackFailure="Nuve+ envió un aviso en lugar del video. Revisa el límite de reproducción.";
                    handler.post(()->{
                        if(player!=null&&!stopped&&generation==sourceGeneration)recover(sourceStartPosition,autoplay);
                    });
                }
                return;
            }
            handler.post(()->checkTracks(generation));
            requestSegments();
        }
        if(state==Player.STATE_ENDED&&!providerNotice){
            save(true);
            if(following!=null){
                offerNext=true;
                if(isInPictureInPictureMode())refreshPip();
                else if(!locked)next.setVisibility(View.VISIBLE);
            }
        }
    }

    private void checkTracks(int generation){
        if(player==null||stopped||generation!=sourceGeneration||player.getPlaybackState()!=Player.STATE_READY)return;
        Tracks tracks=player.getCurrentTracks();
        if(!tracks.isTypeSelected(C.TRACK_TYPE_VIDEO)){
            if(tracks.containsType(C.TRACK_TYPE_VIDEO)){
                playbackFailure="El dispositivo no pudo abrir la pista de vídeo.";
                recover(sourceStartPosition,player.getPlayWhenReady());
                return;
            }
            handler.removeCallbacks(startupTimeout);
            loading.setVisibility(View.GONE);
            showGesture("Esta fuente solo tiene audio");
        }else if(!tracks.isTypeSelected(C.TRACK_TYPE_AUDIO))showGesture("Sin pista de audio disponible");
        playbackFailure="";
    }

    @Override public void onPlayWhenReadyChanged(boolean ready,int reason){
        playButton.update(ready?"pause":"play",ready?"Pausar":"Reproducir");
        if(!ready)setControls(true);
        updateTvPauseCard();
        monitorBuffer();
        if(isInPictureInPictureMode())refreshPip();
        if(!stopped&&activeProfile!=null&&activeProfile.equals(host))handler.post(this::party);
    }

    @Override public void onIsPlayingChanged(boolean playing){scheduleHide();}

    private void monitorBuffer(){
        boolean waiting=rendered&&player.getPlayWhenReady()&&player.getPlaybackState()==Player.STATE_BUFFERING;
        long now=SystemClock.elapsedRealtime();
        if(!waiting){
            handler.removeCallbacks(bufferTimeout);
            if(stalledAt!=0&&now-stalledAt>=1800&&now>=ignoreStallsUntil&&player.getPlayWhenReady())stalls++;
            stalledAt=0;
        }else if(stalledAt==0){
            stalledAt=now;
            long threshold=stalls>0?(torrent==null?4200:8300):(torrent==null?10000:18000);
            handler.postDelayed(bufferTimeout,Math.max(threshold,ignoreStallsUntil-now+threshold));
        }
    }

    @Override public void onPositionDiscontinuity(Player.PositionInfo before,Player.PositionInfo after,int reason){
        if(reason!=Player.DISCONTINUITY_REASON_SEEK)return;
        stalledAt=0;stalls=0;
        ignoreStallsUntil=SystemClock.elapsedRealtime()+3800;
        handler.removeCallbacks(bufferTimeout);
        if(player!=null)monitorBuffer();
    }

    private void recordSourceHealth(boolean stable){
        if(recordedStable!=null&&(!recordedStable||stable))return;
        JSONObject candidate=selectedSource();
        String provider=candidate==null?"":candidate.optString("providerId");
        if(provider.isEmpty())return;
        recordedStable=stable;
        String sample=playbackSample;
        app.writes.execute(()->{try{PlaybackHealth.save(app.store,provider,sample,stable);}catch(Exception ignored){}});
    }

    private final Runnable updateTransport=new Runnable(){
        @Override public void run(){
            if(player==null||stopped)return;
            if(controlsVisible&&!scrubbing&&tvSeekPosition==C.TIME_UNSET){
                long duration=player.getDuration();
                long position=player.getCurrentPosition();
                if(!television)timeline.setEnabled(player.isCurrentMediaItemSeekable()&&duration>0);
                timeline.setProgress(duration>0?(int)(1000*position/duration):0);
                timeline.setSecondaryProgress(duration>0?(int)(1000*player.getBufferedPosition()/duration):0);
                updateClock(position);
            }
            handler.postDelayed(this,television&&!player.isPlaying()?500:250);
        }
    };
    @Override public void onRenderedFirstFrame(){
        if(providerNotice)return;
        handler.removeCallbacks(startupTimeout);
        boolean first=!rendered;
        rendered=true;loading.setVisibility(View.GONE);
        updateTvPauseCard();
        scheduleHide();
        if(first){
            long request=getIntent().getLongExtra("playRequestedAt",-1);
            if(startupDuration<0&&request>=0)startupDuration=SystemClock.elapsedRealtime()-request;
            if(season>=0&&!episodeLookupStarted){episodeLookupStarted=true;findNext();}
            playbackFacts=readPlaybackFacts();
            if(playbackFacts!=null)save(true);
        }
        long firstByte=initialTransfer==null?-1:initialTransfer.firstByteMs;
        getSharedPreferences("luma",MODE_PRIVATE).edit().putString("diagnostic",
            "Primer fotograma: "+(SystemClock.elapsedRealtime()-firstFrameSince)+" ms"+
            (firstByte>=0?"\nPrimer byte del medio: "+firstByte+" ms":"")+"\nReintentos: "+retries
            +"\nMemoria Java: "+((Runtime.getRuntime().totalMemory()-Runtime.getRuntime().freeMemory())/1048576)+" MiB").apply();
    }

    private boolean episodeLookupStarted;
    private long startupDuration=-1;

    private JSONObject readPlaybackFacts(){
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
            JSONObject selected=selectedSource();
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

    private static final class InitialMediaTransfer implements TransferListener {
        private final Uri initialUri;
        private long requestedAt=-1;
        private volatile long firstByteMs=-1;
        private volatile long lastNetworkByteAt=-1;

        InitialMediaTransfer(Uri uri) {
            initialUri=uri;
        }

        @Override public void onTransferInitializing(DataSource data,DataSpec request,boolean network) {
            if(network&&requestedAt<0&&initialUri.equals(request.uri))requestedAt=SystemClock.elapsedRealtime();
        }
        @Override public void onTransferStart(DataSource data,DataSpec request,boolean network) {}
        @Override public void onBytesTransferred(DataSource data,DataSpec request,boolean network,int bytes) {
            if(network&&bytes>0){
                long now=SystemClock.elapsedRealtime();
                lastNetworkByteAt=now;
                if(requestedAt>=0&&firstByteMs<0&&initialUri.equals(request.uri))firstByteMs=now-requestedAt;
            }
        }
        @Override public void onTransferEnd(DataSource data,DataSpec request,boolean network) {}
        boolean hasRecentNetworkProgress(long now,long withinMs){return lastNetworkByteAt>0&&now-lastNetworkByteAt<withinMs;}
    }
    @Override public void onPlayerError(PlaybackException error){
        if(player==null||stopped)return;
        long position=player.getCurrentPosition();boolean wasPlaying=player.getPlayWhenReady();
        boolean decodingError=error.errorCode>=4001&&error.errorCode<=4006;
        playbackFailure=decodingError?sourceIdentity()+": el dispositivo no pudo decodificar esta edición."
            :describePlaybackError(error);
        android.util.Log.w("LumaPlayback",playbackFailure);
        if(decodingError&&error instanceof ExoPlaybackException renderer&&renderer.rendererFormat!=null){
            String mime=renderer.rendererFormat.sampleMimeType;
            if(mime!=null&&!softwarePreferred&&FfmpegLibrary.supportsFormat(mime)&&retriedCodecs.add(mime)){
                player.stop();
                load(rendered?position:sourceStartPosition,wasPlaying);
                return;
            }
        }
        if(!decodingError&&!rendered&&!skipExternalSubtitles&&selectedSubtitle()!=null){
            skipExternalSubtitles=true;
            load(position,wasPlaying);
            return;
        }
        recover(rendered?position:sourceStartPosition,wasPlaying);
    }

    private void recover(long position,boolean autoplay){
        recoveryPosition=position;
        resumeOnRecovery=autoplay;
        handler.removeCallbacks(startupTimeout);
        retries++;
        if(++attempts>=5){showError();return;}
        if(tryAnother(position,autoplay))return;
        showError();
    }

    private boolean hasAlternative(){
        for(int i=0;i<alternatives.length();i++){
            JSONObject alternative=alternatives.optJSONObject(i);
            if(alternative==null)continue;
            String url=alternative.optString("url");
            if(!tried.contains(url)&&isPlayableUri(Uri.parse(url)))return true;
        }
        return false;
    }

    private boolean tryAnother(long position,boolean autoplay){
        JSONObject selected=selectedSource();
        String previous=selected==null?"":selected.optString("provider");
        boolean fromNuve=isNuve(selected);
        Uri next=null,sameOrigin=null;
        for(int i=0;i<alternatives.length();i++){
            JSONObject alternative=alternatives.optJSONObject(i);
            if(alternative==null)continue;
            String url=alternative.optString("url");
            Uri candidate=Uri.parse(url);
            if(tried.contains(url)||!isPlayableUri(candidate))continue;
            if(!fromNuve&&isNuve(alternative)){next=candidate;break;}
            if(previous.equals(alternative.optString("provider"))){
                if(sameOrigin==null)sameOrigin=candidate;
            }else if(next==null)next=candidate;
        }
        if(next==null)next=sameOrigin;
        if(next==null)return false;
        clearEditionTracks();
        retriedCodecs.clear();
        source=next;skipExternalSubtitles=false;load(position,autoplay);return true;
    }

    static boolean nuveNotice(JSONObject source,long durationMs){
        if(durationMs<=0||durationMs>25000||!isNuve(source))return false;
        return source.optLong("sizeBytes")>=100L*1024*1024||
            java.util.regex.Pattern.compile("(?i)\\b[0-9]+(?:[.,][0-9]+)?\\s*(?:GB|GiB)\\b").matcher(source.optString("name")).find();
    }

    private static boolean isNuve(JSONObject source){
        return source!=null&&("943f5671-9627-433f-87db-1f11b8bb4197".equals(source.optString("providerId"))
            ||source.optString("provider").matches("(?i)^nuve\\s*\\+.*"));
    }

    private void showError(){
        handler.removeCallbacks(startupTimeout);
        handler.removeCallbacks(bufferTimeout);
        player.stop();
        loading.setVisibility(View.GONE);
        status.setText((playbackFailure.isBlank()?"Las fuentes probadas no pudieron reproducirse.":playbackFailure)
            +"\nToca para elegir otra fuente.");status.setVisibility(View.VISIBLE);
        status.setOnClickListener(v->chooseSource());
        setControls(true);
    }

    private final Runnable tick=new Runnable(){
        public void run(){
            if(player==null)return;
            save(false);
            if(!stopped&&rendered&&player.isPlaying()&&player.getTotalBufferedDuration()>=3500&&++healthyTicks==10&&stalls<2)
                recordSourceHealth(true);
            if(!stopped)app.syncIfDue();
            if((segments!=null||following!=null)&&!locked)updateSkip();
            handler.postDelayed(this,1800);
        }
    };
    private final Runnable partyTick=new Runnable(){
        @Override public void run(){
            if(player==null||host.isEmpty()||stopped&&!isInPictureInPictureMode())return;
            party();
            handler.postDelayed(this,800);
        }
    };

    private void requestSegments(){
        long duration=player.getDuration();
        if(duration<=0||segmentRequested||!media.optString("imdb").matches("tt[0-9]{7,10}"))return;
        segmentRequested=true;
        app.io.execute(()->{
            try{
                JSONObject query=new JSONObject().put("type",media.optString("type")).put("imdb_id",media.optString("imdb")).put("duration_ms",duration);
                if(season>=0)query.put("season",season).put("episode",episode);
                if(media.optJSONArray("genres")!=null&&media.optJSONArray("genres").toString().matches(".*\\b16\\b.*"))query.put("anime","1");
                JSONObject data=new JSONObject(app.core().call("segments",query));
                runOnUiThread(()->{segments=data;if(player!=null)updateSkip();});
            }catch(Exception ignored){}
        });
    }

    private boolean skipPending;
    private void updateSkip(){
        if(skipPending||player==null)return;
        skipPending=true;
        double seconds=player.getCurrentPosition()/1000.0,duration=player.getDuration()/1000.0;
        app.io.execute(()->{
            JSONObject result=null;boolean showNext=false;
            try{
                String value=app.core().call("skip",segments==null?JSONObject.NULL:segments,seconds,duration);
                if(!value.equals("null"))result=new JSONObject(value);
                if(following!=null)showNext=!app.core().call("next",segments==null?JSONObject.NULL:segments,seconds,duration,false).equals("null");
            }
            catch(Exception ignored){}
            var target=result;boolean offerNext=showNext;
            runOnUiThread(()->{
                skipPending=false;
                if(player==null||locked)return;
                boolean nextAvailable=offerNext||following!=null&&player.getPlaybackState()==Player.STATE_ENDED;
                boolean changed=offerSkip!=(target!=null)||this.offerNext!=nextAvailable;
                offerSkip=target!=null;this.offerNext=nextAvailable;
                if(target!=null){skipTarget=(long)(target.optDouble("target")*1000);skip.setText(target.optString("label"));}
                if(isInPictureInPictureMode()){
                    if(changed)refreshPip();
                }else{
                    skip.setVisibility(offerSkip?View.VISIBLE:View.GONE);
                    next.setVisibility(nextAvailable?View.VISIBLE:View.GONE);
                }
            });
        });
    }

    private void party(){
        if(partyPending||player==null||host.isEmpty())return;
        boolean ready=player.getPlaybackState()==Player.STATE_READY;
        boolean playerDurationKnown=player.getDuration()>0;
        partyPending=true;
        double seconds=player.getCurrentPosition()/1000.0;
        boolean paused=!player.getPlayWhenReady();
        app.io.execute(()->{
            JSONObject correction=null;boolean gone=false;
            JSONObject presence=null;
            try{
                if((ready||paused&&playerDurationKnown)&&activeProfile.equals(host)){
                    long now=SystemClock.elapsedRealtime();
                    double expected=partySentSeconds+(partySentPaused?0:(now-partySentAt)/1000.0);
                    if(now-partySentAt>=4200||paused!=partySentPaused||Math.abs(expected-seconds)>1.25){
                        app.together.parties("party-state",new JSONObject().put("playKey",key)
                            .put("seconds",Math.round(seconds*1000)/1000.0).put("paused",paused));
                        partySentAt=now;partySentSeconds=seconds;partySentPaused=paused;
                    }
                }else if(ready){
                    JSONArray rooms=app.together.parties("party-list",new JSONObject());
                    JSONObject latest=null;
                    for(int i=0;i<rooms.length();i++){
                        JSONObject candidate=rooms.optJSONObject(i);
                        if(host.equals(candidate.optString("host"))&&key.equals(candidate.optString("playKey")))latest=candidate;
                    }
                    if(latest!=null){
                        long received=SystemClock.elapsedRealtime();
                        boolean joining=room==null;
                        if(joining||latest.optLong("serverTime")>room.optLong("serverTime")){room=latest;roomAt=received;}
                        var clock=new JSONObject().put("seconds",seconds).put("paused",paused);
                        String value=app.core().call("party",room,clock,Math.max(0,received-roomAt),joining);
                        if(!value.equals("null"))correction=new JSONObject(value);
                    }else gone=true;
                }
            }catch(Exception ignored){}
            if(SystemClock.elapsedRealtime()-roomPresenceAt>=2200){
                roomPresenceAt=SystemClock.elapsedRealtime();
                try{presence=app.together.action("party-room-beat",new JSONObject().put("host",host).put("playKey",key));}
                catch(Exception ignored){}
            }
            var adjustment=correction;boolean ended=gone;var roomState=presence;
            runOnUiThread(()->{
                partyPending=false;
                if(player==null||stopped)return;
                if(roomState!=null)updateRoomPresence(roomState);
                if(ended){host="";Toast.makeText(this,"La sala se cerró.",Toast.LENGTH_SHORT).show();return;}
                if(adjustment!=null){
                    long desired=(long)(adjustment.optDouble("seconds")*1000);
                    boolean pausedNow=adjustment.optBoolean("paused");
                    boolean changed=player.getPlayWhenReady()==pausedNow;
                    if(changed&&pausedNow)player.pause();
                    if(Math.abs(desired-player.getCurrentPosition())>((changed||pausedNow)?250:550))player.seekTo(desired);
                    if(changed&&!pausedNow)player.play();
                }
                if(activeProfile.equals(host)&&paused!=!player.getPlayWhenReady()&&!stopped){
                    handler.post(this::party);
                }
            });
        });
    }

    private void openRoomChat(){
        if(host.isEmpty()||roomChatDialog!=null&&roomChatDialog.isShowing())return;
        String leader=getIntent().getStringExtra("hostName");
        roomChatDialog=RoomChatDialog.show(this,activeProfile,host,leader==null?"Anfitrión":leader,key);
        if(roomChatDialog!=null&&roomChatButton!=null){roomUnread=0;roomChatButton.setUnread(0);}
        if(roomChatDialog==null)showGesture("El chat está disponible en Ver juntos");
    }

    private void updateRoomPresence(JSONObject roomState){
        JSONArray members=roomState.optJSONArray("members"), departures=roomState.optJSONArray("departures"), messages=roomState.optJSONArray("messages");
        boolean chatClosed=roomChatDialog==null||!roomChatDialog.isShowing();
        if(messages!=null&&messages.length()>0){
            int index=-1;
            for(int i=messages.length()-1;i>=0;i--)if(lastRoomMessage.equals(messages.optJSONObject(i).optString("id"))){index=i;break;}
            int unread=0;
            for(int i=index+1;i<messages.length();i++)if(!activeProfile.equals(messages.optJSONObject(i).optString("author")))unread++;
            lastRoomMessage=messages.optJSONObject(messages.length()-1).optString("id");
            if(roomPresenceReady&&chatClosed&&unread>0){
                roomUnread+=unread;
                if(roomChatButton!=null)roomChatButton.setUnread(roomUnread);
                playChatTone(android.media.ToneGenerator.TONE_PROP_ACK);
            }
        }
        if(roomChatButton!=null&&members!=null)roomChatButton.setContentDescription("Chat de la sala · "+members.length()+" conectados · "+roomUnread+" sin leer");
        for(int i=0;departures!=null&&i<departures.length();i++){
            JSONObject departure=departures.optJSONObject(i);
            if(departure!=null&&roomDepartures.add(departure.optString("event"))&&roomPresenceReady&&
                !isInPictureInPictureMode()&&chatClosed){
                showGesture(departure.optString("name")+" salió de la sala.");
                handler.removeCallbacks(hideGesture);
                handler.postDelayed(hideGesture,4200);
                playChatTone(android.media.ToneGenerator.TONE_PROP_PROMPT);
            }
        }
        roomPresenceReady=true;
    }
    private void playChatTone(int tone){
        if(!getIntent().getBooleanExtra("interfaceSounds",true))return;
        try{
            if(chatTone==null)chatTone=new android.media.ToneGenerator(android.media.AudioManager.STREAM_MUSIC,22);
            chatTone.startTone(tone,140);
        }catch(RuntimeException ignored){}
    }
    private void save(boolean force){
        if(media!=null&&media.optBoolean("live"))return;
        if(providerNotice)return;
        if(player==null||media.optLong("id")<=0||player.getDuration()<=0)return;
        long now=SystemClock.elapsedRealtime();
        if(!force&&(stopped||now-lastSaved<9000))return;
        lastSaved=now;
        try{
            String platform=media.optString("platform","library");
            JSONObject progress=new JSONObject().put("key",key).put("platform",platform)
                .put("seconds",player.getCurrentPosition()/1000.0).put("duration",player.getDuration()/1000.0)
                .put("updatedAt",java.time.Instant.now().toString()).put("media",media);
            if(season>=0)progress.put("season",season).put("episode",episode);
            if(playbackFacts!=null)progress.put("playback",playbackFacts);
            finalProgress=progress;
            boolean cloud=app.together.connected()&&activeProfile.equals(app.together.profile());
            String bucket="progress:"+activeProfile, id=key;
            String payload=progress.toString();
            app.writes.execute(()->{
                try{
                    var saved=new JSONObject(payload);
                    if(!saved.has("playback")){
                        var previous=app.store.get(bucket,id);
                        if(previous!=null)saved.put("playback",previous.optJSONObject("playback"));
                    }
                    app.store.put(bucket,id,saved,cloud);
                }catch(org.json.JSONException ignored){}
            });
        }catch(Exception ignored){}
    }

    @Override public void onStart(){
        super.onStart();stopped=false;
        if(player!=null&&userPaused){player.play();userPaused=false;}
        updateTvPauseCard();
        scheduleHide();
        handler.removeCallbacks(updateTransport);if(controlsVisible)handler.post(updateTransport);
        handler.removeCallbacks(partyTick);if(!host.isEmpty())handler.post(partyTick);
        handler.removeCallbacks(tick);handler.post(tick);
    }
    @Override public void onStop(){
        save(true);stopped=true;
        handler.removeCallbacks(hideControls);
        updateTvPauseCard();
        if(tvSeekOverlay!=null){
            clearTvSeek();
            dismissTvSeekOverlay();
            tvCapturedKey=KeyEvent.KEYCODE_UNKNOWN;
        }
        handler.removeCallbacks(updateTransport);
        if(!isInPictureInPictureMode()){
            handler.removeCallbacks(tick);
            handler.removeCallbacks(partyTick);
        }
        if(player!=null&&!isInPictureInPictureMode()){userPaused=player.getPlayWhenReady()&&!isFinishing();player.pause();}
        super.onStop();
    }
    @Override public void onDestroy(){
        if(roomChatDialog!=null)roomChatDialog.dismiss();
        if(chatTone!=null)chatTone.release();
        handler.removeCallbacksAndMessages(null);
        if(pipReceiverRegistered)unregisterReceiver(pipReceiver);
        if(torrent!=null)torrent.cancel();
        if(player!=null){player.release();player=null;}
        if(torrent!=null){app.artwork.execute(torrent::close);torrent=null;}
        if(adjustedSubtitle!=null)adjustedSubtitle.delete();
        if(subsenseSubtitle!=null)subsenseSubtitle.delete();
        super.onDestroy();
    }

    @Override public void onUserLeaveHint(){
        super.onUserLeaveHint();
        if(!television&&player!=null&&player.isPlaying())pip();
    }

    private void pip(){
        if(television||player==null||!getPackageManager().hasSystemFeature("android.software.picture_in_picture")||isInPictureInPictureMode())return;
        try{
            enterPictureInPictureMode(pipParams());
        }catch(IllegalStateException|IllegalArgumentException ignored){}
    }

    private PictureInPictureParams pipParams(){
        Rect area=new Rect();
        VideoSize size=player.getVideoSize();
        float aspect=size.width>0&&size.height>0?(size.width*size.pixelWidthHeightRatio)/size.height:16f/9;
        int ratio=Math.round(Math.max(.43f,Math.min(2.38f,aspect))*1000);
        View video=surface.getVideoSurfaceView();
        (video==null?surface:video).getGlobalVisibleRect(area);
        var options=new java.util.ArrayList<RemoteAction>();
        boolean playing=player.getPlayWhenReady();
        options.add(pipAction(1,playing?"Pausar":"Reproducir",playing?android.R.drawable.ic_media_pause:android.R.drawable.ic_media_play));
        if(offerSkip)options.add(pipAction(2,skip.getText().toString(),android.R.drawable.ic_media_ff));
        if(offerNext)options.add(pipAction(3,"Siguiente episodio",android.R.drawable.ic_media_next));
        PictureInPictureParams.Builder parameters=new PictureInPictureParams.Builder()
            .setAspectRatio(new Rational(ratio,1000)).setActions(options);
        if(!area.isEmpty())parameters.setSourceRectHint(area);
        return parameters.build();
    }

    private RemoteAction pipAction(int control,String label,int icon){
        Intent intent=new Intent(PIP_ACTION).setPackage(getPackageName()).putExtra("control",control);
        var pending=PendingIntent.getBroadcast(this,control,intent,PendingIntent.FLAG_UPDATE_CURRENT|PendingIntent.FLAG_IMMUTABLE);
        return new RemoteAction(android.graphics.drawable.Icon.createWithResource(this,icon),label,label,pending);
    }

    private void refreshPip(){
        try{setPictureInPictureParams(pipParams());}
        catch(IllegalStateException|IllegalArgumentException ignored){}
    }
    @Override public void onPictureInPictureModeChanged(boolean enabled,Configuration configuration){
        super.onPictureInPictureModeChanged(enabled,configuration);
        if(enabled&&activeMenu!=null)activeMenu.dismiss();
        lock.setVisibility(!enabled&&locked?View.VISIBLE:View.GONE);
        setControls(!enabled);
        if(enabled){skip.setVisibility(View.GONE);next.setVisibility(View.GONE);}
        else updateSkip();
    }

    private void toggleLock(){
        locked=!locked;
        lock.setVisibility(locked?View.VISIBLE:View.GONE);
        setControls(!locked);
        if(!locked)updateSkip();
    }

    private void menu(String title,java.util.List<PlayerControls.Choice> choices){
        trackMenuRequest++;
        if(activeMenu!=null)activeMenu.dismiss();
        View previousFocus=getCurrentFocus();
        boolean top=title.equals("Conexión y fuentes")||title.equals("Información de reproducción");
        Dialog dialog=PlayerControls.menu(this,title,choices,top?actions:transport,top);
        activeMenu=dialog;
        handler.removeCallbacks(hideControls);
        dialog.setOnDismissListener(window->{
            if(activeMenu==dialog){
                activeMenu=null;
                if(television){
                    if(previousFocus!=null&&previousFocus.isShown())previousFocus.requestFocus();
                    else playButton.requestFocus();
                }
                scheduleHide();
            }
        });
    }

    private void displayOptions(){
        if(player==null)return;
        var options=new java.util.ArrayList<PlayerControls.Choice>();
        options.add(new PlayerControls.Choice("Calidad de vídeo",false,()->tracks(C.TRACK_TYPE_VIDEO)));
        boolean landscape=getResources().getConfiguration().orientation==Configuration.ORIENTATION_LANDSCAPE;
        if(!television)options.add(new PlayerControls.Choice(landscape?"Girar a vertical":"Girar a horizontal",false,
            ()->setRequestedOrientation(landscape?android.content.pm.ActivityInfo.SCREEN_ORIENTATION_SENSOR_PORTRAIT:
                android.content.pm.ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE)));
        int fit=androidx.media3.ui.AspectRatioFrameLayout.RESIZE_MODE_FIT;
        int fill=androidx.media3.ui.AspectRatioFrameLayout.RESIZE_MODE_ZOOM;
        boolean zoom=surface.getResizeMode()==fill;
        options.add(new PlayerControls.Choice(zoom?"Ajustar imagen":"Llenar pantalla",false,()->surface.setResizeMode(zoom?fit:fill)));
        if(!television)options.add(new PlayerControls.Choice("Bloquear controles",false,this::toggleLock));
        menu("Pantalla y calidad",options);
    }

    private void playbackInfo(){
        Format video=player.getVideoFormat(), sound=player.getAudioFormat();
        JSONObject selected=selectedSource();
        String provider=selected==null?"Archivo local":selected.optString("provider", "Fuente");
        long buffered=Math.max(0,player.getBufferedPosition()-player.getCurrentPosition())/1000;
        var rows=java.util.List.of(
            PlayerControls.Choice.info(provider),
            PlayerControls.Choice.info(video==null?"Vídeo · sin pista activa":
                "Vídeo · "+video.width+" × "+video.height+" · "+mimeLabel(video)),
            PlayerControls.Choice.info(sound==null?"Audio · sin pista activa":
                "Audio · "+mimeLabel(sound)+(sound.channelCount>0?" · "+sound.channelCount+" canales":"")),
            PlayerControls.Choice.info("Búfer · "+buffered+" s"));
        if(startupDuration>=0){
            rows=new java.util.ArrayList<>(rows);
            rows.add(PlayerControls.Choice.info(String.format(java.util.Locale.ROOT,
                "De Reproducir al primer fotograma · %.2f s",startupDuration/1000.0)));
        }
        menu("Información de reproducción",rows);
    }

    private static String mimeLabel(Format format){
        String mime=format.sampleMimeType;
        return mime==null?"Códec desconocido":mime.substring(mime.indexOf('/')+1);
    }

    private float volumeBeforeMute=1;

    private String speedLabel(float speed){
        return java.text.NumberFormat.getNumberInstance(new java.util.Locale("es","MX")).format(speed)+"×";
    }

    private void speeds(){
        var options=new java.util.ArrayList<PlayerControls.Choice>();
        for(float speed:new float[]{.5f,.75f,1f,1.25f,1.5f,1.75f,2f})
            options.add(new PlayerControls.Choice(speed==1?"Normal · 1×":speedLabel(speed),
                player.getPlaybackParameters().speed==speed,()->player.setPlaybackSpeed(speed)));
        menu("Velocidad",options);
    }

    private void chooseSeason(){
        if(episodeList==null)return;
        var numbers=new java.util.TreeSet<Integer>();
        for(int i=0;i<episodeList.length();i++){
            JSONObject item=episodeList.optJSONObject(i);
            if(item!=null)numbers.add(item.optInt("season"));
        }
        if(numbers.size()==1){chooseEpisode(numbers.first());return;}
        var choices=new java.util.ArrayList<PlayerControls.Choice>();
        for(int number:numbers)
            choices.add(new PlayerControls.Choice(number==0?"Especiales":"Temporada "+number,number==season,()->chooseEpisode(number)));
        menu("Temporadas",choices);
    }

    private void chooseEpisode(int selectedSeason){
        if(episodeList==null)return;
        var items=new java.util.ArrayList<JSONObject>();
        for(int i=0;i<episodeList.length();i++){
            JSONObject item=episodeList.optJSONObject(i);
            if(item!=null&&item.optInt("season")==selectedSeason)items.add(item);
        }
        items.sort(java.util.Comparator.comparingInt(item->item.optInt("episode")));
        var choices=new java.util.ArrayList<PlayerControls.Choice>();
        String seasonName=selectedSeason==0?"Especiales":"Temporada "+selectedSeason;
        if(items.size()<episodeList.length())
            choices.add(new PlayerControls.Choice(seasonName,"Cambiar temporada",false,this::chooseSeason));
        else choices.add(PlayerControls.Choice.info(seasonName));
        for(JSONObject item:items){
            int number=item.optInt("episode");
            boolean current=season==selectedSeason&&number==episode;
            choices.add(new PlayerControls.Choice(number+". "+item.optString("title","Episodio "+number),"",current,()->{
                if(!current)returnToCatalog(new Intent().putExtra("nextMedia",media.toString())
                    .putExtra("nextSeason",selectedSeason).putExtra("nextEpisode",number));
            },episodeProgress.getOrDefault((long)selectedSeason*100000+number,0d)));
        }
        menu("Episodios",choices);
    }

    private java.util.Map<Long,Double> readEpisodeProgress(){
        var watched=new java.util.HashMap<Long,Double>();
        JSONArray progress=app.store.list("progress:"+activeProfile);
        String platform=media.optString("platform","library");
        long titleId=media.optLong("id");
        for(int i=0;i<progress.length();i++){
            JSONObject item=progress.optJSONObject(i);
            if(item==null||!platform.equals(item.optString("platform","library")))continue;
            JSONObject title=item.optJSONObject("media");
            double duration=item.optDouble("duration",0);
            if(title!=null&&title.optLong("id")==titleId&&duration>0){
                long episodeKey=item.optLong("season",-1)*100000+item.optLong("episode");
                watched.putIfAbsent(episodeKey,Math.max(0,Math.min(1,item.optDouble("seconds",0)/duration)));
            }
        }
        return watched;
    }

    private void chooseSource(){
        if(player==null)return;
        var choices=new java.util.ArrayList<PlayerControls.Choice>();
        if(television)choices.add(new PlayerControls.Choice("Información de reproducción",false,this::playbackInfo));
        JSONObject selected=selectedSource();
        for(int i=0;i<alternatives.length();i++){
            JSONObject option=alternatives.optJSONObject(i);
            if(option==null)continue;
            JSONObject presentation=option.optJSONObject("presentation");
            String provider=option.optString("provider","Fuente");
            String release=option.optString("name","");
            String meta=presentation==null?"":presentation.optString("meta","");
            JSONArray languages=presentation==null?null:presentation.optJSONArray("languages");
            var names=new java.util.LinkedHashSet<String>();
            for(int n=0;languages!=null&&n<languages.length();n++){
                names.add(trackName(languages.optString(n)));
            }
            names.remove("Sin identificar");
            if(!names.isEmpty())meta+=(meta.isBlank()?"":" · ")+String.join(" · ",names);
            if(!release.equalsIgnoreCase(provider)&&!release.isBlank())
                meta+=(meta.isBlank()?"":"\n")+release.replaceAll("\\s+"," ").trim();
            choices.add(new PlayerControls.Choice(provider,meta,option==selected,
                ()->switchSource(Uri.parse(option.optString("url")))));
        }
        choices.add(new PlayerControls.Choice("Reintentar esta fuente",false,()->switchSource(source)));
        if(FfmpegLibrary.isAvailable())choices.add(new PlayerControls.Choice(
            softwarePreferred?"Decodificación automática":"Probar decodificación por software",false,()->{
                long position=player.getCurrentPosition();
                boolean autoplay=player.getPlayWhenReady()||status.getVisibility()==View.VISIBLE;
                softwarePreferred=!softwarePreferred;retriedCodecs.clear();
                player.stop();
                retries=0;attempts=0;skipExternalSubtitles=false;tried.clear();
                load(position,autoplay);
            }));
        if(!television)choices.add(new PlayerControls.Choice("Información de reproducción",false,this::playbackInfo));
        menu("Conexión y fuentes",choices);
    }

    private void switchSource(Uri candidate){
        if(player==null||!isPlayableUri(candidate))return;
        if(!source.equals(candidate)){clearEditionTracks();retriedCodecs.clear();}
        source=candidate;
        retries=0;attempts=0;skipExternalSubtitles=false;tried.clear();playbackFailure="";
        load(player.getCurrentPosition(),player.getPlayWhenReady()||status.getVisibility()==View.VISIBLE);
    }

    private void clearEditionTracks(){
        audio=null;subtitle=null;subtitleOriginal=null;
        subsenseTracks=null;
        subsenseSelection="";
        if(subsenseSubtitle!=null){subsenseSubtitle.delete();subsenseSubtitle=null;}
        player.setTrackSelectionParameters(player.getTrackSelectionParameters().buildUpon().clearOverrides().build());
    }

    @Override public void onCues(androidx.media3.common.text.CueGroup group){
        if(subtitles!=null)subtitles.setCues(LumaSubtitles.style(group.cues));
    }

    private static String trackName(String code){
        if(code.equals("es-419"))return "Esp. Lat.";
        if(code.equals("es-ES"))return "Esp. España";
        if(code.isBlank()||code.equals("und"))return "Sin identificar";
        String name=java.util.Locale.forLanguageTag(code).getDisplayLanguage(new java.util.Locale("es"));
        return name.isBlank()||name.equals(code)?"Sin identificar":
            name.substring(0,1).toUpperCase(new java.util.Locale("es"))+name.substring(1);
    }

    private record TrackOption(Tracks.Group group,int index,Format format){}
    private int trackMenuRequest;

    private void tracks(int type){
        if(player==null)return;
        var available=new java.util.ArrayList<TrackOption>();
        var labels=new JSONArray();
        for(Tracks.Group group:player.getCurrentTracks().getGroups()){
            if(group.getType()!=type)continue;
            for(int i=0;i<group.length;i++){
                if(!group.isTrackSupported(i))continue;
                Format format=group.getTrackFormat(i);
                available.add(new TrackOption(group,i,format));
                try{labels.put(new JSONObject().put("language",format.language).put("label",format.label));}
                catch(org.json.JSONException invalid){labels.put(new JSONObject());}
            }
        }
        int generation=sourceGeneration, request=++trackMenuRequest;
        if(type==C.TRACK_TYPE_VIDEO||available.isEmpty()){showTracks(type,available,new JSONArray());return;}
        app.artwork.execute(()->{
            JSONArray resolved;
            try{resolved=new JSONArray(app.core().call("track-languages",labels));}
            catch(Exception unavailable){resolved=new JSONArray();}
            JSONArray languages=resolved;
            runOnUiThread(()->{
                if(player!=null&&!isFinishing()&&generation==sourceGeneration&&request==trackMenuRequest)
                    showTracks(type,available,languages);
            });
        });
    }

    private void showTracks(int type,java.util.List<TrackOption> available,JSONArray languages){
        boolean text=type==C.TRACK_TYPE_TEXT;
        boolean video=type==C.TRACK_TYPE_VIDEO;
        var choices=new java.util.ArrayList<PlayerControls.Choice>();
        var selection=player.getTrackSelectionParameters();
        boolean disabled=selection.disabledTrackTypes.contains(type);
        boolean overridden=selection.overrides.values().stream().anyMatch(option->option.getType()==type);
        choices.add(new PlayerControls.Choice(text?"Automáticos":"Automático",!disabled&&!overridden&&(!text||subtitleOriginal==null),()->{
            player.setTrackSelectionParameters(player.getTrackSelectionParameters().buildUpon()
                .clearOverridesOfType(type).setTrackTypeDisabled(type,false).build());
            if(text&&subtitleOriginal!=null){
                subtitleOriginal=null;subtitle=null;
                load(player.getCurrentPosition(),player.getPlayWhenReady());
            }
        }));
        if(text)choices.add(new PlayerControls.Choice("Desactivados",disabled,()->player.setTrackSelectionParameters(
            player.getTrackSelectionParameters().buildUpon().setTrackTypeDisabled(type,true).build())));
        var counts=new java.util.HashMap<String,Integer>();
        for(int i=0;i<available.size();i++)counts.merge(languages.optString(i,"und"),1,Integer::sum);
        var ordinals=new java.util.HashMap<String,Integer>();
        for(int i=0;i<available.size();i++){
                TrackOption option=available.get(i);
                Tracks.Group group=option.group();
                int track=option.index();
                Format format=option.format();
                String code=languages.optString(i,format.language==null?"und":format.language);
                String display=video&&format.height>0?format.height+"p":trackName(code);
                var hints=new java.util.ArrayList<String>();
                if(!video&&counts.getOrDefault(code,0)>1)hints.add("Pista "+ordinals.merge(code,1,Integer::sum));
                if(!video&&!text&&(format.roleFlags&C.ROLE_FLAG_COMMENTARY)!=0)hints.add("Comentarios");
                if(text&&(format.selectionFlags&C.SELECTION_FLAG_FORCED)!=0)hints.add("Forzado");
                if(!text)hints.add(mimeLabel(format).toUpperCase(java.util.Locale.ROOT));
                if(!video&&!text&&format.channelCount>0)hints.add(format.channelCount+" canales");
                choices.add(new PlayerControls.Choice(display,String.join(" · ",hints),overridden&&!disabled&&group.isTrackSelected(track),
                    ()->player.setTrackSelectionParameters(player.getTrackSelectionParameters().buildUpon()
                        .setTrackTypeDisabled(type,false)
                        .setOverrideForType(new TrackSelectionOverride(group.getMediaTrackGroup(),track)).build())));
        }
        if(text){
            JSONObject currentSource=selectedSource();
            JSONArray attached=currentSource==null?null:currentSource.optJSONArray("subtitles");
            var seen=new java.util.HashSet<String>();
            for(int i=0;attached!=null&&i<attached.length();i++){
                JSONObject track=attached.optJSONObject(i);
                if(track==null)continue;
                String address=Catalog.artwork(track.optString("url"));
                if(address.isBlank()||!seen.add(address))continue;
                String code=subtitleCode(track);
                String title=trackName(code);
                Uri candidate=Uri.parse(address);
                choices.add(new PlayerControls.Choice(title,"Fuente externa",candidate.equals(subtitleOriginal)&&!disabled,
                    ()->selectSubtitle(candidate,code)));
            }
            if(media.optString("imdb").matches("tt[0-9]{7,10}")&&(season>=0&&episode>=1||"movie".equals(media.optString("type")))){
                if(subsenseTracks==null)choices.add(new PlayerControls.Choice("Buscar con SubSense",false,
                    this::findSubSense));
                else for(int i=0;i<subsenseTracks.length();i++){
                    JSONObject entry=subsenseTracks.optJSONObject(i);
                    if(entry==null||entry.optBoolean("forced"))continue;
                    String language=entry.optString("language");
                    choices.add(new PlayerControls.Choice(trackName(language),entry.optString("release","SubSense"),
                        entry.optString("id").equals(subsenseSelection)&&subsenseSubtitle!=null&&
                            Uri.fromFile(subsenseSubtitle).equals(subtitleOriginal)&&!disabled,()->loadSubSense(entry)));
                }
            }
        }
        if(!video)choices.add(new PlayerControls.Choice(text?"Cargar subtítulos desde enlace":"Cargar audio desde enlace",false,()->attachment(text)));
        if(text&&subtitleOriginal!=null){
            String path=subtitleOriginal.getPath();
            if(path!=null&&(path.endsWith(".srt")||path.endsWith(".vtt"))){
                choices.add(new PlayerControls.Choice("Ajustar desfase",false,this::subtitleOffset));
            }
        }
        if(!video&&!text&&audio!=null)choices.add(new PlayerControls.Choice("Quitar audio externo",false,
            ()->{audio=null;load(player.getCurrentPosition(),player.getPlayWhenReady());}));
        menu(video?"Calidad de vídeo":text?"Subtítulos":"Audio",choices);
    }

    private void findSubSense(){
        String imdb=media.optString("imdb"), currentKey=key;
        int currentSeason=season,currentEpisode=episode, request=++trackMenuRequest;
        Toast.makeText(this,"Consultando SubSense…",Toast.LENGTH_SHORT).show();
        app.io.execute(()->{
            JSONArray found=null;
            try{
                Object address=new JSONArray("["+app.core().call("subsense-request",imdb,
                    currentSeason<0?null:Integer.toString(currentSeason),currentEpisode<0?null:Integer.toString(currentEpisode))+"]").get(0);
                if(address instanceof String endpoint){
                    JSONObject payload=new JSONObject(app.net.get(endpoint,4500));
                    found=new JSONArray(app.core().call("subsense-items",payload));
                }
            }catch(Exception ignored){}
            JSONArray results=found;
            runOnUiThread(()->{
                if(player==null||isFinishing()||!currentKey.equals(key)||request!=trackMenuRequest)return;
                if(results==null||results.length()==0){
                    Toast.makeText(this,"SubSense no devolvió subtítulos disponibles.",Toast.LENGTH_SHORT).show();
                }else subsenseTracks=results;
                tracks(C.TRACK_TYPE_TEXT);
            });
        });
    }

    private void loadSubSense(JSONObject entry){
        int generation=sourceGeneration, request=++trackMenuRequest;
        String address=entry.optString("url"), language=entry.optString("language"), id=entry.optString("id");
        app.io.execute(()->{
            java.io.File file=null;
            try{
                String raw=app.net.getSubtitle(address,6500);
                String vtt=new JSONArray("["+app.core().call("subtitle-vtt",raw)+"]").getString(0);
                if(!vtt.contains("-->"))throw new java.io.IOException("Subtítulo vacío");
                file=java.io.File.createTempFile("luma-subsense-",".vtt",getCacheDir());
                java.nio.file.Files.write(file.toPath(),vtt.getBytes(java.nio.charset.StandardCharsets.UTF_8));
                java.io.File ready=file;
                runOnUiThread(()->{
                    if(player==null||isFinishing()||generation!=sourceGeneration||request!=trackMenuRequest){ready.delete();return;}
                    if(subsenseSubtitle!=null)subsenseSubtitle.delete();
                    subsenseSubtitle=ready;
                    subsenseSelection=id;
                    selectSubtitle(Uri.fromFile(ready),language);
                });
            }catch(Exception error){
                if(file!=null)file.delete();
                runOnUiThread(()->{
                    if(!isFinishing()&&generation==sourceGeneration&&request==trackMenuRequest)
                        Toast.makeText(this,"No se pudo cargar el subtítulo de SubSense.",Toast.LENGTH_SHORT).show();
                });
            }
        });
    }

    private void openCast(){
        if(player==null)return;
        if(!app.together.isUnlocked(activeProfile)){
            Toast.makeText(this,"Abre el mismo perfil sincronizado en el celular y en la TV.",Toast.LENGTH_LONG).show();
            return;
        }
        EditText input=new EditText(this);
        input.setSingleLine(true);
        input.setInputType(android.text.InputType.TYPE_CLASS_NUMBER);
        input.setFilters(new android.text.InputFilter[]{new android.text.InputFilter.LengthFilter(6)});
        input.setHint("Código de seis dígitos");
        LinearLayout content=new LinearLayout(this);
        content.setOrientation(LinearLayout.VERTICAL);
        content.setPadding(dp(22),dp(8),dp(22),0);
        TextView help=new TextView(this);
        help.setText("En la TV abre Luma con este perfil y toca «Recibir en esta pantalla».");
        content.addView(help);content.addView(input);

        AlertDialog prompt=new AlertDialog.Builder(this).setTitle("Transmitir a Luma")
            .setView(content).setPositiveButton("Enviar a la TV",null).setNegativeButton("Cancelar",null).create();
        prompt.setOnShowListener(ignored->{
            input.requestFocus();
            prompt.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(button->{
                String code=input.getText().toString();
                if(!code.matches("[0-9]{6}")){input.setError("Escribe los seis dígitos de la TV.");return;}
                if(player==null)return;
                String sentKey=key;
                double seconds=Math.max(0,player.getCurrentPosition())/1000.0;
                JSONObject playback;
                try{playback=castPayload(sentKey,seconds);}
                catch(Exception e){input.setError("Este contenido no se puede enviar.");return;}
                button.setEnabled(false);
                app.io.execute(()->{
                    try{
                        app.together.action("cast",new JSONObject().put("operation","send").put("code",code).put("playback",playback));
                        runOnUiThread(()->{
                            if(isFinishing()||isDestroyed())return;
                            if(player!=null&&sentKey.equals(key)){player.pause();finish();}
                            prompt.dismiss();
                            Toast.makeText(this,"Enviado a la pantalla con Luma.",Toast.LENGTH_SHORT).show();
                        });
                    }catch(Exception error){
                        runOnUiThread(()->{
                            if(!prompt.isShowing())return;
                            button.setEnabled(true);
                            input.setError(error.getMessage()==null?"No se pudo conectar con Luma.":error.getMessage());
                        });
                    }
                });
            });
        });
        if(prompt.getWindow()!=null)prompt.getWindow().setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_STATE_ALWAYS_VISIBLE);
        prompt.show();
    }

    private JSONObject castPayload(String playKey,double seconds) throws Exception{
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

    private void attachment(boolean text){
        EditText input=new EditText(this);input.setSingleLine();input.setHint("https://");
        new AlertDialog.Builder(this).setTitle(text?"Subtítulos externos":"Audio de la misma edición")
            .setView(input).setPositiveButton("Cargar",(d,w)->{
                try{
                    Uri result=Uri.parse(Net.https(input.getText().toString().trim()).toString());
                    if(text)selectSubtitle(result,null);
                    else{audio=result;load(player.getCurrentPosition(),player.getPlayWhenReady());}
                }catch(Exception error){Toast.makeText(this,error.getMessage(),Toast.LENGTH_SHORT).show();}
            }).setNegativeButton("Cancelar",null).show();
    }

    private void selectSubtitle(Uri target,String language){
        subtitleOriginal=target;subtitle=target;externalSubtitleLanguage=language;skipExternalSubtitles=false;
        player.setTrackSelectionParameters(player.getTrackSelectionParameters().buildUpon().clearOverridesOfType(C.TRACK_TYPE_TEXT)
            .setTrackTypeDisabled(C.TRACK_TYPE_TEXT,false).build());
        load(player.getCurrentPosition(),player.getPlayWhenReady());
    }

    private void subtitleOffset(){
        EditText input=new EditText(this);
        input.setHint("Segundos, por ejemplo −1.5");
        input.setInputType(android.text.InputType.TYPE_CLASS_NUMBER|android.text.InputType.TYPE_NUMBER_FLAG_SIGNED|android.text.InputType.TYPE_NUMBER_FLAG_DECIMAL);
        new AlertDialog.Builder(this).setTitle("Ajuste manual de subtítulos").setView(input).setPositiveButton("Aplicar",(dialog,which)->{
            double seconds;
            try{
                seconds=Double.parseDouble(input.getText().toString().replace(',','.'));
                if(!Double.isFinite(seconds)||Math.abs(seconds)>300)throw new NumberFormatException();
            }catch(NumberFormatException error){Toast.makeText(this,"Usa un número entre −300 y 300.",Toast.LENGTH_SHORT).show();return;}
            Uri original=subtitleOriginal;
            app.io.execute(()->{
                java.io.File adjusted=null;
                try{
                    String text=subsenseSubtitle!=null&&Uri.fromFile(subsenseSubtitle).equals(original)
                        ?new String(java.nio.file.Files.readAllBytes(subsenseSubtitle.toPath()),java.nio.charset.StandardCharsets.UTF_8)
                        :app.net.get(original.toString(),5000);
                    String extension=MimeTypes.TEXT_VTT.equals(subtitleMimeType(original))?".vtt":".srt";
                    adjusted=java.io.File.createTempFile("luma-subtitle-",extension,getCacheDir());
                    try(var output=new java.io.FileOutputStream(adjusted)){
                        output.write(SubtitleTiming.shift(text,Math.round(seconds*1000)).getBytes(java.nio.charset.StandardCharsets.UTF_8));
                    }
                    var ready=adjusted;
                    runOnUiThread(()->{
                        if(player==null||!original.equals(subtitleOriginal)){ready.delete();return;}
                        java.io.File previous=adjustedSubtitle;
                        adjustedSubtitle=ready;subtitle=Uri.fromFile(ready);
                        load(player.getCurrentPosition(),player.getPlayWhenReady());
                        if(previous!=null)previous.delete();
                    });
                }catch(Exception error){
                    if(adjusted!=null)adjusted.delete();
                    runOnUiThread(()->Toast.makeText(this,"No se pudo ajustar el subtítulo.",Toast.LENGTH_SHORT).show());
                }
            });
        }).setNegativeButton("Cancelar",null).show();
    }

    private boolean handleGesture(View view,MotionEvent event) {
        if(locked||isInPictureInPictureMode()||player==null)return false;
        switch(event.getActionMasked()){
            case MotionEvent.ACTION_DOWN:
                startX=event.getX();startY=event.getY();gesture=0;startPosition=player.getCurrentPosition();gesturePosition=startPosition;
                startVolume=player.getVolume();startBrightness=getWindow().getAttributes().screenBrightness;
                if(startBrightness<0)startBrightness=.5f;
                return true;
            case MotionEvent.ACTION_MOVE:
                float x=event.getX()-startX,y=event.getY()-startY;
                if(gesture==0&&Math.max(Math.abs(x),Math.abs(y))>dp(18))
                    gesture=Math.abs(x)>Math.abs(y)?1:startX>view.getWidth()/2f?2:3;
                if(gesture==1&&player.isCurrentMediaItemSeekable()){
                    gesturePosition=Math.max(0,Math.min(player.getDuration(),startPosition+(long)(x/Math.max(1,view.getWidth())*120000)));
                    showGesture(formatTime(gesturePosition));
                }
                if(gesture==2){
                    player.setVolume(Math.max(0,Math.min(1,startVolume-y/Math.max(1,view.getHeight()))));
                    showGesture("Volumen "+Math.round(player.getVolume()*100)+" %");
                }
                if(gesture==3){
                    var layout=getWindow().getAttributes();layout.screenBrightness=Math.max(.05f,Math.min(1,startBrightness-y/Math.max(1,view.getHeight())));
                    getWindow().setAttributes(layout);
                    showGesture("Brillo "+Math.round(layout.screenBrightness*100)+" %");
                }
                return true;
            case MotionEvent.ACTION_UP:
                if(gesture==1&&gesturePosition!=startPosition)player.seekTo(gesturePosition);
                if(gesture==0)view.performClick();
                return true;
            case MotionEvent.ACTION_CANCEL:gesture=0;return true;
            default:return true;
        }
    }

    private void showGesture(String text){
        gestureFeedback.setText(text);
        gestureFeedback.setVisibility(View.VISIBLE);
        handler.removeCallbacks(hideGesture);
        handler.postDelayed(hideGesture,650);
    }
    private int dp(float n){return Math.round(n*getResources().getDisplayMetrics().density);}
}







