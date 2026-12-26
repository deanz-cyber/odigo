package place.run.odigo.mobile;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.JSObject;
import com.getcapacitor.annotation.CapacitorPlugin;
import android.content.pm.PackageInfo;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import com.google.firebase.messaging.FirebaseMessaging;
import java.lang.ref.WeakReference;
import java.util.UUID;
@CapacitorPlugin(name = "OdigoInfo")
public class OdigoInfoPlugin extends Plugin {
    private static WeakReference<OdigoInfoPlugin> active = new WeakReference<>(null);

    @Override public void load() {
        active = new WeakReference<>(this);
    }

    static void tokenChanged() {
        OdigoInfoPlugin plugin = active.get();
        if (plugin != null) plugin.getActivity().runOnUiThread(() ->
            plugin.notifyListeners("pushChanged", new JSObject()));
    }

    static boolean back() {
        OdigoInfoPlugin plugin = active.get();
        if (plugin == null || !plugin.hasListeners("androidBack")) return false;
        plugin.notifyListeners("androidBack", new JSObject());
        return true;
    }

    @PluginMethod public void pushDevice(PluginCall call) {
        if (com.google.firebase.FirebaseApp.getApps(getContext()).isEmpty()) {
            call.unavailable("Push registration unavailable");
            return;
        }
        var prefs = OdigoMessagingService.pushSettings(getContext());
        String stored = prefs.getString("device", null);
        String device = stored == null ? UUID.randomUUID().toString() : stored;
        if (stored == null) prefs.edit().putString("device", device).apply();
        FirebaseMessaging.getInstance().getToken().addOnCompleteListener(task -> {
            if (!task.isSuccessful()) { call.reject("Push registration unavailable"); return; }
            JSObject result = new JSObject();
            result.put("device", device);
            result.put("token", task.getResult());
            call.resolve(result);
        });
    }

    @PluginMethod public void bindPush(PluginCall call) {
        String account = call.getString("account");
        String binding = call.getString("binding");
        if (account == null || binding == null) { call.reject("Invalid push binding"); return; }
        var prefs = OdigoMessagingService.pushSettings(getContext());
        if (!account.equals(prefs.getString("account", "")) ||
            !binding.equals(prefs.getString("binding", ""))) OdigoMessagingService.clearMessages(getContext());
        prefs.edit().putString("account", account).putString("binding", binding).apply();
        call.resolve();
    }

    @PluginMethod public void clearPush(PluginCall call) {
        var prefs = OdigoMessagingService.pushSettings(getContext());
        JSObject result = new JSObject();
        result.put("device", prefs.getString("device", null));
        prefs.edit().remove("account").remove("binding").apply();
        OdigoMessagingService.clearMessages(getContext());
        call.resolve(result);
    }

    @PluginMethod public void cancelPush(PluginCall call) {
        String peer = call.getString("peer");
        if (peer != null) OdigoMessagingService.cancel(getContext(), peer);
        call.resolve();
    }

    @PluginMethod public void pendingPush(PluginCall call) {
        Intent intent = getActivity().getIntent();
        JSObject result = new JSObject();
        if (intent != null && "place.run.odigo.mobile.OPEN_MESSAGE".equals(intent.getAction())) {
            var prefs = OdigoMessagingService.pushSettings(getContext());
            String account = intent.getStringExtra("account");
            String binding = intent.getStringExtra("binding");
            if (account != null && account.equals(prefs.getString("account", "")) &&
                binding != null && binding.equals(prefs.getString("binding", ""))) {
                result.put("account", account);
                result.put("peer", intent.getStringExtra("peer"));
            }
            intent.setAction(null);
            intent.removeExtra("account");
            intent.removeExtra("binding");
            intent.removeExtra("peer");
        }
        call.resolve(result);
    }

    @PluginMethod public void pushPrivacy(PluginCall call) {
        var prefs = OdigoMessagingService.pushSettings(getContext());
        boolean enabled = call.getBoolean("enabled", true);
        boolean preview = !enabled && call.getBoolean("preview", false);
        if (prefs.getBoolean("privateMode", true) != enabled || prefs.getBoolean("preview", false) != preview) {
            prefs.edit().putBoolean("privateMode", enabled).putBoolean("preview", preview).apply();
            OdigoMessagingService.clearMessages(getContext());
        }
        call.resolve();
    }

    @PluginMethod public void notificationSettings(PluginCall call) {
        Intent intent = Build.VERSION.SDK_INT >= 26
            ? new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, getContext().getPackageName())
            : new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + getContext().getPackageName()));
        getActivity().startActivity(intent);
        call.resolve();
    }

    @PluginMethod public void background(PluginCall call) {
        getActivity().moveTaskToBack(true);
        call.resolve();
    }
    @PluginMethod public void info(PluginCall call) {
        try {
            PackageInfo p = getContext().getPackageManager().getPackageInfo(getContext().getPackageName(), 0);
            JSObject result = new JSObject();
            result.put("version", p.versionName);
            result.put("build", androidx.core.content.pm.PackageInfoCompat.getLongVersionCode(p));
            result.put("channel", "beta");
            call.resolve(result);
        } catch (Exception e) { call.reject("Version unavailable"); }
    }
}
