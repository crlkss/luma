package local.multiverso.luma.android;

import org.json.JSONArray;
import org.json.JSONObject;
import java.util.Iterator;

final class ProviderAccountSync {
    private final Services app;
    ProviderAccountSync(Services app){this.app=app;}
    static String vaultKey(String bucket,String id){return bucket.equals("providers")?"provider:"+id:bucket+":"+id;}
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
}
