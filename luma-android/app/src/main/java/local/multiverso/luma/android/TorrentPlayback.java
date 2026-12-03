package local.multiverso.luma.android;

import android.content.Context;
import android.net.Uri;
import android.os.SystemClock;
import androidx.media3.common.C;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.datasource.BaseDataSource;
import androidx.media3.datasource.DataSpec;
import com.frostwire.jlibtorrent.*;
import org.json.JSONObject;
import java.io.*;
import java.util.Locale;
import java.util.UUID;

/** Supplies verified torrent pieces directly to Media3, including byte-range seeks. */
@UnstableApi
final class TorrentPlayback {
    private static final long FETCH_AHEAD=12L*1024*1024;
    private static final long MAX_SESSION_BYTES=2L*1024*1024*1024;
    private static final long MIN_FREE_BYTES=384L*1024*1024;
    private final File root;
    private final String knownPeer;
    private final org.json.JSONArray trackers;
    private volatile boolean closed;
    private SessionManager session;
    private TorrentHandle handle;
    private TorrentInfo info;
    private File file;
    private long offset,length;
    private int scheduledFirst=-1,scheduledLast=-1;
    private final Context context;
    private final JSONObject candidate, episode;

    TorrentPlayback(Context context) {this(context,"");}

    TorrentPlayback(Context context,String knownPeer) {this(context,knownPeer,null);}

    TorrentPlayback(Context context,String knownPeer,org.json.JSONArray trackers) {
        this(context,knownPeer,trackers,null,null);
    }

    TorrentPlayback(Context context,String knownPeer,org.json.JSONArray trackers,JSONObject candidate,JSONObject episode) {
        this.context=context.getApplicationContext();
        this.knownPeer=BuildConfig.DEBUG?knownPeer:"";
        this.trackers=trackers;
        this.candidate=candidate;
        this.episode=episode;
        root=new File(new File(context.getCacheDir(),"p2p-playback"),UUID.randomUUID().toString());
    }

    static Uri uri(JSONObject candidate) {
        String hash=candidate.optString("infoHash");
        int file=candidate.optInt("fileIdx",-1);
        if(!hash.matches("(?i)[0-9a-f]{40}")||file<-1)return null;
        return Uri.parse("luma-p2p://"+hash.toLowerCase(Locale.ROOT)+"/"+file);
    }

    BaseDataSource dataSource(){return new PieceSource();}

    private synchronized void prepare(Uri uri) throws IOException {
        verifyOpen();
        if(file!=null)return;
        String hash=uri.getHost();
        if(hash==null||!hash.matches("[0-9a-f]{40}"))throw new IOException("Identificador P2P inválido.");
        int requested;
        try { requested=Integer.parseInt(uri.getLastPathSegment()); }
        catch(RuntimeException malformed){throw new IOException("Archivo P2P inválido.",malformed);}
        if((!root.isDirectory()&&!root.mkdirs())||root.getUsableSpace()<MIN_FREE_BYTES)throw new IOException("Espacio insuficiente para el búfer P2P.");
        try {
            SessionManager engine=new SessionManager();
            session=engine;
            SettingsPack settings=new SettingsPack().connectionsLimit(45).activeDownloads(1).activeSeeds(0);
            settings.setEnableLsd(false);
            engine.start(new SessionParams(settings));
            String magnet="magnet:?xt=urn:btih:"+hash
                +"&tr=udp%3A%2F%2Ftracker.opentrackr.org%3A1337%2Fannounce";
            for(int i=0;trackers!=null&&i<Math.min(12,trackers.length());i++){
                String tracker=trackers.optString(i).replaceFirst("^tracker:","");
                if(tracker.length()<=512&&tracker.matches("(?i)(?:udp|https)://[a-z0-9.-]+(?::[0-9]{1,5})?/[^\\s#]*")){
                    String host=Uri.parse(tracker).getHost();
                    if(host!=null&&host.matches("(?i)(?:[a-z0-9-]+\\.)+[a-z]{2,63}")&&!host.matches("(?i).+\\.(local|localhost|internal|lan|home|test)$"))
                        magnet+="&tr="+Catalog.encode(tracker);
                }
            }
            if(!knownPeer.isEmpty())engine.stopDht();
            engine.download(magnet,root,TorrentFlags.UPLOAD_MODE.or_(TorrentFlags.DISABLE_LSD));
            Sha1Hash digest=new Sha1Hash(hash);
            long timeout=SystemClock.elapsedRealtime()+18000;
            boolean started=false;
            while(SystemClock.elapsedRealtime()<timeout) {
                verifyOpen();
                handle=engine.find(digest);
                if(handle!=null&&handle.isValid()) {
                    if(!started){
                        handle.unsetFlags(TorrentFlags.AUTO_MANAGED);
                        handle.resume();
                        if(!knownPeer.isEmpty()){
                            int colon=knownPeer.lastIndexOf(':');
                            var peer=new TcpEndpoint(knownPeer.substring(0,colon),Integer.parseInt(knownPeer.substring(colon+1)));
                            handle.swig().connect_peer(peer.swig());
                        }
                        started=true;
                    }
                    if(handle.status().hasMetadata()){
                        info=handle.torrentFile();
                        if(info!=null&&info.isValid())break;
                    }
                }
                sleep();
            }
            if(info==null||!info.isValid())throw new IOException("Los pares no enviaron los metadatos.");
            FileStorage files=info.files();
            if(requested>=info.numFiles())throw new IOException("El archivo no está en el torrent.");
            int selected=chooseVideo(files,info.numFiles(),requested);
            File destination=new File(files.filePath(selected,root.getAbsolutePath())).getCanonicalFile();
            if(!destination.toPath().startsWith(root.getCanonicalFile().toPath())||files.fileSize(selected)<=0)
                throw new IOException("Ruta de vídeo P2P inválida.");
            length=files.fileSize(selected);
            offset=files.fileOffset(selected);
            handle.prioritizePieces(Priority.array(Priority.IGNORE,info.numPieces()));
            handle.unsetFlags(TorrentFlags.UPLOAD_MODE);
            handle.resume();
            file=destination;
        } catch (RuntimeException|LinkageError error) {
            throw new IOException("No se pudo iniciar el motor P2P.",error);
        }
    }

