package local.multiverso.luma.android;

import android.content.Context;
import android.net.Uri;
import org.json.JSONArray;
import org.json.JSONObject;
import java.util.*;
import java.util.concurrent.CompletableFuture;

final class MobileApi {
    private static final Object PROFILE_LOCK=new Object();
    private static final Map<String,String> GENRES=Map.ofEntries(Map.entry("Acción","Action"),Map.entry("Animación","Animation"),
        Map.entry("Anime","Animation"),Map.entry("Aventura","Adventure"),Map.entry("Comedia","Comedy"),Map.entry("Crimen","Crime"),
        Map.entry("Ciencia ficción","Sci-Fi"),Map.entry("Drama","Drama"),Map.entry("Documentales","Documentary"),
        Map.entry("Familia","Family"),Map.entry("Fantasía","Fantasy"),Map.entry("Giros inesperados","Thriller"),
        Map.entry("Misterio","Mystery"),Map.entry("Romance","Romance"),Map.entry("Suspenso","Thriller"),
        Map.entry("Terror","Horror"),Map.entry("Historias reales","Biography"),Map.entry("Realidades extrañas","Sci-Fi"));
    private final Services app;
    private final Context context;
    private final MobileProviders providers;
    private final JSONArray catalogSamples;

    MobileApi(Context context) throws Exception {
        this.context=context.getApplicationContext();
        app=Services.from(context);
        providers=new MobileProviders(context,app);
        try(var input=context.getAssets().open("catalog-samples.json");var output=new java.io.ByteArrayOutputStream()) {
            byte[] buffer=new byte[4096];
            for(int count;(count=input.read(buffer))!=-1;)output.write(buffer,0,count);
            catalogSamples=new JSONArray(output.toString("UTF-8"));
        }
    }

    Object handle(String method,Uri uri,JSONObject body) throws Exception {
        List<String> parts=uri.getPathSegments();
        if(parts.size()<2||!parts.get(0).equals("api"))throw new IllegalArgumentException("Ruta inválida.");
        String route=parts.get(1);
        return switch(method) {
            case "GET" -> get(route,parts,uri);
            case "POST" -> post(route,body);
            case "DELETE" -> delete(route,parts,uri);
            default -> throw new IllegalArgumentException("Operación no disponible.");
        };
    }

    private Object get(String route,List<String> parts,Uri uri) throws Exception {
        return switch(route) {
            case "nuvio-manifest" -> {
                if(parts.size()!=3)throw new NoSuchElementException("No encontramos ese repositorio.");
                String address=new JSONArray("["+app.core().call("nuvio-repository",parts.get(2))+"]").optString(0,"");
                if(address.isBlank()||"null".equals(address))throw new NoSuchElementException("No encontramos ese repositorio.");
                yield new JSONObject(app.core().call("addon-manifest-info",new JSONObject(app.net.get(address,5500))));
            }
            case "installed-release" -> {
                var info=context.getPackageManager().getPackageInfo(context.getPackageName(),0);
                yield new JSONObject().put("version",info.versionName).put("updatedAt",
                    info.lastUpdateTime>info.firstInstallTime ? java.time.Instant.ofEpochMilli(info.lastUpdateTime).toString() : JSONObject.NULL);
            }
            case "plex-library" -> new JSONObject().put("connected",app.plex.connected());
            case "status" -> {
                JSONObject status=app.sharedCatalog.status();
                boolean tmdb=status.optBoolean("tmdb");
                yield new JSONObject().put("database",true).put("tmdb",tmdb).put("catalog",tmdb?"TMDB":"Cinemeta")
                    .put("region","MX").put("tvdbConfigured",status.optBoolean("tvdb"));
            }
            case "state" -> state(query(uri,"profile","default"), "1".equals(query(uri,"roster","")));
            case "discovery","catalog","search" -> catalog(route,uri);
            case "detail" -> detail(parts.get(2),parts.get(3),uri);
            case "season" -> {
                long id=Long.parseLong(parts.get(2));
                int number=Integer.parseInt(parts.get(3));
                if(id>0&&id<1_000_000_000&&app.sharedCatalog.status().optBoolean("tmdb")){
                    try{yield app.sharedCatalog.season(id,number);}catch(Exception unavailable){}
                }
                JSONObject series=detail("tv",parts.get(2),uri);
                if(series.optString("imdb").matches("tt[0-9]{7,10}"))yield app.catalog.season(series,number);
                yield season(series,number);
            }
            case "title-logo" -> {
                long id=Long.parseLong(parts.get(3));
                if(id>0&&id<1_000_000_000&&app.sharedCatalog.status().optBoolean("tmdb")){
                    try{yield new JSONObject().put("logo",app.sharedCatalog.logo(parts.get(2),id));}catch(Exception unavailable){}
                }
                yield new JSONObject().put("logo",detail(parts.get(2),parts.get(3),uri).optString("logo"));
            }
            case "recommendations" -> new JSONObject().put("items",recommend(parts.get(2),parts.get(3),uri));
            case "provider-health" -> new JSONObject().put("health",new JSONArray()).put("metrics",new JSONArray());
            case "playback-segments" -> new JSONObject().put("segments",new JSONArray());
            default -> throw new NoSuchElementException("La función no está disponible en esta versión de Android.");
        };
    }

