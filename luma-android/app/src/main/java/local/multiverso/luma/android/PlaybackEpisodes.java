package local.multiverso.luma.android;

import java.util.ArrayList;
import java.util.List;
import java.util.TreeMap;
import org.json.JSONArray;
import org.json.JSONObject;

final class PlaybackEpisodes {
    record Entry(int season,int number,String title) {
        long key(){return key(season,number);}
        static long key(int season,int number){return 100000L*season+number;}
    }

    static List<Entry> parse(JSONArray videos){
        var ordered=new TreeMap<Long,Entry>();
        for(int i=0;videos!=null&&i<videos.length();i++){
            JSONObject video=videos.optJSONObject(i);
            if(video==null)continue;
            int season=video.optInt("season",-1),number=video.optInt("episode",-1);
            if(season<0||number<1||number>=100000)continue;
            String title=video.optString("name",video.optString("title"));
            if(title.isBlank())title="Episodio "+number;
            Entry entry=new Entry(season,number,title);
            ordered.putIfAbsent(entry.key(),entry);
        }
        return new ArrayList<>(ordered.values());
    }

    static Entry next(List<Entry> episodes,int season,int number){
        long current=Entry.key(season,number);
        for(Entry entry:episodes)if(entry.key()>current&&(season==0||entry.season()>0))return entry;
        return null;
    }

    private PlaybackEpisodes(){}
}
