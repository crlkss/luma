package local.multiverso.luma.android;

import android.content.Context;
import android.content.SharedPreferences;
import org.json.JSONArray;
import org.json.JSONObject;

/** Same Supabase RPC and document keys as Desktop. */
final class Together {
    private static final String ENDPOINT="https://simmoxdguvnigzulgpbf.supabase.co/rest/v1/rpc/prisma_family_sync";
    private static final String PUBLIC_KEY="sb_publishable_bzm0bq9HzD9hIUbseKdmTQ_0MtnKUBV";
    private final Net net;
    private final Vault vault;
    private final Store store;
    private final SharedPreferences prefs;

    Together(Context context,Net net,Vault vault,Store store) {
        this.net=net;
        this.vault=vault;
        this.store=store;
        prefs=context.getSharedPreferences("luma",Context.MODE_PRIVATE);
    }

    private volatile String unlockedProfile="";

    String profile() { return prefs.getString("profile","local"); }
    boolean isUnlocked(String id) { return id.equals(unlockedProfile)&&id.equals(profile()); }
    private static String rememberedKey(String id){return "remembered-pin:"+id;}
    boolean remembers(String id){return vault.contains(rememberedKey(id));}
    synchronized void forget(String id) throws Exception {vault.put(rememberedKey(id),"");}

    boolean connected() { return vault.contains("family-group")||vault.contains("group:"+profile()); }
    private String group() throws Exception {
        return groupFor(profile());
    }

    private String groupFor(String id) throws Exception {
        String code=vault.get("group:"+id);
        return code.isBlank()?vault.get("family-group"):code;
    }

    private void keepLegacyProfileLinks() throws Exception {
        String code=group();
        if(code.isBlank())return;
        JSONArray cached=store.list("mobile-roster");
        for(int i=0;i<cached.length();i++){
            String id=cached.getJSONObject(i).getString("id");
            if(!vault.contains("group:"+id))vault.put("group:"+id,code);
        }
    }

    synchronized void connect(String action, String invite) throws Exception {
        if(connected())throw new IllegalArgumentException("Este dispositivo ya pertenece a un grupo.");
        String code=invite.trim();
        if(action.equals("create")){
            code=net.rpc(ENDPOINT,PUBLIC_KEY,new JSONObject().put("action","create")).getString("code");
        } else if(code.startsWith("prisma1.")) {
            try {
                byte[] decoded=android.util.Base64.decode(code.substring(8),android.util.Base64.URL_SAFE|android.util.Base64.NO_WRAP);
                JSONObject data=new JSONObject(new String(decoded,java.nio.charset.StandardCharsets.UTF_8));
                if(!ENDPOINT.startsWith(data.getString("url").replaceFirst("/$","")+"/rest/"))
                    throw new IllegalArgumentException("La invitación pertenece a otro servidor.");
                code=data.getString("code");
            }catch(IllegalArgumentException bad){throw bad;}
            catch(Exception bad){throw new IllegalArgumentException("La invitación no es válida.");}
        }
        code=code.toLowerCase(java.util.Locale.ROOT);
        if(!code.matches("[0-9a-f]{48}"))throw new IllegalArgumentException("La invitación no es válida.");
        net.rpc(ENDPOINT,PUBLIC_KEY,new JSONObject().put("action","roster").put("code",code));
        vault.put("family-group",code);
    }

    String invitation() throws Exception {
        if(!connected())throw new IllegalArgumentException("Primero crea un grupo o únete a uno.");
        JSONObject data=new JSONObject().put("url",ENDPOINT.substring(0,ENDPOINT.indexOf("/rest/")))
            .put("key",PUBLIC_KEY).put("code",group());
        return "prisma1."+android.util.Base64.encodeToString(data.toString().getBytes(java.nio.charset.StandardCharsets.UTF_8),
            android.util.Base64.URL_SAFE|android.util.Base64.NO_WRAP|android.util.Base64.NO_PADDING);
    }

    synchronized void login(String user,String pin) throws Exception {login(user,pin,false);}

