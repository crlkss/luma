package local.multiverso.luma.android;

import android.content.Context;
import okhttp3.HttpUrl;
import org.json.JSONArray;
import org.json.JSONObject;
import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.concurrent.*;

final class MobileProviders {
    private static final String LIBRARY_ID="85987d65-2323-4289-9410-e6ee84dcac18";
    private static final Set<String> OLD_LIBRARY_IDS=Set.of("943f5671-9627-433f-87db-1f11b8bb4207","943f5671-9627-433f-87db-1f11b8bb4208");
    private final Services app;
    private volatile String scope="";
    void selectProfile(String profile,boolean cloud,boolean locked){scope=locked?"!locked":cloud?profile:"";}
    private String bucket(String kind){return scope.isEmpty()||!"stremio".equals(kind)?"providers":"providers:"+scope;}
    private String vaultKey(String bucket,String id){return bucket.equals("providers")?"provider:"+id:bucket+":"+id;}
    private JSONObject syncMap(String bucket) throws Exception {
        JSONObject map=new JSONObject();JSONArray rows=app.store.list(bucket);
        for(int i=0;i<rows.length();i++){JSONObject row=rows.getJSONObject(i);String id=row.optString("id"),url=app.vault.get(vaultKey(bucket,id));
            if(!"stremio".equals(row.optString("kind"))||url.isBlank()||!url.startsWith("https://")||!url.contains("/manifest.json"))continue;
            JSONObject value=new JSONObject().put("id",id).put("kind","stremio").put("name",row.optString("name")).put("url",url).put("enabled",row.optBoolean("enabled")).put("priority",row.optInt("priority",5));
            if(row.has("addonPlatform"))value.put("addonPlatform",row.getString("addonPlatform"));if(row.has("addonTmdbStreams"))value.put("addonTmdbStreams",row.getBoolean("addonTmdbStreams"));map.put(id,value);
        }return map;
    }
    private boolean equal(JSONObject a,JSONObject b){try{if(a.length()!=b.length())return false;for(Iterator<String> keys=a.keys();keys.hasNext();){String key=keys.next();JSONObject x=a.optJSONObject(key),y=b.optJSONObject(key);if(x==null||y==null||!x.optString("id").equals(y.optString("id"))||!x.optString("name").equals(y.optString("name"))||!x.optString("url").equals(y.optString("url"))||x.optBoolean("enabled")!=y.optBoolean("enabled")||x.optInt("priority")!=y.optInt("priority")||!x.optString("addonPlatform").equals(y.optString("addonPlatform"))||!x.optString("addonTmdbStreams").equals(y.optString("addonTmdbStreams")))return false;}return true;}catch(Exception e){return false;}}
    synchronized JSONObject account(JSONObject body) throws Exception {
        String profile=body.getString("profile");if(!app.together.isUnlocked(profile))throw new IllegalArgumentException("Abre tu perfil con su PIN.");
        String target="providers:"+profile,baseKey="provider-sync-base:"+profile;String old=app.vault.get(baseKey);JSONObject baseline=old.isBlank()?new JSONObject():new JSONObject(old);
        if("read".equals(body.optString("operation"))){
            if(body.optBoolean("importLegacy")&&syncMap(target).length()==0&&baseline.length()==0&&app.vault.get("provider-sync-legacy-owner").isBlank()){
                JSONObject legacy=syncMap("providers");for(Iterator<String> it=legacy.keys();it.hasNext();){String id=it.next();JSONObject row=new JSONObject(legacy.getJSONObject(id).toString());app.vault.put(vaultKey(target,id),row.getString("url"));row.remove("url");app.store.put(target,id,row);}if(legacy.length()>0)app.vault.put("provider-sync-legacy-owner",profile);
            }return new JSONObject().put("current",syncMap(target)).put("baseline",baseline);
        }
        if(!"apply".equals(body.optString("operation")))throw new IllegalArgumentException("Operación inválida");
        JSONObject remote=body.getJSONObject("providers"),current=syncMap(target);if(!equal(current,body.getJSONObject("expected")))return new JSONObject().put("applied",false);
        for(Iterator<String> keys=remote.keys();keys.hasNext();){String id=keys.next();JSONObject value=remote.getJSONObject(id);if(!id.matches("[a-zA-Z0-9_-]{1,100}")||!id.equals(value.optString("id"))||!"stremio".equals(value.optString("kind")))throw new IllegalArgumentException("Fuente inválida");Net.https(value.getString("url"));}
        for(Iterator<String> keys=current.keys();keys.hasNext();){String id=keys.next();if(!remote.has(id)){app.store.put(target,id,null);app.vault.put(vaultKey(target,id),"");}}
        for(Iterator<String> keys=remote.keys();keys.hasNext();){String id=keys.next();JSONObject value=new JSONObject(remote.getJSONObject(id).toString());app.vault.put(vaultKey(target,id),value.getString("url"));value.remove("url");app.store.put(target,id,value);}
        app.vault.put(baseKey,remote.toString());return new JSONObject().put("applied",true);
    }
    private final JSONArray presets;
    private final JSONObject mediaLibrary;
    private final JSONObject episodeAliases;
    private final JSONObject imdbSeries;
    private final ExecutorService providers = Executors.newFixedThreadPool(8);
    private final Map<String, RecentLookup> recentLookups = new LinkedHashMap<>();