    private JSONObject post(String route,JSONObject body) throws Exception {
        switch(route) {
            case "plex-library" -> {return app.plex.configure(body);}
            case "resolve" -> {return new JSONObject().put("done",true).put("sources",providers.resolve(body)).put("errors",new JSONArray());}
            case "download-media" -> {
                String raw=body.optString("url"),provider=body.optString("provider").toLowerCase(Locale.ROOT);
                Uri uri=Uri.parse(raw);
                if(provider.contains("nuve")||provider.matches(".*primer\\s*latino.*"))throw new IllegalArgumentException("Proveedor no permitido para descargar.");
                if("magnet".equalsIgnoreCase(uri.getScheme())&&raw.startsWith("magnet:?xt=urn:btih:")){
                    var intent=new android.content.Intent(android.content.Intent.ACTION_VIEW,uri).addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK);
                    try{context.startActivity(intent);}catch(android.content.ActivityNotFoundException e){throw new IllegalStateException("Instala un cliente Torrent para descargar el enlace.");}
                }else{
                    if(!"https".equalsIgnoreCase(uri.getScheme())||!provider.contains("torbox")||uri.getUserInfo()!=null)throw new IllegalArgumentException("Solo se permiten archivos HTTPS de TorBox.");
                    String path=uri.getPath()==null?"":uri.getPath().toLowerCase(Locale.ROOT);
                    if(path.endsWith(".m3u8")||path.endsWith(".mpd"))throw new IllegalArgumentException("Se necesita un archivo de vídeo directo.");
                    String filename=body.optString("name","Luma-video").replaceAll("[^\\p{L}\\p{N} ._-]","_");
                    var request=new android.app.DownloadManager.Request(uri).setTitle(filename).setNotificationVisibility(android.app.DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
                    request.setDestinationInExternalPublicDir(android.os.Environment.DIRECTORY_DOWNLOADS,filename);
                    ((android.app.DownloadManager)context.getSystemService(Context.DOWNLOAD_SERVICE)).enqueue(request);
                }
                return ok();
            }
            case "addon" -> {return providers.addon(body);}
            case "provider","provider-url","provider-toggle","provider-priority" -> providers.change(route,body);
            case "setup-guide" -> app.store.put("setup-guide","welcome",ok());
            case "refresh" -> {}
            case "profile" -> saveProfile(body);
            case "family" -> {return family(body);}
            case "watchlist","watchnote","progress" -> saveDocument(route,body);
            case "library" -> {
                if(!body.optBoolean("authorized"))throw new IllegalArgumentException("Confirma que tienes acceso al vídeo.");
                Net.https(body.getString("url"));
                if(!body.optString("subtitle").isBlank())Net.https(body.getString("subtitle"));
                long id=System.currentTimeMillis();
                JSONObject media=new JSONObject().put("type","movie").put("id",id).put("title",body.getString("title"))
                    .put("overview","").put("poster","").put("backdrop","").put("rating",0).put("year","");
                if(body.has("platform"))media.put("platform",body.getString("platform"));
                JSONObject source=new JSONObject().put("id","own-"+id).put("name","Biblioteca personal")
                    .put("kind","direct").put("priority",10).put("mediaKey","movie:"+id).put("url",body.getString("url"));
                if(!body.optString("subtitle").isBlank())source.put("subtitles",new JSONArray().put(
                    new JSONObject().put("url",body.getString("subtitle")).put("lang","es").put("label","Español")));
                providers.change("provider",source);
                app.store.put("library",Long.toString(id),media);
                return ok().put("media",media);
            }
            default -> throw new NoSuchElementException("La función no está disponible en esta versión de Android.");
        }
        return ok();
    }

