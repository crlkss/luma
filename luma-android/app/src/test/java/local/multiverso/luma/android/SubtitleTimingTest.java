package local.multiverso.luma.android;

import org.junit.Test;
import static org.junit.Assert.*;

public final class SubtitleTimingTest {
    @Test public void shiftsSrtAndPreservesMetadata() {
        String input="1\n00:00:01,000 --> 00:00:04,025\nHola\n";
        assertEquals("1\n00:00:02,250 --> 00:00:05,275\nHola\n",SubtitleTiming.shift(input,1250));
    }
    @Test public void keepsVttSettingsAndBoundsNegativeTimes() {
        String input="WEBVTT\n\n00:01.000 --> 00:04.025 align:end\nHola";
        assertEquals("WEBVTT\n\n00:00:00.000 --> 00:00:02.025 align:end\nHola",SubtitleTiming.shift(input,-2000));
    }
    @Test(expected=IllegalArgumentException.class) public void rejectsInvalidFormat() {
        SubtitleTiming.shift("test",1000);
    }
}
