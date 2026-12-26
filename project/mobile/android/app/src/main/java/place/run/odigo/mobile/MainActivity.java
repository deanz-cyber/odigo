package place.run.odigo.mobile;

import android.os.Bundle;
import android.content.Intent;
import androidx.activity.OnBackPressedCallback;
import androidx.core.view.ViewCompat;

import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    private AndroidUpdater updater;

    @Override
    public void onResume() {
        super.onResume();
        OdigoMessagingService.foreground = true;
        OdigoInfoPlugin.tokenChanged();
        if (updater != null) updater.start();
    }

    @Override
    public void onDestroy() {
        if (updater != null) updater.destroy();
        super.onDestroy();
    }

    @Override
    public void onPause() {
        OdigoMessagingService.foreground = false;
        if (updater != null) updater.stop();
        super.onPause();
    }

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(OdigoInfoPlugin.class);
        super.onCreate(savedInstanceState);
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override public void handleOnBackPressed() {
                var decor = getWindow().getDecorView();
                var insets = ViewCompat.getRootWindowInsets(decor);
                if (insets != null && insets.isVisible(WindowInsetsCompat.Type.ime())) {
                    new WindowInsetsControllerCompat(getWindow(), decor).hide(WindowInsetsCompat.Type.ime());
                } else if (!OdigoInfoPlugin.back()) {
                    moveTaskToBack(true);
                }
            }
        });
        if (!getPackageName().endsWith(".dev")) updater = new AndroidUpdater(this);
        if (!com.google.firebase.FirebaseApp.getApps(this).isEmpty()) configurePush();
        configureSystemBars();
    }

    private void configurePush() {
        OdigoMessagingService.createChannel(this);
        com.google.firebase.messaging.FirebaseMessaging.getInstance().subscribeToTopic("odigo_android_beta")
            .addOnFailureListener(e -> android.util.Log.w("OdigoPush", "Subscription failed", e));
        if (android.os.Build.VERSION.SDK_INT >= 33 &&
            checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS) != android.content.pm.PackageManager.PERMISSION_GRANTED &&
            !getPreferences(MODE_PRIVATE).getBoolean("notification_permission_asked", false)) {
            getPreferences(MODE_PRIVATE).edit().putBoolean("notification_permission_asked", true).apply();
            requestPermissions(new String[]{android.Manifest.permission.POST_NOTIFICATIONS}, 701);
        }
    }

    @Override public void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        OdigoInfoPlugin.tokenChanged();
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) {
            configureSystemBars();
        }
    }

    void checkForUpdates() { if (updater != null) updater.manualCheck(); }

    private void configureSystemBars() {
        WindowInsetsControllerCompat controller =
                new WindowInsetsControllerCompat(getWindow(), getWindow().getDecorView());
        controller.setSystemBarsBehavior(
                WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
        controller.hide(WindowInsetsCompat.Type.statusBars());
        controller.show(WindowInsetsCompat.Type.navigationBars());
    }
}
