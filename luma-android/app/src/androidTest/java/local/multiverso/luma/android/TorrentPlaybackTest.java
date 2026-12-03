package local.multiverso.luma.android;

import static org.junit.Assert.*;
import android.content.Context;
import android.net.Uri;
import androidx.media3.datasource.DataSpec;
import androidx.test.platform.app.InstrumentationRegistry;
import com.frostwire.jlibtorrent.*;
import org.junit.Test;
import java.io.*;
import java.net.ServerSocket;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Arrays;

public class TorrentPlaybackTest {
    @Test public void readsVerifiedPiecesAndSeeksThroughLocalSeeder() throws Exception {
        var runner=InstrumentationRegistry.getInstrumentation();
        Context context=runner.getTargetContext();
        File folder=new File(context.getCacheDir(),"fixture-"+java.util.UUID.randomUUID());
        assertTrue(folder.mkdir());
        File video=new File(folder,"test.mp4");
        byte[] expected;
        try(var input=runner.getContext().getAssets().open("validation.mp4")){expected=input.readAllBytes();}
        try(var output=new FileOutputStream(video)){output.write(expected);}
        int port;
        try(ServerSocket socket=new ServerSocket(0)){port=socket.getLocalPort();}
        SessionManager seed=new SessionManager();
        TorrentPlayback player=new TorrentPlayback(context,"127.0.0.1:"+port);
        try {
            SettingsPack settings=new SettingsPack().listenInterfaces("127.0.0.1:"+port);
            settings.setEnableDht(false);settings.setEnableLsd(false);
            seed.start(new SessionParams(settings));
            TorrentInfo torrent=new TorrentInfo(metadata(expected));
            seed.download(torrent,folder,null,null,null,TorrentFlags.SEED_MODE);
            long deadline=android.os.SystemClock.elapsedRealtime()+5000;
            boolean seeding=false;
            while(android.os.SystemClock.elapsedRealtime()<deadline){
                TorrentHandle handle=seed.find(torrent);
                if(handle!=null&&handle.isValid()&&handle.status().isSeeding()){seeding=true;break;}
                android.os.SystemClock.sleep(80);
            }
            assertTrue("Test fixture did not start seeding",seeding);
            Uri uri=Uri.parse("luma-p2p://"+torrent.infoHashV1().toHex()+"/0");
            assertRange(player,uri,0,expected,512);
            assertRange(player,uri,expected.length/2,expected,512);
        } finally {
            player.close();seed.stop();
            video.delete();folder.delete();
        }
    }

    private static void assertRange(TorrentPlayback player,Uri uri,int offset,byte[] expected,int length) throws Exception {
        var source=player.dataSource();
        try {
            assertEquals(length,source.open(new DataSpec.Builder().setUri(uri).setPosition(offset).setLength(length).build()));
            byte[] bytes=new byte[length];
            int read=0;
            while(read<length){
                int size=source.read(bytes,read,length-read);
                assertTrue(size>0);read+=size;
            }
            assertArrayEquals(Arrays.copyOfRange(expected,offset,offset+length),bytes);
        } finally {source.close();}
    }

    private static byte[] metadata(byte[] file) throws Exception {
        int piece=16384, count=(file.length+piece-1)/piece;
        var result=new ByteArrayOutputStream();
        result.write(("d4:infod6:lengthi"+file.length+"e4:name8:test.mp412:piece lengthi"+piece+"e6:pieces"+(count*20)+":")
            .getBytes(StandardCharsets.US_ASCII));
        MessageDigest sha=MessageDigest.getInstance("SHA-1");
        for(int position=0;position<file.length;position+=piece){
            sha.update(file,position,Math.min(piece,file.length-position));result.write(sha.digest());
        }
        result.write('e');result.write('e');
        return result.toByteArray();
    }
}

