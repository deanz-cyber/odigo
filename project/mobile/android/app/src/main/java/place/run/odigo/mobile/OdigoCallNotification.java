package place.run.odigo.mobile;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import androidx.core.app.NotificationCompat;
import androidx.core.app.Person;
import java.io.ByteArrayOutputStream;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.util.Map;
import javax.net.ssl.HttpsURLConnection;
import org.json.JSONObject;

public final class OdigoCallNotification extends BroadcastReceiver {
    static final String CHANNEL = "odigo_calls";
    private static final int ID = 1;

    static JSONObject request(Context context, String id, String binding, String action) {
        var prefs = OdigoMessagingService.pushSettings(context);
        HttpsURLConnection connection = null;
        if (binding == null || !binding.equals(prefs.getString("binding", ""))) return null;
        try {
            URI origin = URI.create(prefs.getString("callOrigin", ""));
            if (!"https".equals(origin.getScheme()) || origin.getHost() == null) return null;
            connection = (HttpsURLConnection) origin.resolve("/api/mobile/calls/push").toURL().openConnection();
            connection.setInstanceFollowRedirects(false);
            connection.setConnectTimeout(3000);
            connection.setReadTimeout(3000);
            connection.setRequestMethod("POST");
            connection.setRequestProperty("Content-Type", "application/json");
            connection.setDoOutput(true);
            JSONObject body = new JSONObject().put("id", id).put("binding", binding)
                .put("device", prefs.getString("device", "")).put("action", action);
            try (var output = connection.getOutputStream()) {
                output.write(body.toString().getBytes(StandardCharsets.UTF_8));
            }
            if (connection.getResponseCode() != 200) return null;
            try (var input = connection.getInputStream()) {
                var bodyBytes = new ByteArrayOutputStream();
                byte[] buffer = new byte[1024];
                int read;
                while ((read = input.read(buffer)) != -1) {
                    if (bodyBytes.size() + read > 4096) return null;
                    bodyBytes.write(buffer, 0, read);
                }
                return new JSONObject(new String(bodyBytes.toByteArray(), StandardCharsets.UTF_8));
            }
        } catch (Exception exception) {
            return null;
        } finally {
            if (connection != null) connection.disconnect();
        }
    }

    static void cancel(Context context, String id) {
        var prefs = OdigoMessagingService.pushSettings(context);
        if (id.equals(prefs.getString("callId", ""))) prefs.edit().putBoolean("callDismissed", true).apply();
        context.getSystemService(NotificationManager.class).cancel("odigo-call:" + id, ID);
    }

    static PendingIntent open(Context context, String id, String nonce) {
        Intent intent = new Intent(context, MainActivity.class)
            .setData(Uri.parse("odigo://call/" + id + "/" + nonce))
            .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        return PendingIntent.getActivity(context, 0, intent, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }

    static void receive(Context context, Map<String, String> data) {
        var prefs = OdigoMessagingService.pushSettings(context);
        String id = data.get("id");
        String binding = data.get("binding");
        if (id == null || !id.matches("[a-f0-9-]{36}") || binding == null ||
            !binding.equals(prefs.getString("binding", "")) ||
            !prefs.getString("account", "").equals(data.get("account"))) return;
        if ("stop".equals(data.get("event"))) {
            cancel(context, id);
            return;
        }
        if (OdigoMessagingService.foreground || !"ring".equals(data.get("event")) ||
            !prefs.getString("callOrigin", "").equals(data.get("origin")) ||
            (Build.VERSION.SDK_INT >= 33 && context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)
                != PackageManager.PERMISSION_GRANTED)) return;
        JSONObject status = request(context, id, binding, "status");
        if (status == null || OdigoMessagingService.foreground) return;
        long remaining = status.optLong("remaining");
        if (remaining <= 0) return;
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        ensureChannel(context);
        String nonce = java.util.UUID.randomUUID().toString();
        prefs.edit().putString("callId", id).putString("callNonce", nonce)
            .putBoolean("callDismissed", false).putLong("callUntil", android.os.SystemClock.elapsedRealtime() + remaining).apply();
        Intent decline = new Intent(context, OdigoCallNotification.class).setData(Uri.parse("odigo://decline/" + id))
            .putExtra("id", id).putExtra("binding", binding);
        PendingIntent reject = PendingIntent.getBroadcast(context, 0, decline, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        NotificationCompat.Builder notification = new NotificationCompat.Builder(context, CHANNEL)
            .setSmallIcon(android.R.drawable.sym_call_incoming)
            .setContentTitle("Odigo").setContentText("Incoming " + status.optString("mode", "voice") + " call")
            .setCategory(NotificationCompat.CATEGORY_CALL).setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
            .setDefaults(Build.VERSION.SDK_INT < 26 ? Notification.DEFAULT_ALL : 0).setPriority(NotificationCompat.PRIORITY_HIGH).setTimeoutAfter(remaining).setOnlyAlertOnce(true)
            .setContentIntent(open(context, id, "view")).setAutoCancel(true)
            .setStyle(NotificationCompat.CallStyle.forIncomingCall(new Person.Builder().setName("Odigo").setImportant(true).build(),
                reject, open(context, id, nonce)));
        if (Build.VERSION.SDK_INT < 34 || manager.canUseFullScreenIntent()) {
            Intent fullscreen = new Intent(context, OdigoIncomingCallActivity.class)
                .setData(Uri.parse("odigo://incoming/" + id)).putExtra("id", id).putExtra("binding", binding);
            notification.setFullScreenIntent(PendingIntent.getActivity(context, 0, fullscreen,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE), true);
        }
        manager.notify("odigo-call:" + id, ID, notification.build());
    }

    static void ensureChannel(Context context) {
        if (Build.VERSION.SDK_INT < 26) return;
        NotificationChannel channel = new NotificationChannel(CHANNEL, "Odigo calls", NotificationManager.IMPORTANCE_HIGH);
        channel.enableVibration(true);
        channel.setSound(android.provider.Settings.System.DEFAULT_RINGTONE_URI,
            new android.media.AudioAttributes.Builder()
                .setUsage(android.media.AudioAttributes.USAGE_NOTIFICATION_RINGTONE).build());
        channel.setLockscreenVisibility(Notification.VISIBILITY_PRIVATE);
        context.getSystemService(NotificationManager.class).createNotificationChannel(channel);
    }

    @Override public void onReceive(Context context, Intent intent) {
        String id = intent.getStringExtra("id");
        String binding = intent.getStringExtra("binding");
        if (id == null) return;
        cancel(context, id);
        PendingResult pending = goAsync();
        new Thread(() -> {
            try { request(context, id, binding, "decline"); }
            finally { pending.finish(); }
        }, "odigo-call-decline").start();
    }
}