    void startPlayback(JSONObject body,MobileProviders.EarlySources send) throws Exception {
        String key=body.getString("key");
        var complete=new CompletableFuture<JSONArray>();
        boolean[] offered={false};
        try {
            JSONArray all=providers.resolve(body,rows->{
                String ticket=app.keepEpisodeSearch(key,complete);
                JSONArray snapshot=new JSONArray(rows.toString());
                for(int i=0;i<snapshot.length();i++)snapshot.getJSONObject(i).put("androidSearch",ticket);
                send.ready(snapshot);
                offered[0]=true;
            });
            complete.complete(all);
            if(!offered[0])send.ready(all);
        }catch(Exception failure){
            complete.completeExceptionally(failure);
            if(!offered[0])throw failure;
        }
    }

    private JSONObject delete(String route,List<String> parts,Uri uri) throws Exception {
        switch(route) {
            case "provider" -> providers.change("delete",new JSONObject().put("id",parts.get(2)));
            case "profile" -> {
                JSONObject target=app.store.get("profiles",parts.get(2));
                if(target==null || target.optBoolean("cloud") || profiles().length()<2)
                    throw new IllegalArgumentException("Este perfil no se puede borrar desde aquí.");
                app.store.put("profiles",parts.get(2),null);
            }
            case "progress" -> {
                String id=profileNamespace(query(uri,"profile","default"));
                String bucket="progress:"+id,series=query(uri,"series","");
                if(series.isEmpty()){
                    String key=query(uri,"key","");
                    app.store.put(bucket,key,null,isCloud(id));
                    JSONArray records=app.store.list(bucket);
                    for(int i=0;i<records.length();i++){
                        JSONObject item=records.getJSONObject(i);
                        if(key.equals(item.optString("key")))
                            app.store.put(bucket,item.optString("platform","library")+":"+key,null,isCloud(id));
                    }
                }
                else {
                    JSONArray records=app.store.list(bucket);
                    for(int i=0;i<records.length();i++) {
                        JSONObject item=records.getJSONObject(i);
                        String key=item.optString("key");
                        if(key.startsWith("tv:"+series+":")){app.store.put(bucket,key,null,isCloud(id));app.store.put(bucket,item.optString("platform","library")+":"+key,null,isCloud(id));}
                    }
                }
            }
            case "library" -> app.store.put("library",parts.get(2),null);
            default -> throw new NoSuchElementException("Operación no disponible.");
        }
        return ok();
    }

