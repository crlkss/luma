package local.multiverso.luma.android;

import java.io.*;
import java.security.MessageDigest;
import java.util.Arrays;
import java.util.function.IntConsumer;
import okhttp3.Call;

/** Reconstruct the signed APK from reusable byte ranges and new bytes. */
final class OtaDelta {
    private OtaDelta() {}

    static String variant(File base) throws IOException {
        try(var zip=new java.util.zip.ZipFile(base)){
            boolean arm=zip.stream().anyMatch(entry->entry.getName().startsWith("lib/armeabi-v7a/")||entry.getName().startsWith("lib/arm64-v8a/"));
            boolean x86=zip.stream().anyMatch(entry->entry.getName().startsWith("lib/x86_64/")||entry.getName().startsWith("lib/x86/"));
            return arm&&!x86?"arm":"universal";
        }
    }

    static byte[] reconstruct(File base,File target,Call delta,Call full,long expected,IntConsumer progress) throws Exception {
        try(var response=delta.execute()){
            var body=response.body();
            if(!response.isSuccessful()||body==null||body.contentLength()<=44||body.contentLength()>=expected*.9)
                throw new IOException("No hay OTA compatible");
            long remaining=body.contentLength()-44;
            try(var input=new DataInputStream(new BufferedInputStream(body.byteStream()));
                var original=new RandomAccessFile(base,"r");var output=new FileOutputStream(target)){
                byte[] magic=new byte[8],baseHash=new byte[32];input.readFully(magic);input.readFully(baseHash);
                if(!Arrays.equals(magic,"LUMAOTA1".getBytes(java.nio.charset.StandardCharsets.US_ASCII))||
                    !MessageDigest.isEqual(baseHash,UpdateApk.hash(base))||Integer.toUnsignedLong(input.readInt())!=expected)
                    throw new IOException("La OTA no corresponde a esta instalación");
                var digest=MessageDigest.getInstance("SHA-256");byte[] buffer=new byte[65536];long written=0;
                while(remaining>0){
                    if(full.isCanceled()||delta.isCanceled())throw new InterruptedIOException();
                    int type=input.readUnsignedByte();remaining--;
                    if(type!=0&&type!=1)throw new IOException("OTA inválida");
                    long offset=type==1?Integer.toUnsignedLong(input.readInt()):0;
                    long length=Integer.toUnsignedLong(input.readInt());remaining-=type==1?8:4;
                    if(remaining<0||length==0||length>expected-written||type==1&&offset+length>original.length()||type==0&&remaining<length)throw new IOException("OTA fuera de rango");
                    if(type==1)original.seek(offset);
                    for(long left=length;left>0;){
                        if(full.isCanceled()||delta.isCanceled())throw new InterruptedIOException();
                        int count=(int)Math.min(left,buffer.length);
                        if(type==1)original.readFully(buffer,0,count);else input.readFully(buffer,0,count);
                        output.write(buffer,0,count);digest.update(buffer,0,count);left-=count;
                    }
                    if(type==0)remaining-=length;
                    written+=length;progress.accept((int)Math.min(99,100*written/expected));
                }
                if(written!=expected||input.read()!=-1)throw new IOException("OTA incompleta");
                return digest.digest();
            }
        }
    }
}
