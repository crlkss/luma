package local.multiverso.luma.android;

import android.net.Uri;
import android.os.Handler;
import androidx.media3.common.Format;
import androidx.media3.common.C;
import androidx.media3.common.Player;
import androidx.media3.common.text.Cue;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.datasource.DataSource;
import androidx.media3.datasource.DataSpec;
import androidx.media3.extractor.text.DefaultSubtitleParserFactory;
import androidx.media3.extractor.text.CuesWithTiming;
import androidx.media3.extractor.text.CuesWithTimingSubtitle;
import androidx.media3.extractor.text.Subtitle;
import androidx.media3.extractor.text.SubtitleParser;
import java.io.ByteArrayOutputStream;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Comparator;
import java.util.List;
import java.util.TreeSet;
import java.util.concurrent.Executor;
import java.util.function.Consumer;
import java.util.function.Supplier;

/** Loads standalone subtitles without replacing the active video or audio MediaSource. */
@UnstableApi
final class ExternalSubtitlePlayback {
    private final Handler handler;
    private final Executor executor;
    private final Supplier<Player> player;
    private final Consumer<List<Cue>> render;
    private final Consumer<String> trace;
    private int generation;
    private Subtitle track;
    private List<Cue> last=List.of();
    private final Runnable tick=this::refresh;

    ExternalSubtitlePlayback(Handler handler,Executor executor,Supplier<Player> player,
                             Consumer<List<Cue>> render,Consumer<String> trace){
        this.handler=handler;this.executor=executor;this.player=player;this.render=render;this.trace=trace;
    }
    boolean active(){return track!=null;}
    boolean visible(){return !last.isEmpty();}
    void clear(){
        generation++;track=null;handler.removeCallbacks(tick);last=List.of();render.accept(last);
    }
    void load(Uri uri,String mime,DataSource.Factory factory,Runnable ready,Runnable failure){
        int request=++generation;
        executor.execute(()->{
            DataSource source=factory.createDataSource();
            try{
                source.open(new DataSpec(uri));
                var bytes=new ByteArrayOutputStream();byte[] buffer=new byte[8192];int count;
                while((count=source.read(buffer,0,buffer.length))!=-1){
                    if(bytes.size()==0)trace.accept("subtitle_first_byte");
                    if(bytes.size()+count>8*1024*1024)throw new java.io.IOException("Subtitle too large");
                    bytes.write(buffer,0,count);
                }
                trace.accept("subtitle_download_complete");
                var parser=new DefaultSubtitleParserFactory().create(new Format.Builder().setSampleMimeType(mime).build());
                byte[] data=bytes.toByteArray();trace.accept("subtitle_parse_start");
                var groups=new ArrayList<CuesWithTiming>();
                parser.parse(data,SubtitleParser.OutputOptions.allCues(),groups::add);
                Subtitle parsed=parser.getCueReplacementBehavior()==Format.CUE_REPLACEMENT_BEHAVIOR_MERGE
                    ?new MergedSubtitle(groups):new CuesWithTimingSubtitle(groups);
                trace.accept("subtitle_parse_end");
                handler.post(()->{if(request!=generation||player.get()==null)return;track=parsed;ready.run();refresh();});
            }catch(Exception error){handler.post(()->{if(request==generation&&player.get()!=null)failure.run();});}
            finally{try{source.close();}catch(Exception ignored){}}
        });
    }
    void refresh(){
        handler.removeCallbacks(tick);
        Player current=player.get();if(track==null||current==null)return;
        long now=current.getCurrentPosition()*1000;
        List<Cue> cues=track.getCues(now);
        if(!last.equals(cues)){last=cues;render.accept(cues);if(!cues.isEmpty())trace.accept("subtitle_visible");}
        if(!current.isPlaying())return;
        int next=track.getNextEventTimeIndex(now);
        if(next>=0){double speed=current.getPlaybackParameters().speed;long delay=(long)((track.getEventTime(next)-now)/1000.0/speed);handler.postDelayed(tick,Math.max(16,Math.min(delay,250)));}
    }

    /** Immutable event timeline for VTT/ASS cues that overlap in time. */
    static final class MergedSubtitle implements Subtitle {
        private record Interval(long start,long end,List<Cue> cues){}
        private final long[] times;
        private final List<Interval> intervals=new ArrayList<>();
        private final long[] prefixEnd;

        MergedSubtitle(List<CuesWithTiming> groups){
            var events=new TreeSet<Long>();
            for(CuesWithTiming group:groups){
                long start=group.startTimeUs==C.TIME_UNSET?0:group.startTimeUs;
                if(group.durationUs!=C.TIME_UNSET&&group.durationUs<=0)continue;
                long end=group.durationUs==C.TIME_UNSET?Long.MAX_VALUE:start+group.durationUs;
                intervals.add(new Interval(start,end,group.cues));events.add(start);
                if(end!=Long.MAX_VALUE)events.add(end);
            }
            intervals.sort(Comparator.comparingLong(Interval::start));
            prefixEnd=new long[intervals.size()];
            for(int i=0;i<intervals.size();i++){
                long end=intervals.get(i).end;
                prefixEnd[i]=i==0?end:Math.max(prefixEnd[i-1],end);
            }
            times=new long[events.size()];int position=0;
            for(long time:events)times[position++]=time;
        }
        public int getEventTimeCount(){return times.length;}
        public long getEventTime(int index){return times[index];}
        public int getNextEventTimeIndex(long timeUs){
            int index=Arrays.binarySearch(times,timeUs);index=index>=0?index+1:-index-1;
            return index<times.length?index:C.INDEX_UNSET;
        }
        public List<Cue> getCues(long timeUs){
            int low=0,high=intervals.size();
            while(low<high){int mid=(low+high)>>>1;if(intervals.get(mid).start<=timeUs)low=mid+1;else high=mid;}
            var active=new ArrayList<Interval>();
            for(int i=low-1;i>=0&&prefixEnd[i]>timeUs;i--){
                Interval interval=intervals.get(i);if(interval.end>timeUs)active.add(interval);
            }
            var cues=new ArrayList<Cue>();
            for(int i=active.size()-1;i>=0;i--)cues.addAll(active.get(i).cues);
            return List.copyOf(cues);
        }
    }
}