    private JSONObject catalog(String route,Uri uri) throws Exception {
        int page=Math.max(1,Math.min(500,Integer.parseInt(query(uri,"page","1"))));
        String query=query(uri,"q","").trim(), facet=query(uri,"facet","");
        String type=query(uri,"type","tv"), genre=GENRES.getOrDefault(facet,"");
        boolean mexicoOnly=route.equals("discovery")&&query(uri,"region","").equals("MX");
        if(!route.equals("search")&&query.isBlank()&&app.sharedCatalog.status().optBoolean("tmdb")){
            try{
                JSONObject shared=app.sharedCatalog.browse(type,query(uri,"platform",""),facet,page,mexicoOnly);
                if(shared!=null)return shared;
            }catch(Exception unavailable){}
        }
        if(mexicoOnly)throw new IllegalStateException("El catálogo de México no está disponible.");
        JSONArray items;
        int pages;
        if(route.equals("search")) {
            if(query.length()<2) return page(page,1,new JSONArray());
            String name=query.substring(0,Math.min(150,query.length()));
            if(!"flor prueba de reproducción".contains(query.toLowerCase(Locale.ROOT)))try{
                JSONObject result=app.sharedCatalog.search(name,page);
                if(page>1||result.optJSONArray("items").length()>0)return result;
            }catch(Exception unavailable){}
            var films=CompletableFuture.supplyAsync(()->searchItems("movie",name));
            var series=CompletableFuture.supplyAsync(()->searchItems("series",name));
            JSONArray first=films.join(),second=series.join();
            var merged=new ArrayList<JSONObject>();
            for(int i=0;i<Math.max(first.length(),second.length());i++) {
                if(i<first.length()&&!Catalog.editorialTv(first.getJSONObject(i)))merged.add(first.getJSONObject(i));
                if(i<second.length()&&!Catalog.editorialTv(second.getJSONObject(i)))merged.add(second.getJSONObject(i));
            }
            if("flor prueba de reproducción".contains(query.toLowerCase(Locale.ROOT)))
                merged.add(0,new JSONObject().put("id",1000000000001L).put("type","movie")
                    .put("title","Flor · Prueba de reproducción").put("overview","Vídeo de prueba CC0 de MDN.")
                    .put("poster","").put("backdrop","").put("year","").put("rating",0));
            pages=Math.max(1,(merged.size()+19)/20);
            items=new JSONArray(merged.subList(Math.min(merged.size(),(page-1)*20),Math.min(merged.size(),page*20)));
        } else if(route.equals("catalog")&&!query(uri,"platform","").isBlank()) {
            JSONArray samples=new JSONArray();
            String platform=query(uri,"platform","");
            for(int i=0;i<catalogSamples.length();i++){
                JSONObject item=catalogSamples.getJSONObject(i);
                if(platform.equals(item.optString("platform"))&&type.equals(item.optString("type"))&&
                    item.optString("title").toLowerCase(Locale.ROOT).contains(query.toLowerCase(Locale.ROOT)))samples.put(item);
            }
            if(type.equals("tv"))samples=filteredWesternTv(samples);
            return page(page,1,samples).put("demo",true);
        } else {
            items=app.catalog.items(type.equals("movie")?"movie":"series",query,genre,(page-1)*50);
            pages=items.length()>=50?page+1:page;
        }
        if(route.equals("search")){
            JSONArray hits=new JSONArray();
            for(int i=0;i<items.length();i++)hits.put(new JSONObject().put("media",items.getJSONObject(i))
                .put("checked",false).put("services",new JSONArray()));
            return page(page,pages,hits).put("region","MX");
        }
        if(type.equals("tv")){
            JSONArray filtered=new JSONArray();
            for(int i=0;i<items.length();i++)if(Catalog.curatedTv(items.getJSONObject(i),facet))filtered.put(items.getJSONObject(i));
            items=filtered;
        }
        return page(page,pages,items);
    }

    private JSONArray searchItems(String type,String name) {
        try{return app.catalog.items(type,name,"",0);}catch(Exception error){return new JSONArray();}
    }

    private JSONArray recommend(String type,String id,Uri uri) throws Exception {
        JSONObject media=detail(type,id,uri);
        JSONArray genres=media.optJSONArray("genres");
        String genre="";
        if(genres!=null && genres.length()>0) genre=Catalog.genreName(genres.optInt(0));
        JSONArray source=app.catalog.items(type.equals("tv")?"series":"movie","",genre,0);
        JSONArray result=new JSONArray();
        int currentYear=Calendar.getInstance().get(Calendar.YEAR);
        List<JSONObject> sorted=new ArrayList<>();
        JSONArray seedGenres=media.optJSONArray("genres");
        boolean animeSeed="tv".equals(media.optString("type"))&&"ja".equals(media.optString("originalLanguage"))&&hasGenre(seedGenres,16);
        boolean kDramaSeed="tv".equals(media.optString("type"))&&"ko".equals(media.optString("originalLanguage"))&&hasGenre(seedGenres,18);
        for(int i=0;i<source.length();i++) {
            JSONObject candidate=source.getJSONObject(i);
            if(id.equals(candidate.optString("id"))||Catalog.editorialTv(candidate))continue;
            if("tv".equals(media.optString("type"))&&!animeSeed&&!kDramaSeed&&!Catalog.westernTv(candidate))continue;
            if(animeSeed&&(!"ja".equals(candidate.optString("originalLanguage"))||!hasGenre(candidate.optJSONArray("genres"),16)))continue;
            if(kDramaSeed&&(!"ko".equals(candidate.optString("originalLanguage"))||!hasGenre(candidate.optJSONArray("genres"),18)))continue;
            JSONArray wanted=seedGenres,offered=candidate.optJSONArray("genres");
            boolean hasGenre=false;
            for(int a=0;wanted!=null&&a<wanted.length();a++)for(int b=0;offered!=null&&b<offered.length();b++)
                if(wanted.optInt(a)==offered.optInt(b)&&wanted.optInt(a)!=10763&&wanted.optInt(a)!=10764&&wanted.optInt(a)!=10767)hasGenre=true;
            if(wanted!=null&&wanted.length()>0&&!hasGenre)continue;
            sorted.add(candidate);
        }
        sorted.sort(Comparator.comparingDouble((JSONObject item) -> {
            int year=item.optInt("year",1995);
            return -(item.optDouble("rating",0)+Math.max(0,1.8-(currentYear-year)*.09));
        }));
        for(int i=0;i<Math.min(sorted.size(),24);i++)result.put(sorted.get(i));
        return result;
    }

