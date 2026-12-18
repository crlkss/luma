package local.multiverso.luma.android;

import android.app.*;
import android.content.Intent;
import android.content.res.ColorStateList;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.RippleDrawable;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.view.Gravity;
import android.view.View;
import android.view.WindowInsets;
import android.widget.*;
import org.json.JSONArray;
import org.json.JSONObject;

public final class MainActivity extends Activity {
    private static final int INK=0xff090909, PANEL=0xff1b1b1b, WHITE=0xfff5f5f5, MUTED=0xffbcbcbc;
    private final Handler handler=new Handler(android.os.Looper.getMainLooper());
    private final android.util.LruCache<String,Bitmap> art=new android.util.LruCache<>(12*1024*1024){
        @Override protected int sizeOf(String key,Bitmap value){return value.getAllocationByteCount();}
    };
    private Services app;
    private LinearLayout content,bar,header;
    private boolean wide;
    private ScrollView scroll;
    private int page,revision,searchVersion;
    private JSONArray films=new JSONArray(),series=new JSONArray(),collections=new JSONArray();
    private final String[] tabs={"Inicio","Películas","Series","Mi lista","Buscar"};

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        app=Services.from(this);
        page=state==null?0:state.getInt("tab");
        wide=getResources().getConfiguration().screenWidthDp>=640;
        LinearLayout layout=column();
        layout.setBackgroundColor(INK);
        layout.setOnApplyWindowInsetsListener((view,insets)->{
            if(android.os.Build.VERSION.SDK_INT>=30) {
                var safe=insets.getInsets(WindowInsets.Type.systemBars()|WindowInsets.Type.displayCutout());
                view.setPadding(safe.left,safe.top,safe.right,safe.bottom);
            } else view.setPadding(insets.getSystemWindowInsetLeft(),insets.getSystemWindowInsetTop(),
                insets.getSystemWindowInsetRight(),insets.getSystemWindowInsetBottom());
            return insets;
        });
        header=new LinearLayout(this);
        header.setGravity(Gravity.CENTER_VERTICAL);
        header.setPadding(dp(16),0,dp(12),0);
        header.setBackgroundColor(0xff0d0d0d);
        layout.addView(header,new LinearLayout.LayoutParams(-1,dp(56)));
        scroll=new ScrollView(this);
        scroll.setFillViewport(true);
        content=column();
        content.setPadding(dp(18),dp(16),dp(18),dp(30));
        scroll.addView(content);
        layout.addView(scroll,new LinearLayout.LayoutParams(-1,0,1));
        bar=new LinearLayout(this);
        bar.setGravity(Gravity.CENTER);
        bar.setBackgroundColor(0xff0d0d0d);
        if(wide) header.addView(bar,new LinearLayout.LayoutParams(0,dp(48),1));
        else layout.addView(bar,new LinearLayout.LayoutParams(-1,dp(60)));
        setContentView(layout);
    }

    @Override public void onSaveInstanceState(Bundle state){state.putInt("tab",page);super.onSaveInstanceState(state);}
    @Override public void onResume(){super.onResume();app.syncIfDue();navigate(page);}
    @Override public void onBackPressed(){if(page!=0)navigate(0);else super.onBackPressed();}

    private void navigate(int index) {
        page=index;revision++;
        scroll.scrollTo(0,0);
        content.removeAllViews();bar.removeAllViews();
        if(wide)header.removeView(bar);
        header.removeAllViews();
        TextView brand=title("luma.",24);
        brand.setContentDescription("Inicio de Luma");
        brand.setOnClickListener(view->navigate(0));
        brand.setPadding(dp(6),dp(8),dp(16),dp(8));
        header.addView(brand,new LinearLayout.LayoutParams(wide?-2:0,-2,wide?0:1));
        if(wide)header.addView(bar,new LinearLayout.LayoutParams(0,dp(46),1));
        TextView profile=button("Perfil",()->navigate(5),page==5);
        profile.setContentDescription("Perfil y ajustes");
        header.addView(profile,new LinearLayout.LayoutParams(-2,dp(42)));
        bar.setPadding(dp(4),dp(3),dp(4),dp(3));
        int[] icons={R.drawable.nav_home,R.drawable.nav_movie,R.drawable.nav_series,R.drawable.nav_list,R.drawable.nav_search};
        for(int i=0;i<tabs.length;i++) {
            int item=i;
            TextView control=button(tabs[i],()->{if(page!=item)navigate(item);},i==page);
            control.setTextSize(wide?13:11);
            control.setSelected(i==page);
            control.setPadding(dp(4),dp(wide?0:4),dp(4),dp(wide?0:3));
            android.graphics.drawable.Drawable icon=getDrawable(icons[i]).mutate();
            icon.setTint(i==page?INK:WHITE);
            icon.setBounds(0,0,dp(wide?16:17),dp(wide?16:17));
            control.setCompoundDrawablePadding(dp(3));
            if(wide)control.setCompoundDrawables(icon,null,null,null);
            else control.setCompoundDrawables(null,icon,null,null);
            if(i!=page)control.setBackground(ripple(0xff0d0d0d,12));
            LinearLayout.LayoutParams size=new LinearLayout.LayoutParams(0,dp(wide?42:48),1);
            size.setMargins(dp(2),0,dp(2),0);
            bar.addView(control,size);
        }
        switch(page) {
            case 0 -> home();
            case 1 -> browse("movie","Películas");
            case 2 -> browse("series","Series");
            case 3 -> library();
            case 4 -> search();
            default -> profile();
        }
    }

    private void browse(String type,String label) {
        content.addView(title(label,32));
        LinearLayout genres=strip(content);
        LinearLayout results=column();content.addView(results);
        String[][] options={{"Todos",""},{"Acción","Action"},{"Anime","Animation"},{"Suspenso","Thriller"},
            {"Comedia","Comedy"},{"Drama","Drama"},{"Crimen","Crime"},{"Terror","Horror"}};
        for(String[] option:options) {
            TextView chip=button(option[0],()->{
                int operation=++searchVersion;
                searchPage("",type.equals("movie")?0:1,option[1],results,revision,operation,0);
            },false);
            genres.addView(chip,new LinearLayout.LayoutParams(-2,dp(44)));
        }
        searchPage("",type.equals("movie")?0:1,"",results,revision,++searchVersion,0);
    }

    private void home() {
        LinearLayout rows=column();content.addView(rows);
        if(films.length()+series.length()>0) renderHome(rows,new JSONArray(),new JSONArray());
        else for(int i=0;i<2;i++){
            View skeleton=new View(this);skeleton.setBackground(shape(PANEL,16));
            LinearLayout.LayoutParams size=new LinearLayout.LayoutParams(-1,dp(130));size.topMargin=dp(14);
            rows.addView(skeleton,size);
        }
        int token=revision;
        app.io.execute(()->{
            JSONArray movies=films,shows=series,queue=new JSONArray(),suggestions=new JSONArray();
            try{movies=app.catalog.items("movie","","",0);}catch(Exception ignored){}
            try{shows=app.catalog.items("series","","",0);}catch(Exception ignored){}
            try{
                String id=app.together.profile();JSONArray history=app.store.list("progress:"+id),all=new JSONArray();
                for(JSONArray group:new JSONArray[]{movies,shows})for(int i=0;i<group.length();i++)all.put(group.optJSONObject(i));
                queue=new JSONArray(app.core().call("progress",history));
                suggestions=new JSONArray(app.core().call("recommend",history,app.store.list("watchnotes:"+id),app.store.list("watchlist:"+id),all));
            }catch(Exception ignored){}
            JSONArray availableCollections=new JSONArray();
            try{availableCollections=new JSONArray(app.core().call("collections"));}catch(Exception ignored){}
            var c=availableCollections;
            var f=movies;var s=shows;var q=queue;var r=suggestions;
            runOnUiThread(()->{
                if(!current(token))return;
                films=f;series=s;collections=c;
                renderHome(rows,q,r);
                if(f.length()+s.length()==0)rows.addView(button("Reintentar catálogo",()->navigate(0),true));
            });
        });
    }

    private void renderHome(LinearLayout rows,JSONArray progress,JSONArray suggestions) {
        rows.removeAllViews();
        JSONObject featured=films.optJSONObject(0);
        if(featured==null)featured=series.optJSONObject(0);
        if(featured!=null)hero(rows,featured);
        if(progress.length()>0){
            rows.addView(title("Continuar viendo",22));LinearLayout strip=strip(rows);
            for(int i=0;i<Math.min(progress.length(),16);i++){
                JSONObject record=progress.optJSONObject(i),media=record.optJSONObject("media");
                if(media!=null)tile(strip,media,media.optString("type").equals("tv")?"T"+record.optInt("season")+" · E"+record.optInt("episode"):"Reanudar",
                    ()->sources(media,record.optInt("season",-1),record.optInt("episode",-1),record.optDouble("seconds",0),""));
            }
        }
        for(int i=0;i<suggestions.length();i++){
            JSONObject row=suggestions.optJSONObject(i);
            if(row!=null)shelf(rows,row.optString("title"),row.optJSONArray("items"));
        }
        shelf(rows,"Películas populares",films);shelf(rows,"Series populares",series);
        if(collections.length()>0) {
            rows.addView(title("Explorar categorías",22));
            LinearLayout chips=strip(rows);
            for(int i=0;i<collections.length();i++){
                JSONObject category=collections.optJSONObject(i);
                String genre=categoryGenre(category.optString("facet"));
                if(genre==null)continue;
                String label=category.optString("title");
                chips.addView(button(label,()->openCollection(category,genre),false),new LinearLayout.LayoutParams(-2,dp(44)));
            }
        }
    }

    private String categoryGenre(String facet) {
        return switch(facet) {
            case "Acción" -> "Action";
            case "Animación" -> "Animation";
            case "Comedia" -> "Comedy";
            case "Crimen" -> "Crime";
            case "Suspenso" -> "Thriller";
            case "Ciencia ficción" -> "Sci-Fi";
            case "Terror" -> "Horror";
            case "Drama" -> "Drama";
            case "Familia" -> "Family";
            case "Documentales" -> "Documentary";
            case "Aventura" -> "Adventure";
            case "Romance" -> "Romance";
            case "Misterio" -> "Mystery";
            case "Fantasía" -> "Fantasy";
            default -> null;
        };
    }

    private void openCollection(JSONObject category,String genre) {
        revision++;
        scroll.scrollTo(0,0);
        content.removeAllViews();
        content.addView(button("Volver a Inicio",()->navigate(0),false));
        content.addView(title(category.optString("title"),32));
        LinearLayout results=column();content.addView(results);
        searchPage("","movie".equals(category.optString("type"))?0:1,genre,results,revision,++searchVersion,0);
    }

    private void hero(LinearLayout parent,JSONObject media) {
        FrameLayout frame=new FrameLayout(this);
        frame.setBackground(shape(PANEL,22));frame.setClipToOutline(true);
        String backdrop=media.optString("backdrop");
        frame.addView(image(backdrop.isEmpty()?media.optString("poster"):backdrop,640),new FrameLayout.LayoutParams(-1,-1));
        LinearLayout caption=column();
        caption.setBackground(new GradientDrawable(GradientDrawable.Orientation.TOP_BOTTOM,new int[]{0x00090909,0xa0090909,INK}));
        caption.setPadding(dp(17),dp(32),dp(17),dp(10));
        caption.addView(title(media.optString("title"),28));
        LinearLayout actions=new LinearLayout(this);
        TextView info=button("Más información",()->detail(media),false);
        if("movie".equals(media.optString("type"))){
            actions.addView(button("Reproducir",()->sources(media,-1,-1,resume(media,-1,-1),""),true),new LinearLayout.LayoutParams(-2,dp(46)));
        }
        actions.addView(info,new LinearLayout.LayoutParams(-2,dp(46)));
        caption.addView(actions);
        frame.addView(caption,new FrameLayout.LayoutParams(-1,-2,Gravity.BOTTOM));
        LinearLayout.LayoutParams size=new LinearLayout.LayoutParams(-1,dp(wide?Math.min(430,Math.max(260,getResources().getConfiguration().screenHeightDp-130)):325));size.setMargins(0,0,0,dp(16));
        parent.addView(frame,size);
    }

    private void search() {
        content.addView(title("Buscar",32));
        EditText input=field("Película, serie o anime");input.setSingleLine();content.addView(input);
        Spinner type=spinner("Películas","Series");content.addView(type);
        String[] filters={"Todos los géneros","Action","Animation","Comedy","Crime","Drama","Horror","Thriller"};
        Spinner genre=spinner(filters);content.addView(genre);
        LinearLayout output=column();content.addView(output);
        int screen=revision;
        Runnable debounce=()->{
            int operation=++searchVersion;
            handler.postDelayed(()->{
                if(current(screen)&&operation==searchVersion)searchPage(input.getText().toString().trim(),type.getSelectedItemPosition(),
                    genre.getSelectedItemPosition()==0?"":filters[genre.getSelectedItemPosition()],output,screen,operation,0);
            },300);
        };
        onSelection(type,debounce);onSelection(genre,debounce);
        input.addTextChangedListener(new android.text.TextWatcher(){
            public void beforeTextChanged(CharSequence s,int a,int c,int f){}
            public void onTextChanged(CharSequence s,int a,int b,int c){debounce.run();}
            public void afterTextChanged(android.text.Editable e){}
        });
    }

    private void searchPage(String query,int type,String genre,LinearLayout output,int screen,int operation,int offset) {
        if(offset==0){output.removeAllViews();output.addView(message("Buscando títulos…"));}
        app.io.execute(()->{
            try {
                JSONArray items=app.catalog.items(type==0?"movie":"series",query,genre,offset);
                runOnUiThread(()->{
                    if(!current(screen)||operation!=searchVersion)return;
                    if(offset==0)output.removeAllViews();
                    if(items.length()==0&&offset==0)output.addView(message("No encontramos títulos."));
                    posterGrid(output,items);
                    if(items.length()>=15)output.addView(button("Ver más",()->{
                        output.removeViewAt(output.getChildCount()-1);
                        searchPage(query,type,genre,output,screen,operation,offset+items.length());
                    },false));
                });
            }catch(Exception error){runOnUiThread(()->{if(current(screen)&&operation==searchVersion){output.removeAllViews();output.addView(message("No se pudo cargar la búsqueda."));}});}
        });
    }

    private void library() {
        content.addView(title("Mi lista",32));
        int screen=revision;
        app.io.execute(()->{
            String id=app.together.profile();
            JSONArray list=app.store.list("watchlist:"+id), history=app.store.list("progress:"+id);
            runOnUiThread(()->{
                if(!current(screen))return;
                shelf(content,"Mi lista",list);content.addView(title("Historial",22));
                for(int i=0;i<history.length();i++){
                    JSONObject record=history.optJSONObject(i),media=record==null?null:record.optJSONObject("media");
                    if(media!=null)content.addView(button(media.optString("title"),()->detail(media),false));
                }
                if(list.length()+history.length()==0)content.addView(message("Los títulos que guardes o reproduzcas aparecerán aquí."));
            });
        });
    }
    private void detail(JSONObject media) {
        String key=Catalog.key(media), profile=app.together.profile();
        LinearLayout body=column();body.setPadding(dp(16),dp(3),dp(16),dp(14));
        ScrollView scroller=new ScrollView(this);scroller.addView(body);
        AlertDialog dialog=new AlertDialog.Builder(this).setTitle(media.optString("title")).setView(scroller)
            .setNegativeButton("Cerrar",null).create();
        String backdrop=media.optString("backdrop");
        body.addView(image(backdrop.isEmpty()?media.optString("poster"):backdrop,480),new LinearLayout.LayoutParams(-1,dp(175)));
        body.addView(message(media.optString("overview")));
        TextView saveButton=button(app.store.get("watchlist:"+profile,key)==null?"Añadir a Mi lista":"Quitar de Mi lista",()->{},false);
        saveButton.setOnClickListener(view->{
            view.setEnabled(false);
            app.writes.execute(()->{
            boolean added=app.store.get("watchlist:"+profile,key)==null;
            app.store.put("watchlist:"+profile,key,added?media:null,!profile.equals("local"));
            runOnUiThread(()->{
                saveButton.setText(added?"Quitar de Mi lista":"Añadir a Mi lista");
                view.setEnabled(true);
                toast(added?"Guardado en Mi lista":"Quitado de Mi lista");
            });
        });
        });
        body.addView(saveButton);
        body.addView(button("Nota y calificación",()->note(media,profile),false));
        if("movie".equals(media.optString("type"))){
            body.addView(button("Reproducir",()->sources(media,-1,-1,resume(media,-1,-1),""),true));
            if(app.together.connected())body.addView(button("Ver juntos",()->createRoom(media,-1,-1),false));
        } else {
            TextView loading=message("Cargando episodios…");body.addView(loading);
            app.io.execute(()->{
                try{
                    JSONObject detail=app.catalog.details(media);
                    JSONArray seasons=detail.optJSONArray("seasons");
                    runOnUiThread(()->{
                        if(!dialog.isShowing())return;
                        body.removeView(loading);
                        if(seasons==null||seasons.length()==0)body.addView(message("Sin episodios disponibles."));
                        else episodePicker(body,media,seasons,dialog);
                    });
                }catch(Exception e){runOnUiThread(()->loading.setText("No se cargaron los episodios."));}
            });
        }
        dialog.show();
    }

    private void episodePicker(LinearLayout body,JSONObject media,JSONArray seasons,AlertDialog dialog) {
        var numbers=new java.util.ArrayList<Integer>();
        var names=new java.util.ArrayList<String>();
        for(int i=0;i<seasons.length();i++){
            JSONObject season=seasons.optJSONObject(i);
            if(season==null||season.optInt("episode_count",1)<=0)continue;
            int number=season.optInt("season_number",season.optInt("season",-1));
            if(number<0)continue;
            numbers.add(number);
            names.add(season.optString("name",number==0?"Especiales":"Temporada "+number));
        }
        if(numbers.isEmpty()){numbers.add(1);names.add("Temporada 1");}
        Spinner seasonPicker=spinner(names.toArray(new String[0]));body.addView(seasonPicker);
        LinearLayout list=column();body.addView(list);
        onSelection(seasonPicker,()->{
            int position=seasonPicker.getSelectedItemPosition();if(position<0)return;
            list.removeAllViews();
            int season=numbers.get(position);
            TextView loading=message("Cargando temporada…");list.addView(loading);
            app.io.execute(()->{
                try{
                    JSONArray episodes=app.catalog.season(media,season).optJSONArray("episodes");
                    runOnUiThread(()->{
                        if(!dialog.isShowing())return;
                        list.removeAllViews();
                        if(episodes==null||episodes.length()==0){list.addView(message("No hay episodios disponibles."));return;}
                        renderEpisodeWindow(list,media,season,episodes,0);
                    });
                }catch(Exception error){runOnUiThread(()->{list.removeAllViews();list.addView(message("No se cargó la temporada."));});}
            });
        });
    }

    private void renderEpisodeWindow(LinearLayout list,JSONObject media,int season,JSONArray episodes,int start){
        int end=Math.min(episodes.length(),start+40);
        for(int i=start;i<end;i++){
            JSONObject item=episodes.optJSONObject(i);if(item==null)continue;
            int ep=item.optInt("episode_number",item.optInt("episode"));
            String title=item.optString("name",item.optString("title","Episodio "+ep));
            TextView label=button(ep+"  "+title,()->sources(media,season,ep,resume(media,season,ep),""),false);
            if(app.together.connected())label.setOnLongClickListener(v->{createRoom(media,season,ep);return true;});
            list.addView(label);
        }
        if(end<episodes.length())list.addView(button("Mostrar siguientes episodios · "+(episodes.length()-end),()->{
            list.removeViewAt(list.getChildCount()-1);
            renderEpisodeWindow(list,media,season,episodes,end);
        },false));
    }

    private void note(JSONObject media,String profile) {
        String key=Catalog.key(media);JSONObject old=app.store.get("watchnotes:"+profile,key);
        LinearLayout form=column();form.setPadding(dp(16),0,dp(16),0);
        EditText text=field("Tu nota");form.addView(text);
        RatingBar stars=new RatingBar(this);stars.setNumStars(5);stars.setStepSize(.5f);
        form.addView(stars,new LinearLayout.LayoutParams(-2,-2));
        if(old!=null){text.setText(old.optString("note"));stars.setRating((float)old.optDouble("rating",0)/2);}
        new AlertDialog.Builder(this).setTitle("Nota y calificación").setView(form).setNegativeButton("Cancelar",null)
            .setPositiveButton("Guardar",(d,w)->{
                String saved=text.getText().toString();float rating=stars.getRating();
                app.writes.execute(()->{
                    try{app.store.put("watchnotes:"+profile,key,new JSONObject().put("key",key).put("note",saved).put("rating",rating*2),!profile.equals("local"));}
                    catch(Exception ignored){}
                });
            }).show();
    }

    private double resume(JSONObject media,int season,int episode) {
        String bucket="progress:"+app.together.profile(),key=Catalog.key(media,season,episode);
        JSONObject record=app.store.get(bucket,key);
        if(record==null){
            JSONArray rows=app.store.list(bucket);
            for(int i=0;i<rows.length();i++){
                JSONObject item=rows.optJSONObject(i);
                if(item!=null&&key.equals(item.optString("key"))){record=item;break;}
            }
        }
        return record==null?0:record.optDouble("seconds",0);
    }

    private void sources(JSONObject media,int season,int episode,double seconds,String room) {
        int token=revision;
        var waiting=new ProgressDialog(this);waiting.setMessage("Buscando fuentes…");waiting.setCancelable(true);waiting.show();
        var work=app.io.submit(()->{
            JSONArray rows=new JSONArray();
            String error=null;
            try{rows=new Sources(app.net,app.vault,app.core()).resolve(media,season,episode);}
            catch(InterruptedException cancelled){Thread.currentThread().interrupt();return;}
            catch(Exception failed){error=failed.getMessage();}
            JSONArray results=rows;String failure=error;
            runOnUiThread(()->{
                if(!waiting.isShowing())return;
                waiting.dismiss();if(!current(token))return;
                String[] labels=new String[results.length()+1];
                for(int i=0;i<results.length();i++)labels[i]=results.optJSONObject(i).optString("name");
                labels[results.length()]="Introducir enlace HTTPS";
                String heading=results.length()>0?"Elegir fuente":failure==null?"Sin fuentes disponibles":"No se pudieron consultar las fuentes";
                new AlertDialog.Builder(this).setTitle(heading).setItems(labels,(dialog,selected)->{
                    if(selected==results.length())prompt("Enlace de vídeo HTTPS","https://",false,
                        value->play(media,season,episode,seconds,Net.https(value).toString(),results,room));
                    else play(media,season,episode,seconds,results.optJSONObject(selected).optString("url"),results,room);
                }).setNegativeButton("Cancelar",null).show();
            });
        });
        waiting.setOnCancelListener(dialog->work.cancel(true));
    }

    @androidx.annotation.OptIn(markerClass=androidx.media3.common.util.UnstableApi.class)
    private void play(JSONObject media,int season,int episode,double seconds,String url,JSONArray rows,String room) {
        Intent intent=new Intent(this,PlayerActivity.class).setData(Uri.parse(url));
        intent.putExtra("media",media.toString()).putExtra("season",season).putExtra("episode",episode)
            .putExtra("position",(long)(seconds*1000)).putExtra("sources",rows.toString()).putExtra("host",room);
        startActivityForResult(intent,8);
    }

    private void profile() {
        content.addView(title("Perfil",32));
        boolean online=app.together.connected();
        content.addView(message(online?"Sesión iniciada":"Perfil de este dispositivo"));
        content.addView(button(online?"Sincronizar biblioteca":"Iniciar sesión con usuario y PIN",online?()->async("Biblioteca sincronizada",app.together::refresh):this::login,true));
        if(!online)content.addView(button("Crear perfil en la nube",this::register,false));
        if(online){
            content.addView(button("Ver juntos",this::rooms,false));
            content.addView(button("Cerrar sesión",()->async("Sesión cerrada",app.together::logout),false));
        }
        content.addView(title("Reproducción",22));
        content.addView(button("Fuentes y prioridades",this::providers,false));
        content.addView(button("Abrir enlace HTTPS",()->prompt("Enlace de vídeo HTTPS","https://",false,
            url->play(directMedia(),-1,-1,0,Net.https(url).toString(),new JSONArray(),"")),false));
        content.addView(button("Abrir archivo",()->startActivityForResult(new Intent(Intent.ACTION_OPEN_DOCUMENT).setType("video/*").addCategory(Intent.CATEGORY_OPENABLE),7),false));
        content.addView(button("Diagnóstico",()->new AlertDialog.Builder(this).setTitle("Diagnóstico")
            .setMessage(getSharedPreferences("luma",MODE_PRIVATE).getString("diagnostic","Aún no hay una reproducción medida."))
            .setPositiveButton("Cerrar",null).show(),false));
    }

    private void providers() {
        app.io.execute(()->{
            try{
                String[] labels=new String[Sources.SLOTS];
                for(int i=0;i<labels.length;i++){
                    String address=app.vault.get(Sources.addressKey(i)),priority=app.vault.get(Sources.priorityKey(i));
                    labels[i]=address.isBlank()?"Añadir complemento "+(i+1):Net.https(address).host()+" · Prioridad "+(priority.isBlank()?"6":priority);
                }
                runOnUiThread(()->{
                    if(isFinishing()||isDestroyed())return;
                    new AlertDialog.Builder(this).setTitle("Fuentes y prioridades").setItems(labels,(dialog,slot)->editProvider(slot))
                        .setNegativeButton("Cerrar",null).show();
                });
            }catch(Exception error){runOnUiThread(()->toast(error.getMessage()));}
        });
    }

    private void editProvider(int slot) {
        LinearLayout form=column();form.setPadding(dp(18),0,dp(18),0);
        form.addView(message("Manifiesto Stremio HTTPS"));
        EditText address=field("https://…/manifest.json");
        address.setSingleLine();
        address.setInputType(android.text.InputType.TYPE_CLASS_TEXT|android.text.InputType.TYPE_TEXT_VARIATION_URI);
        form.addView(address);form.addView(message("Prioridad"));
        Spinner priority=spinner("1","2","3","4","5","6","7","8","9");
        priority.setSelection(5);form.addView(priority);
        new AlertDialog.Builder(this).setTitle("Complemento "+(slot+1)).setView(form)
            .setPositiveButton("Guardar",(dialog,which)->{
                String value=address.getText().toString().trim();
                String rank=String.valueOf(priority.getSelectedItemPosition()+1);
                async("Complemento actualizado",()->{
                    if(!value.isBlank()){
                        if(!Net.https(value).encodedPath().endsWith("/manifest.json"))throw new IllegalArgumentException("El enlace debe terminar en /manifest.json.");
                        app.vault.put(Sources.addressKey(slot),value);
                    }else if(app.vault.get(Sources.addressKey(slot)).isBlank()){
                        throw new IllegalArgumentException("Introduce el enlace del complemento.");
                    }
                    app.vault.put(Sources.priorityKey(slot),rank);
                });
            }).setNeutralButton("Quitar",(dialog,which)->async("Complemento quitado",()->app.vault.put(Sources.addressKey(slot),"")))
            .setNegativeButton("Cancelar",null).show();
    }

    private JSONObject directMedia(){
        try{return new JSONObject().put("title","Reproducción directa").put("id",0).put("type","movie");}
        catch(Exception error){throw new IllegalStateException(error);}
    }
    @Override protected void onActivityResult(int code,int result,Intent data){
        super.onActivityResult(code,result,data);
        if(code==8&&result==RESULT_OK&&data!=null){
            try{
                JSONObject media=new JSONObject(data.getStringExtra("nextMedia"));
                int season=data.getIntExtra("nextSeason",-1),episode=data.getIntExtra("nextEpisode",-1);
                if(season>=0&&episode>0)handler.post(()->sources(media,season,episode,resume(media,season,episode),""));
            }catch(Exception error){toast("No se pudo abrir el siguiente episodio.");}
        }
        if(code==7&&result==RESULT_OK&&data!=null&&data.getData()!=null)
            play(directMedia(),-1,-1,0,data.getData().toString(),new JSONArray(),"");
    }

    private void login() {
        LinearLayout fields=column();fields.setPadding(dp(15),0,dp(15),0);
        EditText user=field("Usuario"),pin=field("PIN");
        pin.setInputType(android.text.InputType.TYPE_CLASS_NUMBER|android.text.InputType.TYPE_NUMBER_VARIATION_PASSWORD);
        fields.addView(user);fields.addView(pin);
        new AlertDialog.Builder(this).setTitle("Iniciar sesión").setView(fields).setNegativeButton("Cancelar",null)
            .setPositiveButton("Entrar",(d,w)->{
                String account=user.getText().toString().trim().toLowerCase(java.util.Locale.ROOT),code=pin.getText().toString();
                async("Sesión iniciada",()->app.together.login(account,code));
            }).show();
    }

    private void register() {
        LinearLayout fields=column();fields.setPadding(dp(15),0,dp(15),0);
        fields.addView(message("Usa el mismo usuario y PIN para entrar en tus dispositivos."));
        EditText name=field("Nombre"),user=field("Usuario"),pin=field("PIN de cuatro dígitos");
        pin.setInputType(android.text.InputType.TYPE_CLASS_NUMBER|android.text.InputType.TYPE_NUMBER_VARIATION_PASSWORD);
        fields.addView(name);fields.addView(user);fields.addView(pin);
        new AlertDialog.Builder(this).setTitle("Crear perfil").setView(fields).setNegativeButton("Cancelar",null)
            .setPositiveButton("Crear",(d,w)->{
                String shown=name.getText().toString().trim(),account=user.getText().toString().trim().toLowerCase(java.util.Locale.ROOT);
                String code=pin.getText().toString();
                async("Perfil creado",()->app.together.register(shown,account,code));
            }).show();
    }

    private void createRoom(JSONObject media,int season,int ep) {
        app.io.execute(()->{
            try{
                app.together.parties("party-create",new JSONObject().put("media",media).put("playKey",Catalog.key(media,season,ep)));
                runOnUiThread(this::rooms);
            }catch(Exception error){runOnUiThread(()->toast(error.getMessage()));}
        });
    }

    private void rooms() {
        app.io.execute(()->{
            try{
                JSONArray rooms=app.together.parties("party-list",new JSONObject()),roster=app.together.roster();
                runOnUiThread(()->{
                    if(isFinishing())return;
                    LinearLayout body=column();body.setPadding(dp(12),0,dp(12),dp(12));
                    ScrollView area=new ScrollView(this);area.addView(body);
                    for(int i=0;i<rooms.length();i++){
                        JSONObject room=rooms.optJSONObject(i),media=room.optJSONObject("media");
                        if(media==null)continue;
                        String host=room.optString("host");boolean own=host.equals(app.together.profile());
                        body.addView(button(media.optString("title")+" · "+room.optString("hostName"),()->openRoom(room,media,own),true));
                        if(own){
                            for(int j=0;j<roster.length();j++){
                                JSONObject friend=roster.optJSONObject(j);
                                if(friend!=null&&friend.optBoolean("locked")&&!host.equals(friend.optString("id")))
                                    body.addView(button("Invitar a "+friend.optString("name"),()->async("Invitación enviada",
                                        ()->app.together.parties("party-invite",new JSONObject().put("person",friend.optString("id")))),false));
                            }
                            body.addView(button("Cerrar sala",()->async("Sala cerrada",()->app.together.parties("party-end",new JSONObject())),false));
                        } else body.addView(button("Salir de la sala",()->async("Sala abandonada",
                            ()->app.together.parties("party-leave",new JSONObject().put("person",host))),false));
                    }
                    if(rooms.length()==0)body.addView(message("Abre una ficha para crear una sala o espera una invitación."));
                    new AlertDialog.Builder(this).setTitle("Ver juntos").setView(area).setPositiveButton("Cerrar",null).show();
                });
            }catch(Exception error){runOnUiThread(()->toast(error.getMessage()));}
        });
    }

    private void openRoom(JSONObject room,JSONObject media,boolean own) {
        String host=room.optString("host");
        String[] parts=room.optString("playKey").split(":");
        int season=parts.length>2?Integer.parseInt(parts[2]):-1,episode=parts.length>3?Integer.parseInt(parts[3]):-1;
        Runnable start=()->sources(media,season,episode,room.optDouble("seconds"),host);
        if(own||room.optBoolean("accepted")){start.run();return;}
        app.io.execute(()->{
            try{app.together.parties("party-accept",new JSONObject().put("person",host));runOnUiThread(start);}
            catch(Exception error){runOnUiThread(()->toast(error.getMessage()));}
        });
    }
    private void shelf(LinearLayout parent,String label,JSONArray items) {
        if(items==null||items.length()==0)return;
        parent.addView(title(label,22));LinearLayout strip=strip(parent);
        for(int i=0;i<Math.min(20,items.length());i++){
            JSONObject media=items.optJSONObject(i);
            if(media!=null)tile(strip,media,media.optString("year"),()->detail(media));
        }
    }

    private LinearLayout strip(LinearLayout parent) {
        HorizontalScrollView horizontal=new HorizontalScrollView(this);
        horizontal.setHorizontalScrollBarEnabled(false);
        LinearLayout row=new LinearLayout(this);row.setPadding(0,dp(8),0,dp(16));
        horizontal.addView(row);parent.addView(horizontal,new LinearLayout.LayoutParams(-1,-2));
        return row;
    }

    private void posterGrid(LinearLayout parent,JSONArray items) {
        int columns=wide?Math.max(5,getResources().getConfiguration().screenWidthDp/133):3;
        LinearLayout row=null;
        for(int i=0;i<items.length();i++){
            if(i%columns==0){row=new LinearLayout(this);parent.addView(row);}
            JSONObject media=items.optJSONObject(i);
            if(media!=null) {
                tile(row,media,media.optString("year"),()->detail(media));
                View card=row.getChildAt(row.getChildCount()-1);
                LinearLayout.LayoutParams size=new LinearLayout.LayoutParams(0,-2,1);
                size.setMargins(dp(3),dp(4),dp(5),dp(8));
                card.setLayoutParams(size);
            }
            if(i==items.length()-1)for(int empty=i%columns+1;empty<columns;empty++)
                row.addView(new View(this),new LinearLayout.LayoutParams(0,0,1));
        }
    }

    private void tile(LinearLayout parent,JSONObject media,String caption,Runnable click) {
        LinearLayout card=column();card.setBackground(ripple(PANEL,14));card.setClipToOutline(true);
        int cardHeight=wide?168:153;
        ImageView poster=image(media.optString("poster"),192);
        card.addView(poster,new LinearLayout.LayoutParams(-1,dp(cardHeight)));
        TextView label=message(media.optString("title"));label.setTextColor(WHITE);label.setMaxLines(2);
        label.setPadding(dp(9),dp(7),dp(9),0);card.addView(label);
        TextView sub=message(caption);sub.setTextSize(11);sub.setPadding(dp(9),dp(3),dp(9),dp(7));card.addView(sub);
        LinearLayout.LayoutParams size=new LinearLayout.LayoutParams(dp(112),-2);size.rightMargin=dp(10);
        parent.addView(card,size);card.setOnClickListener(v->click.run());card.setFocusable(true);
    }

    private ImageView image(String url,int width) {
        ImageView view=new ImageView(this);
        view.setScaleType(ImageView.ScaleType.CENTER_CROP);view.setBackgroundColor(PANEL);
        if(url.isEmpty())return view;
        Bitmap bitmap=art.get(url+width);
        if(bitmap!=null){view.setImageBitmap(bitmap);return view;}
        view.addOnAttachStateChangeListener(new View.OnAttachStateChangeListener(){
            private okhttp3.Call call;
            private java.util.concurrent.Future<?> task;
            public void onViewAttachedToWindow(View v){
                try{call=app.net.client.newCall(new okhttp3.Request.Builder().url(Net.https(url)).build());}catch(Exception e){return;}
                okhttp3.Call current=call;
                task=app.artwork.submit(()->{
                    try(var result=current.execute()){
                        if(!result.isSuccessful()||result.body()==null)return;
                        var source=result.body().source();if(source.request(6*1024*1024))return;
                        byte[] bytes=source.readByteArray();
                        var bounds=new BitmapFactory.Options();bounds.inJustDecodeBounds=true;
                        BitmapFactory.decodeByteArray(bytes,0,bytes.length,bounds);
                        if(bounds.outWidth<1||bounds.outHeight<1||bounds.outHeight>10000||bounds.outWidth>10000)return;
                        var options=new BitmapFactory.Options();options.inSampleSize=1;
                        while(Math.max(bounds.outWidth,bounds.outHeight)/options.inSampleSize>Math.max(width*2,400))options.inSampleSize*=2;
                        Bitmap decoded=BitmapFactory.decodeByteArray(bytes,0,bytes.length,options);
                        if(decoded==null)return;
                        art.put(url+width,decoded);
                        runOnUiThread(()->{if(view.isAttachedToWindow()&&current==call){view.setImageBitmap(decoded);view.setAlpha(.65f);view.animate().alpha(1).setDuration(160);}});
                    }catch(Exception ignored){}
                });
            }
            public void onViewDetachedFromWindow(View v){if(call!=null)call.cancel();if(task!=null)task.cancel(true);}
        });
        return view;
    }

    private interface Task {void run()throws Exception;}
    private interface Input {void accept(String value)throws Exception;}
    private void async(String success,Task task) {
        app.io.execute(()->{try{task.run();runOnUiThread(()->{toast(success);if(page==5&&!isFinishing())navigate(5);});}
            catch(Exception e){runOnUiThread(()->toast(e.getMessage()));}});
    }
    private void prompt(String name,String hint,boolean secret,Input completion) {
        EditText input=field(hint);input.setSingleLine();
        if(secret)input.setInputType(android.text.InputType.TYPE_CLASS_TEXT|android.text.InputType.TYPE_TEXT_VARIATION_PASSWORD);
        new AlertDialog.Builder(this).setTitle(name).setView(input).setNegativeButton("Cancelar",null)
            .setPositiveButton("Aceptar",(d,w)->{try{completion.accept(input.getText().toString().trim());}catch(Exception error){toast(error.getMessage());}}).show();
    }
    private int dp(float n){return Math.round(n*getResources().getDisplayMetrics().density);}
    private boolean current(int token){return !isFinishing()&&!isDestroyed()&&revision==token;}
    private LinearLayout column(){LinearLayout layout=new LinearLayout(this);layout.setOrientation(LinearLayout.VERTICAL);return layout;}
    private GradientDrawable shape(int color,int r){GradientDrawable d=new GradientDrawable();d.setColor(color);d.setCornerRadius(dp(r));return d;}
    private RippleDrawable ripple(int color,int r){return new RippleDrawable(ColorStateList.valueOf(0x33ffffff),shape(color,r),null);}
    private TextView title(String value,int size){TextView text=message(value);text.setTextColor(WHITE);text.setTextSize(size);text.setTypeface(null,Typeface.BOLD);return text;}
    private TextView message(String value){TextView text=new TextView(this);text.setText(value);text.setTextColor(MUTED);text.setTextSize(15);text.setLineSpacing(dp(2),1f);return text;}
    private EditText field(String name){EditText field=new EditText(this);field.setHint(name);field.setTextColor(WHITE);field.setHintTextColor(MUTED);field.setPadding(dp(12),dp(8),dp(12),dp(8));return field;}
    private Spinner spinner(String... labels){Spinner spinner=new Spinner(this);spinner.setAdapter(new ArrayAdapter<>(this,android.R.layout.simple_spinner_dropdown_item,labels));return spinner;}
    private void onSelection(Spinner spinner,Runnable selected) {
        spinner.setOnItemSelectedListener(new AdapterView.OnItemSelectedListener(){
            public void onNothingSelected(AdapterView<?> view){}
            public void onItemSelected(AdapterView<?> parent,View view,int position,long id){selected.run();}
        });
    }
    private TextView button(String label,Runnable action,boolean primary){
        TextView view=title(label,14);view.setGravity(Gravity.CENTER);
        view.setTextColor(primary?INK:WHITE);view.setMinHeight(dp(47));view.setPadding(dp(10),dp(5),dp(10),dp(5));
        view.setBackground(ripple(primary?0xffeeeeee:PANEL,12));view.setFocusable(true);
        LinearLayout.LayoutParams size=new LinearLayout.LayoutParams(-1,-2);size.setMargins(dp(3),dp(4),dp(3),dp(4));view.setLayoutParams(size);
        view.setOnClickListener(v->{v.performHapticFeedback(android.view.HapticFeedbackConstants.KEYBOARD_TAP);action.run();});
        return view;
    }
    private void toast(String message){Toast.makeText(this,message==null?"Ocurrió un error.":message,Toast.LENGTH_SHORT).show();}
}
