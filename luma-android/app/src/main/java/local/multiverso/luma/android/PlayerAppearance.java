package local.multiverso.luma.android;

import android.content.Context;
import android.graphics.Typeface;
import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import org.json.JSONObject;

final class PlayerAppearance {
    private static JSONObject symbols;
    private static Typeface regular,semibold;

    private PlayerAppearance() {}

    static synchronized String path(Context context,String name){
        if(symbols==null){
            try(var input=context.getAssets().open("playback-glyphs.json");
                var reader=new BufferedReader(new InputStreamReader(input,StandardCharsets.UTF_8))){
                var json=new StringBuilder();
                String line;
                while((line=reader.readLine())!=null)json.append(line);
                symbols=new JSONObject(json.toString());
            }catch(java.io.IOException|org.json.JSONException invalid){symbols=new JSONObject();}
        }
        return symbols.optString(name,"M5 12h.01 M12 12h.01 M19 12h.01");
    }

    static synchronized Typeface typeface(Context context,boolean bold){
        if(regular==null){
            regular=loadFont(context,450);
            semibold=loadFont(context,650);
        }
        return bold?semibold:regular;
    }

    private static Typeface loadFont(Context context,int weight){
        var custom=new Typeface.Builder(context.getAssets(),"fonts/dmsans-latin.ttf")
            .setFontVariationSettings("'wght' "+weight).build();
        return custom!=null?custom:Typeface.create("sans-serif",weight>=600?Typeface.BOLD:Typeface.NORMAL);
    }
}
