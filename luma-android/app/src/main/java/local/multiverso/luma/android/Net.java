package local.multiverso.luma.android;

import android.content.Context;
import java.io.File;
import java.io.IOException;
import java.net.InetAddress;
import java.util.List;
import java.util.concurrent.TimeUnit;
import okhttp3.Cache;
import okhttp3.Dns;
import okhttp3.HttpUrl;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.RequestBody;
import okhttp3.MediaType;
import org.json.JSONObject;

/** Connections and bounded JSON are shared by catalog, providers, segments and cloud. */
final class Net {
    final OkHttpClient client;
    Net(Context context) {
        client = new OkHttpClient.Builder()
            .cache(new Cache(new File(context.getCacheDir(), "metadata-http"), 24L * 1024 * 1024))
            .connectTimeout(4, TimeUnit.SECONDS)
            .readTimeout(8, TimeUnit.SECONDS)
            .followSslRedirects(false)
            .dns(host -> {
                List<InetAddress> addresses = Dns.SYSTEM.lookup(host);
                for (InetAddress address : addresses) {
                    if (!PublicNetworkAddress.allowed(address))throw new java.net.UnknownHostException("Dirección de red local");
                }
                return addresses;
            }).addInterceptor(chain -> {
                var request=chain.request();
                if(request.header("X-Plex-Token")==null&&!PublicNetworkAddress.allowedHost(request.url().host()))throw new IOException("Dirección de red local");
                return chain.proceed(request);
            }).addNetworkInterceptor(chain -> {
                var initial=chain.call().request();var outgoing=chain.request();
                if(initial.header("X-Plex-Token")==null&&!PublicNetworkAddress.allowedHost(outgoing.url().host()))throw new IOException("Dirección de red local");
                if((initial.header("apikey")!=null||initial.header("X-Plex-Token")!=null||initial.header("Authorization")!=null)
                    && (!initial.url().scheme().equals(outgoing.url().scheme())||!initial.url().host().equals(outgoing.url().host())||initial.url().port()!=outgoing.url().port()))
                    throw new IOException("Redirección de credenciales no autorizada");
                return chain.proceed(outgoing);
            }).build();
    }

    static HttpUrl https(String value) {
        HttpUrl url = HttpUrl.parse(value);
        if (url == null || !url.isHttps() || !url.username().isEmpty() || !url.password().isEmpty()) {
            throw new IllegalArgumentException("Introduce una dirección HTTPS válida.");
        }
        return url;
    }

    String get(String url, int timeout) throws IOException {
        return read(new Request.Builder().url(https(url)).build(),timeout);
    }

    String getFresh(String url,int timeout) throws IOException {
        return read(new Request.Builder().url(https(url)).cacheControl(okhttp3.CacheControl.FORCE_NETWORK).build(),timeout);
    }

    String getSubtitle(String url, int timeout) throws IOException {
        return read(client,new Request.Builder().url(https(url)).build(),timeout,3_000_000L);
    }

    static final class RpcError extends IOException {
        RpcError(String message){super(message);}
    }

    JSONObject rpc(String endpoint, String publicKey, JSONObject payload) throws Exception {
        JSONObject wrapper = new JSONObject().put("request", payload);
        Request request = new Request.Builder().url(https(endpoint))
            .header("apikey", publicKey)
            .post(RequestBody.create(wrapper.toString(), MediaType.get("application/json"))).build();
        JSONObject result = new JSONObject(read(request,6500));
        if (result.has("error")) throw new RpcError(result.optString("error"));
        return result;
    }

    JSONObject plex(HttpUrl url,String token,int timeout) throws Exception {
        var request=new Request.Builder().url(url).header("Accept","application/json").header("X-Plex-Token",token)
            .header("X-Plex-Client-Identifier","LumaAndroid").header("X-Plex-Product","Luma").build();
        return new JSONObject(read(plexTransport(url).build(),request,timeout));
    }

    OkHttpClient.Builder plexTransport(HttpUrl origin) {
        return client.newBuilder().cache(null).followRedirects(false).dns(host -> {
            if(!host.equals(origin.host()))throw new java.net.UnknownHostException("El servidor Plex cambió de dominio");
            return Dns.SYSTEM.lookup(host);
        });
    }

    private String read(Request request, int timeout) throws IOException {
        return read(client, request, timeout);
    }

    private String read(OkHttpClient transport, Request request, int timeout) throws IOException {
        return read(transport,request,timeout,16L*1024*1024);
    }

    private String read(OkHttpClient transport, Request request, int timeout, long maximum) throws IOException {
        var call = transport.newCall(request);
        call.timeout().timeout(Math.max(500, timeout), TimeUnit.MILLISECONDS);
        try (var response = call.execute()) {
            if (!response.isSuccessful() || response.body() == null) {
                throw new IOException("El servicio respondió " + response.code());
            }
            var source = response.body().source();
            if (response.body().contentLength() > maximum || source.request(maximum + 1)) {
                throw new IOException("Respuesta demasiado grande");
            }
            return source.readUtf8();
        }
    }
}