    private static JSONArray filteredWesternTv(JSONArray source) throws Exception {
        JSONArray result=new JSONArray();
        for(int i=0;i<source.length();i++){
            JSONObject item=source.optJSONObject(i);
            if(item!=null&&!Catalog.editorialTv(item)&&Catalog.westernTv(item))result.put(item);
        }
        return result;
    }

    private static boolean hasGenre(JSONArray genres,int id){
        for(int i=0;genres!=null&&i<genres.length();i++)if(genres.optInt(i,-1)==id)return true;
        return false;
    }

    private JSONObject detail(String type,String id,Uri uri) throws Exception {
        if(!Set.of("tv","movie").contains(type)) throw new IllegalArgumentException("Tipo inválido.");
        long number=Long.parseLong(id);
        String imdb=query(uri,"imdb","");
        if(number>0&&number<1_000_000_000&&app.sharedCatalog.status().optBoolean("tmdb")){
            try{
                JSONObject shared=app.sharedCatalog.detail(type,number);
                if(shared!=null)return shared;
            }catch(Exception unavailable){}
        }
        if(imdb.isBlank()&&number>100_000_000_000L&&number<110_000_000_000L)
            imdb=String.format(Locale.ROOT,"tt%07d",number-100_000_000_000L);
        if(imdb.isBlank()&&number<100_000_000_000L) {
            String title=query(uri,"title","");
            if(!title.isBlank()) {
                JSONArray results=app.catalog.items(type.equals("tv")?"series":"movie",title,"",0);
                for(int i=0;i<results.length();i++){
                    JSONObject match=results.getJSONObject(i);
                    if(match.optLong("tmdbId")==number || match.optString("title").equalsIgnoreCase(title)){
                        imdb=match.optString("imdb");break;
                    }
                }
            }
        }
        if(imdb.isBlank()) throw new NoSuchElementException("Los metadatos de este título necesitan su identificador de IMDb.");
        JSONObject media=app.catalog.details(new JSONObject().put("type",type).put("id",number).put("imdb",imdb));
        return media;
    }

    private static JSONObject season(JSONObject detail,int season) throws Exception {
        JSONArray output=new JSONArray(), episodes=detail.optJSONArray("episodes");
        if(episodes==null)return new JSONObject().put("episodes",output);
        for(int i=0;i<episodes.length();i++)if(episodes.getJSONObject(i).optInt("season_number")==season)output.put(episodes.getJSONObject(i));
        return new JSONObject().put("episodes",output);
    }

    private JSONArray profiles() throws Exception {
        synchronized(PROFILE_LOCK) {
            JSONArray local=app.store.list("profiles");
            JSONArray remote=app.store.list("mobile-roster");
            if(local.length()==0&&remote.length()==0) {
                JSONObject first=new JSONObject().put("id","default").put("name","Mi perfil").put("color","#787878");
                app.store.put("profiles","default",first);
                local.put(first);
            }
            for(int i=0;i<remote.length();i++){
                JSONObject member=remote.getJSONObject(i);
                boolean protectedProfile=hasPin(member);
                member.put("locked",protectedProfile)
                    .put("remembered",protectedProfile&&app.together.remembers(member.getString("id")))
                    .put("needsPin",protectedProfile&&!app.together.isUnlocked(member.getString("id")));
                local.put(member);
            }
            return local;
        }
    }