    private record RecentLookup(String results, long until) {}

    private JSONArray recentLookup(JSONObject provider, JSONObject body, Callable<JSONArray> load) throws Exception {
        String key = provider.toString()+"\n"+body.toString();
        synchronized(recentLookups) {
            var entry=recentLookups.get(key);
            if(entry!=null && entry.until()>android.os.SystemClock.elapsedRealtime())return new JSONArray(entry.results());
            recentLookups.remove(key);
        }
        JSONArray results=load.call();
        if(Thread.currentThread().isInterrupted()||results.length()==0)return results;
        for(int i=0;i<results.length();i++) {
            JSONObject source=results.getJSONObject(i);
            if("torrent".equals(source.optString("kind"))) continue;
            if(source.has("expiresAt")||source.has("requestHeaders")||Net.https(source.getString("url")).query()!=null)return results;
        }
        String serialized=results.toString();
        if(serialized.length()<=32_000) synchronized(recentLookups) {
            if(recentLookups.size()>=48)recentLookups.remove(recentLookups.keySet().iterator().next());
            recentLookups.put(key,new RecentLookup(serialized,android.os.SystemClock.elapsedRealtime()+12_000));
        }
        return results;
    }

    MobileProviders(Context context, Services app) throws Exception {
        this.app = app;
        try (var asset = context.getAssets().open("provider-presets.json")) {
            var bytes=new java.io.ByteArrayOutputStream();
            byte[] block=new byte[4096];
            for(int count;(count=asset.read(block))!=-1;)bytes.write(block,0,count);
            presets=new JSONArray(new String(bytes.toByteArray(),StandardCharsets.UTF_8));
        }
        try(var asset=context.getAssets().open("media-library.json");
            var bytes=new java.io.ByteArrayOutputStream()){
            byte[] block=new byte[4096];
            for(int count;(count=asset.read(block))!=-1;)bytes.write(block,0,count);
            var index=new JSONObject(new String(bytes.toByteArray(),StandardCharsets.UTF_8));
            mediaLibrary=index.getJSONObject("titles");
            episodeAliases=index.getJSONObject("episodeAliases");
            imdbSeries=index.getJSONObject("imdbSeries");
        }
    }

