package local.multiverso.luma.android;

import java.util.Locale;
import java.util.regex.Pattern;

final class SubtitleTiming {
    private static final Pattern RANGE=Pattern.compile("(?m)^(?:(\\d{2,}):)?(\\d{2}):(\\d{2})([,.])(\\d{3})[ \\t]+-->[ \\t]+(?:(\\d{2,}):)?(\\d{2}):(\\d{2})([,.])(\\d{3})");
    private SubtitleTiming(){}

    static String shift(String text,long offset){
        var cues=RANGE.matcher(text);
        StringBuffer result=new StringBuffer();
        if(!cues.find())throw new IllegalArgumentException("No se reconocieron los tiempos del subtítulo.");
        do {
            long start=Math.max(0,position(cues,1)+offset);
            long end=Math.max(start+1,position(cues,6)+offset);
            String separator=cues.group(4);
            cues.appendReplacement(result,java.util.regex.Matcher.quoteReplacement(format(start,separator)+" --> "+format(end,separator)));
        }while(cues.find());
        return cues.appendTail(result).toString();
    }

    private static long position(java.util.regex.Matcher cue,int field){
        String hour=cue.group(field);
        return (hour==null?0:Long.parseLong(hour)*3600000L)+Long.parseLong(cue.group(field+1))*60000L
            +Long.parseLong(cue.group(field+2))*1000L+Long.parseLong(cue.group(field+4));
    }

    private static String format(long ms,String separator){
        return String.format(Locale.ROOT,"%02d:%02d:%02d%s%03d",ms/3600000,ms/60000%60,ms/1000%60,separator,ms%1000);
    }
}
