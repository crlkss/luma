package local.multiverso.luma.android;

import okhttp3.HttpUrl;
import org.json.JSONArray;
import org.json.JSONObject;

final class PlexLibrary {
    static final String ID="plex-library";
    private static final String CREDENTIAL="plex-library";
    private static final String PART="(?i)/library/parts/[0-9]{1,16}/(?:[0-9]{1,16}/)?[\\w.-]{1,100}\\.(?:mp4|mkv|webm|m4v|mov|ts)";
    private final Services app;
    PlexLibrary(Services app){this.app=app;}

    boolean connected(){return app.vault.contains(CREDENTIAL);}

    JSONObject configure(JSONObject body) throws Exception {
        if(body.optBoolean("disconnect"))app.vault.put(CREDENTIAL,"");
        else {
            HttpUrl server=Net.https(body.optString("server").trim());
            String token=body.optString("token").trim();
            if(!server.encodedPath().equals("/")||server.query()!=null||server.fragment()!=null||!token.matches("[A-Za-z0-9_-]{8,128}"))
                throw new IllegalArgumentException("Indica la dirección HTTPS del servidor y un token de Plex válido.");
            var sections=app.net.plex(server.resolve("/library/sections"),token,6000).optJSONObject("MediaContainer");
            if(sections==null||sections.optJSONArray("Directory")==null||sections.getJSONArray("Directory").length()==0)
                throw new IllegalArgumentException("La cuenta no tiene bibliotecas Plex disponibles en este servidor.");
            app.vault.put(CREDENTIAL,new JSONObject().put("server",server.toString()).put("token",token).toString());
        }
        return new JSONObject().put("connected",connected());
    }

    String fileToken(HttpUrl address) throws Exception {
        if(address==null||!address.encodedPath().matches(PART)||address.query()!=null||!connected())return "";
        var credential=new JSONObject(app.vault.get(CREDENTIAL));
        var server=Net.https(credential.getString("server"));
        return address.scheme().equals(server.scheme())&&address.host().equals(server.host())&&address.port()==server.port()
            ?credential.getString("token"):"";
    }

    JSONArray resolve(JSONObject query) throws Exception {
        JSONArray result=new JSONArray();
        if(!connected()||query.optString("title").isBlank())return result;
        JSONObject connection=new JSONObject(app.vault.get(CREDENTIAL));
        HttpUrl server=Net.https(connection.getString("server"));
        String token=connection.getString("token");
        boolean series="tv".equals(query.optString("type"));
        String title=query.getString("title");
        var alternate=query.optJSONArray("alternateTitles");
        String second=alternate==null?"":alternate.optString(0);
        JSONArray ids=new JSONArray();
        for(String name:new String[]{title,second}){
            if(name.isBlank())break;
            var search=server.resolve("/hubs/search").newBuilder().addQueryParameter("query",name)
                .addQueryParameter("limit","15").addQueryParameter("includeGuids","1").addQueryParameter("type",series?"2":"1").build();
            ids=new JSONArray(app.core().call("plex-matches",app.net.plex(search,token,3100),query));
            if(ids.length()>0||title.equals(second))break;
        }
        for(int i=0;i<ids.length();i++){
            if(Thread.currentThread().isInterrupted())break;
            String id=ids.optString(i);
            if(!id.matches("[0-9]{1,16}"))continue;
            if(series){
                int season=query.optInt("season",-1), episode=query.optInt("episode",-1);
                if(season<0||episode<1)return result;
                String seasonId=child(server,token,id,"season",season,null);
                if(seasonId.isEmpty())continue;
                id=child(server,token,seasonId,"episode",episode,season);
                if(id.isEmpty())continue;
            }
            var details=app.net.plex(server.resolve("/library/metadata/"+id),token,2700);
            var editions=new JSONArray(app.core().call("plex-editions",details,id));
            for(int j=0;j<editions.length();j++){
                JSONObject edition=editions.getJSONObject(j);
                String part=edition.getString("key");
                if(!part.matches(PART))continue;
                edition.remove("key");
                result.put(edition.put("id","plex:"+id+":"+j).put("url",server.resolve(part).toString())
                    .put("kind","http").put("provider","Plex").put("providerId",ID).put("priority",6).put("identityMatched",true));
            }
        }
        return result;
    }

    private String child(HttpUrl server,String token,String parent,String type,int index,Integer season) throws Exception {
        var records=app.net.plex(server.resolve("/library/metadata/"+parent+"/children"),token,2700);
        var value=new JSONArray("["+app.core().call("plex-child",records,type,index,season)+"]").optString(0);
        return value.matches("[0-9]{1,16}")?value:"";
    }
}
