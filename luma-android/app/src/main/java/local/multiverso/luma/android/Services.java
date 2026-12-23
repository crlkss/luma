package local.multiverso.luma.android;

import android.content.Context;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

final class Services {
    private static Services instance;
    static synchronized Services from(Context context) {
        if(instance==null) instance = new Services(context.getApplicationContext());
        return instance;
    }
    final ExecutorService io=Executors.newFixedThreadPool(5);
    final ExecutorService artwork=Executors.newFixedThreadPool(3);
    final ExecutorService writes=Executors.newSingleThreadExecutor();
    final Net net;
    final Store store;
    final Vault vault;
    final Together together;
    final PlexLibrary plex;
    final Catalog catalog;
    final SharedCatalog sharedCatalog;
    private final Context context;
    private SharedCore shared;
    private long nextSync;
    private record Search(String episode,long at,java.util.concurrent.CompletableFuture<org.json.JSONArray> complete) {}
    private final java.util.LinkedHashMap<String,Search> searches=new java.util.LinkedHashMap<>();

    synchronized String keepEpisodeSearch(String key,java.util.concurrent.CompletableFuture<org.json.JSONArray> complete){
        long now=android.os.SystemClock.elapsedRealtime();
        searches.values().removeIf(s->now-s.at()>65_000);
        if(searches.size()>=24)searches.remove(searches.keySet().iterator().next());
        String ticket=java.util.UUID.randomUUID().toString();
        searches.put(ticket,new Search(key,now,complete));
        return ticket;
    }

    synchronized java.util.concurrent.CompletableFuture<org.json.JSONArray> episodeSearch(String ticket,String key){
        Search search=searches.get(ticket);
        return search!=null&&search.episode().equals(key)&&android.os.SystemClock.elapsedRealtime()-search.at()<=65_000
            ?search.complete():null;
    }

    synchronized void syncIfDue() {
        long now=android.os.SystemClock.elapsedRealtime();
        if(!together.connected()||now<nextSync)return;
        nextSync=now+8000;
        io.execute(()->{try{together.refresh();}catch(Exception ignored){}});
    }
    void syncPlayback(){
        io.execute(()->{try{if(together.connected())together.refresh();}catch(Exception ignored){}});
    }
    private Services(Context context) {
        this.context=context;
        net=new Net(context);
        store=new Store(context);
        vault=new Vault(context);
        sharedCatalog=new SharedCatalog(net,store);
        catalog=new Catalog(net,store,sharedCatalog);
        together=new Together(context,net,vault,store);
        plex=new PlexLibrary(this);
    }
    synchronized SharedCore core() throws Exception {
        if(shared==null) shared=new SharedCore(context,net);
        return shared;
    }
}