    JSONArray list() throws Exception {
        LinkedHashMap<String, JSONObject> rows = new LinkedHashMap<>();
        for (int i=0;i<presets.length();i++) {
            JSONObject preset = presets.getJSONObject(i);
            rows.put(preset.getString("id"),preset);
        }
        JSONArray saved = app.store.list("providers");
        if(!scope.isEmpty()) {JSONArray combined=new JSONArray();for(int i=0;i<saved.length();i++){JSONObject row=saved.getJSONObject(i);if(!"stremio".equals(row.optString("kind")))combined.put(row);}if(!scope.equals("!locked")){JSONArray scoped=app.store.list("providers:"+scope);for(int i=0;i<scoped.length();i++)combined.put(scoped.getJSONObject(i));}saved=combined;}
        for (int i=0;i<saved.length();i++) {
            JSONObject record = saved.getJSONObject(i);
            String id = record.getString("id");
            if(OLD_LIBRARY_IDS.contains(id) &&
                (!rows.containsKey(id) || !rows.get(id).optString("kind").equals(record.optString("kind"))))continue;
            if(LIBRARY_ID.equals(id)){
                JSONObject library=new JSONObject(rows.get(id).toString());
                library.put("enabled",record.optBoolean("enabled",true)).put("priority",record.optInt("priority",5));
                rows.put(id,library);
                continue;
            }
            String encrypted = app.vault.get(vaultKey(bucket(record.optString("kind")),id));
            if (!encrypted.isBlank()) record.put("url",encrypted);
            else if (rows.containsKey(id)) record.put("url",rows.get(id).optString("url"));
            if(rows.containsKey(id)){
                JSONObject merged=new JSONObject(rows.get(id).toString());
                for(Iterator<String> keys=record.keys();keys.hasNext();){String key=keys.next();merged.put(key,record.get(key));}
                record=merged;
            }
            rows.put(id,record);
        }
        for (int i=0;scope.isEmpty()&&i<Sources.SLOTS;i++) {
            String address = app.vault.get(Sources.addressKey(i));
            if (address.isBlank() || rows.values().stream().anyMatch(row->address.equals(row.optString("url")))) continue;
            String id = "legacy-"+i;
            if (app.store.get("provider-removed",id)==null) {
                String priority = app.vault.get(Sources.priorityKey(i));
                rows.put(id,new JSONObject().put("id",id).put("name","Complemento guardado "+(i+1))
                    .put("kind","stremio").put("enabled",true).put("priority",priority.matches("[0-9]")?Integer.parseInt(priority):6)
                    .put("url",address));
            }
        }
        return new JSONArray(rows.values());
    }

    JSONObject find(String id) throws Exception {
        JSONArray all=list();
        for(int i=0;i<all.length();i++) if(id.equals(all.getJSONObject(i).optString("id"))) return all.getJSONObject(i);
        throw new IllegalArgumentException("Fuente no disponible.");
    }

    synchronized void change(String action, JSONObject body) throws Exception {
        String id = body.getString("id");
        if (!id.matches("[a-zA-Z0-9_-]{1,100}")) throw new IllegalArgumentException("Identificador de fuente inválido.");
        if (action.equals("delete")) {
            if (find(id).optBoolean("builtin")) {
                change("provider-toggle",new JSONObject().put("id",id).put("enabled",false));
                return;
            }
            String bucket=bucket(find(id).optString("kind"));app.store.put(bucket,id,null);
            app.vault.put(vaultKey(bucket,id),"");
            if (id.startsWith("legacy-")) app.store.put("provider-removed",id,new JSONObject());
            return;
        }
        JSONObject record = action.equals("provider") ? new JSONObject(body.toString()) : new JSONObject(find(id).toString());
        if (action.equals("provider-toggle")) {
            boolean enabled = body.getBoolean("enabled");
            if (enabled && record.optString("url").isBlank() && !LIBRARY_ID.equals(id)) throw new IllegalArgumentException("Configura primero el enlace del complemento.");
            record.put("enabled",enabled);
        } else if (action.equals("provider-priority")) {
            int priority = body.getInt("priority");
            if(priority<0||priority>10) throw new IllegalArgumentException("La prioridad debe estar entre 0 y 10.");
            record.put("priority",priority);
        } else {
            String raw = body.getString("url").trim();
            String url = raw.replaceFirst("(?i)^(stremio|nuvio)://","https://");
            if ("stremio".equals(record.optString("kind"))) {
                HttpUrl manifest = Net.https(url);
                if (!manifest.encodedPath().endsWith("/manifest.json") || manifest.fragment()!=null)
                    throw new IllegalArgumentException("Usa la dirección manifest.json del complemento.");
                url=manifest.toString();
                JSONArray providers=list();
                for (int i=0;i<providers.length();i++) {
                    JSONObject other=providers.getJSONObject(i);
                    if (!id.equals(other.optString("id")) && url.equals(other.optString("url")))
                        throw new IllegalArgumentException("Ese conector ya está instalado. Puedes activarlo en la lista.");
                }
                boolean nuvio="nuvio".equals(record.optString("addonPlatform"))||raw.regionMatches(true,0,"nuvio://",0,8);
                if(nuvio) record.put("addonPlatform","nuvio");
                JSONObject manifestData;
                try {
                    manifestData=new JSONObject(app.net.get(url,5500));
                }catch(java.io.IOException|org.json.JSONException failure){
                    throw new IllegalArgumentException("No se pudo verificar el complemento. Comprueba que copiaste el enlace personal vigente.");
                }
                var check=new JSONObject(app.core().call("addon-manifest-check",manifestData,nuvio));
                if(check.has("error"))throw new IllegalArgumentException(check.getString("error"));
                if(record.optString("name").isBlank())record.put("name",
                        check.optString("name",nuvio?"Complemento Nuvio":"Complemento Stremio"));
                record.put("addonTmdbStreams",check.optBoolean("tmdbStreams"));
                if(action.equals("provider-url"))record.remove("setupNote");
            } else Net.https(url);
            record.put("url",url).put("enabled",true);
        }
        String bucket=bucket(record.optString("kind"));app.vault.put(vaultKey(bucket,id),record.optString("url"));
        record.remove("url");
        app.store.put(bucket,id,record);
    }

