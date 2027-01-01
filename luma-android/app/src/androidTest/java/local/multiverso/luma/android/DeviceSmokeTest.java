package local.multiverso.luma.android;

import static org.junit.Assert.*;
import org.junit.Test;
import android.content.Context;
import android.content.Intent;
import android.os.SystemClock;
import androidx.test.core.app.ActivityScenario;
import androidx.test.platform.app.InstrumentationRegistry;
import java.io.File;
import java.io.FileOutputStream;

public class DeviceSmokeTest {
    @Test public void updateDownloadUsesTheReleaseOfferedToTheDevice() throws Exception {
        var release=LumaUpdates.parse("{\"versionCode\":1000127,\"versionName\":\"1.0.36\"}",1000126);
        assertEquals("https://github.com/crlkss/luma/releases/download/v1.0.36/Luma-Android.apk",
            LumaUpdates.assetUrl("https://github.com/crlkss/luma/releases/latest/download",release));
        assertEquals("https://updates.example.com/tv/Luma-Android.apk",
            LumaUpdates.assetUrl("https://updates.example.com/tv",release));
    }

    @Test public void armUpdatesSelectTheSmallerFirePackage() throws Exception {
        var release=LumaUpdates.parse("{\"versionCode\":1000147,\"versionName\":\"1.0.54\",\"size\":92000000,\"fire\":{\"size\":46000000}}",1000146,true);
        assertEquals(46000000L,release.size());
        assertEquals("https://github.com/crlkss/luma/releases/download/v1.0.54/Luma-Fire-TV.apk",LumaUpdates.assetUrl("https://github.com/crlkss/luma/releases/latest/download",release));
    }

    @Test public void updateVariantRecognizesArm64AndArm32Televisions() throws Exception {
        java.io.File directory=InstrumentationRegistry.getInstrumentation().getTargetContext().getCacheDir();
        for(String[] fixture:new String[][]{{"arm","armeabi-v7a"},{"arm","arm64-v8a"},{"arm","armeabi-v7a","arm64-v8a"},{"universal","x86_64"},{"universal","x86_64","arm64-v8a","armeabi-v7a"}}){
            java.io.File apk=java.io.File.createTempFile("variant-",".apk",directory);
            try{
                try(var zip=new java.util.zip.ZipOutputStream(new FileOutputStream(apk))){
                    for(int i=1;i<fixture.length;i++){zip.putNextEntry(new java.util.zip.ZipEntry("lib/"+fixture[i]+"/libtest.so"));zip.write(0);zip.closeEntry();}
                }
                assertEquals(fixture[0],OtaDelta.variant(apk));
            }finally{apk.delete();}
        }
    }

    @Test public void catalogEncodesQueriesOnOlderAndroid() {
        assertEquals("Canci%C3%B3n%20%26%20%2B%20%2F%3F",Catalog.encode("Canción & + /?"));
        assertEquals("tt1748166",Catalog.encode("tt1748166"));
    }

    @Test public void detectsShortNuveNoticeForAdvertisedFeature() throws Exception {
        var feature=new org.json.JSONObject().put("provider","Nuve+").put("name","1080p · 1.25 GB");
        assertTrue(PlayerActivity.nuveNotice(feature,14999));
        assertFalse(PlayerActivity.nuveNotice(feature,1280000));
        assertFalse(PlayerActivity.nuveNotice(new org.json.JSONObject().put("provider","Nuve+"),15000));
        assertFalse(PlayerActivity.nuveNotice(new org.json.JSONObject().put("provider","Otra").put("name","1.25 GB"),15000));
    }

