package local.multiverso.luma.android;

import android.content.Context;
import androidx.media3.common.Format;
import androidx.media3.common.MimeTypes;
import androidx.media3.exoplayer.audio.AudioOffloadSupport;
import androidx.media3.exoplayer.audio.AudioSink;
import androidx.media3.exoplayer.audio.ForwardingAudioSink;
import io.github.anilbeesetti.nextlib.media3ext.ffdecoder.NextRenderersFactory;

/** Keep the TV playback clock on decoded audio instead of the HDMI bitstream path. */
final class TvAudioOutput extends NextRenderersFactory {
    private volatile Format outputFormat;

    TvAudioOutput(Context context){super(context);}

    Format outputFormat(){return outputFormat;}

    @Override protected AudioSink buildAudioSink(Context context,boolean floatOutput,boolean platformPlaybackParameters){
        AudioSink sink=super.buildAudioSink(context,floatOutput,platformPlaybackParameters);
        return new ForwardingAudioSink(sink){
            @Override public boolean supportsFormat(Format format){
                return getFormatSupport(format)!=AudioSink.SINK_FORMAT_UNSUPPORTED;
            }

            @Override public int getFormatSupport(Format format){
                return MimeTypes.AUDIO_RAW.equals(format.sampleMimeType)
                    ?super.getFormatSupport(format):AudioSink.SINK_FORMAT_UNSUPPORTED;
            }

            @Override public AudioOffloadSupport getFormatOffloadSupport(Format format){
                return AudioOffloadSupport.DEFAULT_UNSUPPORTED;
            }

            @Override public void configure(Format format,int bufferSize,int[] outputChannels)
                throws AudioSink.ConfigurationException {
                super.configure(format,bufferSize,outputChannels);
                outputFormat=format;
            }

            @Override public void reset(){
                super.reset();
                outputFormat=null;
            }
        };
    }
}