    synchronized void login(String user,String pin,boolean remember) throws Exception {
        if (!user.matches("[a-z0-9_-]{3,32}") || !pin.matches("[0-9]{4}")) {
            throw new IllegalArgumentException("Usa tu nombre de usuario y un PIN de cuatro dígitos.");
        }
        JSONObject value=net.rpc(ENDPOINT,PUBLIC_KEY,new JSONObject().put("action","login").put("handle",user).put("pin",pin));
        String profile=value.getString("selected");
        String code=value.getString("code");
        keepLegacyProfileLinks();
        vault.put("family-group",code);
        vault.put("session:"+profile,value.getString("token"));
        vault.put("group:"+profile,code);
        prefs.edit().putString("profile",profile).putString("handle",user).apply();
        unlockedProfile=profile;
        vault.put(rememberedKey(profile),remember?pin:"");
        if(store.get("mobile-roster",profile)==null)store.put("mobile-roster",profile,new JSONObject()
            .put("id",profile).put("name",user).put("loginName",user).put("color","#303030").put("cloud",true).put("locked",true));
    }

    synchronized void register(String name,String user,String pin) throws Exception {
        if(name.isEmpty()||name.length()>40||!user.matches("[a-z0-9_-]{3,32}")||!pin.matches("[0-9]{4}")) {
            throw new IllegalArgumentException("Introduce un nombre, un usuario y un PIN de cuatro dígitos.");
        }
        registerProfile(new JSONObject().put("name",name).put("color","#7c88c0"),user,pin,"local",false);
    }

    synchronized void registerProfile(JSONObject identity,String user,String pin,String local,boolean remember) throws Exception {
        if(!user.matches("[a-z0-9_-]{3,32}")||!pin.matches("[0-9]{4}")) throw new IllegalArgumentException("Usa un usuario válido y cuatro dígitos.");
        String profile=java.util.UUID.randomUUID().toString();
        String code=group();
        JSONObject value=net.rpc(ENDPOINT,PUBLIC_KEY,new JSONObject().put("action",code.isBlank()?"register":"add")
            .put("code",code.isBlank()?null:code).put("profileId",profile)
            .put("profile",identity).put("handle",user).put("pin",pin));
        if(value.has("code"))code=value.getString("code");
        keepLegacyProfileLinks();
        vault.put("family-group",code);
        vault.put("session:"+profile,value.getString("token"));
        vault.put("group:"+profile,code);
        if(local!=null)for(String kind:java.util.Arrays.asList("progress","watchlist","watchnotes")) {
            JSONArray records=store.list(kind+":"+local);
            java.util.Set<String> imported=new java.util.HashSet<>();
            for(int i=0;i<records.length();i++) {
                JSONObject row=records.optJSONObject(i);
                String key=kind.equals("watchlist")?Catalog.key(row):row.optString("key");
                if(key.isEmpty()||!imported.add(key))continue;
                store.put(kind+":"+profile,key,row,true);
            }
        }
        prefs.edit().putString("profile",profile).putString("handle",user).apply();
        unlockedProfile=profile;
        store.put("mobile-roster",profile,new JSONObject(identity.toString())
            .put("id",profile).put("loginName",user).put("cloud",true).put("locked",true));
        if(remember)vault.put(rememberedKey(profile),pin);
    }

    synchronized void logout() throws Exception {
        unlockedProfile="";
        forget(profile());
        vault.put("session:"+profile(),"");
        prefs.edit().remove("profile").remove("handle").apply();
    }

    synchronized void refresh() throws Exception {
        String profile=profile();
        if(profile.equals("local")) return;
        long cursor=prefs.getLong("cursor:"+profile,0);
        for(int page=0;page<4;page++) {
            JSONArray outgoing=store.changes(profile);
            JSONArray changes=request("sync",new JSONObject().put("cursor",cursor).put("changes",outgoing)).optJSONArray("changes");
            if(changes==null) changes=new JSONArray();
            store.apply(profile,outgoing,changes);
            if(changes.length()>0) {
                cursor=changes.getJSONObject(changes.length()-1).getLong("revision");
                prefs.edit().putLong("cursor:"+profile,cursor).apply();
            }
            if(changes.length()<200 && outgoing.length()<60) return;
        }
    }

    JSONArray parties(String action,JSONObject extra) throws Exception {
        JSONArray value=request(action,extra).optJSONArray("parties");
        return value==null?new JSONArray():value;
    }

    JSONArray roster() throws Exception {
        return roster(group());
    }

    private JSONArray roster(String code) throws Exception {
        JSONArray values=net.rpc(ENDPOINT,PUBLIC_KEY,new JSONObject().put("action","roster").put("code",code)).optJSONArray("profiles");
        return values==null?new JSONArray():values;
    }

