package io.github.jackgraddon.tumult;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.media.AudioAttributes;
import android.media.RingtoneManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    /** Must match NOTIFICATION_CHANNEL_ID in packages/core's notification tracker. */
    private static final String MESSAGES_CHANNEL_ID = "tumult-messages";

    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        ensureMessagesChannel();
    }

    /**
     * Create the messages channel with the user's default notification sound.
     *
     * The LocalNotifications plugin can only point a channel at a sound bundled
     * in res/raw, so the system default has to be set here, natively. Channel
     * settings are immutable once created, hence the versioned id: an install
     * that already has an older channel keeps its old (silent) settings. The
     * legacy channel is removed so the system settings do not list two.
     */
    private void ensureMessagesChannel() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager manager = getSystemService(NotificationManager.class);
        if (manager == null) return;

        manager.deleteNotificationChannel("tumult");

        NotificationChannel channel = new NotificationChannel(
            MESSAGES_CHANNEL_ID,
            "Tumult messages",
            NotificationManager.IMPORTANCE_HIGH
        );
        channel.setDescription("New messages in Tumult");
        channel.enableVibration(true);
        Uri sound = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION);
        if (sound != null) {
            channel.setSound(
                sound,
                new AudioAttributes.Builder()
                    .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                    .setUsage(AudioAttributes.USAGE_NOTIFICATION)
                    .build()
            );
        }
        manager.createNotificationChannel(channel);
    }
}
