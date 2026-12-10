package local.multiverso.luma.android;

import java.net.URLEncoder;
import java.io.UnsupportedEncodingException;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ConcurrentHashMap;
import okhttp3.HttpUrl;
import org.json.JSONArray;
import org.json.JSONObject;

final class Catalog {
    private static final String ROOT="https://v3-cinemeta.strem.io";
    private static final java.util.Map<String,Integer> GENRES=java.util.Map.ofEntries(
        java.util.Map.entry("Action",28),java.util.Map.entry("Comedy",35),java.util.Map.entry("Drama",18),
        java.util.Map.entry("Horror",27),java.util.Map.entry("Thriller",53),java.util.Map.entry("Animation",16),
        java.util.Map.entry("Mystery",9648),java.util.Map.entry("Crime",80),java.util.Map.entry("Sci-Fi",878),
        java.util.Map.entry("Romance",10749),java.util.Map.entry("Documentary",99),java.util.Map.entry("Fantasy",14));
    private final Net net;
    private final Store store;
    private final SharedCatalog sharedCatalog;
    private final ConcurrentHashMap<String,CompletableFuture<String>> pending = new ConcurrentHashMap<>();

    Catalog(Net net,Store store,SharedCatalog sharedCatalog) { this.net=net; this.store=store; this.sharedCatalog=sharedCatalog; }
    static String genreName(int id) { return GENRES.entrySet().stream().filter(entry->entry.getValue()==id).map(java.util.Map.Entry::getKey).findFirst().orElse(""); }
    static String key(JSONObject media) { return media.optString("type")+":"+media.optLong("id"); }
    static String key(JSONObject media,int season,int episode) {
        return season < 0 ? key(media) : key(media)+":"+season+":"+episode;
    }

    private JSONObject get(String resource,long ttl) throws Exception {
        String fresh=store.cached(resource,false);
        if(fresh!=null) return new JSONObject(fresh);
        CompletableFuture<String> task = new CompletableFuture<>();
        var existing=pending.putIfAbsent(resource,task);
        if(existing!=null) return new JSONObject(existing.get());
        try {
            String text;
            try {
                JSONObject shared=null;
                try{shared=sharedCatalog.cine(resource);}catch(Exception unavailable){}
                text=shared==null?net.get(ROOT+"/"+resource+".json",6500):shared.toString();
                new JSONObject(text);
                store.cache(resource,text,ttl);
            } catch(Exception error) {
                text=store.cached(resource,true);
                if(text==null) throw error;
            }
            task.complete(text);
            return new JSONObject(text);
        } catch(Exception error) {
            task.completeExceptionally(error);
            throw error;
        } finally { pending.remove(resource,task); }
    }

    JSONArray items(String type,String query,String genre,int offset) throws Exception {
        String argument="";
        if(!query.isBlank()) argument="search="+encode(query);
        else if(!genre.isBlank()) argument="genre="+encode(genre);
        if(offset>0) argument+=(argument.isEmpty()?"":"&")+"skip="+offset;
        String resource="catalog/"+type+"/top"+(argument.isEmpty()?"":"/"+argument);
        JSONArray values=get(resource,1800000).optJSONArray("metas");
        JSONArray items=new JSONArray();
        if(values==null) return items;
        for(int i=0;i<values.length();i++) {
            JSONObject media=normalize(values.optJSONObject(i),type);
            if(media!=null) items.put(media);
        }
        return items;
    }

    JSONObject details(JSONObject media) throws Exception {
        String imdb=media.optString("imdb");
        if(!imdb.matches("tt[0-9]{7,10}")) return media;
        String type="tv".equals(media.optString("type"))?"series":"movie";
        JSONObject raw=get("meta/"+type+"/"+imdb,21600000).optJSONObject("meta");
        JSONObject result=normalize(raw,type);
        if(result==null||!imdb.equals(result.optString("imdb"))) return media;
        result.put("id",media.optLong("id"));
        JSONArray videos=raw.optJSONArray("videos"), episodes=new JSONArray();
        java.util.HashSet<String> episodeKeys = new java.util.HashSet<>();
        for(int i=0;videos!=null && i<videos.length();i++) {
            JSONObject episode=videos.optJSONObject(i);
            if(episode==null) continue;
            int season=episode.optInt("season",-1), number=episode.optInt("episode",-1);
            if(season<0||number<1||!episodeKeys.add(season+":"+number)) continue;
            episodes.put(new JSONObject().put("season",season).put("episode",number)
                .put("title",episode.optString("name","Episodio "+number))
                .put("thumbnail",artwork(episode.optString("thumbnail")))
                .put("overview",episode.optString("description")).put("air_date",episode.optString("released")));
        }
        return result.put("episodes",episodes);
    }

    static String encode(String value) {
        try {
            // Android 11 on Fire OS does not have the Charset overload.
            return URLEncoder.encode(value,"UTF-8").replace("+","%20");
        } catch (UnsupportedEncodingException impossible) {
            throw new AssertionError(impossible);
        }
    }

    static String artwork(String value) {
        HttpUrl url=HttpUrl.parse(value);
        return url!=null && url.isHttps() && url.username().isEmpty() && url.password().isEmpty()?url.toString():"";
    }

    private static JSONObject normalize(JSONObject raw,String type) throws Exception {
        if(raw==null||raw.optBoolean("adult")||!raw.optString("id").matches("tt[0-9]{7,10}")||raw.optString("name").isBlank()) return null;
        String imdb=raw.optString("id");
        String year=raw.optString("year",raw.optString("releaseInfo",""));
        JSONArray genres=new JSONArray();
        JSONArray source=raw.optJSONArray("genres");
        for(int i=0;source!=null && i<source.length();i++) {
            String genre=source.optString(i);
            if("Adult".equals(genre)) return null;
            if(GENRES.containsKey(genre)) genres.put(GENRES.get(genre));
        }
        return new JSONObject().put("id",100_000_000_000L+Long.parseLong(imdb.substring(2))).put("imdb",imdb)
            .put("tmdbId",raw.optLong("moviedb_id")).put("type","series".equals(type)?"tv":"movie").put("title",raw.optString("name"))
            .put("overview",raw.optString("description")).put("poster",artwork(raw.optString("poster")))
            .put("backdrop",artwork(raw.optString("background"))).put("year",year.substring(0,Math.min(4,year.length())))
            .put("rating",raw.optDouble("imdbRating",0)).put("genres",genres)
            .put("logo",artwork(raw.optString("logo"))).put("cast",raw.optJSONArray("cast")).put("directors",raw.optJSONArray("director"));
    }
}


