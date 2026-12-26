package local.multiverso.luma.android;

import okhttp3.HttpUrl;
import org.json.JSONArray;
import org.json.JSONObject;
import java.util.Map;
import java.util.Locale;
import java.util.regex.Pattern;

final class SharedCatalog {
    private static final String ENDPOINT="https://simmoxdguvnigzulgpbf.supabase.co/functions/v1/luma-catalog";
    private static final String REGION="MX";
    private static final Map<String,Pattern> PLATFORMS=Map.of(
        "netflix",Pattern.compile("^Netflix( Standard with Ads)?$"),
        "disney",Pattern.compile("^Disney( Plus|\\+)( Standard with Ads)?$"),
        "prime",Pattern.compile("^Amazon Prime Video( with Ads)?$"),
        "hbo",Pattern.compile("^(HBO Max|Max)( (Basic|Standard) with Ads)?$"),
        "paramount",Pattern.compile("^Paramount( Plus|\\+)( Basic with Ads)?$"));
    private final Net net;
    private final Store store;
    private long nextCheck;
    private JSONObject status=new JSONObject();

    SharedCatalog(Net net,Store store){this.net=net;this.store=store;}

    synchronized JSONObject status(){
        long now=android.os.SystemClock.elapsedRealtime();
        if(now>=nextCheck){
            nextCheck=now+60_000;
            try{status=read("status","",Map.of(),1400,60_000);}
            catch(Exception unavailable){status=new JSONObject();}
        }
        return status;
    }

    JSONObject cine(String resource) throws Exception {
        if(!status().optBoolean("cinemeta"))return null;
        return read("cinemeta",android.net.Uri.decode(resource),Map.of(),4200,0);
    }

