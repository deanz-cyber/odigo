package place.run.odigo.mobile;

import android.app.Activity;
import android.app.PendingIntent;
import android.content.Intent;
import android.graphics.Color;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.view.Gravity;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;
import org.json.JSONObject;

public final class OdigoIncomingCallActivity extends Activity {
    private final Handler handler = new Handler(Looper.getMainLooper());
    private String id;
    private String binding;

    private boolean current() {
        var prefs = OdigoMessagingService.pushSettings(this);
        return id != null && id.equals(prefs.getString("callId", "")) &&
            binding != null && binding.equals(prefs.getString("binding", "")) &&
            !prefs.getBoolean("callDismissed", true) &&
            SystemClock.elapsedRealtime() < prefs.getLong("callUntil", 0);
    }

    private final Runnable check = new Runnable() {
        @Override public void run() {
            if (!current()) finish();
            else handler.postDelayed(this, 500);
        }
    };

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        id = getIntent().getStringExtra("id");
        binding = getIntent().getStringExtra("binding");
        if (!current()) { finish(); return; }
        new Thread(() -> {
            JSONObject status = OdigoCallNotification.request(this, id, binding, "status");
            runOnUiThread(() -> {
                if (isFinishing() || isDestroyed()) return;
                if (status == null || !current()) { finish(); return; }
                showCall(status);
            });
        }, "odigo-lockscreen-call").start();
    }

    private void showCall(JSONObject status) {
        if (Build.VERSION.SDK_INT >= 27) {
            setShowWhenLocked(true);
            setTurnScreenOn(true);
        } else {
            getWindow().addFlags(WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED |
                WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON);
        }
        LinearLayout panel = new LinearLayout(this);
        panel.setOrientation(LinearLayout.VERTICAL);
        panel.setGravity(Gravity.CENTER);
        panel.setBackgroundColor(Color.rgb(3, 24, 46));
        TextView title = new TextView(this);
        title.setText("Odigo");
        title.setTextColor(Color.WHITE);
        title.setTextSize(36);
        panel.addView(title);
        TextView label = new TextView(this);
        label.setText("Incoming " + ("video".equals(status.optString("mode")) ? "video" : "voice") + " call");
        label.setTextColor(Color.WHITE);
        label.setTextSize(20);
        panel.addView(label);
        Button decline = new Button(this);
        decline.setText("Decline");
        decline.setOnClickListener(view -> {
            sendBroadcast(new Intent(this, OdigoCallNotification.class).putExtra("id", id).putExtra("binding", binding));
            finish();
        });
        panel.addView(decline);
        Button accept = new Button(this);
        accept.setText("Accept audio");
        accept.setOnClickListener(view -> {
            if (current()) {
                var prefs = OdigoMessagingService.pushSettings(this);
                try { OdigoCallNotification.open(this, id, prefs.getString("callNonce", "")).send(); }
                catch (PendingIntent.CanceledException ignored) { }
            }
            finish();
        });
        panel.addView(accept);
        setContentView(panel);
        handler.post(check);
    }

    @Override protected void onDestroy() {
        handler.removeCallbacksAndMessages(null);
        super.onDestroy();
    }
}
