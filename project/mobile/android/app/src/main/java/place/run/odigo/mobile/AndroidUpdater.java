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
            .setPositiveButton("Download & Install", (d,w) -> download(pkg)).show();
    }
    private void download(JSONObject pkg) {
        if (Build.VERSION.SDK_INT >= 26 && !activity.getPackageManager().canRequestPackageInstalls()) {
            offered = "";
            activity.startActivity(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + activity.getPackageName())));
            return;
        }
        if (busy) { offered = ""; return; }
        busy = true;
        worker.execute(() -> {
            File file = new File(activity.getCacheDir(), "odigo-update.apk");
            try {
                long size = pkg.getLong("size");
                String hash = pkg.getString("sha512");
                if (size <= 0 || size > 300L * 1024 * 1024 || !hash.matches("(?i)[a-f0-9]{128}")) throw new IOException("Invalid package metadata");
                HttpsURLConnection c = connect(pkg.getString("url"));
                MessageDigest digest = MessageDigest.getInstance("SHA-512");
                long total = 0;
                try (InputStream in = c.getInputStream(); FileOutputStream out = new FileOutputStream(file)) {
                    byte[] buf = new byte[65536]; int n;
                    while ((n = in.read(buf)) != -1) {
                        total += n;
                        if (total > size) throw new IOException("Size mismatch");
                        digest.update(buf, 0, n); out.write(buf, 0, n);
                    }
                } finally { c.disconnect(); }
                StringBuilder hex = new StringBuilder();
                for (byte value : digest.digest()) hex.append(String.format(java.util.Locale.ROOT, "%02x", value & 255));
                if (total != size || !hash.equalsIgnoreCase(hex.toString())) throw new IOException("Integrity check failed");
                int flags = android.content.pm.PackageManager.GET_SIGNATURES;
                PackageInfo apk = activity.getPackageManager().getPackageArchiveInfo(file.getAbsolutePath(), flags);
                PackageInfo installed = activity.getPackageManager().getPackageInfo(activity.getPackageName(), flags);
                if (apk == null || apk.signatures == null || installed.signatures == null ||
                    !new java.util.HashSet<>(java.util.Arrays.asList(apk.signatures)).equals(new java.util.HashSet<>(java.util.Arrays.asList(installed.signatures))))
                    throw new IOException("APK signing certificate mismatch");
                if (apk == null || !activity.getPackageName().equals(apk.packageName) || androidx.core.content.pm.PackageInfoCompat.getLongVersionCode(apk) <= androidx.core.content.pm.PackageInfoCompat.getLongVersionCode(installed)) throw new IOException("Invalid upgrade");
                handler.post(() -> {
                    if (!active || activity.isFinishing()) { offered = ""; return; }
                    try {
                        Uri uri = FileProvider.getUriForFile(activity, activity.getPackageName() + ".fileprovider", file);
                        activity.startActivity(new Intent(Intent.ACTION_VIEW).setDataAndType(uri, "application/vnd.android.package-archive").addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION));
                    } catch (Exception e) { offered = ""; showError(); }
                });
            } catch (Exception e) {
                file.delete();
                handler.post(() -> { offered = ""; showError(); });
            } finally { handler.post(() -> busy = false); }
        });
    }
    private void showError() {
        if (active && !activity.isFinishing()) new AlertDialog.Builder(activity).setTitle("Update failed").setMessage("The update could not be verified or installed. Please try again later.").setPositiveButton("OK", null).show();
    }
}
