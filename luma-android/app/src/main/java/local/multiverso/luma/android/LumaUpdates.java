package local.multiverso.luma.android;

import android.app.AlertDialog;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.widget.Toast;
import org.json.JSONObject;

/** Release checks run only while the application is in the foreground. */
final class LumaUpdates {
    private static final long CHECK_INTERVAL_MS = 6L * 60 * 60 * 1000;
    private static final long RETRY_MS = 15L * 60 * 1000;
    private final CapacitorActivity activity;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private final Runnable check = this::check;
    private long nextCheckAt;
    private long offeredVersion;
    private boolean foreground;
    private boolean checking;
    private Release pending;
    private AlertDialog dialog;

    LumaUpdates(CapacitorActivity activity) {
        this.activity = activity;
    }

    void resume() {
        if (BuildConfig.UPDATE_FEED_URL.isEmpty()) return;
        foreground = true;
        offer();
        schedule(Math.max(3000, nextCheckAt - SystemClock.elapsedRealtime()));
    }

    void pause() {
        foreground = false;
        handler.removeCallbacks(check);
    }

    void close() {
        pause();
        if (dialog != null) dialog.dismiss();
    }

    private void schedule(long delay) {
        handler.removeCallbacks(check);
        if (foreground) handler.postDelayed(check, delay);
    }

    private void check() {
        if (checking || !foreground) return;
        checking = true;
        Services services = Services.from(activity);
        services.artwork.execute(() -> {
            Release release = null;
            boolean succeeded = false;
            try {
                String body = services.net.get(BuildConfig.UPDATE_FEED_URL + "/luma-android.json", 5000);
                release = parse(body, BuildConfig.VERSION_CODE);
                succeeded = true;
            } catch (Exception ignored) {
                // A missing feed or an offline device should not interrupt Luma.
            }
            Release latest = release;
            long delay = succeeded ? CHECK_INTERVAL_MS : RETRY_MS;
            handler.post(() -> {
                checking = false;
                nextCheckAt = SystemClock.elapsedRealtime() + delay;
                if (activity.isDestroyed()) return;
                if (latest != null) pending = latest;
                offer();
                schedule(delay);
            });
        });
    }

    static Release parse(String body, long installedVersion) throws Exception {
        JSONObject json = new JSONObject(body);
        long code = json.getLong("versionCode");
        String name = json.getString("versionName");
        if (code <= installedVersion || code > 2100000000
                || !name.matches("[0-9][a-zA-Z0-9.+-]{0,63}")) return null;
        return new Release(code, name);
    }

    private void offer() {
        if (!foreground || pending == null || pending.code == offeredVersion || activity.isFinishing()) return;
        Release release = pending;
        offeredVersion = release.code;
        dialog = new AlertDialog.Builder(activity)
            .setTitle("Actualización de Luma")
            .setMessage("Luma " + release.name + " está disponible. Al terminar la descarga, abre el archivo para confirmar la instalación en Android.")
            .setNegativeButton("Más tarde", null)
            .setPositiveButton("Descargar", (prompt, which) -> download())
            .show();
    }

    private void download() {
        Uri apk = Uri.parse(BuildConfig.UPDATE_FEED_URL + "/Luma-Android.apk");
        try {
            activity.startActivity(new Intent(Intent.ACTION_VIEW, apk));
        } catch (ActivityNotFoundException error) {
            Toast.makeText(activity, "No hay un navegador disponible para descargar la actualización.", Toast.LENGTH_LONG).show();
        }
    }

    record Release(long code, String name) {}
}
