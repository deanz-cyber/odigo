package place.run.odigo.mobile;

import android.os.Bundle;

import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    private AndroidUpdater updater;

    @Override
    public void onResume() {
        super.onResume();
        if (updater != null) updater.start();
    }

    @Override
    public void onDestroy() {
        if (updater != null) updater.destroy();
        super.onDestroy();
    }

    @Override
    public void onPause() {
        if (updater != null) updater.stop();
        super.onPause();
    }

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(OdigoInfoPlugin.class);
        super.onCreate(savedInstanceState);
        updater = new AndroidUpdater(this);
        OdigoMessagingService.createChannel(this);
        com.google.firebase.messaging.FirebaseMessaging.getInstance().subscribeToTopic("odigo_android_beta")
            .addOnFailureListener(e -> android.util.Log.w("OdigoPush", "Subscription failed", e));
        if (android.os.Build.VERSION.SDK_INT >= 33 &&
            checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS) != android.content.pm.PackageManager.PERMISSION_GRANTED &&
            !getPreferences(MODE_PRIVATE).getBoolean("notification_permission_asked", false)) {
            getPreferences(MODE_PRIVATE).edit().putBoolean("notification_permission_asked", true).apply();
            requestPermissions(new String[]{android.Manifest.permission.POST_NOTIFICATIONS}, 701);
        }
        hideSystemBars();
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) {
            hideSystemBars();
        }
    }

    void checkForUpdates() { if (updater != null) updater.manualCheck(); }

    private void hideSystemBars() {
        WindowInsetsControllerCompat controller =
                new WindowInsetsControllerCompat(getWindow(), getWindow().getDecorView());
        controller.setSystemBarsBehavior(
                WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
        controller.hide(WindowInsetsCompat.Type.systemBars());
    }
}
