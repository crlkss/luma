package local.multiverso.luma.android;

import android.content.Context;
import android.media.AudioAttributes;
import android.media.SoundPool;

/** Short local cues for changes the TV navigation actually handled. */
final class TvFeedback {
    private final SoundPool pool;
    private final int focus;
    private final int confirm;
    private boolean focusReady;
    private boolean confirmReady;

    TvFeedback(Context context) {
        var attributes = new AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_ASSISTANCE_SONIFICATION)
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
            .build();
        pool = new SoundPool.Builder().setMaxStreams(2).setAudioAttributes(attributes).build();
        pool.setOnLoadCompleteListener(this::loaded);
        focus = pool.load(context, R.raw.tv_focus, 1);
        confirm = pool.load(context, R.raw.tv_confirm, 1);
    }

    private void loaded(SoundPool source, int id, int status) {
        if (status != 0) return;
        if (id == focus) focusReady = true;
        if (id == confirm) confirmReady = true;
    }

    void play(boolean accepted) {
        if (accepted ? confirmReady : focusReady) {
            float volume = accepted ? .30f : .21f;
            pool.play(accepted ? confirm : focus, volume, volume, accepted ? 2 : 1, 0, 1f);
        }
    }

    void release() {
        pool.release();
    }
}