    JSONObject browse(String type,String platform,String facet,int page,boolean mexicoOnly) throws Exception {
        if(facet.equals("Palma de Oro")){
            var films=new JSONArray();
            if(type.equals("movie")&&platform.isBlank()&&page==1&&!mexicoOnly){
                var requests=java.util.stream.LongStream.of(915935,497828,496243,505192).mapToObj(id->
                    java.util.concurrent.CompletableFuture.supplyAsync(()->{
                        try{return detail("movie",id);}
                        catch(Exception unavailable){return null;}
                    })).toList();
                for(var request:requests){
                    var film=request.join();
                    if(film!=null)films.put(film);
                }
            }
            return new JSONObject().put("items",films).put("page",page).put("totalPages",1).put("demo",false);
        }
        var filters=new java.util.LinkedHashMap<String,String>();
        filters.put("page",Integer.toString(page));
        filters.put("sort_by","popularity.desc");
        filters.put(type.equals("tv")?"first_air_date.lte":"primary_release_date.lte",java.time.LocalDate.now(java.time.ZoneOffset.UTC).toString());
        if(type.equals("tv")){
            if(!java.util.Set.of("Anime","K-dramas","Telenovela").contains(facet))
                filters.put("with_origin_country","US|CA|MX|AR|BR|CL|CO|PE|UY|EC|GB|IE|FR|DE|ES|PT|IT|NL|BE|AU|NZ|DK|SE|NO|FI|PL|CZ|GR|IS|CH|AT");
        }
        if(mexicoOnly){
            filters.put("watch_region",REGION);
            filters.put(type.equals("tv")?"first_air_date.lte":"primary_release_date.lte",
                java.time.LocalDate.now(java.time.ZoneOffset.UTC).toString());
            filters.put("with_watch_monetization_types","flatrate|free|ads|rent|buy");
        }
        if(!platform.isBlank()){
            Pattern name=PLATFORMS.get(platform);
            if(name==null)return null;
            JSONArray providers=read("tmdb","watch/providers/"+type,Map.of("watch_region",REGION),4200,86400000).optJSONArray("results");
            var ids=new java.util.StringJoiner("|");
            for(int i=0;providers!=null&&i<providers.length();i++){
                JSONObject entry=providers.getJSONObject(i);
                if(name.matcher(entry.optString("provider_name")).matches())ids.add(entry.getString("provider_id"));
            }
            if(ids.length()==0)return null;
            filters.put("watch_region",REGION);
            filters.put("with_watch_providers",ids.toString());
            filters.put("with_watch_monetization_types","flatrate|ads");
        }
        int genre=switch(facet){
            case "Acción" -> type.equals("tv")?10759:28;
            case "Anime","Animación" -> 16;
            case "Comedia" -> 35;
            case "Crimen" -> 80;
            case "Documentales" -> 99;
            case "Drama" -> 18;
            case "Aventura" -> type.equals("tv")?10759:12;
            case "Familia" -> 10751;
            case "Ciencia ficción" -> type.equals("tv")?10765:878;
            case "Fantasía" -> type.equals("tv")?10765:14;
            case "Telenovela" -> 10766;
            case "Historia" -> 36;
            case "Música" -> 10402;
            case "Guerra" -> 10752;
            case "Guerra y política" -> 10768;
            case "Western" -> 37;
            case "Infantil" -> 10762;
            case "Misterio" -> 9648;
            case "Romance" -> type.equals("tv")?18:10749;
            case "Suspenso","Giros inesperados" -> type.equals("tv")?9648:53;
            case "Terror" -> type.equals("tv")?9648:27;
            default -> 0;
        };
        if(genre>0)filters.put("with_genres",Integer.toString(genre));
        if(facet.equals("Anime")){filters.put("with_original_language","ja");filters.put("vote_count.gte","15");}
        if(facet.equals("K-dramas")){
            filters.put("with_origin_country","KR");
            filters.put("with_original_language","ko");
            filters.put("with_genres","18");
            filters.put("vote_count.gte","35");
        }
        switch(facet){
            case "Historias reales" -> filters.put("with_keywords","9672");
            case "Giros inesperados" -> filters.put("with_genres","9648,53");
            case "Realidades extrañas" -> filters.put("with_genres","10765,9648");
            case "De temporada" -> {
                int month=java.time.LocalDate.now(java.time.ZoneId.of("America/Mexico_City")).getMonthValue();
                if(month==10)filters.put("with_keywords","3335");
                else if(month>=11||month==1)filters.put("with_keywords","207317");
                else if(month==2)filters.put("with_keywords","160404");
                else if(month>=6&&month<=8)filters.put("with_keywords","14714");
                else filters.put("with_genres","12");
            }
        }
        if(facet.equals("Mejor valoradas")){
            filters.put("sort_by","vote_average.desc");
            filters.put("vote_count.gte","200");
        }
        String company=switch(facet){
            case "MARVEL" -> "Marvel Studios"; case "PIXAR" -> "Pixar"; case "STAR WARS" -> "Lucasfilm";
            case "NATIONAL GEOGRAPHIC" -> "National Geographic"; case "Amazon MGM" -> "Amazon MGM Studios";
            case "HBO" -> "HBO"; case "DC" -> "DC Entertainment"; case "Warner Bros." -> "Warner Bros. Pictures";
            case "SHOWTIME" -> "Showtime"; case "CBS" -> "CBS Studios"; case "Nickelodeon" -> "Nickelodeon";
            default -> "";
        };
        if(!company.isBlank()){
            var entries=read("tmdb","search/company",Map.of("query",company),4200,86400000).optJSONArray("results");
            var ids=new java.util.StringJoiner("|");int count=0;
            for(int i=0;entries!=null&&i<entries.length()&&count<5;i++){
                var item=entries.getJSONObject(i);
                if(item.optString("name").toLowerCase(Locale.ROOT).contains(company.toLowerCase(Locale.ROOT))){ids.add(item.getString("id"));count++;}
            }
            if(count==0)return new JSONObject().put("items",new JSONArray()).put("page",page).put("totalPages",1).put("demo",false);
            filters.put("with_companies",ids.toString());
        }
        JSONObject payload=read("tmdb","discover/"+type,filters,4200,1800000);
        JSONArray data=payload.optJSONArray("results"),items=new JSONArray();
        for(int i=0;data!=null&&i<data.length();i++){
            JSONObject row=data.getJSONObject(i);
            if(row.optBoolean("adult"))continue;
            JSONObject item=media(row,type,platform);
            if(Catalog.curatedTv(item,facet))items.put(item);
        }
        return new JSONObject().put("items",items).put("page",page)
            .put("totalPages",Math.min(500,payload.optInt("total_pages",page))).put("demo",false);
    }

