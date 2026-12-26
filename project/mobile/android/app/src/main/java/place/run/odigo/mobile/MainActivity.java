package place.run.odigo.mobile;

import android.os.Bundle;
import android.content.Intent;
import android.graphics.Rect;
import android.os.Build;
import android.view.ViewTreeObserver;
import androidx.activity.OnBackPressedCallback;
import androidx.core.view.ViewCompat;

import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsAnimationCompat;
import androidx.core.view.WindowInsetsControllerCompat;

import com.getcapacitor.BridgeActivity;
import com.getcapacitor.JSObject;

import java.util.List;

public class MainActivity extends BridgeActivity {
    private AndroidUpdater updater;
    private final ViewTreeObserver.OnGlobalLayoutListener chatLayout = () -> publishChatViewport(null);
    private int lastChatBottom = -1;
    private boolean lastChatIme;
    private final Rect visibleFrame = new Rect();
    private final int[] webLocation = new int[2];

    @Override
    public void onResume() {
        super.onResume();
        OdigoMessagingService.foreground = true;
        OdigoInfoPlugin.tokenChanged();
        if (updater != null) updater.start();
    }

    @Override
    public void onDestroy() {
        var decor = getWindow().getDecorView();
        decor.getViewTreeObserver().removeOnGlobalLayoutListener(chatLayout);
        ViewCompat.setOnApplyWindowInsetsListener(decor, null);
        ViewCompat.setWindowInsetsAnimationCallback(decor, null);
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
        var decor = getWindow().getDecorView();
        decor.getViewTreeObserver().addOnGlobalLayoutListener(chatLayout);
        ViewCompat.setOnApplyWindowInsetsListener(decor, (view, insets) -> {
            // Also sample when animation is disabled and edge-to-edge does not trigger a layout.
            view.post(() -> publishChatViewport(null));
            return ViewCompat.onApplyWindowInsets(view, insets);
        });
        ViewCompat.setWindowInsetsAnimationCallback(decor, new WindowInsetsAnimationCompat.Callback(
                WindowInsetsAnimationCompat.Callback.DISPATCH_MODE_CONTINUE_ON_SUBTREE) {
            @Override public WindowInsetsCompat onProgress(WindowInsetsCompat insets,
                    List<WindowInsetsAnimationCompat> animations) {
                publishChatViewport(insets);
                return insets;
            }
            @Override public void onEnd(WindowInsetsAnimationCompat animation) {
                publishChatViewport(null);
            }
        });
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

    JSObject chatViewport() {
        publishChatViewport(null);
        return chatViewportData();
    }

    private JSObject chatViewportData() {
        return new JSObject().put("ime", lastChatIme).put("bottom",
                lastChatBottom / getResources().getDisplayMetrics().density);
    }

    private void publishChatViewport(WindowInsetsCompat insets) {
        var decor = getWindow().getDecorView();
        var web = getBridge().getWebView();
        if (insets == null) insets = ViewCompat.getRootWindowInsets(decor);
        if (insets == null || !web.isLaidOut()) return;
        int ime = WindowInsetsCompat.Type.ime();
        boolean shown = insets.isVisible(ime);
        int bottom = 0;
        if (shown) {
            int screenBottom;
            if (Build.VERSION.SDK_INT >= 30) {
                screenBottom = getWindowManager().getCurrentWindowMetrics().getBounds().bottom
                        - insets.getInsets(ime).bottom;
            } else {
                decor.getWindowVisibleDisplayFrame(visibleFrame);
                screenBottom = visibleFrame.bottom;
            }
            // Absolute visible edge, not IME height: adjustResize may already shrink the WebView.
            web.getLocationOnScreen(webLocation);
            bottom = Math.max(0, Math.min(web.getHeight(), screenBottom - webLocation[1]));
        }
        if (shown == lastChatIme && bottom == lastChatBottom) return;
        lastChatIme = shown;
        lastChatBottom = bottom;
        OdigoInfoPlugin.chatViewportChanged(chatViewportData());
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
