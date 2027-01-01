package local.multiverso.luma.android;

import android.content.Context;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.os.Build;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InterruptedIOException;
import java.security.DigestInputStream;
import java.security.MessageDigest;
import java.util.Arrays;
import java.util.HashSet;
import java.util.function.IntConsumer;
import okhttp3.Call;

final class UpdateApk {
    static final long MAX_BYTES=256L*1024*1024;

    private UpdateApk() {}

    static final class SignatureMismatch extends IOException {
        SignatureMismatch(){super("La instalación actual utiliza una firma antigua o distinta. Si tu perfil está sincronizado, descarga la edición oficial y vuelve a iniciar sesión después de desinstalar la instalación antigua.");}
    }
    static final class ReleaseMismatch extends IOException {
        ReleaseMismatch(String message){super(message);}
    }

    static void clean(Context context,long installedVersion){
        File directory=new File(context.getCacheDir(),"updates");
        File[] files=directory.listFiles();
        if(files==null)return;
        long stale=System.currentTimeMillis()-60L*60*1000;
        for(File file:files){
            String name=file.getName();
            if(name.matches("Luma-[0-9]{1,10}\\.apk")&&
                Long.parseLong(name.substring(5,name.length()-4))<=installedVersion)file.delete();
            else if(name.endsWith(".part.apk")&&file.lastModified()<stale)file.delete();
        }
    }

    static File prepare(Context context,Call call,Call delta,LumaUpdates.Release release,IntConsumer progress) throws Exception {
        File directory=new File(context.getCacheDir(),"updates");
        if(!directory.isDirectory()&&!directory.mkdirs())throw new IOException("No hay espacio para guardar la actualización.");
        File apk=new File(directory,"Luma-"+release.code()+".apk");
        if(apk.isFile()){
            try{
                verify(context,apk,release,release.sha256()==null?null:hash(apk));
                return apk;
            }catch(Exception invalid){apk.delete();}
        }
        File[] previous=directory.listFiles((parent,name)->name.matches("Luma-[0-9]+\\.apk"));
        if(previous!=null)for(File old:previous)if(!old.equals(apk))old.delete();
        File partial=File.createTempFile("luma-",".part.apk",directory);
        try{
            byte[] digest=null;
            if(delta!=null&&release.sha256()!=null&&release.size()>0){
                try{
                    digest=OtaDelta.reconstruct(new File(context.getApplicationInfo().sourceDir),partial,delta,call,release.size(),progress);
                    verify(context,partial,release,digest);
                }catch(Exception invalid){
                    if(call.isCanceled())throw new InterruptedIOException();
                    digest=null;
                }
            }
            if(digest==null)digest=transfer(call,partial,release.size(),progress);
            if(call.isCanceled())throw new InterruptedIOException();
            verify(context,partial,release,digest);
            if(call.isCanceled())throw new InterruptedIOException();
            if(!partial.renameTo(apk))throw new IOException("No se pudo guardar el APK.");
            return apk;
        }finally{
            partial.delete();
        }
    }

    private static byte[] transfer(Call call,File target,long promised,IntConsumer progress) throws Exception {
        MessageDigest digest=MessageDigest.getInstance("SHA-256");
        try(var response=call.execute()){
            var body=response.body();
            if(!response.isSuccessful()||body==null)throw new IOException("El servidor respondió "+response.code()+".");
            long length=body.contentLength();
            long expected=promised>0?promised:length;
            if(expected==0||expected>MAX_BYTES||length>MAX_BYTES||(promised>0&&length>=0&&length!=promised))
                throw new ReleaseMismatch("El servidor entregó un archivo distinto del anunciado. Se buscará de nuevo la actualización.");
            try(var input=body.byteStream();var output=new FileOutputStream(target)){
                byte[] buffer=new byte[64*1024];
                long received=0;
                int count,last=-2;
                while((count=input.read(buffer))!=-1){
                    received+=count;
                    if(received>MAX_BYTES||(expected>0&&received>expected))throw new IOException("El APK supera el tamaño anunciado.");
                    output.write(buffer,0,count);
                    digest.update(buffer,0,count);
                    int percent=expected>0?(int)Math.min(99,100*received/expected):-1;
                    if(percent!=last){progress.accept(percent);last=percent;}
                }
                if(received==0||(expected>0&&received!=expected))throw new IOException("La descarga quedó incompleta.");
            }
        }
        return digest.digest();
    }

    static byte[] hash(File apk) throws Exception {
        var digest=MessageDigest.getInstance("SHA-256");
        try(var input=new DigestInputStream(new FileInputStream(apk),digest)){
            byte[] buffer=new byte[64*1024];
            while(input.read(buffer)!=-1){}
        }
        return digest.digest();
    }

    @SuppressWarnings("deprecation")
    private static void verify(Context context,File apk,LumaUpdates.Release release,byte[] digest) throws Exception {
        if(apk.length()<=0||apk.length()>MAX_BYTES||(release.size()>0&&apk.length()!=release.size()))
            throw new IOException("El tamaño del APK no es válido.");
        if(release.sha256()!=null&&!MessageDigest.isEqual(release.sha256(),digest))
            throw new ReleaseMismatch("El archivo descargado no coincide con el publicado. Se buscará de nuevo la actualización.");
        int flags=Build.VERSION.SDK_INT>=28?PackageManager.GET_SIGNING_CERTIFICATES:PackageManager.GET_SIGNATURES;
        PackageManager manager=context.getPackageManager();
        PackageInfo current=manager.getPackageInfo(context.getPackageName(),flags);
        PackageInfo archive=manager.getPackageArchiveInfo(apk.getAbsolutePath(),flags);
        // Some TV firmware does not populate SigningInfo for an APK queried from cache.
        // Ask the legacy package parser only when certificate data is missing.
        if(Build.VERSION.SDK_INT>=28&&(archive==null||!hasSigners(current)||!hasSigners(archive))){
            current=manager.getPackageInfo(context.getPackageName(),PackageManager.GET_SIGNATURES);
            archive=manager.getPackageArchiveInfo(apk.getAbsolutePath(),PackageManager.GET_SIGNATURES);
        }
        if(archive==null||!current.packageName.equals(archive.packageName))
            throw new ReleaseMismatch("Android no pudo reconocer el APK descargado como Luma.");
        if(version(archive)!=release.code()||(archive.versionName!=null&&!release.name().equals(archive.versionName))||version(archive)<=version(current))
            throw new ReleaseMismatch("La versión del APK no corresponde a Luma "+release.name()+". Se buscará de nuevo la actualización.");
        Signature[] installed=signers(current),downloaded=signers(archive);
        if(installed==null||installed.length==0||downloaded==null||
            !new HashSet<>(Arrays.asList(installed)).equals(new HashSet<>(Arrays.asList(downloaded))))
            throw new SignatureMismatch();
    }

    @SuppressWarnings("deprecation")
    private static long version(PackageInfo info){
        return Build.VERSION.SDK_INT>=28?info.getLongVersionCode():info.versionCode;
    }

    private static boolean hasSigners(PackageInfo info){
        Signature[] certificates=signers(info);return certificates!=null&&certificates.length>0;
    }

    @SuppressWarnings("deprecation")
    private static Signature[] signers(PackageInfo info){
        if(info==null)return null;
        if(Build.VERSION.SDK_INT>=28&&info.signingInfo!=null){
            Signature[] certificates=info.signingInfo.getApkContentsSigners();
            if(certificates!=null&&certificates.length>0)return certificates;
        }
        return info.signatures;
    }
}