    JSONObject addon(JSONObject body) throws Exception {
        JSONObject provider = find(body.getString("provider"));
        if (!provider.optBoolean("enabled") || !"stremio".equals(provider.optString("kind"))) throw new IllegalArgumentException("Complemento pausado.");
        String resource = body.getString("resource");
        HttpUrl manifest = Net.https(provider.getString("url"));
        if (resource.equals("manifest")) return new JSONObject(app.net.get(manifest.toString(),5200));
        if(!Set.of("catalog","meta","stream","subtitles").contains(resource)) throw new IllegalArgumentException("Recurso inválido.");
        JSONObject response = request(manifest,resource,body.getString("type"),body.getString("id"),body.optJSONObject("extra"));
        if(!resource.equals("stream"))return response;
        JSONArray streams=response.optJSONArray("streams");
        boolean external=false;
        if(streams!=null&&cineHack(provider)){
            JSONArray flags=cineHackFlags(streams);
            for(int i=0;i<flags.length();i++)external|=flags.optBoolean(i);
        }
        return new JSONObject().put("sources",normalize(provider,streams)).put("externalOnly",external);
    }

    JSONArray resolve(JSONObject body) throws Exception {
        return resolve(body,null);
    }

    interface EarlySources { void ready(JSONArray sources) throws Exception; }

