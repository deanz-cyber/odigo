package place.run.odigo.mobile;

import android.app.AlertDialog;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import android.content.pm.PackageInfo;
import androidx.core.content.FileProvider;
import org.json.JSONObject;
import org.json.JSONArray;
import java.io.*;
import java.net.URL;
import javax.net.ssl.HttpsURLConnection;
import java.security.MessageDigest;
import java.util.concurrent.Executors;
import java.util.concurrent.ExecutorService;

final class AndroidUpdater {
    private final MainActivity activity;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private boolean active, busy;
    private String offered = "";
    private final Runnable tick = new Runnable() {
        public void run() {
            if (!active) return;
            check();
            handler.postDelayed(this, 15 * 60 * 1000L);
        }
    };
    AndroidUpdater(MainActivity activity) { this.activity = activity; }
    void start() { stop(); active = true; handler.post(tick); }
    void stop() { active = false; handler.removeCallbacks(tick); }
    void destroy() { stop(); worker.shutdownNow(); }
    private HttpsURLConnection connect(String address) throws Exception {
        URL url = new URL(address);
        if (!"https".equals(url.getProtocol()) || url.getUserInfo() != null)
            throw new IOException("HTTPS required");
        HttpsURLConnection c = (HttpsURLConnection) url.openConnection();
        c.setInstanceFollowRedirects(false);
        c.setConnectTimeout(15000);
        c.setReadTimeout(30000);
        if (c.getResponseCode() != 200) { c.disconnect(); throw new IOException("Download unavailable"); }
        return c;
    }
    private void check() {
        if (busy) return;
        busy = true;
        worker.execute(() -> {
            try {
                PackageInfo installed = activity.getPackageManager().getPackageInfo(activity.getPackageName(), 0);
                HttpsURLConnection c = connect("https://odigo.run.place/api/update-check?platform=android&architecture=universal&channel=beta&version=" + Uri.encode(installed.versionName));
                JSONObject data;
                try (InputStream in = c.getInputStream(); ByteArrayOutputStream out = new ByteArrayOutputStream()) {
                    byte[] buf = new byte[4096]; int n;
                    while ((n = in.read(buf)) != -1) {
                        if (out.size() + n > 262144) throw new IOException("Response too large");
                        out.write(buf, 0, n);
                    }
                    data = new JSONObject(out.toString("UTF-8"));
                } finally { c.disconnect(); }
                if (data.optBoolean("updateAvailable")) {
                    JSONArray packages = data.getJSONArray("packages");
                    for (int i = 0; i < packages.length(); i++) {
                        JSONObject pkg = packages.getJSONObject(i);
                        if (pkg.optString("filename").endsWith(".apk")) {
                            handler.post(() -> offer(data, pkg)); break;
                        }
                    }
                }
            } catch (Exception e) { android.util.Log.w("OdigoUpdater", "Update check failed", e); }
            finally { handler.post(() -> busy = false); }
        });
    }
    private void offer(JSONObject data, JSONObject pkg) {
        String version = data.optString("version");
        if (!active || activity.isFinishing() || version.equals(offered)) return;
        offered = version;
        new AlertDialog.Builder(activity).setTitle("Odigo update " + version)
            .setMessage(data.optString("releaseNotes", "A new version is available."))
            .setNegativeButton("Later", (d,w) -> { handler.postDelayed(() -> offered = "", 60 * 60 * 1000L); })
            .setPositiveButton("Open download page", (d,w) -> download(pkg)).show();
    }
    private void download(JSONObject pkg) {
        activity.startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse("https://odigo.run.place/android/")));
        offered = "";
    }
    void manualCheck() { offered = ""; check(); }
}
