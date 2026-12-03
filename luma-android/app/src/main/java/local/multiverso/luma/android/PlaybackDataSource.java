package local.multiverso.luma.android;

import android.net.Uri;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.datasource.DataSource;
import androidx.media3.datasource.DataSpec;
import androidx.media3.datasource.TransferListener;
import java.io.IOException;
import java.util.Map;
import java.util.List;

@UnstableApi
final class PlaybackDataSource implements DataSource {
    private final DataSource regular;
    private final DataSource torrent;
    private DataSource active;

    PlaybackDataSource(DataSource regular,DataSource torrent){this.regular=regular;this.torrent=torrent;}
    @Override public void addTransferListener(TransferListener listener) {
        regular.addTransferListener(listener);torrent.addTransferListener(listener);
    }
    @Override public long open(DataSpec spec) throws IOException {
        active="luma-p2p".equals(spec.uri.getScheme())?torrent:regular;
        return active.open(spec);
    }
    @Override public int read(byte[] data,int offset,int size) throws IOException {return active.read(data,offset,size);}
    @Override public Uri getUri(){return active==null?null:active.getUri();}
    @Override public Map<String,List<String>> getResponseHeaders(){return active==null?Map.of():active.getResponseHeaders();}
    @Override public void close() throws IOException {
        try{if(active!=null)active.close();}finally{active=null;}
    }
}