    @Test public void coldSeriesFirstFrame() throws Exception {
        var args=InstrumentationRegistry.getArguments();
        if(!"true".equals(args.getString("liveMedia")))return;
        Context target=InstrumentationRegistry.getInstrumentation().getTargetContext();
        var app=Services.from(target);
        var prefs=target.getSharedPreferences("luma",Context.MODE_PRIVATE);
        prefs.edit().remove("diagnostic").commit();
        var api=new MobileApi(target);
        var request=new org.json.JSONObject().put("type","tv").put("key","tv:33050:1:1")
            .put("title","Pioneer One").put("imdb","tt1748166").put("season",1).put("episode",1)
            .put("maxQuality",1080).put("preferredLanguage","en");
        var first=new java.util.concurrent.CompletableFuture<org.json.JSONArray>();
        boolean early="early".equals(args.getString("mode"));
        long start=SystemClock.elapsedRealtime();
        app.io.execute(()->{
            try{
                if(early)api.startPlayback(request,first::complete);
                else first.complete(api.handle("POST",android.net.Uri.parse("/api/resolve"),request) instanceof org.json.JSONObject result
                    ?result.getJSONArray("sources"):new org.json.JSONArray());
            }catch(Exception error){first.completeExceptionally(error);}
        });
        var rows=first.get(15,java.util.concurrent.TimeUnit.SECONDS);
        long resolved=SystemClock.elapsedRealtime()-start;
        org.json.JSONObject edition=null;
        for(int i=0;i<rows.length();i++)if("archive-pioneer-one-s01e01".equals(rows.getJSONObject(i).optString("id")))edition=rows.getJSONObject(i);
        assertNotNull("La edición de prueba de Pioneer One debe estar disponible",edition);
        if(early)assertTrue("La resolución debe ser progresiva",edition.has("androidSearch"));
        var media=new org.json.JSONObject().put("type","tv").put("id",33050).put("title","Pioneer One").put("imdb","tt1748166");
        var intent=new Intent(target,PlayerActivity.class).setData(android.net.Uri.parse(edition.getString("url")))
            .putExtra("television",true).putExtra("season",1).putExtra("episode",1)
            .putExtra("androidSearch",edition.optString("androidSearch"))
            .putExtra("sources",new org.json.JSONArray().put(edition).toString()).putExtra("media",media.toString());
        try(var player=ActivityScenario.<PlayerActivity>launch(intent)){
            long end=start+45000;
            while(!prefs.contains("diagnostic")&&SystemClock.elapsedRealtime()<end)SystemClock.sleep(20);
            assertTrue("No se dibujó el primer fotograma",prefs.contains("diagnostic"));
            android.util.Log.i("LumaSeriesBench","mode="+args.getString("mode")+" resolved="+resolved+
                " total="+(SystemClock.elapsedRealtime()-start)+" "+prefs.getString("diagnostic",""));
            player.onActivity(screen->{
                var exo=findPlayer(screen.findViewById(android.R.id.content)).getPlayer();
                assertTrue(exo.getCurrentTracks().isTypeSelected(androidx.media3.common.C.TRACK_TYPE_VIDEO));
                assertTrue(exo.getCurrentTracks().isTypeSelected(androidx.media3.common.C.TRACK_TYPE_AUDIO));
            });
            if("true".equals(args.getString("gallery")))SystemClock.sleep(110000);
        }
    }
    @Test public void httpCatalogUsesExactEpisodeKey() throws Exception {
        var enquiry=new org.json.JSONObject()
            .put("key","tv:12:1:3").put("title","Título").put("season",1).put("episode",3)
            .put("alternateTitles",new org.json.JSONArray().put("Original").put("Original").put("Título"));
        var request=MobileProviders.catalogRequest(Net.https("https://example.org/catalog?edition=mx"),enquiry);
        assertEquals("mx",request.queryParameter("edition"));
        assertEquals("tv:12:1:3",request.queryParameter("key"));
        assertEquals("3",request.queryParameter("episode"));
        assertEquals(java.util.List.of("Original"),request.queryParameterValues("alias"));
        var streams=new org.json.JSONArray().put(new org.json.JSONObject().put("url","https://example.org/episode-3.m3u8"));
        assertEquals(streams,MobileProviders.catalogStreams("tv:12:1:3",
            new org.json.JSONObject().put("key","tv:12:1:3").put("streams",streams)));
        assertThrows(IllegalArgumentException.class,()->MobileProviders.catalogStreams("tv:12:1:3",
            new org.json.JSONObject().put("key","tv:12:1:4").put("streams",streams)));
    }

    @Test public void commonsOpenFilmPlayback() throws Exception {
        var runner=InstrumentationRegistry.getInstrumentation();
        if (!"true".equals(InstrumentationRegistry.getArguments().getString("liveMedia"))) return;
        Context target=runner.getTargetContext();
        Services app=Services.from(target);
        var sources=new MobileProviders(target,app).resolve(new org.json.JSONObject()
            .put("type","movie").put("key","movie:45745"));
        org.json.JSONObject commons=null;
        for (int i=0;i<sources.length();i++) {
            var candidate=sources.getJSONObject(i);
            if ("commons-sintel-1080".equals(candidate.optString("id"))) commons=candidate;
        }
        assertNotNull("The approved Commons edition must be available in the shared presets",commons);
        assertEquals(1080,commons.getInt("quality"));
        assertEquals("es-419",commons.getJSONArray("subtitles").getJSONObject(0).getString("lang"));
        var settings=target.getSharedPreferences("luma",Context.MODE_PRIVATE);
        settings.edit().remove("diagnostic").commit();
        Intent playback=new Intent(target,PlayerActivity.class).setData(android.net.Uri.parse(commons.getString("url")))
            .putExtra("media","{\"id\":45745,\"type\":\"movie\",\"title\":\"Sintel\"}")
            .putExtra("sources",new org.json.JSONArray().put(commons).toString())
            .putExtra("subtitleLanguages",new String[]{"es-419"});
        try(var player=ActivityScenario.<PlayerActivity>launch(playback)){
            long deadline=SystemClock.elapsedRealtime()+16000;
            while(!settings.contains("diagnostic")&&SystemClock.elapsedRealtime()<deadline)SystemClock.sleep(80);
            assertTrue("Commons never rendered",settings.contains("diagnostic"));
            System.out.println(settings.getString("diagnostic",""));
            player.onActivity(screen->{
                var nativePlayer=(androidx.media3.exoplayer.ExoPlayer)findPlayer(screen.findViewById(android.R.id.content)).getPlayer();
                assertNotNull(nativePlayer.getVideoFormat());
                assertTrue(nativePlayer.getVideoFormat().width>=1920);
                assertNotNull(nativePlayer.getAudioFormat());
                assertTrue(nativePlayer.getCurrentTracks().getGroups().stream().anyMatch(group->
                    group.getType()==androidx.media3.common.C.TRACK_TYPE_TEXT&&
                    "es-419".equals(group.getTrackFormat(0).language)));
            });
        }
    }

