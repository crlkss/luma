package local.multiverso.luma.android;

import java.net.URLEncoder;
import java.io.UnsupportedEncodingException;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ConcurrentHashMap;
import java.util.Locale;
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

    static boolean westernTv(JSONObject media) {
        if(!"tv".equals(media.optString("type")))return true;
        String language=media.optString("originalLanguage").toLowerCase(Locale.ROOT).split("-")[0];
        if(language.isBlank()) {
            String country=media.optString("country").toLowerCase(Locale.ROOT);
            if(country.matches(".*\\b(japan|japanese|日本)\\b.*"))language="ja";
            else if(country.matches(".*\\b(korea|south korea|korean|대한민국)\\b.*"))language="ko";
            else if(country.matches(".*\\b(china|chinese|中国)\\b.*"))language="zh";
            else if(country.matches(".*\\b(united states|usa|canada|mexico|mexican|spain|spanish|united kingdom|uk|france|germany|italy|brazil|argentina|colombia|chile|peru|ecuador|costa rica|panama|dominican republic|puerto rico|portugal|australia|new zealand)\\b.*"))language="en";
        }
        return java.util.Set.of("en","es","fr","de","it","pt","nl","sv","no","da","fi","is","ga","cy",
            "pl","cs","sk","hu","ro","bg","hr","sr","sl","et","lv","lt","uk","el","he").contains(language);
    }

    static boolean editorialTv(JSONObject media) {
        if(!"tv".equals(media.optString("type")))return false;
        JSONArray genres=media.optJSONArray("genres");
        for(int i=0;genres!=null&&i<genres.length();i++){
            int genre=genres.optInt(i,-1);
            if(genre==10763||genre==10764||genre==10767)return true;
        }
        for(String name:new String[]{media.optString("title"),media.optString("originalTitle")}){
            String simple=name.toLowerCase(Locale.ROOT).replaceAll("[^\\p{L}\\p{N}]+"," ").trim();
            if(simple.matches("sturm der liebe|gute zeiten schlechte zeiten|goede tijden slechte tijden|nonstop(?: [1-6])?|논스톱(?: [1-6])?|부부클리닉 사랑과 전쟁|love and war|mbc (?:best theater|베스트극장)|kbs (?:drama special|드라마 스페셜)|런닝맨"))return true;
        }
        String title=(media.optString("title")+" "+media.optString("originalTitle"));
        return title.matches("(?i).*(?:^|\\b)(?:the tonight show|the late show|late night with|the late late show|jimmy fallon|jimmy kimmel live|watch what happens live|the daily show|last week tonight|the view|the talk|the graham norton show|good morning america|today show|saturday night live|running man|knowing bros|weekly idol|music bank|inkigayo|m countdown|news|noticias|show en vivo|variety show)(?:\\b|$).*");
    }

    static boolean curatedTv(JSONObject media,String facet) {
        if(editorialTv(media))return false;
        if(!"tv".equals(media.optString("type")))return true;
        JSONArray genres=media.optJSONArray("genres");
        boolean soap=false,drama=false,animation=false;
        for(int i=0;genres!=null&&i<genres.length();i++){
            int genre=genres.optInt(i);
            soap|=genre==10766;
            drama|=genre==18;
            animation|=genre==16;
        }
        String language=media.optString("originalLanguage");
        if("Anime".equals(facet))return "ja".equals(language)&&animation;
        if("K-dramas".equals(facet))return "ko".equals(language)&&drama&&!soap;
        if("Telenovela".equals(facet))return "es".equals(language)||"pt".equals(language);
        return !soap&&westernTv(media);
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
            if(media==null)continue;
            if("series".equals(type)&&query.isBlank()&&genre.isBlank()&&
                (editorialTv(media)||!curatedTv(media,"")))continue;
            items.put(media);
        }
        return items;
    }

    JSONObject details(JSONObject media) throws Exception {
        return details(media,null);
    }

    JSONObject season(JSONObject media,int seasonNumber) throws Exception {
        return details(media,seasonNumber);
    }

    java.util.List<PlaybackEpisodes.Entry> playbackEpisodes(JSONObject media) throws Exception {
        String imdb=media.optString("imdb");
        if(!imdb.matches("tt[0-9]{7,10}"))return java.util.Collections.emptyList();
        JSONObject series=get("meta/series/"+imdb,21600000).optJSONObject("meta");
        return PlaybackEpisodes.parse(series==null?null:series.optJSONArray("videos"));
    }

    private JSONObject details(JSONObject media,Integer requestedSeason) throws Exception {
        String imdb=media.optString("imdb");
        if(!imdb.matches("tt[0-9]{7,10}")) return media;
        String type="tv".equals(media.optString("type"))?"series":"movie";
        JSONObject raw=get("meta/"+type+"/"+imdb,21600000).optJSONObject("meta");
        JSONObject result=normalize(raw,type);
        if(result==null||!imdb.equals(result.optString("imdb"))) return media;
        result.put("id",media.optLong("id"));
        JSONArray videos=raw.optJSONArray("videos"), episodes=new JSONArray(), seasonRows=new JSONArray();
        java.util.HashSet<String> episodeKeys = new java.util.HashSet<>();
        java.util.Map<Integer,Integer> counts=new java.util.TreeMap<>();
        for(int i=0;videos!=null && i<videos.length();i++) {
            JSONObject episode=videos.optJSONObject(i);
            if(episode==null) continue;
            int season=episode.optInt("season",-1), number=episode.optInt("episode",-1);
            if(season<0||number<1||!episodeKeys.add(season+":"+number)) continue;
            counts.merge(season,1,Integer::sum);
            if(requestedSeason!=null&&season==requestedSeason)episodes.put(new JSONObject()
                .put("season_number",season).put("episode_number",number).put("id",season*100000L+number)
                .put("name",episode.optString("name","Episodio "+number))
                .put("thumbnail",artwork(episode.optString("thumbnail")))
                .put("overview",episode.optString("description")).put("air_date",episode.optString("released"))
                .put("still_path",JSONObject.NULL));
        }
        for(var entry:counts.entrySet())seasonRows.put(new JSONObject().put("season_number",entry.getKey())
            .put("episode_count",entry.getValue()).put("name",entry.getKey()==0?"Especiales":"Temporada "+entry.getKey()));
        result.put("seasons",seasonRows);
        if(requestedSeason!=null)result.put("episodes",episodes);
        return result;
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

    /** Playback URLs may be HTTP when a provider redirects to a public media CDN. */
    static String playbackUrl(String value) {
        HttpUrl url=HttpUrl.parse(value);
        return url!=null && url.username().isEmpty() && url.password().isEmpty()?url.toString():"";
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
            if("series".equals(type)&&genre.matches("(?i)news|talk[- ]?show|reality(?:[- ]?tv)?|game[- ]?show|variety(?: show)?"))return null;
            if("series".equals(type)&&genre.matches("(?i)soap(?: opera)?"))genres.put(10766);
            if(GENRES.containsKey(genre)) genres.put(GENRES.get(genre));
        }
        String originalLanguage=raw.optString("originalLanguage");
        if(originalLanguage.isBlank()){
            String country=raw.optString("country").toLowerCase(Locale.ROOT);
            if(country.matches(".*\\b(japan|japanese)\\b.*")||country.matches(".*(?:^|[,\\s])jp(?:[,\\s]|$).*"))originalLanguage="ja";
            else if(country.matches(".*\\b(korea|south korea|republic of korea)\\b.*")||country.matches(".*(?:^|[,\\s])kr(?:[,\\s]|$).*"))originalLanguage="ko";
            else if(country.matches(".*\\b(china|chinese)\\b.*")||country.matches(".*(?:^|[,\\s])cn(?:[,\\s]|$).*"))originalLanguage="zh";
            else if(country.matches(".*\\b(brazil|portugal)\\b.*")||country.matches(".*(?:^|[,\\s])(?:br|pt)(?:[,\\s]|$).*"))originalLanguage="pt";
            else if(country.matches(".*\\b(france)\\b.*")||country.matches(".*(?:^|[,\\s])fr(?:[,\\s]|$).*"))originalLanguage="fr";
            else if(country.matches(".*\\b(germany|austria|switzerland)\\b.*")||country.matches(".*(?:^|[,\\s])(?:de|at|ch)(?:[,\\s]|$).*"))originalLanguage="de";
            else if(country.matches(".*\\b(italy)\\b.*")||country.matches(".*(?:^|[,\\s])it(?:[,\\s]|$).*"))originalLanguage="it";
            else if(country.matches(".*\\b(mexico|argentina|chile|colombia|peru|uruguay|venezuela|ecuador|costa rica|panama|dominican republic|puerto rico|spain)\\b.*")||country.matches(".*(?:^|[,\\s])(?:mx|ar|cl|co|pe|uy|ve|ec|cr|pa|do|pr|es)(?:[,\\s]|$).*"))originalLanguage="es";
            else if(country.matches(".*\\b(united states|usa|canada|united kingdom|ireland|australia|new zealand)\\b.*")||country.matches(".*(?:^|[,\\s])(?:us|ca|gb|ie|au|nz)(?:[,\\s]|$).*"))originalLanguage="en";
        }
        return new JSONObject().put("id",100_000_000_000L+Long.parseLong(imdb.substring(2))).put("imdb",imdb)
            .put("tmdbId",raw.optLong("moviedb_id")).put("type","series".equals(type)?"tv":"movie").put("title",raw.optString("name"))
            .put("overview",raw.optString("description")).put("poster",artwork(raw.optString("poster")))
            .put("backdrop",artwork(raw.optString("background"))).put("year",year.substring(0,Math.min(4,year.length())))
            .put("rating",raw.optDouble("imdbRating",0)).put("genres",genres)
            .put("originalLanguage",originalLanguage)
            .put("country",raw.optString("country"))
            .put("originalTitle",raw.optString("original_name",raw.optString("original_title")))
            .put("logo",artwork(raw.optString("logo"))).put("cast",raw.optJSONArray("cast")).put("directors",raw.optJSONArray("director"));
    }
}