    private int chooseVideo(FileStorage files,int count,int requested) throws IOException {
        try{
            var videos=new org.json.JSONArray();
            for(int i=0;i<count;i++){
                String name=files.filePath(i,"");
                if(files.fileSize(i)>0&&name.matches("(?is).*\\.(mp4|mkv|webm|m4v|ts|mov|avi)$"))
                    videos.put(new JSONObject().put("index",i).put("name",name).put("size",files.fileSize(i)));
            }
            JSONObject release=candidate==null?new JSONObject():new JSONObject(candidate.toString());
            release.put("fileIdx",requested);
            String result=Services.from(context).core().call("media-file",videos,release,episode==null?new JSONObject():episode);
            if("null".equals(result))throw new IOException("No se encontró el vídeo del episodio solicitado.");
            return Integer.parseInt(result);
        }catch(IOException error){throw error;}
        catch(Exception error){throw new IOException("No se pudo identificar el archivo de vídeo.",error);}
    }

    private void requestWindow(int first,int pieceLength) throws IOException {
        int last=(int)((offset+length-1)/pieceLength);
        int through=Math.min(last,first+Math.max(1,(int)(FETCH_AHEAD/pieceLength)));
        if(scheduledFirst>=0&&first>=scheduledFirst&&first<scheduledFirst+Math.max(1,(scheduledLast-scheduledFirst)/2))return;
        if(root.getUsableSpace()<MIN_FREE_BYTES||handle.status().totalDone()>MAX_SESSION_BYTES)
            throw new IOException("Se alcanzó el límite del búfer P2P.");
        if(scheduledFirst>=0)for(int piece=scheduledFirst;piece<=scheduledLast;piece++) {
            if(piece>=first&&piece<=through)continue;
            handle.resetPieceDeadline(piece);
            if(!handle.havePiece(piece))handle.piecePriority(piece,Priority.IGNORE);
        }
        for(int piece=first;piece<=through;piece++)if(!handle.havePiece(piece)){
            handle.piecePriority(piece,Priority.SEVEN);
            handle.setPieceDeadline(piece,(piece-first)*250);
        }
        scheduledFirst=first;
        scheduledLast=through;
    }

    private void verifyOpen() throws IOException {
        if(closed||Thread.currentThread().isInterrupted())throw new InterruptedIOException("Reproducción cancelada.");
    }

    private static void sleep() throws InterruptedIOException {
        try {Thread.sleep(70);} catch(InterruptedException stop) {
            Thread.currentThread().interrupt();throw new InterruptedIOException();
        }
    }

    void cancel(){closed=true;}

    void close() {
        closed=true;
        synchronized(this) {
            if(session!=null){session.stop();session=null;}
            discard(root);
        }
    }

    static void purgeOld(Context context) {
        File base=new File(context.getCacheDir(),"p2p-playback");
        File[] entries=base.listFiles();
        if(entries==null)return;
        long expiry=System.currentTimeMillis()-24*60*60*1000L;
        for(File entry:entries)if(entry.lastModified()<expiry)discard(entry);
    }

    private static void discard(File directory) {
        try {
            if(java.nio.file.Files.isSymbolicLink(directory.toPath())){directory.delete();return;}
            File[] children=directory.listFiles();
            if(children!=null)for(File child:children)discard(child);
            directory.delete();
        } catch(SecurityException ignored){}
    }

    private final class PieceSource extends BaseDataSource {
        private Uri uri;
        private RandomAccessFile input;
        private long position,remaining;
        private boolean opened;

        PieceSource(){super(true);}

        @Override public long open(DataSpec spec) throws IOException {
            uri=spec.uri;transferInitializing(spec);
            prepare(uri);
            position=spec.position;
            if(position>length)throw new EOFException();
            remaining=spec.length==C.LENGTH_UNSET?length-position:Math.min(spec.length,length-position);
            opened=true;transferStarted(spec);return remaining;
        }

        @Override public int read(byte[] data,int start,int count) throws IOException {
            synchronized(TorrentPlayback.this){return readPiece(data,start,count);}
        }

        private int readPiece(byte[] data,int start,int count) throws IOException {
            if(count==0)return 0;
            if(remaining==0)return C.RESULT_END_OF_INPUT;
            verifyOpen();
            int pieceSize=info.pieceLength();
            long absolute=offset+position;
            int piece=(int)(absolute/pieceSize);
            requestWindow(piece,pieceSize);
            long until=SystemClock.elapsedRealtime()+12000;
            while(!handle.havePiece(piece)||!file.isFile()){
                verifyOpen();
                if(SystemClock.elapsedRealtime()>until)throw new IOException("Los pares no entregaron este fragmento a tiempo.");
                sleep();
            }
            if(input==null)input=new RandomAccessFile(file,"r");
            input.seek(position);
            int take=(int)Math.min(Math.min(count,remaining),pieceSize-absolute%pieceSize);
            input.readFully(data,start,take);
            position+=take;remaining-=take;bytesTransferred(take);
            return take;
        }

        @Override public Uri getUri(){return uri;}
        @Override public void close() throws IOException {
            uri=null;
            try {if(input!=null)input.close();}finally{
                input=null;
                if(opened){opened=false;transferEnded();}
            }
        }
    }
}



