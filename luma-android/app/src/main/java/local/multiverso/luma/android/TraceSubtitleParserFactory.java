package local.multiverso.luma.android;
import androidx.media3.common.Format;
import androidx.media3.common.util.Consumer;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.extractor.text.CuesWithTiming;
import androidx.media3.extractor.text.DefaultSubtitleParserFactory;
import androidx.media3.extractor.text.SubtitleParser;

@UnstableApi
final class TraceSubtitleParserFactory implements SubtitleParser.Factory {
    private final SubtitleParser.Factory delegate=new DefaultSubtitleParserFactory();
    private final java.util.function.Consumer<String> trace;
    TraceSubtitleParserFactory(java.util.function.Consumer<String> trace){this.trace=trace;}
    public boolean supportsFormat(Format format){return delegate.supportsFormat(format);}
    public int getCueReplacementBehavior(Format format){return delegate.getCueReplacementBehavior(format);}
    public SubtitleParser create(Format format){
        SubtitleParser parser=delegate.create(format);
        return new SubtitleParser(){
            public void parse(byte[] bytes,int offset,int length,OutputOptions options,Consumer<CuesWithTiming> output){
                trace.accept("subtitle_parse_start");
                try{parser.parse(bytes,offset,length,options,cues->{trace.accept("subtitle_cue_parsed");output.accept(cues);});}
                finally{trace.accept("subtitle_parse_end");}
            }
            public void reset(){parser.reset();}
            public int getCueReplacementBehavior(){return parser.getCueReplacementBehavior();}
        };
    }
}