    @Test public void sharedContractsAndKeystore() throws Exception {
        Context target=InstrumentationRegistry.getInstrumentation().getTargetContext();
        Services app=Services.from(target);
        assertEquals("[]",app.core().call("progress",new org.json.JSONArray()));
        assertTrue(app.core().call("sdk").contains("unavailable"));
        var tracks=new org.json.JSONArray("[{\"language\":\"spa\",\"label\":\"AAC 5.1 Latino\"},{\"language\":\"jpn\",\"label\":\"TrueHD 7.1\"},{\"label\":\"AAC 5.1\"}]");
        assertEquals("[\"es-419\",\"ja\",\"und\"]",app.core().call("track-languages",tracks));
        var sources=new org.json.JSONArray("[{\"provider\":\"Torrentio\",\"kind\":\"torrent\",\"name\":\"Edición bilingüe\",\"quality\":1080,\"seeders\":20}]");
        var label=new org.json.JSONArray(app.core().call("source-labels",sources)).getJSONObject(0);
        assertEquals("Torrentio",label.getString("title"));
        assertEquals("P2P · 1080p · 20 semillas",label.getString("meta"));
        var cue=new androidx.media3.common.text.Cue.Builder().setText("Subtítulo")
            .setLine(.1f,androidx.media3.common.text.Cue.LINE_TYPE_FRACTION).build();
        var styled=LumaSubtitles.style(java.util.List.of(cue)).get(0);
        assertEquals(cue.line,styled.line,0f);
        assertTrue(styled.text instanceof android.text.Spanned);
        var candidates=new org.json.JSONArray("[{\"index\":0,\"name\":\"Series.S01E46.mkv\",\"size\":200},{\"index\":1,\"name\":\"Series.S01E47.mkv\",\"size\":100}]");
        var episode=new org.json.JSONObject("{\"season\":1,\"episode\":47}");
        assertEquals("1",app.core().call("media-file",candidates,new org.json.JSONObject("{\"fileIdx\":0}"),episode));
        assertEquals("null",app.core().call("media-file",candidates,new org.json.JSONObject(),episode.put("episode",48)));
        assertTrue(app.core().call("stream-metadata",new org.json.JSONArray("[{\"title\":\"Serie 1080p Latino\",\"size\":5000000}]")).contains("es-419"));
        String id="instrumentation-vault";
        try {
            app.vault.put(id,"temporary-fixture");
            assertEquals("temporary-fixture",app.vault.get(id));
        } finally {
            app.vault.put(id,"");
        }
    }

    @Test public void cachedCloudProfileStillRequiresPin() throws Exception {
        Context target=InstrumentationRegistry.getInstrumentation().getTargetContext();
        var app=Services.from(target);
        String id="instrumentation-pin-profile";
        var settings=target.getSharedPreferences("luma",Context.MODE_PRIVATE);
        String previous=settings.getString("profile",null);
        settings.edit().putString("profile",id).commit();
        app.store.put("mobile-roster",id,new org.json.JSONObject()
            .put("id",id).put("name","Perfil de prueba").put("loginName","prueba")
            .put("cloud",true).put("locked",false).put("needsPin",false));
        try{
            var api=new MobileApi(target);
            var state=(org.json.JSONObject)api.handle("GET",android.net.Uri.parse("https://localhost/api/state?profile="+id),null);
            assertTrue(state.getBoolean("needsPin"));
            assertEquals(0,state.getJSONArray("progress").length());
            assertThrows(IllegalArgumentException.class,()->api.profileNamespace(id));
            app.vault.put("remembered-pin:"+id,"2416");
            var reopened=new Together(target,app.net,new Vault(target),app.store);
            assertTrue(reopened.remembers(id));
            assertFalse(reopened.isUnlocked(id));
            reopened.forget(id);
            assertFalse(app.together.remembers(id));
        }finally{
            app.together.forget(id);
            settings.edit().putString("profile",previous).commit();
            app.store.put("mobile-roster",id,null);
        }
    }