    JSONArray resolve(JSONObject body,EarlySources early) throws Exception {
        String key = body.optString("key"), imdb = body.optString("imdb");
        int season = body.optInt("season",-1), episode = body.optInt("episode",-1);
        boolean series = "tv".equals(body.optString("type"));
        String lookup = series?imdb+":"+season+":"+episode:imdb;
        String tmdbLookup = addonTmdbId(key);
        boolean imdbAvailable = imdb.matches("tt[0-9]{7,10}");
        var tasks = new ArrayList<Callable<JSONArray>>();
        boolean downloading="download".equals(body.optString("purpose"));
        if(!downloading&&app.plex.connected())tasks.add(()->app.plex.resolve(body));
        JSONArray list=list();
        JSONArray found = new JSONArray();
        var ordered = new ArrayList<JSONObject>(list.length());
        for (int i=0;i<list.length();i++) ordered.add(list.getJSONObject(i));
        ordered.sort(Comparator.comparingInt((JSONObject provider)->provider.optInt("priority")).reversed());
        int leadingPriority=0;
        for (JSONObject provider : ordered) {
            String address=provider.optString("url");
            if (!provider.optBoolean("enabled")) continue;
            if(downloading){String name=provider.optString("name").toLowerCase(Locale.ROOT);if(!(name.contains("torbox")||name.contains("aiostreams")||name.matches(".*nuve[\\s._-]*debrid.*")||name.contains("torrent")||name.contains("prowlarr")))continue;}
            if (LIBRARY_ID.equals(provider.optString("id"))) {
                JSONArray editions=mediaLibrary.optJSONArray(key);
                if(editions==null) {
                    int tmdb=imdbSeries.optInt(imdb);
                    String canonical=series&&tmdb>0&&season>=0&&episode>0?"tv:"+tmdb+":"+season+":"+episode:key;
                    editions=mediaLibrary.optJSONArray(canonical);
                    String alternate=libraryEpisodeKey(canonical,episodeAliases);
                    if(editions==null&&alternate!=null)editions=mediaLibrary.optJSONArray(alternate);
                }
                for(int i=0;editions!=null&&i<editions.length();i++){
                    leadingPriority=Math.max(leadingPriority,provider.optInt("priority"));
                    var entry=editions.getJSONObject(i);
                    String url=entry.getString("url");
                    String path=Net.https(url).encodedPath().toLowerCase(Locale.ROOT);
                    found.put(new JSONObject(entry.toString()).put("provider",provider.getString("name"))
                        .put("providerId",entry.getString("origin")).put("priority",provider.optInt("priority"))
                        .put("kind",path.endsWith(".m3u8")?"hls":path.endsWith(".mpd")?"dash":"http"));
                }
                continue;
            }
            if (address.isBlank()) continue;
            String kind=provider.optString("kind");
            boolean useTmdb=provider.optBoolean("addonTmdbStreams")&&!tmdbLookup.isEmpty();
            if ("stremio".equals(kind) && (imdbAvailable||useTmdb) && (!series || season>=0&&episode>0)) {
                leadingPriority=Math.max(leadingPriority,provider.optInt("priority"));
                tasks.add(()->recentLookup(provider,body,()->resolveAddonStreams(provider,
                    series?"series":"movie",imdbAvailable?lookup:"",useTmdb?tmdbLookup:"")));
            } else if ("catalog-http".equals(kind) && !key.isBlank() && (!series || season>=0&&episode>0)) {
                leadingPriority=Math.max(leadingPriority,provider.optInt("priority"));
                tasks.add(()->recentLookup(provider,body,()->resolveCatalog(provider,body)));
            } else if (key.equals(provider.optString("mediaKey")) && !Catalog.artwork(address).isBlank()) {
                leadingPriority=Math.max(leadingPriority,provider.optInt("priority"));
                JSONObject source=new JSONObject().put("id",provider.getString("id")).put("name",provider.getString("name"))
                    .put("provider",provider.getString("name")).put("providerId",provider.getString("id"))
                    .put("priority",provider.optInt("priority")).put("kind","http").put("url",address).put("subtitles",provider.optJSONArray("subtitles"));
                for (int presetIndex=0;presetIndex<presets.length();presetIndex++) {
                    JSONObject preset=presets.getJSONObject(presetIndex);
                    if (!preset.optString("id").equals(source.optString("id")) || !preset.optString("url").equals(address)
                        || !preset.optString("mediaKey").equals(key)) continue;
                    JSONObject metadata=preset.optJSONObject("directMedia");
                    if (metadata!=null) {
                        source.put("quality",metadata.optInt("quality"))
                            .put("sizeBytes",metadata.optLong("sizeBytes")).put("languages",metadata.optJSONArray("languages"));
                        if (!metadata.optString("userAgent").isBlank())
                            source.put("requestHeaders",new JSONObject().put("User-Agent",metadata.getString("userAgent")));
                    }
                    break;
                }
                found.put(source);
            }
        }
        if(early!=null && offerDirect(found,body,leadingPriority,true,early))early=null;
        if (!tasks.isEmpty()) {
            var complete=new ExecutorCompletionService<JSONArray>(providers);
            var pending=new ArrayList<Future<JSONArray>>();
            for(var task:tasks)pending.add(complete.submit(task));
            // Starting playback early does not complete the search for alternatives.
            long deadline=android.os.SystemClock.elapsedRealtime()+10500;
            long fastStart=early!=null&&hasDirect(found)?android.os.SystemClock.elapsedRealtime()+450:Long.MAX_VALUE;
            try{
                int checked=0;
                while(checked<tasks.size()){
                    long now=android.os.SystemClock.elapsedRealtime();
                    if(early!=null&&now>=fastStart){
                        fastStart=Long.MAX_VALUE;
                        if(offerDirect(found,body,leadingPriority,false,early))early=null;
                    }
                    long remaining=Math.min(deadline,early==null?Long.MAX_VALUE:fastStart)-now;
                    if(remaining<=0)break;
                    Future<JSONArray> job=complete.poll(remaining,TimeUnit.MILLISECONDS);
                    if(job==null)continue;
                    checked++;
                    try {
                        JSONArray candidates=job.get();
                        for(int i=0;i<candidates.length();i++){
                            JSONObject source=candidates.getJSONObject(i);
                            found.put(source);
                        }
                        if(early!=null){
                            if(offerDirect(candidates,body,leadingPriority,true,early))early=null;
                            else if(fastStart==Long.MAX_VALUE&&hasDirect(candidates))
                                fastStart=android.os.SystemClock.elapsedRealtime()+450;
                        }
                    }catch(ExecutionException|CancellationException ignored){}
                }
            }finally{
                for(var job:pending)if(!job.isDone())job.cancel(true);
            }
        }
        return rank(found,body);
    }

