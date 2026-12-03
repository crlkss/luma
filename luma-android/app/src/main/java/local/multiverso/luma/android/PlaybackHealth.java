package local.multiverso.luma.android;

import org.json.JSONArray;
import org.json.JSONObject;

/** Local observations from the last few attempts. No URLs or viewing history are retained. */
final class PlaybackHealth {
    private static final long WEEK=7L*86400000;
    private PlaybackHealth(){}

    static void read(Store store,JSONObject source) throws Exception {
        JSONArray records=samples(store,source.optString("providerId"));
        int successes=0;
        for(int i=0;i<records.length();i++)if(records.getJSONObject(i).getBoolean("stable"))successes++;
        if(records.length()>0)source.put("playbackHealth",new JSONObject().put("samples",records.length())
            .put("success",successes/(double)records.length()));
    }

    static void save(Store store,String provider,String session,boolean stable) throws Exception {
        if(provider.isEmpty())return;
        JSONArray old=samples(store,provider);
        JSONArray recent=new JSONArray().put(new JSONObject().put("id",session).put("at",System.currentTimeMillis()).put("stable",stable));
        for(int i=0;i<old.length()&&recent.length()<12;i++){
            JSONObject row=old.getJSONObject(i);
            if(!session.equals(row.optString("id")))recent.put(row);
        }
        store.cache("playback-health:"+provider,recent.toString(),WEEK);
    }

    private static JSONArray samples(Store store,String provider) throws Exception {
        JSONArray recent=new JSONArray();
        if(provider.isEmpty())return recent;
        String payload=store.cached("playback-health:"+provider,false);
        if(payload==null)return recent;
        JSONArray rows=new JSONArray(payload);
        long minimum=System.currentTimeMillis()-WEEK;
        for(int i=0;i<rows.length();i++){
            JSONObject row=rows.getJSONObject(i);
            if(row.optLong("at")>minimum)recent.put(row);
        }
        return recent;
    }
}
