package local.multiverso.luma.android;

import android.app.AlertDialog;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.provider.Settings;
import android.util.Base64;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;
import android.widget.Toast;
import androidx.core.content.FileProvider;
import java.io.File;
import java.util.concurrent.TimeUnit;
import okhttp3.Call;
import okhttp3.Request;
import org.json.JSONObject;

/** Foreground release checks, private downloads, and handoff to the system installer. */
final class LumaUpdates {
    private static final long CHECK_INTERVAL_MS = 6L * 60 * 60 * 1000;
    private static final long RETRY_MS = 15L * 60 * 1000;
    private final CapacitorActivity activity;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private final Runnable check = this::check;
    private long nextCheckAt;
    private long offeredVersion;
    private boolean foreground;
    private boolean checking;
    private boolean manualCheck;
    private boolean returningFromSettings;
    private boolean forceFullDownload;
    private long retriedVersion;
    private Call downloadCall;
    private Call deltaCall;
    private Release pending;
    private Prepared installOnResume;
    private AlertDialog dialog;

    LumaUpdates(CapacitorActivity activity) {
        this.activity = activity;
    }

    void resume() {
        if (BuildConfig.UPDATE_FEED_URL.isEmpty()) return;
        foreground = true;
        if(returningFromSettings||installOnResume!=null){
            returningFromSettings=false;
            if(installOnResume!=null)install(installOnResume);
        }else{
            Release saved=activity.getPackageManager().canRequestPackageInstalls()?readHandoff():null;
            if(saved!=null&&downloadCall==null){
                pending=saved;
                offeredVersion=saved.code;
                download(saved);
            }else offer();
        }
        schedule(Math.max(3000, nextCheckAt - SystemClock.elapsedRealtime()));
    }

    void pause() {
        foreground = false;
        handler.removeCallbacks(check);
    }

    void close() {
        pause();
        if(downloadCall!=null)downloadCall.cancel();
        if(deltaCall!=null)deltaCall.cancel();
        dismiss();
    }

    void requestCheck(){
        if(BuildConfig.UPDATE_FEED_URL.isEmpty()){
            notify("Esta instalación no tiene un canal de actualizaciones.");
            return;
        }
        if(downloadCall!=null||dialog!=null)return;
        manualCheck=true;
        retriedVersion=0;
        pending=null;
        handler.removeCallbacks(check);
        check();
    }

    private void schedule(long delay) {
        handler.removeCallbacks(check);
        if (foreground) handler.postDelayed(check, delay);
    }

    private void check() {
        if (checking || !foreground || downloadCall!=null || returningFromSettings) return;
        checking = true;
        Services services = Services.from(activity);
        services.artwork.execute(() -> {
            Release release = null;
            boolean succeeded = false;
            try {
                UpdateApk.clean(activity.getApplicationContext(),BuildConfig.VERSION_CODE);
                String body = services.net.getFresh(BuildConfig.UPDATE_FEED_URL + "/luma-android.json", 7000);
                release = parse(body, BuildConfig.VERSION_CODE, "arm".equals(OtaDelta.variant(new File(activity.getApplicationInfo().sourceDir))));
                succeeded = true;
            } catch (Exception ignored) {
                // A missing feed or an offline device should not interrupt Luma.
            }
            Release latest = release;
            long delay = succeeded ? CHECK_INTERVAL_MS : RETRY_MS;
            handler.post(() -> {
                checking = false;
                nextCheckAt = SystemClock.elapsedRealtime() + delay;
                if (activity.isDestroyed()) return;
                if(latest!=null||delay==CHECK_INTERVAL_MS)pending=latest;
                if(manualCheck){
                    manualCheck=false;
                    if(latest!=null)offeredVersion=0;
                    else if(foreground)notify(delay==CHECK_INTERVAL_MS?"Ya tienes la última versión.":"No se pudieron buscar actualizaciones.");
                }
                offer();
                schedule(delay);
            });
        });
    }

    static Release parse(String body, long installedVersion) throws Exception {return parse(body,installedVersion,false);}

    static Release parse(String body, long installedVersion,boolean arm) throws Exception {
        JSONObject json = new JSONObject(body);
        long code = json.getLong("versionCode");
        String name = json.getString("versionName");
        if (code <= installedVersion || code > 2100000000
                || !name.matches("[0-9][a-zA-Z0-9.+-]{0,63}")) return null;
        JSONObject variant=arm?json.optJSONObject("fire"):null;
        boolean fire=variant!=null;
        JSONObject asset=fire?variant:json;
        long size=asset.optLong("size",0);
        String hash=asset.optString("sha256","");
        if((asset.has("size")&&(size<=0||size>UpdateApk.MAX_BYTES))||
            (asset.has("sha256")&&!hash.matches("[0-9a-fA-F]{64}")))return null;
        byte[] digest=null;
        if(!hash.isEmpty()){
            digest=new byte[32];
            for(int i=0;i<digest.length;i++)digest[i]=(byte)Integer.parseInt(hash.substring(i*2,i*2+2),16);
        }
        return new Release(code,name,size,digest,fire);
    }