    private static boolean hasDirect(JSONArray options){
        for(int i=0;i<options.length();i++){
            JSONObject item=options.optJSONObject(i);
            if(item!=null&&!"torrent".equals(item.optString("kind"))&&item.optString("url").startsWith("https://"))return true;
        }
        return false;
    }

    private boolean offerDirect(JSONArray rows,JSONObject body,int leadingPriority,boolean preferred,EarlySources early) throws Exception {
        String language=body.optString("preferredLanguage");
        var eligible=new JSONArray();
        for(int i=0;i<rows.length();i++){
            JSONObject row=rows.getJSONObject(i);
            int quality=row.optInt("quality");
            if("torrent".equals(row.optString("kind"))||!row.optString("url").startsWith("https://")||
                quality>body.optInt("maxQuality",1080)||quality>0&&quality<720)continue;
            if(preferred&&(quality==0||row.optInt("priority")<leadingPriority||
                !language.isBlank()&&!hasPreferredAudio(row,language)))continue;
            if(body.optInt("episode")>0&&row.has("filename") && new JSONArray("["+app.core().call("wrong-episode",row.optString("filename"),
                body.optInt("season"),body.optInt("episode"))+"]").optBoolean(0))continue;
            PlaybackHealth.read(app.store,row);
            JSONObject health=row.optJSONObject("playbackHealth");
            if(health!=null && health.optInt("samples")>=2 && health.optDouble("success")<0.5)continue;
            eligible.put(row);
        }
        if(eligible.length()==0)return false;
        early.ready(eligible.length()==1?eligible:rank(eligible,body));
        return true;
    }

    private JSONArray rank(JSONArray found,JSONObject body) throws Exception {
        int season=body.optInt("season",-1),episode=body.optInt("episode",-1);
        var healthByOrigin=new HashMap<String,JSONObject>();
        for(int i=0;i<found.length();i++){
            JSONObject source=found.getJSONObject(i);
            String origin=source.optString("providerId");
            if(!healthByOrigin.containsKey(origin)){
                PlaybackHealth.read(app.store,source);
                healthByOrigin.put(origin,source.optJSONObject("playbackHealth"));
            }else source.put("playbackHealth",healthByOrigin.get(origin));
        }
        JSONArray ranked=found.length()==0?found:new JSONArray(app.core().call("rank",found,body.optString("type"),
            body.optInt("maxQuality",1080),body.optString("preferredLanguage"),season,episode));
        JSONArray labels=ranked.length()==0?new JSONArray():new JSONArray(app.core().call("source-labels",ranked));
        JSONArray unique=new JSONArray();
        Set<String> identities=new HashSet<>();
        for(int i=0;i<ranked.length();i++){
            JSONObject candidate=ranked.getJSONObject(i);
            candidate.put("presentation",labels.optJSONObject(i));
            String keyForSource=candidate.has("infoHash")?candidate.optString("infoHash")+":"+candidate.optInt("fileIdx",-1):candidate.optString("url");
            if(identities.add(keyForSource))unique.put(candidate);
        }
        return unique;
    }