    private static boolean hasPauseLabel(android.view.View content){
        var matches=new java.util.ArrayList<android.view.View>();
        content.findViewsWithText(matches,"Estás viendo",android.view.View.FIND_VIEWS_WITH_TEXT);
        return matches.stream().anyMatch(android.view.View::isShown);
    }

    @Test public void televisionPlaybackAcceptsRemotePauseAndPlay() throws Exception {
        var runner=InstrumentationRegistry.getInstrumentation();
        Context target=runner.getTargetContext();
        File media=File.createTempFile("luma-tv-validation-",".mp4",target.getCacheDir());
        try{
            copyAsset(runner.getContext(),"validation.mp4",media);
            var playback=new Intent(target,PlayerActivity.class).putExtra("fixturePath",media.getAbsolutePath())
                .putExtra("television",true).putExtra("profile","default")
                .putExtra("media",new org.json.JSONObject().put("id",888112).put("type","movie").put("title","Prueba TV").toString())
                .putExtra("sources","[]");
            var diagnostic=target.getSharedPreferences("luma",Context.MODE_PRIVATE);
            diagnostic.edit().remove("diagnostic").commit();
            try(var player=ActivityScenario.<PlayerActivity>launch(playback)){
                long deadline=SystemClock.elapsedRealtime()+15000;
                while(!diagnostic.contains("diagnostic")&&SystemClock.elapsedRealtime()<deadline)SystemClock.sleep(80);
                assertTrue("Media3 no mostró el primer fotograma en TV",diagnostic.contains("diagnostic"));
                player.onActivity(screen->assertEquals(0,visibleSubtitleLayer(screen).getPaddingBottom()));
                runner.sendKeyDownUpSync(android.view.KeyEvent.KEYCODE_DPAD_RIGHT);
                player.onActivity(screen->{
                    var content=screen.findViewById(android.R.id.content);
                    assertTrue("Derecha debe adelantar diez segundos",
                        findPlayer(content).getPlayer().getCurrentPosition()>=10_000);
                    assertFalse("El salto no debe abrir los controles completos",
                        findControl(content,"Posición de reproducción").isShown());
                    var matches=new java.util.ArrayList<android.view.View>();
                    content.findViewsWithText(matches,"+0:10",android.view.View.FIND_VIEWS_WITH_TEXT);
                    assertTrue("La barra breve debe mostrar el salto",matches.stream().anyMatch(view->
                        view.isShown()&&view.getParent() instanceof TvSeekOverlay));
                });
                runner.sendKeyDownUpSync(android.view.KeyEvent.KEYCODE_DPAD_LEFT);
                player.onActivity(screen->assertTrue("Izquierda debe volver al comienzo",
                    findPlayer(screen.findViewById(android.R.id.content)).getPlayer().getCurrentPosition()<2500));
                SystemClock.sleep(1900);
                player.onActivity(screen->assertEquals("La barra breve debe ocultarse sola",
                    0,visibleSubtitleLayer(screen).getPaddingBottom()));
                runner.sendKeyDownUpSync(android.view.KeyEvent.KEYCODE_DPAD_CENTER);
                player.onActivity(screen->{
                    assertFalse("OK debe pausar al comienzo, con los controles ocultos",
                        findPlayer(screen.findViewById(android.R.id.content)).getPlayer().getPlayWhenReady());
                    assertTrue("La barra debe dejar espacio debajo de los subtítulos",
                        visibleSubtitleLayer(screen).getPaddingBottom()>0);
                    var matches=new java.util.ArrayList<android.view.View>();
                    screen.findViewById(android.R.id.content).findViewsWithText(matches,"−",android.view.View.FIND_VIEWS_WITH_TEXT);
                    assertTrue("El extremo derecho debe mostrar el tiempo restante",
                        matches.stream().anyMatch(view->view instanceof android.widget.TextView label
                            && label.getText().toString().matches("−[0-9]+:[0-9]{2}")));
                });
                SystemClock.sleep(2800);
                player.onActivity(screen->assertTrue("La ficha de pausa debe mostrar el título de la película",
                    hasPauseLabel(screen.findViewById(android.R.id.content))));
                runner.sendKeyDownUpSync(android.view.KeyEvent.KEYCODE_MEDIA_PLAY);
                player.onActivity(screen->assertTrue(
                    findPlayer(screen.findViewById(android.R.id.content)).getPlayer().getPlayWhenReady()));
                player.onActivity(screen->assertFalse("La ficha se oculta al reanudar",
                    hasPauseLabel(screen.findViewById(android.R.id.content))));
                runner.sendKeyDownUpSync(android.view.KeyEvent.KEYCODE_DPAD_UP);
                player.onActivity(screen->{
                    var timeline=findControl(screen.findViewById(android.R.id.content),"Posición de reproducción");
                    assertTrue(timeline instanceof android.widget.ProgressBar && !(timeline instanceof android.widget.SeekBar));
                    assertFalse(timeline.isFocusable());
                    assertFalse(timeline.hasFocus());
                });
                runner.sendKeyDownUpSync(android.view.KeyEvent.KEYCODE_DPAD_RIGHT);
                player.onActivity(screen->assertTrue("Derecha debe enfocar el acceso directo a Audio",
                    screen.getCurrentFocus() instanceof android.widget.ImageButton icon
                        && "Audio".contentEquals(icon.getContentDescription())));
            }
        }finally{
            media.delete();
        }
    }

