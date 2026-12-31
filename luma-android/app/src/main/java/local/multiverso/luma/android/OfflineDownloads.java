package local.multiverso.luma.android;
import android.content.Context;
import android.net.Uri;
import org.json.*;
import java.io.*;
import java.util.*;
import java.util.concurrent.*;
import okhttp3.*;

final class OfflineDownloads {
    private static OfflineDownloads instance;
    static synchronized OfflineDownloads from(Context c){if(instance==null)instance=new OfflineDownloads(c.getApplicationContext());return instance;}
    private final File directory,index;
    private final Map<String,JSONObject> rows=new LinkedHashMap<>(), requests=new HashMap<>();
    private final Map<String,Call> active=new HashMap<>();
    private final ExecutorService worker=Executors.newFixedThreadPool(2);
    private final OkHttpClient client=new OkHttpClient.Builder().connectTimeout(20,TimeUnit.SECONDS).readTimeout(45,TimeUnit.SECONDS).followSslRedirects(false).build();
    private OfflineDownloads(Context c){
        directory=new File(c.getFilesDir(),"offline-downloads");directory.mkdirs();index=new File(directory,"index.json");
        try(var input=new FileInputStream(index);var out=new ByteArrayOutputStream()){
            byte[] b=new byte[8192];for(int n;(n=input.read(b))!=-1;)out.write(b,0,n);
            JSONArray stored=new JSONArray(out.toString("UTF-8"));for(int i=0;i<stored.length();i++){
                JSONObject row=stored.getJSONObject(i);String id=row.getString("id");if(!id.matches("[a-f0-9-]{36}"))continue;
                if(!row.optString("state").equals("ready")||!file(id).isFile()){row.put("state","error").put("error","Descarga interrumpida. Vuelve a descargar el episodio.");file(id).delete();}rows.put(id,row);
            }
        }catch(Exception ignored){}save();
    }
    private File file(String id){if(!id.matches("[a-f0-9-]{36}"))throw new IllegalArgumentException("Descarga inválida");return new File(directory,id+".media");}
    private synchronized void save(){try{JSONArray a=new JSONArray();for(JSONObject row:rows.values())a.put(row);File tmp=new File(directory,"index.tmp");try(var out=new FileOutputStream(tmp)){out.write(a.toString().getBytes(java.nio.charset.StandardCharsets.UTF_8));}tmp.renameTo(index);}catch(Exception ignored){}}
    synchronized JSONArray list(String profile){JSONArray a=new JSONArray();for(JSONObject row:rows.values())if(profile.equals(row.optString("profile")))try{a.put(new JSONObject(row.toString()));}catch(Exception ignored){}return a;}
    synchronized JSONObject start(JSONObject request) throws Exception {
        String provider=request.optString("provider"),key=request.optString("key"),profile=request.optString("profile");HttpUrl url=HttpUrl.parse(request.optString("url"));
        if(url==null||!url.isHttps()||!url.username().isEmpty()||!url.password().isEmpty()||url.encodedPath().matches("(?i).*\\.(m3u8|mpd)$")||!Set.of("TorBox","Nuve Debrid").contains(provider)||profile.isBlank()||key.isBlank())throw new IllegalArgumentException("Archivo autorizado no disponible");
        for(JSONObject row:rows.values())if(profile.equals(row.optString("profile"))&&key.equals(row.optString("key"))&&Set.of("ready","starting","downloading","paused").contains(row.optString("state")))return row;
        String id=UUID.randomUUID().toString();JSONObject row=new JSONObject().put("id",id).put("profile",profile).put("key",key).put("media",request.getJSONObject("media")).put("provider",provider).put("name",request.optString("name")).put("state","starting").put("received",0).put("total",0).put("createdAt",System.currentTimeMillis());rows.put(id,row);requests.put(id,new JSONObject(request.toString()));save();worker.execute(()->transfer(id));return new JSONObject(row.toString());
    }
    private void transfer(String id){Call call=null;JSONObject row,request;
        try{
            synchronized(this){row=rows.get(id);request=requests.get(id);if(row==null||request==null||!row.optString("state").equals("starting"))return;}
            File target=file(id);long offset=target.length();String validator=row.optString("validator");if(validator.isEmpty()&&offset>0){target.delete();offset=0;}
            Request.Builder builder=new Request.Builder().url(request.getString("url")).header("Accept-Encoding","identity");JSONObject headers=request.optJSONObject("headers");if(headers!=null)for(Iterator<String> it=headers.keys();it.hasNext();){String k=it.next(),v=headers.optString(k);if(k.matches("(?i)accept|accept-language|user-agent|referer|origin")&&!v.contains("\r")&&!v.contains("\n"))builder.header(k,v);}
            if(offset>0)builder.header("Range","bytes="+offset+"-").header("If-Range",validator);
            call=client.newCall(builder.build());synchronized(this){if(rows.get(id)!=row||!row.optString("state").equals("starting"))return;active.put(id,call);row.put("state","downloading");save();}
            try(Response response=call.execute()){
                ResponseBody body=response.body();String type=response.header("Content-Type","").toLowerCase(Locale.ROOT);
                if(!response.isSuccessful()||body==null||type.matches(".*(text/|json|mpegurl|dash\\+xml|html).*"))throw new IOException("Respuesta no compatible");
                long total;
                if(response.code()==206){var range=java.util.regex.Pattern.compile("bytes ([0-9]+)-([0-9]+)/([0-9]+)").matcher(response.header("Content-Range",""));if(!range.matches()||Long.parseLong(range.group(1))!=offset||Long.parseLong(range.group(2))+1!=Long.parseLong(range.group(3)))throw new IOException("Rango incompatible");total=Long.parseLong(range.group(3));}
                else if(response.code()==200){offset=0;total=Math.max(0,body.contentLength());}else throw new IOException("Archivo incompleto");String tag=response.header("ETag","");if(tag.startsWith("W/"))tag="";if(tag.isEmpty())tag=response.header("Last-Modified","");
                synchronized(this){row.put("total",total).put("validator",tag);save();}
                try(var input=body.byteStream();var out=new FileOutputStream(target,offset>0)){byte[] buffer=new byte[65536];long received=offset,last=0;for(int n;(n=input.read(buffer))!=-1;){out.write(buffer,0,n);received+=n;if(System.currentTimeMillis()-last>1000){synchronized(this){row.put("received",received);save();}last=System.currentTimeMillis();}}
                    synchronized(this){if(rows.get(id)!=row||!row.optString("state").equals("downloading")||call.isCanceled())return;if(received<=0||total>0&&received!=total)throw new IOException("Transferencia incompleta");row.put("received",received).put("total",received).put("state","ready");row.remove("validator");requests.remove(id);save();}
                }
            }
        }catch(Exception error){synchronized(this){JSONObject r=rows.get(id);if(r!=null&&!r.optString("state").equals("paused")){try{r.put("state","error").put("error","No se pudo completar la descarga.");}catch(Exception ignored){}save();}}}
        finally{synchronized(this){if(active.get(id)==call)active.remove(id);JSONObject r=rows.get(id);if(r==null||r.optString("state").equals("error"))file(id).delete();}}
    }
    synchronized JSONArray action(String profile,String id,String command) throws Exception {
        JSONObject row=rows.get(id);if(row==null||!profile.equals(row.optString("profile")))throw new IllegalArgumentException("Descarga no disponible");Call call=active.get(id);
        if(command.equals("pause")&&Set.of("starting","downloading").contains(row.optString("state"))){row.put("state","paused");if(call!=null)call.cancel();}
        else if(command.equals("resume")&&row.optString("state").equals("paused")&&requests.containsKey(id)){if(call!=null)throw new IllegalStateException("Espera un momento y vuelve a reanudar");row.put("state","starting");worker.execute(()->transfer(id));}
        else if(command.equals("cancel")||command.equals("remove")){rows.remove(id);requests.remove(id);if(call!=null)call.cancel();else file(id).delete();}
        else throw new IllegalArgumentException("Acción no disponible");save();return list(profile);
    }
    synchronized Uri playback(String id){JSONObject row=rows.get(id);if(row==null||!row.optString("state").equals("ready")||!file(id).isFile())throw new IllegalArgumentException("El archivo descargado no está disponible");return Uri.fromFile(file(id));}
}