    private JSONObject state(String requested, boolean rosterOnly) throws Exception {
        JSONArray roster=profiles();
        JSONObject profile=roster.getJSONObject(0);
        for(int i=0;i<roster.length();i++)if(requested.equals(roster.getJSONObject(i).optString("id"))) profile=roster.getJSONObject(i);
        String id=profile.getString("id");
        boolean locked=profile.optBoolean("needsPin");
        String namespace=locked?"":profileNamespace(id);
        JSONObject state=new JSONObject().put("profiles",roster).put("profileId",id).put("needsPin",locked)
            .put("familyLinked",app.together.connected()).put("setupPending",app.store.get("setup-guide","welcome")==null);
        if(rosterOnly)return state;
        return state.put("providers",providers.list()).put("library",app.store.list("library"))
            .put("progress",locked?new JSONArray():app.store.list("progress:"+namespace))
            .put("watchlist",locked?new JSONArray():app.store.list("watchlist:"+namespace))
            .put("watchnotes",locked?new JSONArray():app.store.list("watchnotes:"+namespace));
    }

    private void saveProfile(JSONObject body) throws Exception {
        String id=body.getString("id"), name=body.getString("name").trim(), color=body.getString("color");
        if(!id.matches("[a-zA-Z0-9_-]{1,80}")||name.isBlank()||name.length()>40||!color.matches("#[0-9a-fA-F]{6}"))
            throw new IllegalArgumentException("Revisa el nombre y el color del perfil.");
        JSONObject profile=new JSONObject().put("id",id).put("name",name).put("color",color);
        String avatar=body.optString("avatar");
        if(avatar.length()<=180000&&avatar.matches("(?i)data:image/(?:webp|png);base64,[a-z0-9+/]+=*"))profile.put("avatar",avatar);
        if(app.store.get("mobile-roster",id)!=null) {
            if(!app.together.isUnlocked(id))throw new IllegalArgumentException("Abre primero el perfil con su PIN.");
            app.together.action("edit",new JSONObject().put("profile",profile));
            app.together.cacheProfiles();
        } else app.store.put("profiles",id,profile);
    }