    JSONObject search(String query,int page) throws Exception {
        JSONObject raw=read("tmdb","search/multi",Map.of("query",query,"page",Integer.toString(page)),4200,300000);
        JSONArray results=raw.optJSONArray("results"),items=new JSONArray();
        for(int i=0;results!=null&&i<results.length();i++){
            JSONObject row=results.getJSONObject(i);String type=row.optString("media_type");
            if(row.optBoolean("adult")||!java.util.Set.of("movie","tv").contains(type))continue;
            JSONObject item=media(row,type,"");if(Catalog.editorialTv(item))continue;
            items.put(new JSONObject().put("media",item).put("checked",false).put("services",new JSONArray()));
        }
        return new JSONObject().put("items",items).put("totalPages",Math.min(500,raw.optInt("total_pages",1))).put("page",page).put("region","MX");
    }
    JSONObject detail(String type,long id) throws Exception {
        JSONObject raw=read("tmdb",type+"/"+id,Map.of("append_to_response","external_ids,credits"),4200,3600000);
        if(raw.optBoolean("adult"))return null;
        return media(raw,type,"");
    }

    JSONObject season(long id,int number) throws Exception {
        JSONArray raw=read("tmdb","tv/"+id+"/season/"+number,Map.of(),4200,3600000).optJSONArray("episodes");
        JSONArray episodes=new JSONArray();
        for(int i=0;raw!=null&&i<raw.length();i++)episodes.put(raw.getJSONObject(i));
        return new JSONObject().put("episodes",episodes);
    }

    String logo(String type,long id) throws Exception {
        JSONArray logos=read("tmdb",type+"/"+id+"/images",Map.of("include_image_language","es,en,null"),4200,3600000).optJSONArray("logos");
        for(int i=0;logos!=null&&i<logos.length();i++){
            String path=logos.getJSONObject(i).optString("file_path");
            if(path.endsWith(".png"))return image(path,"w500");
        }
        return "";
    }

    private JSONObject media(JSONObject raw,String type,String platform) throws Exception {
        String date=raw.optString(type.equals("movie")?"release_date":"first_air_date");
        JSONObject external=raw.optJSONObject("external_ids");
        JSONArray genres=raw.optJSONArray("genre_ids");
        if(genres==null){
            genres=new JSONArray();
            JSONArray full=raw.optJSONArray("genres");
            for(int i=0;full!=null&&i<full.length();i++)genres.put(full.getJSONObject(i).getInt("id"));
        }
        JSONObject title=new JSONObject().put("id",raw.getLong("id")).put("type",type)
            .put("title",raw.optString(type.equals("movie")?"title":"name")).put("overview",raw.optString("overview"))
            .put("poster",image(raw.optString("poster_path"),"w500")).put("backdrop",image(raw.optString("backdrop_path"),"w1280"))
            .put("year",date.substring(0,Math.min(date.length(),4))).put("releaseDate",date)
            .put("rating",raw.optDouble("vote_average",0)).put("voteCount",raw.optInt("vote_count",0)).put("popularity",raw.optDouble("popularity",0))
            .put("originalLanguage",raw.optString("original_language")).put("genres",genres);
        if(external!=null&&external.optString("imdb_id").matches("tt[0-9]{7,10}"))title.put("imdb",external.getString("imdb_id"));
        if(raw.optJSONArray("seasons")!=null)title.put("seasons",raw.getJSONArray("seasons"));
        if(!platform.isBlank())title.put("platform",platform);
        return title;
    }

    private static String image(String path,String quality){
        return path.matches("/[a-zA-Z0-9_.-]+")?"https://image.tmdb.org/t/p/"+quality+path:"";
    }

    private JSONObject read(String source,String path,Map<String,String> params,int timeout,long ttl) throws Exception {
        var url=HttpUrl.get(ENDPOINT).newBuilder().addQueryParameter("source",source);
        if(!path.isBlank())url.addQueryParameter("path",path);
        if(source.equals("tmdb"))url.addQueryParameter("language","es-MX");
        params.forEach(url::addQueryParameter);
        String request=url.build().toString();
        String cached=ttl>0?store.cached(request,false):null;
        if(cached!=null)return new JSONObject(cached);
        JSONObject value=new JSONObject(net.get(request,timeout));
        if(ttl>0)store.cache(request,value.toString(),ttl);
        return value;
    }
}
