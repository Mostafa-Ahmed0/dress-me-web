package io.github.mostafaahmed0.wardrobe;

import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import java.time.LocalDate;
import java.time.LocalTime;
import java.time.ZonedDateTime;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * The morning reminder: a notification at a time of day, with the outfit planned for it. Off until the user asks for
 * it in the profile. What it says comes from the page (src/ui/morning.ts) and stays on the phone.
 */
public final class Morning extends BroadcastReceiver {
    static final String RING = "ring";
    /** With it, the app opens on Today. */
    static final String TODAY = "today";
    private static final String CHANNEL = "morning";

    private static SharedPreferences kept(Context c) {
        return c.getSharedPreferences("morning", Context.MODE_PRIVATE);
    }

    private static NotificationManager notes(Context c) {
        return c.getSystemService(NotificationManager.class);
    }

    static boolean allowed(Context c) {
        return notes(c).areNotificationsEnabled();
    }

    /** "07:30", or "" for never. */
    static String time(Context c) {
        return kept(c).getString("at", "");
    }

    static void set(Context c, String at, String days) {
        boolean on = at.matches("([01]\\d|2[0-3]):[0-5]\\d");
        kept(c).edit().putString("at", on ? at : "").putString("days", on ? days : "{}").apply();
        schedule(c);
    }

    /** One at a time: each sets the next. It need not come to the minute, so no special permission is asked for. */
    private static void schedule(Context c) {
        PendingIntent ring = PendingIntent.getBroadcast(c, 0, new Intent(c, Morning.class).setAction(RING), PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        AlarmManager alarms = c.getSystemService(AlarmManager.class);
        alarms.cancel(ring);
        if (time(c).isEmpty()) return;
        ZonedDateTime now = ZonedDateTime.now(), next = now.with(LocalTime.parse(time(c)));
        if (!next.isAfter(now)) next = next.plusDays(1);
        alarms.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, next.toInstant().toEpochMilli(), ring);
    }

    /** It is time, or the phone was started, its clock changed or the app updated, which forget or move what was set. */
    @Override
    public void onReceive(Context c, Intent i) {
        if (RING.equals(i.getAction()) && !time(c).isEmpty() && allowed(c)) show(c);
        schedule(c);
    }

    private static void show(Context c) {
        String outfit = null;
        try {
            JSONObject days = new JSONObject(kept(c).getString("days", "{}"));
            String today = LocalDate.now().toString();
            if (days.has(today)) outfit = days.getString(today);
        } catch (JSONException e) { // then it names none
        }
        if (outfit != null && outfit.isEmpty()) return; // today's clothes are logged already
        NotificationChannel channel = new NotificationChannel(CHANNEL, c.getString(R.string.morning), NotificationManager.IMPORTANCE_DEFAULT);
        notes(c).createNotificationChannel(channel);
        String text = outfit != null ? outfit : c.getString(R.string.morning_any);
        Intent open = new Intent(c, MainActivity.class).putExtra(TODAY, true).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        notes(c).notify(1, new Notification.Builder(c, CHANNEL)
            .setSmallIcon(R.drawable.hanger)
            .setContentTitle(c.getString(outfit != null ? R.string.morning_planned : R.string.morning_open))
            .setContentText(text)
            .setStyle(new Notification.BigTextStyle().bigText(text))
            .setContentIntent(PendingIntent.getActivity(c, 0, open, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT))
            .setAutoCancel(true)
            .build());
    }
}