    synchronized void cacheProfiles() throws Exception {
        String code=group();
        if(code.isBlank())return;
        JSONArray roster=roster(code);
        for(int i=0;i<roster.length();i++){
            JSONObject member=roster.getJSONObject(i);
            JSONObject info=member.optJSONObject("profile");
            if(info!=null){
                for(String key:java.util.List.of("name","color","avatar"))if(info.has(key))member.put(key,info.get(key));
                member.remove("profile");
            }
            String id=member.getString("id");
            if(!vault.contains("group:"+id))vault.put("group:"+id,code);
            store.put("mobile-roster",id,member.put("cloud",true));
        }
    }

    synchronized void unlock(String id,String pin,boolean remember) throws Exception {
        openWithPin(id,pin);
        vault.put(rememberedKey(id),remember?pin:"");
    }

    synchronized void resume(String id) throws Exception {
        if(!remembers(id)) throw new IllegalArgumentException("Escribe el PIN del perfil.");
        if(isUnlocked(id))return;
        final String pin;
        try{pin=vault.get(rememberedKey(id));}
        catch(Exception invalid){forget(id);throw new IllegalArgumentException("Vuelve a escribir tu PIN.");}
        try{openWithPin(id,pin);}
        catch(Net.RpcError refused){
            String message=refused.getMessage().toLowerCase(java.util.Locale.ROOT);
            if(message.contains("pin no es correcto")||message.contains("perfil no está en el grupo"))forget(id);
            throw refused;
        }
    }

    private void openWithPin(String id,String pin) throws Exception {
        if(!pin.matches("[0-9]{4,8}"))throw new IllegalArgumentException("Escribe el PIN del perfil.");
        String code=groupFor(id);
        JSONObject known=store.get("mobile-roster",id);
        String handle=known==null?"":known.optString("loginName","");
        JSONObject lookup;
        if(!handle.isBlank()&&pin.length()==4){
            lookup=new JSONObject().put("action","login").put("handle",handle).put("pin",pin);
        }else{
            if(code.isBlank())throw new IllegalArgumentException("Inicia sesión con tu usuario y PIN.");
            lookup=new JSONObject().put("action","unlock").put("profileId",id).put("code",code).put("pin",pin);
        }
        JSONObject result=net.rpc(ENDPOINT,PUBLIC_KEY,lookup);
        if(lookup.getString("action").equals("login")){
            if(!id.equals(result.optString("selected")))throw new IllegalArgumentException("Vuelve a iniciar sesión con el usuario actual del perfil.");
            code=result.getString("code");
        }
        if(!result.has("token")){
            forget(id);
            throw new IllegalArgumentException("El PIN del perfil cambió. Actualiza el perfil e inténtalo de nuevo.");
        }
        vault.put("session:"+id,result.getString("token"));vault.put("group:"+id,code);
        prefs.edit().putString("profile",id).apply();
        unlockedProfile=id;
    }

    synchronized void editPin(JSONObject profile,JSONObject body) throws Exception {
        String id=profile.getString("id");
        JSONObject update=new JSONObject().put("profile",profile).put("pin",body.getString("pin"));
        if(body.has("handle"))update.put("handle",body.getString("handle"));
        JSONObject result=net.rpc(ENDPOINT,PUBLIC_KEY,update.put("action","edit").put("profileId",id)
            .put("code",groupFor(id)).put("token",vault.get("session:"+id)));
        if(result.has("token"))vault.put("session:"+id,result.getString("token"));
        if(body.has("remember")?body.optBoolean("remember"):remembers(id))vault.put(rememberedKey(id),body.getString("pin"));
        prefs.edit().putString("profile",id).apply();
        if(!body.getString("pin").isBlank())unlockedProfile=id;
    }

    JSONObject action(String action,JSONObject body) throws Exception {return request(action,body);}

    private JSONObject request(String action,JSONObject extra) throws Exception {
        String id=profile();
        if(id.equals("local")) throw new IllegalStateException("Inicia sesión para usar esta función.");
        JSONObject payload=new JSONObject(extra.toString()).put("action",action).put("profileId",id)
            .put("token",vault.get("session:"+id)).put("code",group());
        String endpoint=action.equals("providers-sync")?ENDPOINT.replace("prisma_family_sync","luma_provider_sync"):
            action.startsWith("social-")?ENDPOINT.replace("prisma_family_sync","luma_social_chat"):
            action.equals("cast")?ENDPOINT.replace("prisma_family_sync","luma_cast"):
            action.equals("community")?ENDPOINT.replace("prisma_family_sync","luma_community"):action.startsWith("profile-card-")||action.startsWith("profile-review-")?
            ENDPOINT.replace("prisma_family_sync","luma_profile"):ENDPOINT;
        return net.rpc(endpoint,PUBLIC_KEY,payload);
    }
}





