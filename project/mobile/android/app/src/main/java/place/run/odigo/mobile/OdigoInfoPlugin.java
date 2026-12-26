package place.run.odigo.mobile;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.JSObject;
import com.getcapacitor.annotation.CapacitorPlugin;
import android.content.pm.PackageInfo;
import android.content.Intent;
import android.net.Uri;
import android.media.AudioDeviceInfo;
import android.media.AudioManager;
import android.media.Ringtone;
import android.media.RingtoneManager;
import android.media.ToneGenerator;
import android.os.Handler;
import android.os.Looper;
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

    @PluginMethod public void chatViewport(PluginCall call) {
        getActivity().runOnUiThread(() -> call.resolve(((MainActivity) getActivity()).chatViewport()));
    }

    static void chatViewportChanged(JSObject viewport) {
        OdigoInfoPlugin plugin = active.get();
        if (plugin != null) plugin.notifyListeners("chatViewportChanged", viewport);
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

    private final Handler callHandler = new Handler(Looper.getMainLooper());
    private Ringtone incomingRingtone;
    private ToneGenerator outgoingTone;
    private android.os.Vibrator callVibrator;
    private Integer previousAudioMode;
    private boolean previousSpeaker;

    private final Runnable ringback = new Runnable() {
        @Override public void run() {
            if (outgoingTone == null) return;
            outgoingTone.startTone(ToneGenerator.TONE_SUP_RINGTONE, 1500);
            callHandler.postDelayed(this, 4000);
        }
    };

    private void stopCallTone() {
        callHandler.removeCallbacks(ringback);
        if (callVibrator != null) {
            callVibrator.cancel();
            callVibrator = null;
        }
        if (incomingRingtone != null) {
            incomingRingtone.stop();
            incomingRingtone = null;
        }
        if (outgoingTone != null) {
            outgoingTone.release();
            outgoingTone = null;
        }
    }

    @PluginMethod public void callTone(PluginCall call) {
        callHandler.post(() -> {
            stopCallTone();
            try {
                AudioManager audio = getContext().getSystemService(AudioManager.class);
                String tone = call.getString("tone", "off");
                var prefs = OdigoMessagingService.pushSettings(getContext());
                if ("incoming".equals(tone) && prefs.getBoolean("callVibration", true)
                    && audio.getRingerMode() != AudioManager.RINGER_MODE_SILENT
                    && getContext().getSystemService(android.app.NotificationManager.class).getCurrentInterruptionFilter()
                        == android.app.NotificationManager.INTERRUPTION_FILTER_ALL) {
                    callVibrator = getContext().getSystemService(android.os.Vibrator.class);
                    if (callVibrator != null && callVibrator.hasVibrator()) {
                        long[] pattern = {0, 350, 1000};
                        if (Build.VERSION.SDK_INT >= 26) callVibrator.vibrate(android.os.VibrationEffect.createWaveform(pattern, 0));
                        else callVibrator.vibrate(pattern, 0);
                    }
                }
                if (audio.getRingerMode() == AudioManager.RINGER_MODE_NORMAL) {
                    if ("incoming".equals(tone) && prefs.getBoolean("callRing", true)) {
                        incomingRingtone = RingtoneManager.getRingtone(getContext(),
                            RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE));
                        if (incomingRingtone != null) {
                            if (Build.VERSION.SDK_INT >= 28) incomingRingtone.setLooping(true);
                            incomingRingtone.play();
                        }
                    } else if ("outgoing".equals(tone)) {
                        outgoingTone = new ToneGenerator(AudioManager.STREAM_VOICE_CALL, 45);
                        ringback.run();
                    } else if ("connected".equals(tone) || "ended".equals(tone) || "busy".equals(tone)) {
                        outgoingTone = new ToneGenerator(AudioManager.STREAM_VOICE_CALL, 35);
                        outgoingTone.startTone("busy".equals(tone) ? ToneGenerator.TONE_SUP_BUSY :
                            "connected".equals(tone) ? ToneGenerator.TONE_PROP_ACK : ToneGenerator.TONE_PROP_NACK, 350);
                    }
                }
                call.resolve();
            } catch (RuntimeException ex) {
                stopCallTone();
                call.reject("Call tone unavailable");
            }
        });
    }

    @PluginMethod public void callPreferences(PluginCall call) {
        OdigoMessagingService.pushSettings(getContext()).edit()
            .putBoolean("callRing", call.getBoolean("ring", true))
            .putBoolean("callVibration", call.getBoolean("vibration", true)).apply();
        call.resolve();
    }

    @PluginMethod public void callNotificationSettings(PluginCall call) {
        Intent intent = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
            Uri.parse("package:" + getContext().getPackageName()));
        if (Build.VERSION.SDK_INT >= 26) {
            OdigoCallNotification.ensureChannel(getContext());
            intent = new Intent(Settings.ACTION_CHANNEL_NOTIFICATION_SETTINGS)
                .putExtra(Settings.EXTRA_APP_PACKAGE, getContext().getPackageName())
                .putExtra(Settings.EXTRA_CHANNEL_ID, OdigoCallNotification.CHANNEL);
        }
        try {
            getActivity().startActivity(intent);
            call.resolve();
        } catch (RuntimeException unavailable) {
            call.reject("Call notification settings unavailable");
        }
    }

    @PluginMethod public void callForeground(PluginCall call) {
        callHandler.post(() -> {
            var context = getContext();
            Intent service = new Intent(context, OdigoCallService.class);
            int types = 0;
            if (call.getBoolean("mic", false) && context.checkSelfPermission(android.Manifest.permission.RECORD_AUDIO)
                == android.content.pm.PackageManager.PERMISSION_GRANTED) {
                types |= android.content.pm.ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE;
            }
            if (call.getBoolean("camera", false) && context.checkSelfPermission(android.Manifest.permission.CAMERA)
                == android.content.pm.PackageManager.PERMISSION_GRANTED) {
                types |= android.content.pm.ServiceInfo.FOREGROUND_SERVICE_TYPE_CAMERA;
            }
            try {
                if (!call.getBoolean("active", false) || types == 0) context.stopService(service);
                else if (OdigoMessagingService.foreground) {
                    service.putExtra("types", types);
                    if (Build.VERSION.SDK_INT >= 26) context.startForegroundService(service);
                    else context.startService(service);
                }
                call.resolve();
            } catch (RuntimeException denied) {
                call.reject("Foreground call service unavailable");
            }
        });
    }

    private void restoreCallAudio(AudioManager audio) {
        if (previousAudioMode == null) return;
        if (Build.VERSION.SDK_INT >= 31) audio.clearCommunicationDevice();
        else audio.setSpeakerphoneOn(previousSpeaker);
        audio.setMode(previousAudioMode);
        previousAudioMode = null;
    }

    @PluginMethod public void callAudio(PluginCall call) {
        callHandler.post(() -> {
            AudioManager audio = getContext().getSystemService(AudioManager.class);
            try {
                if (!Boolean.TRUE.equals(call.getBoolean("active"))) {
                    restoreCallAudio(audio);
                    call.resolve();
                    return;
                }
                if (previousAudioMode == null) {
                    previousAudioMode = audio.getMode();
                    previousSpeaker = audio.isSpeakerphoneOn();
                    audio.setMode(AudioManager.MODE_IN_COMMUNICATION);
                }
                boolean speaker = Boolean.TRUE.equals(call.getBoolean("speaker"));
                if (Build.VERSION.SDK_INT >= 31) {
                    if (!speaker) audio.clearCommunicationDevice();
                    else {
                        for (AudioDeviceInfo device : audio.getAvailableCommunicationDevices()) {
                            if (device.getType() == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER &&
                                audio.setCommunicationDevice(device)) {
                                call.resolve();
                                return;
                            }
                        }
                        call.reject("Speaker unavailable");
                        return;
                    }
                } else audio.setSpeakerphoneOn(speaker);
                call.resolve();
            } catch (RuntimeException ex) {
                call.reject("Audio route unavailable");
            }
        });
    }

    @Override protected void handleOnDestroy() {
        stopCallTone();
        getContext().stopService(new Intent(getContext(), OdigoCallService.class));
        restoreCallAudio(getContext().getSystemService(AudioManager.class));
        super.handleOnDestroy();
    }

    @PluginMethod public void callOrigin(PluginCall call) {
        String origin = call.getString("origin", "");
        OdigoMessagingService.pushSettings(getContext()).edit().putString("callOrigin", origin).apply();
        call.resolve();
    }

    @PluginMethod public void pendingCall(PluginCall call) {
        JSObject payload = new JSObject();
        Intent intent = getActivity().getIntent();
        Uri uri = intent == null ? null : intent.getData();
        if (uri != null && "odigo".equals(uri.getScheme()) && "call".equals(uri.getHost()) && uri.getPathSegments().size() == 2) {
            var prefs = OdigoMessagingService.pushSettings(getContext());
            String id = uri.getPathSegments().get(0);
            String nonce = uri.getPathSegments().get(1);
            if (id.equals(prefs.getString("callId", "")) && nonce.equals(prefs.getString("callNonce", "")) &&
                call.getString("owner", "").equals(prefs.getString("account", "")) &&
                android.os.SystemClock.elapsedRealtime() < prefs.getLong("callUntil", 0)) {
                payload.put("id", id);
                prefs.edit().remove("callNonce").apply();
            }
            intent.setData(null);
        }
        call.resolve(payload);
    }

    @PluginMethod public void cancelCallNotice(PluginCall call) {
        String id = call.getString("id");
        if (id != null) OdigoCallNotification.cancel(getContext(), id);
        call.resolve();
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
            !binding.equals(prefs.getString("binding", ""))) {
            prefs.edit().remove("callNonce").apply();
            OdigoMessagingService.clearMessages(getContext());
        }
        prefs.edit().putString("account", account).putString("binding", binding).apply();
        call.resolve();
    }

    @PluginMethod public void clearPush(PluginCall call) {
        var prefs = OdigoMessagingService.pushSettings(getContext());
        JSObject result = new JSObject();
        result.put("device", prefs.getString("device", null));
        prefs.edit().remove("account").remove("binding").remove("callNonce").apply();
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