    @Test public void televisionSeriesSeparatesHeadingAndEpisodeWithoutClippingActions() throws Exception {
        var runner=InstrumentationRegistry.getInstrumentation();
        Context target=runner.getTargetContext();
        File video=File.createTempFile("luma-tv-layout-",".mp4",target.getCacheDir());
        try{
            copyAsset(runner.getContext(),"validation.mp4",video);
            var episode=new org.json.JSONObject().put("season_number",1).put("episode_number",3)
                .put("name","La tercera noche");
            var media=new org.json.JSONObject().put("id",888113).put("type","tv").put("title","Serie de prueba")
                .put("playbackEpisode",episode);
            var playback=new Intent(target,PlayerActivity.class).putExtra("fixturePath",video.getAbsolutePath())
                .putExtra("television",true).putExtra("profile","native-playback-fixture")
                .putExtra("season",1).putExtra("episode",3).putExtra("partyStartsPaused",true)
                .putExtra("media",media.toString()).putExtra("sources","[]");
            try(var scenario=ActivityScenario.<PlayerActivity>launch(playback)){
                scenario.onActivity(screen->screen.setRequestedOrientation(
                    android.content.pm.ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE));
                var ready=new java.util.concurrent.atomic.AtomicBoolean();
                long deadline=SystemClock.elapsedRealtime()+6000;
                do{
                    scenario.onActivity(screen->{
                        var content=screen.findViewById(android.R.id.content);
                        ready.set(content.getWidth()>content.getHeight()&&
                            findTextLabel(content,"La tercera noche")!=null);
                    });
                    if(!ready.get())SystemClock.sleep(80);
                }while(!ready.get()&&SystemClock.elapsedRealtime()<deadline);
                assertTrue("Los controles deben quedar accesibles en horizontal",ready.get());
                scenario.onActivity(screen->{
                    var content=screen.findViewById(android.R.id.content);
                    var title=findTextLabel(content,"Serie de prueba");
                    var position=findTextLabel(content,"Temporada 1 · Episodio 3");
                    var caption=findTextLabel(content,"La tercera noche");
                    var timeline=findControl(content,"Posición de reproducción");
                    assertNotNull(title);
                    assertNotNull(position);
                    assertNotNull(timeline);
                    var titleRect=new android.graphics.Rect();
                    var positionRect=new android.graphics.Rect();
                    var timelineRect=new android.graphics.Rect();
                    var captionRect=new android.graphics.Rect();
                    assertTrue(title.getGlobalVisibleRect(titleRect));
                    assertTrue(position.getGlobalVisibleRect(positionRect));
                    assertTrue(timeline.getGlobalVisibleRect(timelineRect));
                    assertTrue(caption.getGlobalVisibleRect(captionRect));
                    assertEquals(titleRect.left,positionRect.left);
                    assertTrue(positionRect.bottom<timelineRect.top);
                    assertTrue(captionRect.top>=timelineRect.bottom);
                    for(String name:java.util.List.of("Reproducir","Episodios","Audio","Subtítulos","Opciones")){
                        var button=findControl(content,name);
                        assertNotNull(name,button);
                        var bounds=new android.graphics.Rect();
                        assertTrue(name,button.getGlobalVisibleRect(bounds));
                        assertTrue(name+" recortado",bounds.width()>=button.getWidth()-2&&bounds.height()>=button.getHeight()-2);
                    }
                    assertTrue(PlayerAppearance.path(screen,"subtitles").contains("M4 5"));
                });
            }
        }finally{
            Services.from(target).store.put("progress:native-playback-fixture","tv:888113:1:3",null);
            video.delete();
        }
    }

    private android.widget.TextView findTextLabel(android.view.View root,String text){
        var matches=new java.util.ArrayList<android.view.View>();
        root.findViewsWithText(matches,text,android.view.View.FIND_VIEWS_WITH_TEXT);
        return matches.stream().filter(view->view instanceof android.widget.TextView label&&
            text.contentEquals(label.getText())&&label.isShown()).map(view->(android.widget.TextView)view).findFirst().orElse(null);
    }