    private JSONObject family(JSONObject body) throws Exception {
        String action=body.getString("action"), selected="";
        switch(action) {
            case "status" -> {}
            case "create","join" -> {app.together.connect(action,body.optString("code",""));app.together.cacheProfiles();}
            case "share" -> {return new JSONObject().put("code",app.together.invitation());}
            case "login" -> {
                app.together.login(body.getString("handle"),body.getString("pin"),body.optBoolean("remember"));
                selected=app.together.profile();
                try{app.together.cacheProfiles();}catch(Exception ignored){/* The authenticated profile is already cached. */}
            }
            case "add" -> {
                String local=body.optString("localId","");
                JSONObject identity;
                if(local.isEmpty()){
                    String name=body.optString("name").trim(), color=body.optString("color","#787878");
                    if(name.isBlank()||name.length()>40||!color.matches("#[0-9a-fA-F]{6}"))
                        throw new IllegalArgumentException("Revisa el nombre y el color del perfil.");
                    identity=new JSONObject().put("name",name).put("color",color);
                    if(body.has("avatar"))identity.put("avatar",body.getString("avatar"));
                }else{
                    JSONObject stored=app.store.get("profiles",local);
                    if(stored==null)throw new IllegalArgumentException("No encontramos el perfil local.");
                    identity=new JSONObject(stored.toString()).put("name",body.optString("name",stored.optString("name")))
                        .put("color",body.optString("color",stored.optString("color","#787878")));
                    if(body.has("avatar")&&!body.isNull("avatar"))identity.put("avatar",body.getString("avatar"));
                }
                app.together.registerProfile(identity,body.getString("handle"),body.getString("pin"),
                    local.isEmpty()?null:profileNamespace(local),body.optBoolean("remember"));
                selected=app.together.profile();
                if(!local.isEmpty())app.store.put("profiles",local,null);
            }
            case "unlock" -> {
                selected=body.getString("profileId");
                app.together.unlock(selected,body.getString("pin"),body.optBoolean("remember"));
            }
            case "resume-profile" -> {
                selected=body.getString("profileId");
                app.together.resume(selected);
            }
            case "forget-profile" -> {
                String id=body.getString("profileId");
                if(!app.together.isUnlocked(id))throw new IllegalArgumentException("Abre primero el perfil.");
                app.together.forget(id);
            }
            case "pin","claim" -> {
                JSONObject profile=app.store.get("mobile-roster",body.optString("profileId"));
                if(profile==null||hasPin(profile)&&!app.together.isUnlocked(profile.optString("id")))
                    throw new IllegalArgumentException("Abre el perfil para editar su PIN.");
                app.together.editPin(profile,body);
                if(body.has("handle"))profile.put("loginName",body.getString("handle"));
                app.store.put("mobile-roster",profile.getString("id"),profile.put("locked",!body.getString("pin").isBlank()));
                selected=profile.getString("id");
            }
            case "refresh" -> {if(app.together.connected()){app.together.refresh();app.together.cacheProfiles();}}
            case "party-create","party-list","party-state","party-invite","party-accept","party-dismiss","party-leave","party-end",
                "party-room-join","party-room-beat","party-room-state","party-room-send","party-room-leave","party-room-react",
                "social-list","social-directory","social-direct","social-create","social-invite","social-accept","social-leave","social-chat","social-send","social-react",
                "profile-card-get","profile-card-avatar","profile-card-banner","profile-review-add","profile-review-remove","community","cast" -> {
                if(!app.together.isUnlocked(body.optString("profileId")))throw new IllegalArgumentException("Abre primero el perfil con su PIN.");
                return app.together.action(action,body).put("connected",true).put("configured",true);
            }
            default -> throw new NoSuchElementException("Usa tu nombre de usuario y PIN para abrir el perfil.");
        }
        JSONObject result=new JSONObject().put("connected",app.together.connected()).put("configured",true).put("profiles",profiles());
        if(!selected.isBlank())result.put("selected",selected);
        return result;
    }

    String profileNamespace(String profile) {
        if(profile.equals("default")||profile.equals("local"))return "local";
        if(app.together.isUnlocked(profile)||app.store.get("profiles",profile)!=null)return profile;
        JSONObject cached=app.store.get("mobile-roster",profile);
        if(cached!=null&&!hasPin(cached)&&profile.equals(app.together.profile()))return profile;
        throw new IllegalArgumentException("Abre el perfil antes de acceder a su biblioteca.");
    }

    private static boolean hasPin(JSONObject member){
        return member.optBoolean("locked")||!member.isNull("loginName")&&!member.optString("loginName").isBlank();
    }

    private boolean isCloud(String id){return app.together.connected()&&id.equals(app.together.profile());}

    private void saveDocument(String route,JSONObject body) throws Exception {
        String id=profileNamespace(body.getString("profile"));
        String kind,key; JSONObject data;
        switch(route) {
            case "watchlist" -> {
                kind=route;JSONObject media=body.getJSONObject("media");key=Catalog.key(media);
                data=body.optBoolean("remove")?null:media;
            }
            case "watchnote" -> {
                kind="watchnotes"; key=body.getString("key");data=new JSONObject(body.toString());data.remove("profile");
                if(data.optString("note").isBlank()&&data.isNull("rating"))data=null;
            }
            default -> {
                kind=route; key=body.getString("key");
                data=new JSONObject(body.toString()).put("updatedAt",java.time.Instant.now().toString());
                data.remove("profile");
            }
        }
        app.store.put(kind+":"+id,key,data,isCloud(id));
        app.syncIfDue();
    }

    private static JSONObject page(int page,int pages,JSONArray items) throws Exception {
        return new JSONObject().put("items",items).put("page",page).put("totalPages",pages).put("demo",false);
    }
    private static JSONObject ok() throws Exception {return new JSONObject().put("ok",true);}
    private static String query(Uri uri,String key,String fallback) {String value=uri.getQueryParameter(key);return value==null?fallback:value;}
}



