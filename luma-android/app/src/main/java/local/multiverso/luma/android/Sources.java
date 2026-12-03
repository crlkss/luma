package local.multiverso.luma.android;

import okhttp3.HttpUrl;
import java.util.HashSet;
import org.json.JSONArray;
import org.json.JSONObject;

/** Direct URLs and an explicitly configured Stremio manifest. */
final class Sources {
    private final Net net;
    private final Vault vault;
    private final SharedCore core;
    Sources(Net net,Vault vault,SharedCore core) { this.net=net; this.vault=vault; this.core=core; }

    static final int SLOTS=4;
    static String addressKey(int slot){return slot==0?"manifest":"manifest:"+slot;}
    static String priorityKey(int slot){return "manifest-priority:"+slot;}

    JSONArray resolve(JSONObject media,int season,int episode) throws Exception {
        JSONArray sources=new JSONArray();
        var jobs=java.util.concurrent.Executors.newFixedThreadPool(SLOTS);
        try {
            var work=new java.util.ArrayList<java.util.concurrent.Future<JSONArray>>();
            for(int slot=0;slot<SLOTS;slot++){
                int index=slot;
                String address=vault.get(addressKey(index));
                if(address.isBlank())continue;
                String selected=vault.get(priorityKey(index));
                int priority=selected.matches("[1-9]")?Integer.parseInt(selected):6;
                work.add(jobs.submit(()->query(media,season,episode,address,index,priority)));
            }
            Exception failure=null;
            int successes=0;
            for(var task:work){
                try{
                    JSONArray records=task.get();
                    successes++;
                    for(int i=0;i<records.length();i++){
                        JSONObject record=records.getJSONObject(i);
                        sources.put(record);
                    }
                }catch(java.util.concurrent.ExecutionException error){
                    failure=error;
                }catch(InterruptedException cancelled){
                    for(var queued:work)queued.cancel(true);
                    throw cancelled;
                }
            }
            if(successes==0&&failure!=null)throw new java.io.IOException("No se pudo consultar ningún complemento.",failure);
        }finally{jobs.shutdownNow();}
        JSONArray ranked=sources.length()<2?sources:new JSONArray(core.call("rank",sources,media.optString("type")));
        JSONArray result=new JSONArray();
        HashSet<String> seen=new HashSet<>();
        for(int i=0;i<ranked.length();i++){
            JSONObject record=ranked.getJSONObject(i);
            if(seen.add(record.getString("url")))result.put(record);
        }
        return result;
    }

    private JSONArray query(JSONObject media,int season,int episode,String addressValue,int slot,int priority) throws Exception {
        HttpUrl manifest=Net.https(addressValue);
        String id=media.optString("imdb");
        if(!id.matches("tt[0-9]{7,10}")) return new JSONArray();
        String key=season<0?id:id+":"+season+":"+episode;
        String type=season<0?"movie":"series";
        HttpUrl route=manifest.newBuilder().removePathSegment(manifest.pathSize()-1)
            .addPathSegment("stream").addPathSegment(type).addPathSegment(key+".json").build();
        JSONArray raw=new JSONObject(net.get(route.toString(),6500)).optJSONArray("streams");
        JSONArray sources=new JSONArray();
        for(int i=0;raw!=null&&i<Math.min(raw.length(),48);i++) {
            JSONObject source=raw.optJSONObject(i);
            if(source==null) continue;
            String address=Catalog.artwork(source.optString("url"));
            if(address.isEmpty()) continue;
            String name=source.optString("title",source.optString("name","Fuente"));
            var quality=java.util.regex.Pattern.compile("(2160|1080|720|480)p",java.util.regex.Pattern.CASE_INSENSITIVE).matcher(name);
            sources.put(new JSONObject().put("id","configured-"+slot+"-"+i).put("name",name)
                .put("url",address).put("provider",manifest.host()).put("priority",priority).put("kind","http")
                .put("quality",quality.find()?Integer.parseInt(quality.group(1)):0));
        }
        return sources;
    }
}