    static String libraryEpisodeKey(String key,JSONObject aliases) {
        if(!key.matches("tv:[1-9][0-9]*:[1-9][0-9]*:[1-9][0-9]*"))return null;
        String alternate=aliases.optString(key);
        String series=key.split(":")[1];
        return alternate.matches("tv:"+series+":absolute:[1-9][0-9]*")?alternate:null;
    }

    private JSONArray resolveCatalog(JSONObject provider, JSONObject query) throws Exception {
        var url=catalogRequest(Net.https(provider.getString("url")),query);
        JSONObject result=new JSONObject(app.net.get(url.toString(),4800));
        return normalize(provider,catalogStreams(query.getString("key"),result));
    }

    static HttpUrl catalogRequest(HttpUrl base, JSONObject query) {
        var url=base.newBuilder();
        for (String field : List.of("key","imdb","title","year","season","episode","absolute")) {
            String value=query.optString(field,"");
            if (!value.isBlank()) url.setQueryParameter(field,value);
        }
        var aliases=new LinkedHashSet<String>();
        JSONArray titles=query.optJSONArray("alternateTitles");
        for (int i=0;titles!=null&&i<Math.min(titles.length(),8);i++) {
            String title=titles.optString(i);
            if (!title.isBlank()&&!title.equals(query.optString("title"))&&aliases.add(title))
                url.addQueryParameter("alias",title);
        }
        return url.build();
    }

    static JSONArray catalogStreams(String key, JSONObject result) {
        if (!key.equals(result.optString("key")))
            throw new IllegalArgumentException("El catálogo devolvió otro título o episodio.");
        return result.optJSONArray("streams");
    }

    private static boolean hasPreferredAudio(JSONObject source, String preferredLanguage) {
        if (preferredLanguage.isBlank() || "und".equals(preferredLanguage)) return false;
        JSONArray languages = source.optJSONArray("languages");
        if (languages == null) return false;
        for (int i = 0; i < languages.length(); i++) {
            if (preferredLanguage.equalsIgnoreCase(languages.optString(i))) return true;
        }
        return false;
    }

    static String addonTmdbId(String key) {
        return key.matches("(?:movie:[0-9]+|tv:[0-9]+:[0-9]+:[0-9]+)")
                ? "tmdb:" + key.substring(key.indexOf(':')+1) : "";
    }

    private JSONArray resolveAddonStreams(JSONObject provider,String type,String imdb,String tmdb) throws Exception {
        HttpUrl manifest=Net.https(provider.getString("url"));
        if (!imdb.isEmpty()) {
            try {
                JSONArray sources=normalize(provider,request(manifest,"stream",type,imdb,null).optJSONArray("streams"));
                if (sources.length()>0||tmdb.isEmpty()) return sources;
            } catch (java.io.IOException error) {
                if (tmdb.isEmpty()) throw error;
            }
        }
        return normalize(provider,request(manifest,"stream",type,tmdb,null).optJSONArray("streams"));
    }

    private JSONObject request(HttpUrl manifest,String resource,String type,String key,JSONObject extras) throws Exception {
        if(type.length()>50||key.length()>300||key.isBlank())throw new IllegalArgumentException("Recurso inválido.");
        var uri=manifest.newBuilder().removePathSegment(manifest.pathSize()-1)
            .addPathSegment(resource).addPathSegment(type);
        var encoded=new StringJoiner("&");
        if(extras!=null)for(var it=extras.keys();it.hasNext();) {
            String name=it.next();encoded.add(Catalog.encode(name)+"="+Catalog.encode(extras.getString(name)));
        }
        if(encoded.length()==0) uri.addPathSegment(key+".json");
        else uri.addPathSegment(key).addEncodedPathSegment(encoded+".json");
        return new JSONObject(app.net.get(uri.build().toString(),4800));
    }