    @Test public void televisionOpensEpisodesAndAdvancesAfterPlaybackEnds() throws Exception {
        var runner=InstrumentationRegistry.getInstrumentation();
        Context target=runner.getTargetContext();
        File video=File.createTempFile("luma-tv-next-",".mp4",target.getCacheDir());
        String imdb="tt987654321";
        String profile="native-next-fixture";
        try{
            copyAsset(runner.getContext(),"validation.mp4",video);
            var media=new org.json.JSONObject().put("id",888114).put("imdb",imdb).put("type","tv").put("title","Serie de prueba");
            var clips=new org.json.JSONArray("[{\"season\":2,\"episode\":1,\"name\":\"Segunda temporada\"},{\"season\":1,\"episode\":3,\"name\":\"Tercera noche\"}]");
            var meta=new org.json.JSONObject().put("id",imdb).put("name","Serie de prueba").put("videos",clips);
            Services.from(target).store.cache("meta/series/"+imdb,new org.json.JSONObject().put("meta",meta).toString(),60000);
            var intent=new Intent(target,PlayerActivity.class).putExtra("fixturePath",video.getAbsolutePath())
                .putExtra("television",true).putExtra("profile",profile).putExtra("season",1).putExtra("episode",3)
                .putExtra("partyStartsPaused",true).putExtra("media",media.toString()).putExtra("sources","[]");
            try(var scenario=ActivityScenario.<PlayerActivity>launchActivityForResult(intent)){
                scenario.onActivity(screen->{
                    var button=findControl(screen.findViewById(android.R.id.content),"Episodios");
                    assertNotNull(button);
                    assertTrue(button.performClick());
                });
                var menuField=PlayerActivity.class.getDeclaredField("activeMenu");
                menuField.setAccessible(true);
                var menuReady=new java.util.concurrent.atomic.AtomicBoolean();
                long deadline=SystemClock.elapsedRealtime()+7000;
                do{
                    scenario.onActivity(screen->{
                        try{
                            var dialog=(android.app.Dialog)menuField.get(screen);
                            menuReady.set(dialog!=null&&findTextLabel(dialog.getWindow().getDecorView(),"3. Tercera noche")!=null);
                        }catch(IllegalAccessException error){throw new AssertionError(error);}
                    });
                    if(!menuReady.get())SystemClock.sleep(75);
                }while(!menuReady.get()&&SystemClock.elapsedRealtime()<deadline);
                assertTrue("El selector debe mostrar el episodio actual",menuReady.get());
                scenario.onActivity(screen->{
                    try{((android.app.Dialog)menuField.get(screen)).dismiss();}
                    catch(IllegalAccessException error){throw new AssertionError(error);}
                    var player=findPlayer(screen.findViewById(android.R.id.content)).getPlayer();
                    assertTrue(player.getDuration()>0);
                    player.seekTo(Math.max(0,player.getDuration()-200));
                    player.play();
                });
                deadline=SystemClock.elapsedRealtime()+15000;
                while(scenario.getState()!=androidx.lifecycle.Lifecycle.State.DESTROYED&&SystemClock.elapsedRealtime()<deadline)
                    SystemClock.sleep(100);
                assertEquals(androidx.lifecycle.Lifecycle.State.DESTROYED,scenario.getState());
                var next=scenario.getResult().getResultData();
                assertNotNull(next);
                assertEquals(2,next.getIntExtra("nextSeason",-1));
                assertEquals(1,next.getIntExtra("nextEpisode",-1));
            }
        }finally{
            Services.from(target).store.put("progress:"+profile,"tv:888114:1:3",null);
            video.delete();
        }
    }

    @Test public void televisionKeepsDecodedAudioAfterPausingAndSeeking() throws Exception {
        var runner=InstrumentationRegistry.getInstrumentation();
        Context target=runner.getTargetContext();
        File video=File.createTempFile("luma-tv-pcm-",".mkv",target.getCacheDir());
        String profile="tv-audio-fixture";
        try{
            copyAsset(runner.getContext(),"validation-compat.mkv",video);
            var intent=new Intent(target,PlayerActivity.class).putExtra("fixturePath",video.getAbsolutePath())
                .putExtra("television",true).putExtra("softwareFixture",true).putExtra("profile",profile)
                .putExtra("media","{\"id\":888115,\"type\":\"movie\",\"title\":\"Prueba TV PCM\"}").putExtra("sources","[]");
            var outputField=PlayerActivity.class.getDeclaredField("tvAudioOutput");
            outputField.setAccessible(true);
            try(var scenario=ActivityScenario.<PlayerActivity>launch(intent)){
                awaitTelevisionAudio(scenario,outputField,500);
                scenario.onActivity(screen->{
                    var player=findPlayer(screen.findViewById(android.R.id.content)).getPlayer();
                    player.pause();
                    assertFalse(player.getPlayWhenReady());
                    player.seekTo(2500);
                    player.play();
                });
                awaitTelevisionAudio(scenario,outputField,3000);
            }
        }finally{
            Services.from(target).store.put("progress:"+profile,"movie:888115",null);
            video.delete();
        }
    }

