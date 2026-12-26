package place.run.odigo.mobile;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Intent;
import android.content.Context;
import android.content.SharedPreferences;
import android.os.Build;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import com.google.firebase.messaging.FirebaseMessagingService;
import com.google.firebase.messaging.RemoteMessage;

public class OdigoMessagingService extends FirebaseMessagingService {
    static final String CHANNEL = "odigo_updates";
    static final String MESSAGES = "odigo_messages";
    static volatile boolean foreground;
    static SharedPreferences pushSettings(Context context) {
        return context.getSharedPreferences("odigo_message_push", Context.MODE_PRIVATE);
    }
    static void cancel(Context context, String peer) {
        NotificationManagerCompat.from(context).cancel("odigo:" + peer, 1);
    }
    static void clearMessages(Context context) {
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        for (android.service.notification.StatusBarNotification notification : manager.getActiveNotifications()) {
            String tag = notification.getTag();
            if (tag != null && (tag.startsWith("odigo:") || tag.startsWith("odigo-call:"))) manager.cancel(tag, notification.getId());
        }
    }
    static void createChannel(android.content.Context context) {
        if (Build.VERSION.SDK_INT >= 26) {
            context.getSystemService(NotificationManager.class).createNotificationChannel(
                new NotificationChannel(CHANNEL, "Odigo updates", NotificationManager.IMPORTANCE_DEFAULT));
            NotificationChannel messages = new NotificationChannel(MESSAGES, "Odigo messages", NotificationManager.IMPORTANCE_DEFAULT);
            messages.setLockscreenVisibility(android.app.Notification.VISIBILITY_PRIVATE);
            context.getSystemService(NotificationManager.class).createNotificationChannel(messages);
        }
    }
    @Override public void onNewToken(String token) {
        pushSettings(this).edit().remove("binding").apply();
        clearMessages(this);
        OdigoInfoPlugin.tokenChanged();
    }
    @Override public void onMessageReceived(RemoteMessage message) {
        String type = message.getData().get("type");
        if ("call".equals(type)) {
            OdigoCallNotification.receive(this, message.getData());
            return;
        }
        if (!"update".equals(type) && !"message".equals(type)) return;
        createChannel(this);
        if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS)
            != android.content.pm.PackageManager.PERMISSION_GRANTED) return;
        if ("message".equals(type)) {
            showMessage(message);
            return;
        }
        Intent intent = new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent pending = PendingIntent.getActivity(this, 0, intent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        NotificationManagerCompat.from(this).notify(1001, new NotificationCompat.Builder(this, CHANNEL)
            .setSmallIcon(android.R.drawable.stat_sys_download_done)
            .setContentTitle("Odigo update")
            .setContentText("A new version may be available. Open Odigo to check.")
            .setContentIntent(pending).setAutoCancel(true).build());
    }

    private void showMessage(RemoteMessage message) {
        SharedPreferences prefs = pushSettings(this);
        String account = message.getData().get("account");
        String peer = message.getData().get("peer");
        String binding = message.getData().get("binding");
        if (account == null || peer == null || binding == null || foreground ||
            !account.equals(prefs.getString("account", "")) || !binding.equals(prefs.getString("binding", ""))) return;
        long id;
        try { id = Long.parseLong(message.getData().get("message")); }
        catch (NumberFormatException e) { return; }
        String last = "last:" + binding + ":" + peer;
        if (id <= prefs.getLong(last, 0)) return;
        prefs.edit().putLong(last, id).apply();
        Intent intent = new Intent(this, MainActivity.class)
            .setAction("place.run.odigo.mobile.OPEN_MESSAGE")
            .setData(android.net.Uri.parse("odigo://message/" + peer))
            .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP)
            .putExtra("account", account).putExtra("peer", peer).putExtra("binding", binding);
        PendingIntent pending = PendingIntent.getActivity(this, 0, intent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        String sender = message.getData().get("sender");
        boolean privateMode = prefs.getBoolean("privateMode", true);
        String preview = !privateMode && prefs.getBoolean("preview", false) ? message.getData().get("preview") : null;
        NotificationManagerCompat.from(this).notify("odigo:" + peer, 1, new NotificationCompat.Builder(this, MESSAGES)
            .setSmallIcon(android.R.drawable.stat_notify_chat)
            .setContentTitle(privateMode || sender == null ? "Odigo" : sender)
            .setContentText(preview == null ? "New message" : preview).setCategory(NotificationCompat.CATEGORY_MESSAGE)
            .setVisibility(NotificationCompat.VISIBILITY_PRIVATE).setOnlyAlertOnce(true)
            .setContentIntent(pending).setAutoCancel(true).build());
    }
}