    private JSONArray normalize(JSONObject provider, JSONArray streams) throws Exception {
        JSONArray result = new JSONArray();
        if(streams==null)return result;
        JSONArray batch=new JSONArray();
        for(int i=0;i<Math.min(streams.length(),32);i++)batch.put(streams.opt(i));
        JSONArray metadata=new JSONArray(app.core().call("stream-metadata",batch));
        boolean cineHack=cineHack(provider);
        JSONArray external=cineHack?cineHackFlags(batch):new JSONArray();
        for (int i=0;i<batch.length();i++) {
            JSONObject stream=batch.optJSONObject(i);
            if(stream==null||external.optBoolean(i))continue;
            String url=addonMediaUrl(provider,stream.optString("url"));
            String hash=stream.optString("infoHash");
            if(url.isBlank()&&!hash.matches("(?i)[0-9a-f]{40}"))continue;
            String title=stream.optString("title",stream.optString("description",stream.optString("name","Fuente")));
            String providerName=provider.getString("name");
            String host=Net.https(provider.getString("url")).host();
            if(host.equals("torrentio.strem.fun"))providerName="Torrentio";
            JSONObject row=metadata.getJSONObject(i).put("id",provider.getString("id")+":"+i).put("name",title)
                .put("provider",providerName).put("providerId",provider.getString("id")).put("priority",provider.optInt("priority"));
            int declared=stream.optInt("quality",0);
            if(declared>=144&&declared<=4320)row.put("quality",declared);
            if(!url.isBlank()) {
                String path=Net.https(url).encodedPath().toLowerCase(Locale.ROOT);
                String format=stream.optString("format");
                row.put("kind",path.endsWith(".m3u8")||"hls".equals(format)?"hls":path.endsWith(".mpd")||"dash".equals(format)?"dash":"http")
                    .put("url",url).put("subtitles",stream.optJSONArray("subtitles"));
                JSONObject hints=stream.optJSONObject("behaviorHints");
                row.put("expiresAt",stream.opt("expiresAt")!=null?stream.opt("expiresAt"):hints==null?null:hints.opt("expiresAt"));
                JSONObject proxy=hints==null?null:hints.optJSONObject("proxyHeaders");
                if(proxy!=null)row.put("requestHeaders",proxy.optJSONObject("request"));
            }
            else {
                String normalized=hash.toLowerCase(Locale.ROOT);
                row.put("kind","torrent").put("infoHash",normalized).put("fileIdx",stream.optInt("fileIdx",-1))
                    .put("url","magnet:?xt=urn:btih:"+normalized).put("subtitles",stream.optJSONArray("subtitles"));
                row.put("trackers",stream.optJSONArray("sources"));
                int seeders=stream.optInt("seeders",-1);
                var advertised=java.util.regex.Pattern.compile("(?i)(?:👤|👥|seeders?[: ]+)\\s*(\\d{1,6})").matcher(title);
                if(seeders<0&&advertised.find())seeders=Integer.parseInt(advertised.group(1));
                if(seeders>=0)row.put("seeders",seeders);
            }
            result.put(row);
        }
        return result;
    }

    static String addonMediaUrl(JSONObject provider,String address){
        String secure=Catalog.artwork(address);
        if(!secure.isBlank())return secure;
        HttpUrl manifest=HttpUrl.parse(provider.optString("url"));
        HttpUrl media=HttpUrl.parse(address);
        if(manifest==null||!manifest.isHttps()||media==null||!media.username().isEmpty()||!media.password().isEmpty())return "";
        String host=manifest.host();
        if(!host.equals("primerlatino.com")&&!host.equals("www.primerlatino.com"))return "";
        return media.newBuilder().scheme("https").build().toString();
    }

    private static boolean cineHack(JSONObject provider){
        HttpUrl address=HttpUrl.parse(provider.optString("url"));
        return address!=null&&address.isHttps()&&address.port()==443&&address.host().equals("addontb.cinehack.net");
    }

    private JSONArray cineHackFlags(JSONArray streams) throws Exception {
        JSONArray batch=new JSONArray();
        for(int i=0;i<Math.min(streams.length(),32);i++)batch.put(streams.opt(i));
        return new JSONArray(app.core().call("cinehack-external",batch));
    }
}



