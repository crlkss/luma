import java.nio.file.*;
import org.mozilla.javascript.*;

public final class VerifyShared {
    public static void main(String[] args) throws Exception {
        try (Context context = Context.enter()) {
            context.setInterpretedMode(true);
            context.setLanguageVersion(Context.VERSION_ECMASCRIPT);
            Scriptable scope = context.initSafeStandardObjects();
            long bootstrap=System.nanoTime();
            context.evaluateString(scope,Files.readString(Path.of(args[0])),"luma-shared",1,null);
            double loaded=(System.nanoTime()-bootstrap)/1_000_000.0;
            Function call=(Function)ScriptableObject.getProperty(scope,"lumaContract");
            assertResult(context,scope,call,"rank","[[{\"id\":\"a\",\"kind\":\"http\",\"name\":\"A\",\"priority\":3},{\"id\":\"b\",\"kind\":\"http\",\"name\":\"B\",\"priority\":5}],\"movie\"]","[{\"id\":\"b\"");
            assertResult(context,scope,call,"progress","[[]]","[]");
            assertResult(context,scope,call,"recommend","[[],[],[],[]]","[]");
            assertResult(context,scope,call,"party","[{\"seconds\":100,\"serverTime\":1000,\"updatedAt\":1000,\"paused\":false},{\"seconds\":99,\"paused\":false},0,false]","null");
            assertResult(context,scope,call,"party","[{\"seconds\":100,\"serverTime\":1000,\"updatedAt\":1000,\"paused\":false},{\"seconds\":99,\"paused\":false},0,true]","{\"seconds\":100");
            assertResult(context,scope,call,"skip","[{\"intro\":[{\"start\":3,\"end\":6}],\"recap\":[],\"postCredits\":[],\"preview\":[],\"credits\":[]},4,60]","{\"target\":6");
            assertResult(context,scope,call,"next","[null,57,60,false]","{\"remaining\":3");
            context.evaluateString(scope,"""
                var completed = null;
                var lumaPlatform = {
                    get: function(url) {
                        return url.indexOf("theintrodb") >= 0
                            ? '{"type":"movie","group_duration_ms":100000,"intro":[{"start_ms":2000,"end_ms":5000}]}'
                            : 'null';
                    },
                    fail: function(value){completed=value;},
                    complete: function(value){completed=value;}
                };
                ""","fixture",1,null);
            call.call(context,scope,scope,new Object[]{"segments", """
                [{"type":"movie","imdb_id":"tt0000012","duration_ms":100000}]
                """});
            context.processMicrotasks();
            String segment=Context.toString(ScriptableObject.getProperty(scope,"completed"));
            if(!segment.contains("{\"start\":2,\"end\":5}"))throw new AssertionError(segment);
            call.call(context,scope,scope,new Object[]{"sdk","[]"});
            context.processMicrotasks();
            String sdk=Context.toString(ScriptableObject.getProperty(scope,"completed"));
            if(!sdk.contains("unavailable"))throw new AssertionError(sdk);
            double[] sample=new double[50];
            for(int i=0;i<sample.length;i++){
                long start=System.nanoTime();
                assertResult(context,scope,call,"party","[{\"seconds\":100,\"serverTime\":1000,\"updatedAt\":1000,\"paused\":false},{\"seconds\":99,\"paused\":false},0,true]","{\"seconds\":100");
                sample[i]=(System.nanoTime()-start)/1_000_000.0;
            }
            java.util.Arrays.sort(sample);
            System.out.printf(java.util.Locale.ROOT,"9 contratos, carga JVM %.2f ms, reloj P50 %.3f ms / P95 %.3f ms%n",loaded,(sample[24]+sample[25])/2,sample[47]);
        }
    }

    private static void assertResult(Context context, Scriptable scope,Function call,String name,String input,String expected) {
        String result=Context.toString(call.call(context,scope,scope,new Object[]{name,input}));
        if(!result.startsWith(expected))throw new AssertionError(name+": "+result);
    }
}