    private void offer() {
        if(!foreground||pending==null||pending.code==offeredVersion||dialog!=null||downloadCall!=null||activity.isFinishing())return;
        Release release = pending;
        offeredVersion = release.code;
        show(prompt()
            .setTitle("Actualización de Luma")
            .setMessage("Luma "+release.name+" está disponible. Confirma la instalación en tu dispositivo cuando termine la descarga."
                +(release.size>0?" ("+Math.round(release.size/(1024.0*1024.0))+" MB)":""))
            .setNegativeButton("Más tarde", null)
            .setPositiveButton("Actualizar ahora", (prompt, which) -> download(release)));
    }

    static String assetUrl(String feed,Release release){
        var base=Net.https(feed);
        boolean githubLatest=base.host().equals("github.com")&&base.port()==443&&
            base.encodedPath().matches("/[a-zA-Z0-9_.-]+/[a-zA-Z0-9_.-]+/releases/latest/download");
        String filename=release.fire?"Luma-Fire-TV.apk":"Luma-Android.apk";
        if(!githubLatest)return feed+"/"+filename;
        return base.newBuilder().encodedPath(base.encodedPath().replace("/latest/download","/download"))
            .addPathSegment("v"+release.name).addPathSegment(filename).build().toString();
    }

    private void download(Release release){
        if(downloadCall!=null)return;
        var services=Services.from(activity);
        var client=services.net.client.newBuilder().cache(null).followRedirects(true)
            .readTimeout(25,TimeUnit.SECONDS).callTimeout(15,TimeUnit.MINUTES).build();
        Call call=client.newCall(new Request.Builder().url(Net.https(assetUrl(BuildConfig.UPDATE_FEED_URL,release)))
            .header("Accept-Encoding","identity").build());
        downloadCall=call;
        Call candidate=null;
        if(!forceFullDownload&&release.sha256()!=null&&release.size()>0){
            try{
                String variant=OtaDelta.variant(new File(activity.getApplicationInfo().sourceDir));
                String url=assetUrl(BuildConfig.UPDATE_FEED_URL,release).replace(release.fire?"Luma-Fire-TV.apk":"Luma-Android.apk","luma-android-from-"+BuildConfig.VERSION_CODE+"-"+variant+".delta");
                candidate=client.newCall(new Request.Builder().url(Net.https(url)).header("Accept-Encoding","identity").build());
            }catch(Exception ignored){}
        }
        final Call patch=candidate;deltaCall=patch;
        dismiss();
        var body=new LinearLayout(activity);
        body.setOrientation(LinearLayout.VERTICAL);
        int padding=PlayerControls.dp(activity,24);
        body.setPadding(padding,PlayerControls.dp(activity,15),padding,0);
        var status=new TextView(activity);
        status.setText("Preparando la descarga…");
        status.setTextSize(16);
        body.addView(status);
        var progress=new ProgressBar(activity,null,android.R.attr.progressBarStyleHorizontal);
        progress.setIndeterminate(true);
        body.addView(progress,new LinearLayout.LayoutParams(-1,PlayerControls.dp(activity,26)));
        show(prompt().setTitle("Descargando Luma "+release.name).setView(body).setCancelable(false)
            .setNegativeButton("Cancelar",(popup,which)->{call.cancel();if(patch!=null)patch.cancel();}));
        var context=activity.getApplicationContext();
        services.io.execute(()->{
            File apk=null;
            String failure=null;
            boolean releaseMismatch=false,signatureMismatch=false;
            try{
                apk=UpdateApk.prepare(context,call,patch,release,percent->handler.post(()->{
                    if(downloadCall!=call||call.isCanceled())return;
                    progress.setIndeterminate(percent<0);
                    if(percent>=0)progress.setProgress(percent);
                    status.setText(percent<0?"Descargando…":percent+" %");
                }));
            }catch(Exception error){
                releaseMismatch=error instanceof UpdateApk.ReleaseMismatch;
                signatureMismatch=error instanceof UpdateApk.SignatureMismatch;
                failure=error instanceof java.net.SocketTimeoutException?"La conexión tardó demasiado.":error.getMessage();
            }
            File ready=apk;
            String reason=failure;
            boolean retryManifest=releaseMismatch,wrongCertificate=signatureMismatch;
            handler.post(()->{
                downloadCall=null;deltaCall=null;
                if(activity.isDestroyed()||activity.isFinishing())return;
                dismiss();
                if(call.isCanceled()){offeredVersion=0;schedule(3000);return;}
                if(ready==null){
                    clearHandoff();
                    if(retryManifest&&foreground&&retriedVersion!=release.code){
                        retriedVersion=release.code;forceFullDownload=true;pending=null;offeredVersion=0;
                        notify("Comprobando otra vez la versión publicada…");check();return;
                    }
                    if(wrongCertificate){
                        if(foreground)show(prompt().setTitle("Firma de instalación diferente").setMessage(reason).setPositiveButton("Entendido",null));
                        return;
                    }
                    if(foreground)show(prompt().setTitle("No se pudo descargar la actualización")
                        .setMessage(reason==null?"Inténtalo de nuevo.":reason)
                        .setNegativeButton("Más tarde",null)
                        .setPositiveButton("Reintentar",(popup,which)->{dismiss();requestCheck();}));
                    else offeredVersion=0;
                    return;
                }
                forceFullDownload=false;retriedVersion=0;
                installOnResume=new Prepared(release,ready);
                if(foreground)install(installOnResume);
            });
        });
    }