    private void awaitTelevisionAudio(ActivityScenario<PlayerActivity> scenario,java.lang.reflect.Field outputField,long position){
        var ready=new java.util.concurrent.atomic.AtomicBoolean();
        long deadline=SystemClock.elapsedRealtime()+12000;
        do{
            scenario.onActivity(screen->{
                try{
                    var player=(androidx.media3.exoplayer.ExoPlayer)findPlayer(screen.findViewById(android.R.id.content)).getPlayer();
                    var output=((TvAudioOutput)outputField.get(screen)).outputFormat();
                    if(output==null||player.getCurrentPosition()<position||!player.isPlaying())return;
                    assertEquals(androidx.media3.common.MimeTypes.AUDIO_DTS,player.getAudioFormat().sampleMimeType);
                    assertEquals(androidx.media3.common.MimeTypes.AUDIO_RAW,output.sampleMimeType);
                    assertEquals(2,output.channelCount);
                    ready.set(true);
                }catch(IllegalAccessException error){throw new AssertionError(error);}
            });
            if(!ready.get())SystemClock.sleep(75);
        }while(!ready.get()&&SystemClock.elapsedRealtime()<deadline);
        assertTrue("La pista DTS debe seguir reproduciéndose como PCM",ready.get());
    }

    private android.view.View visibleSubtitleLayer(PlayerActivity screen){
        var original=findPlayer(screen.findViewById(android.R.id.content)).getSubtitleView();
        var parent=(android.view.ViewGroup)original.getParent();
        return parent.getChildAt(parent.indexOfChild(original)+1);
    }

    @Test public void identityAndNativePlayback() throws Exception {
        var runner=InstrumentationRegistry.getInstrumentation();
        Context target=runner.getTargetContext();
        try(var activity=ActivityScenario.launch(MainActivity.class)){
            activity.onActivity(screen->assertTrue(screen.findViewById(android.R.id.content).isShown()));
        }
        String key="diagnostic";
        String profile="native-playback-fixture";
        String progressBucket="progress:"+profile;
        String progressKey="movie:888111";
        var store=Services.from(target).store;
        store.put(progressBucket,progressKey,null);
        var settings=target.getSharedPreferences("luma",Context.MODE_PRIVATE);
        settings.edit().remove(key).commit();
        File media=File.createTempFile("luma-validation-",".mp4",target.getCacheDir());
        File compatible=File.createTempFile("luma-validation-av-",".mkv",target.getCacheDir());
        try{
            copyAsset(runner.getContext(),"validation.mp4",media);
            copyAsset(runner.getContext(),"validation-compat.mkv",compatible);
            var alternative=new org.json.JSONObject().put("url",android.net.Uri.fromFile(compatible).toString())
                .put("name","H.264 High 10 y DTS").put("kind","file");
            Intent videoOnly=new Intent(target,PlayerActivity.class).putExtra("fixturePath",media.getAbsolutePath())
                .putExtra("media","{\"id\":888111,\"type\":\"movie\",\"title\":\"Prueba Media3\"}")
                .putExtra("profile",profile).putExtra("sources",new org.json.JSONArray().put(alternative).toString()).putExtra("position",1500L);
            try(var player=ActivityScenario.<PlayerActivity>launch(videoOnly)){
                long deadline=SystemClock.elapsedRealtime()+12000;
                while(!settings.contains(key)&&SystemClock.elapsedRealtime()<deadline)SystemClock.sleep(80);
                assertTrue("Video-only source never rendered",settings.contains(key));
                player.onActivity(screen->{
                    var nativePlayer=findPlayer(screen.findViewById(android.R.id.content)).getPlayer();
                    assertEquals(android.net.Uri.fromFile(media),nativePlayer.getCurrentMediaItem().localConfiguration.uri);
                });
            }
            settings.edit().remove(key).commit();
            assertTrue(io.github.anilbeesetti.nextlib.media3ext.ffdecoder.FfmpegLibrary.supportsFormat("video/avc"));
            assertTrue(io.github.anilbeesetti.nextlib.media3ext.ffdecoder.FfmpegLibrary.supportsFormat("audio/vnd.dts"));
            Intent playback=new Intent(videoOnly).putExtra("fixturePath",compatible.getAbsolutePath())
                .putExtra("softwareFixture",true).putExtra("sources","[]");
            try(var player=ActivityScenario.<PlayerActivity>launch(playback)){
                long deadline=SystemClock.elapsedRealtime()+16000;
                var recovered=new java.util.concurrent.atomic.AtomicBoolean();
                do {
                    player.onActivity(screen->{
                        var view=findPlayer(screen.findViewById(android.R.id.content));
                        var nativePlayer=(androidx.media3.exoplayer.ExoPlayer)view.getPlayer();
                        recovered.set(nativePlayer.getAudioFormat()!=null&&nativePlayer.getVideoFormat()!=null);
                    });
                    if(!recovered.get())SystemClock.sleep(80);
                }while(!recovered.get()&&SystemClock.elapsedRealtime()<deadline);
                assertTrue("Software decoder did not select both High 10 and DTS",recovered.get());
                while(!settings.contains(key)&&SystemClock.elapsedRealtime()<deadline)SystemClock.sleep(80);
                assertTrue("Media3 did not render a frame",settings.contains(key));
                System.out.println(settings.getString(key,""));
                player.onActivity(screen->{
                    android.view.View content=screen.findViewById(android.R.id.content);
                    var play=findControl(content,"Pausar");
                    assertNotNull("Luma transport is missing",play);
                    play.performClick();
                    assertNotNull(findControl(content,"Reproducir"));
                    assertNotNull(findControl(content,"Posición de reproducción"));
                    assertNotNull(findControl(content,"Audio"));
                    assertNotNull(findControl(content,"Subtítulos"));
                    var mediaView=findPlayer(content);
                    assertNotNull(mediaView);
                    assertFalse("Media3 stock controls are still enabled",mediaView.getUseController());
                    assertNotNull(findControl(content,"Pantalla y calidad"));
                    var options=findControl(content,"Velocidad");
                    assertNotNull(options);
                    options.performClick();
                });
                var optionsField=PlayerActivity.class.getDeclaredField("activeMenu");
                optionsField.setAccessible(true);
                player.onActivity(screen->{
                    try{
                        var menu=(android.app.Dialog)optionsField.get(screen);
                        assertTrue("Options panel did not open",menu!=null&&menu.isShowing());
                        android.view.View panel=menu.findViewById(android.R.id.content);
                        assertTrue(hasLabel(panel,"Velocidad"));
                        assertTrue(hasLabel(panel,"Normal"));
                        assertFalse(hasLabel(panel,"Conexión y fuentes"));
                        menu.dismiss();
                    }catch(IllegalAccessException error){throw new AssertionError(error);}
                });
                player.onActivity(screen->screen.setRequestedOrientation(
                    android.content.pm.ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE));
                long landscapeDeadline=SystemClock.elapsedRealtime()+5000;
                var landscape=new java.util.concurrent.atomic.AtomicBoolean();
                do {
                    player.onActivity(screen->landscape.set(screen.getResources().getConfiguration().orientation
                        ==android.content.res.Configuration.ORIENTATION_LANDSCAPE));
                    if(!landscape.get())SystemClock.sleep(80);
                }while(!landscape.get()&&SystemClock.elapsedRealtime()<landscapeDeadline);
                assertTrue("Player did not adapt to landscape",landscape.get());
                player.onActivity(screen->{
                    android.view.View content=screen.findViewById(android.R.id.content);
                    var track=findControl(content,"Posición de reproducción");
                    assertTrue(track.isShown()&&track.getWidth()>0);
                });
                if(target.getPackageManager().hasSystemFeature("android.software.picture_in_picture")){
                    player.onActivity(screen->assertTrue(screen.enterPictureInPictureMode(
                        new android.app.PictureInPictureParams.Builder().setAspectRatio(new android.util.Rational(16,9)).build())));
                    SystemClock.sleep(1000);
                    player.onActivity(screen->assertTrue(screen.isInPictureInPictureMode()));
                    System.out.println("PiP nativo confirmado");
                }
            }
            long deadline=SystemClock.elapsedRealtime()+3000;
            while(store.get(progressBucket,progressKey)==null&&SystemClock.elapsedRealtime()<deadline)SystemClock.sleep(80);
            var record=store.get(progressBucket,progressKey);
            assertNotNull("progress was not saved",record);
            assertTrue(record.getDouble("seconds")>=1.4);
        }finally{store.put(progressBucket,progressKey,null);media.delete();compatible.delete();}
    }

