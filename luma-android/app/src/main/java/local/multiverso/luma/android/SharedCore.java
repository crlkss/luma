package local.multiverso.luma.android;

import android.content.Context;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import org.mozilla.javascript.ContextFactory;
import org.mozilla.javascript.Function;
import org.mozilla.javascript.Scriptable;
import org.mozilla.javascript.ScriptableObject;
import org.json.JSONArray;
import org.json.JSONObject;

/** Loads Desktop's bundled contracts, without a WebView or remote executable code. */
final class SharedCore {
    private final Scriptable scope;
    private final Function invoke;
    private final Net net;
    private final ContextFactory runtime = new ContextFactory() {
        @Override protected org.mozilla.javascript.Context makeContext() {
            var context = super.makeContext();
            context.setInterpretedMode(true);
            context.setLanguageVersion(org.mozilla.javascript.Context.VERSION_ECMASCRIPT);
            context.setClassShutter(name -> name.equals(Host.class.getName()));
            return context;
        }
    };

    SharedCore(Context android, Net net) throws Exception {
        this.net = net;
        try (InputStream input = android.getAssets().open("luma-shared.js");
             var context = runtime.enterContext()) {
            scope = context.initSafeStandardObjects();
            context.evaluateString(scope, read(input), "luma-shared", 1, null);
            invoke = (Function) ScriptableObject.getProperty(scope, "lumaContract");
        }
    }

    private static String read(InputStream input) throws java.io.IOException {
        var buffer = new java.io.ByteArrayOutputStream();
        byte[] bytes = new byte[8192];
        int count;
        while ((count=input.read(bytes))!=-1) buffer.write(bytes,0,count);
        return new String(buffer.toByteArray(),StandardCharsets.UTF_8);
    }

    synchronized String call(String operation, Object... arguments) throws Exception {
        try (var context = runtime.enterContext()) {
            Host host = new Host(net);
            ScriptableObject.putProperty(scope, "lumaPlatform", org.mozilla.javascript.Context.javaToJS(host, scope));
            JSONArray args = new JSONArray();
            for (Object argument : arguments) args.put(argument);
            Object value = invoke.call(context, scope, scope, new Object[]{operation, args.toString()});
            if (value instanceof CharSequence) return value.toString();
            context.processMicrotasks();
            if (host.error != null) throw new IllegalStateException(host.error);
            return host.result == null ? "null" : host.result;
        } finally {
            ScriptableObject.deleteProperty(scope,"lumaPlatform");
        }
    }

    public static final class Host {
        private final Net net;
        private String result;
        private String error;
        Host(Net net) { this.net = net; }
        public String get(String url, int timeout) {
            try { return net.get(url,timeout); } catch (Exception ignored) { return "null"; }
        }
        public void complete(String json) { result = json; }
        public void fail(String message) { error = message; }
    }
}
