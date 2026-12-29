package local.multiverso.luma.android;
import android.content.Intent;
import android.net.Uri;
import android.os.SystemClock;
import android.util.Log;
import android.view.View;
import android.view.ViewGroup;
import androidx.media3.common.C;
import androidx.media3.common.Player;
import androidx.media3.common.Tracks;
import androidx.media3.common.TrackSelectionOverride;
import androidx.media3.ui.PlayerView;
import androidx.test.core.app.ActivityScenario;
import androidx.test.platform.app.InstrumentationRegistry;
import org.junit.Test;
import java.util.concurrent.atomic.AtomicBoolean;
import static org.junit.Assert.*;

public class PlaybackTraceTest {
    @Test public void overlappingSubtitlesStayVisible(){
        var first=new androidx.media3.common.text.Cue.Builder().setText("First").build();
        var second=new androidx.media3.common.text.Cue.Builder().setText("Second").build();
        var timeline=new ExternalSubtitlePlayback.MergedSubtitle(java.util.List.of(
            new androidx.media3.extractor.text.CuesWithTiming(java.util.List.of(first),100_000,800_000),
            new androidx.media3.extractor.text.CuesWithTiming(java.util.List.of(second),400_000,700_000)));
        assertEquals(java.util.List.of(first),timeline.getCues(200_000));
        assertEquals(java.util.List.of(first,second),timeline.getCues(500_000));
        assertEquals(java.util.List.of(second),timeline.getCues(950_000));
        assertTrue(timeline.getCues(1_100_000).isEmpty());
    }
    private static void mark(String run,String stage){Log.i("LumaTrace",run+"|"+stage+"|"+SystemClock.elapsedRealtime());}
    private static PlayerView view(View v){if(v instanceof PlayerView p)return p;if(v instanceof ViewGroup g)for(int i=0;i<g.getChildCount();i++){var p=view(g.getChildAt(i));if(p!=null)return p;}return null;}
    private static void waitFor(AtomicBoolean flag) throws Exception {long deadline=SystemClock.elapsedRealtime()+12000;while(!flag.get()&&SystemClock.elapsedRealtime()<deadline)Thread.sleep(20);assertTrue(flag.get());}
    @Test public void trace() throws Exception {
        var runner=InstrumentationRegistry.getInstrumentation();var context=runner.getTargetContext();
        var args=InstrumentationRegistry.getArguments();String base=args.getString("base","http://127.0.0.1:18777");
        boolean tv=args.getString("tv","false").equals("true");
        for(int i=0;i<3;i++){
            final String run=(tv?"tv":"android")+"-"+(i+1);
            mark(run,"click");var connection=new java.net.URL(base+"/resolve").openConnection();
            String url;try(var stream=connection.getInputStream()){var buffer=new java.io.ByteArrayOutputStream();byte[] chunk=new byte[512];int bytes;while((bytes=stream.read(chunk))!=-1)buffer.write(chunk,0,bytes);url=new String(buffer.toByteArray(),java.nio.charset.StandardCharsets.UTF_8);}mark(run,"source_resolved");
            var intent=new Intent(context,PlayerActivity.class).setData(Uri.parse(url)).putExtra("television",tv).putExtra("profile","trace-fixture")
                .putExtra("media",new org.json.JSONObject().put("id",888190).put("type","movie").put("title","Trace fixture").toString())
                .putExtra("sources","[]").putExtra("audioLanguages",new String[]{"es","spa"}).putExtra("playbackTrace",true).putExtra("traceRun",run);
            try(var scenario=ActivityScenario.<PlayerActivity>launch(intent)){
                var ready=new AtomicBoolean();var audio=new AtomicBoolean();var subtitles=new AtomicBoolean();var desired=new java.util.concurrent.atomic.AtomicReference<String>();
                scenario.onActivity(activity->{var player=view(activity.findViewById(android.R.id.content)).getPlayer();
                    player.addListener(new Player.Listener(){public void onPlaybackStateChanged(int s){if(s==Player.STATE_READY)ready.set(true);} public void onTracksChanged(Tracks t){for(var g:t.getGroups())if(g.getType()==C.TRACK_TYPE_AUDIO)for(int j=0;j<g.length;j++)if(g.isTrackSelected(j)&&desired.get()!=null&&desired.get().equals(g.getTrackFormat(j).language))audio.set(true);} public void onCues(androidx.media3.common.text.CueGroup cues){if(!cues.cues.isEmpty())subtitles.set(true);}});
                    if(player.getPlaybackState()==Player.STATE_READY)ready.set(true);
                });waitFor(ready);Thread.sleep(350);
                scenario.onActivity(activity->{var player=view(activity.findViewById(android.R.id.content)).getPlayer();
                    mark(run,"audio_click");for(var g:player.getCurrentTracks().getGroups())if(g.getType()==C.TRACK_TYPE_AUDIO)for(int j=0;j<g.length;j++)if(!g.isTrackSelected(j)&&g.isTrackSupported(j)&&g.getTrackFormat(j).language!=null){
                        desired.set(g.getTrackFormat(j).language);
                        player.setTrackSelectionParameters(player.getTrackSelectionParameters().buildUpon().setOverrideForType(new TrackSelectionOverride(g.getMediaTrackGroup(),j)).build());return;
                    }
                });
                long audioDeadline=SystemClock.elapsedRealtime()+5000;
                while(!audio.get()&&SystemClock.elapsedRealtime()<audioDeadline){scenario.onActivity(activity->{var p=view(activity.findViewById(android.R.id.content)).getPlayer();for(var g:p.getCurrentTracks().getGroups())if(g.getType()==C.TRACK_TYPE_AUDIO)for(int j=0;j<g.length;j++)if(g.isTrackSelected(j)&&desired.get()!=null&&desired.get().equals(g.getTrackFormat(j).language))audio.set(true);});if(!audio.get())Thread.sleep(20);}
                if(audio.get())mark(run,"audio_selected");else mark(run,"audio_switch_not_confirmed");
                var sourceGeneration=new java.util.concurrent.atomic.AtomicInteger();
                scenario.onActivity(activity->{try{var generation=PlayerActivity.class.getDeclaredField("sourceGeneration");generation.setAccessible(true);sourceGeneration.set(generation.getInt(activity));mark(run,"subtitle_click");var method=PlayerActivity.class.getDeclaredMethod("selectSubtitle",Uri.class,String.class);method.setAccessible(true);method.invoke(activity,Uri.parse(base+"/subtitle.vtt"),"es");}catch(Exception e){throw new RuntimeException(e);}});
                long deadline=SystemClock.elapsedRealtime()+5000;
                while(!subtitles.get()&&SystemClock.elapsedRealtime()<deadline){
                    scenario.onActivity(activity->{try{var field=PlayerActivity.class.getDeclaredField("externalSubtitles");field.setAccessible(true);subtitles.set(((ExternalSubtitlePlayback)field.get(activity)).visible());}catch(Exception e){throw new RuntimeException(e);}});
                    if(!subtitles.get())Thread.sleep(10);
                }
                assertTrue(subtitles.get());mark(run,"subtitle_observed");
                scenario.onActivity(activity->{try{var generation=PlayerActivity.class.getDeclaredField("sourceGeneration");generation.setAccessible(true);assertEquals("External subtitles must not reload the video",sourceGeneration.get(),generation.getInt(activity));}catch(ReflectiveOperationException e){throw new RuntimeException(e);}});
            }
        }
    }
}