    private void copyAsset(Context context,String name,File file) throws Exception {
        try(var input=context.getAssets().open(name);var output=new FileOutputStream(file)){
            byte[] buffer=new byte[8192];
            for(int size;(size=input.read(buffer))!=-1;)output.write(buffer,0,size);
        }
    }

    private boolean hasLabel(android.view.View view,String text){
        if(view instanceof android.widget.TextView label&&label.getText().toString().startsWith(text))return true;
        if(view instanceof android.view.ViewGroup group)
            for(int i=0;i<group.getChildCount();i++)if(hasLabel(group.getChildAt(i),text))return true;
        return false;
    }

    private android.view.View findControl(android.view.View view,String description){
        if(description.contentEquals(view.getContentDescription()==null?"":view.getContentDescription()))return view;
        if(view instanceof android.view.ViewGroup group){
            for(int i=0;i<group.getChildCount();i++){
                var result=findControl(group.getChildAt(i),description);
                if(result!=null)return result;
            }
        }
        return null;
    }

    private androidx.media3.ui.PlayerView findPlayer(android.view.View view){
        if(view instanceof androidx.media3.ui.PlayerView player)return player;
        if(view instanceof android.view.ViewGroup group){
            for(int i=0;i<group.getChildCount();i++){
                var result=findPlayer(group.getChildAt(i));
                if(result!=null)return result;
            }
        }
        return null;
    }
}