    private void install(Prepared prepared){
        if(!prepared.apk.isFile()){
            installOnResume=null;
            download(prepared.release);
            return;
        }
        if(!activity.getPackageManager().canRequestPackageInstalls()){
            show(prompt().setTitle("Permitir que Luma instale la actualización")
                .setMessage("En los ajustes de instalación, activa el permiso para Luma. Al regresar se abrirá el instalador.")
                .setOnCancelListener(popup->clearHandoff())
                .setNegativeButton("Más tarde",(popup,which)->clearHandoff())
                .setPositiveButton("Abrir ajustes",(popup,which)->allowInstall(prepared)));
            return;
        }
        openInstaller(prepared.apk);
    }

    private void allowInstall(Prepared prepared){
        Release release=prepared.release;
        // Changing this permission can restart the app while settings is open.
        // Persist the trusted release and revalidate the cached APK after returning.
        handoff().edit().putLong("code",release.code).putString("name",release.name).putLong("size",release.size).putBoolean("fire",release.fire)
            .putString("sha256",release.sha256==null?"":Base64.encodeToString(release.sha256,Base64.NO_WRAP)).commit();
        Intent settings=new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,Uri.fromParts("package",activity.getPackageName(),null));
        try {
            returningFromSettings=true;
            activity.startActivity(settings);
        }catch(ActivityNotFoundException|SecurityException unavailable){
            returningFromSettings=false;
            openInstaller(prepared.apk);
        }
    }

    private void openInstaller(File apk){
        if(activity.getPackageManager().canRequestPackageInstalls())clearHandoff();
        else installOnResume=null;
        Uri file=FileProvider.getUriForFile(activity,activity.getPackageName()+".updates",apk);
        var install=new Intent(Intent.ACTION_INSTALL_PACKAGE,file)
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        try{
            activity.startActivity(install);
        }catch(ActivityNotFoundException|SecurityException unavailable){
            var view=new Intent(Intent.ACTION_VIEW).setDataAndType(file,"application/vnd.android.package-archive")
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            try{activity.startActivity(view);}
            catch(ActivityNotFoundException|SecurityException missing){
                notify("No se pudo abrir el instalador. Revisa el permiso de Luma en Instalar apps desconocidas.");
            }
        }
    }

    private SharedPreferences handoff(){
        return activity.getSharedPreferences("luma-update-install",android.content.Context.MODE_PRIVATE);
    }

    private Release readHandoff(){
        SharedPreferences saved=handoff();
        long code=saved.getLong("code",0);
        if(code==0)return null;
        if(code<=BuildConfig.VERSION_CODE){clearHandoff();return null;}
        String hash=saved.getString("sha256","");
        try{
            return new Release(code,saved.getString("name",""),saved.getLong("size",0),
                hash.isEmpty()?null:Base64.decode(hash,Base64.DEFAULT),saved.getBoolean("fire",false));
        }catch(IllegalArgumentException invalid){
            clearHandoff();
            return null;
        }
    }

    private void clearHandoff(){
        installOnResume=null;
        handoff().edit().clear().apply();
    }

    private AlertDialog.Builder prompt(){
        return new AlertDialog.Builder(activity,android.R.style.Theme_Material_Dialog_Alert);
    }

    private void show(AlertDialog.Builder builder){
        dismiss();
        AlertDialog shown=builder.create();
        dialog=shown;
        shown.setOnDismissListener(ignored->{if(dialog==shown)dialog=null;});
        shown.show();
        if(shown.getButton(AlertDialog.BUTTON_POSITIVE)!=null)shown.getButton(AlertDialog.BUTTON_POSITIVE).requestFocus();
    }

    private void dismiss(){
        if(dialog==null)return;
        AlertDialog shown=dialog;
        dialog=null;
        shown.dismiss();
    }

    private void notify(String message){
        Toast.makeText(activity,message,Toast.LENGTH_LONG).show();
    }

    record Release(long code,String name,long size,byte[] sha256,boolean fire) {}
    private record Prepared(Release release,File apk) {}
}
