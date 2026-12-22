package com.jinian.app;

import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;

import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.Calendar;
import java.util.HashSet;
import java.util.Set;

/**
 * 到点提醒：AlarmManager 精确闹钟 + 通知栏。
 *
 * 网页每次改动日程都会推全量计划上来，这里「撤掉上一批 → 按新计划重排」。
 * 闹钟用 RTC_WAKEUP，锁屏也会触发；Android 12+ 若没给「闹钟与提醒」权限则退化成
 * setAndAllowWhileIdle（可能有几分钟偏差，但总比不响好）。
 */
final class ReminderScheduler {

    static final String ACTION_REMIND = "com.jinian.app.REMIND";
    static final String CHANNEL_ID = "qd_reminders";
    static final String EXTRA_SCHEDULE_ID = "scheduleId";
    static final String EXTRA_TITLE = "title";
    static final String EXTRA_CONTENT = "content";
    static final String EXTRA_AT = "at";
    static final String EXTRA_WEEKLY = "daily";
    static final String EXTRA_UNTIL = "until";
    static final String EXTRA_ANNIVERSARY = "anniversary";

    private static final String PREFS = "qd_reminder_state";
    private static final String KEY_IDS = "request_codes";
    /** 最近一次网页推上来的计划，重启手机后靠它把闹钟补回来 */
    private static final String KEY_PLAN = "plan_json";

    private ReminderScheduler() {}

    /** 建通知渠道；重复调用无副作用 */
    static void ensureChannel(Context context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        if (manager == null) return;
        if (manager.getNotificationChannel(CHANNEL_ID) != null) return;
        NotificationChannel channel = new NotificationChannel(
                CHANNEL_ID, "到点提醒", NotificationManager.IMPORTANCE_HIGH);
        channel.setDescription("日程到点提醒");
        channel.enableVibration(true);
        // 锁屏也能看到日程标题与内容
        channel.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
        manager.createNotificationChannel(channel);
    }

    static boolean areNotificationsEnabled(Context context) {
        return NotificationManagerCompat.from(context).areNotificationsEnabled();
    }

    /**
     * 按网页推上来的全量计划重排；返回成功排上的条数。
     * 计划格式错误时返回 -1，并且不动已有闹钟，避免误清空有效提醒。
     */
    static int reschedule(Context context, String planJson) {
        JSONArray items;
        try {
            items = new JSONArray(planJson == null || planJson.trim().isEmpty() ? "[]" : planJson);
        } catch (Exception e) {
            return -1;
        }
        cancelAll(context);
        ensureChannel(context);
        prefs(context).edit().putString(KEY_PLAN, items.toString()).apply();
        int count = 0;
        long now = System.currentTimeMillis();
        for (int i = 0; i < items.length(); i++) {
            JSONObject item = items.optJSONObject(i);
            if (item == null) continue;
            String id = item.optString("id", "");
            if (id.isEmpty()) continue;
            // 通知点进来要定位的日程 id；旧格式计划没有这个字段，就从「日程id@日期」里截
            String scheduleId = item.optString("scheduleId", "");
            if (scheduleId.isEmpty()) {
                int split = id.indexOf('@');
                scheduleId = split > 0 ? id.substring(0, split) : id;
            }
            String title = item.optString("title", "记念");
            String content = item.optString("content", "");
            boolean daily = item.optBoolean("daily", false);
            boolean anniversary = item.optBoolean("anniversary", false);
            int hour = item.optInt("hour", 9);
            int minute = item.optInt("minute", 0);

            Calendar at = Calendar.getInstance();
            at.set(Calendar.YEAR, item.optInt("year", at.get(Calendar.YEAR)));
            at.set(Calendar.MONTH, Math.max(0, item.optInt("month", 1) - 1));
            at.set(Calendar.DAY_OF_MONTH, item.optInt("day", at.get(Calendar.DAY_OF_MONTH)));
            at.set(Calendar.HOUR_OF_DAY, hour);
            at.set(Calendar.MINUTE, minute);
            at.set(Calendar.SECOND, 0);
            at.set(Calendar.MILLISECOND, 0);

            long until = 0L;
            JSONObject untilObj = item.optJSONObject("until");
            if (untilObj != null) {
                Calendar u = Calendar.getInstance();
                u.set(Calendar.YEAR, untilObj.optInt("year", 1970));
                u.set(Calendar.MONTH, Math.max(0, untilObj.optInt("month", 1) - 1));
                u.set(Calendar.DAY_OF_MONTH, untilObj.optInt("day", 1));
                u.set(Calendar.HOUR_OF_DAY, 23);
                u.set(Calendar.MINUTE, 59);
                u.set(Calendar.SECOND, 59);
                until = u.getTimeInMillis();
            }

            if (daily) {
                while (at.getTimeInMillis() <= now) {
                    at.add(Calendar.DAY_OF_MONTH, 1);
                }
                if (until > 0 && at.getTimeInMillis() > until) continue;
            } else if (at.getTimeInMillis() <= now) {
                continue;
            }

            if (scheduleOne(context, scheduleId, title, content, at.getTimeInMillis(), daily, until, anniversary)) {
                count++;
            }
        }
        return count;
    }

    static boolean scheduleOne(Context context, String scheduleId, String title, String content,
                               long at, boolean daily, long until, boolean anniversary) {
        Context app = context.getApplicationContext();
        AlarmManager alarmManager = (AlarmManager) app.getSystemService(Context.ALARM_SERVICE);
        if (alarmManager == null) return false;
        // 纪念日与日程各自命名空间，避免同一 id 撞码
        int requestCode = ((anniversary ? "a:" : "s:") + scheduleId + "|" + at).hashCode();

        Intent intent = new Intent(app, ReminderReceiver.class)
                .setAction(ACTION_REMIND)
                .putExtra(EXTRA_SCHEDULE_ID, scheduleId)
                .putExtra(EXTRA_TITLE, title)
                .putExtra(EXTRA_CONTENT, content)
                .putExtra(EXTRA_AT, at)
                .putExtra(EXTRA_WEEKLY, daily)
                .putExtra(EXTRA_UNTIL, until)
                .putExtra(EXTRA_ANNIVERSARY, anniversary);
        PendingIntent pending = PendingIntent.getBroadcast(
                app, requestCode, intent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        if (pending == null) return false;

        boolean exact = canScheduleExactAlarms(app);
        try {
            if (exact) {
                alarmManager.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pending);
            } else {
                alarmManager.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pending);
            }
        } catch (SecurityException e) {
            alarmManager.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pending);
        }
        rememberId(app, requestCode);
        return true;
    }

    /**
     * Android 12+ 需要「闹钟与提醒」特殊权限才能排精确闹钟；
     * 低版本没有这个限制，直接视为可用。
     */
    static boolean canScheduleExactAlarms(Context context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return true;
        AlarmManager alarmManager = (AlarmManager) context.getApplicationContext()
                .getSystemService(Context.ALARM_SERVICE);
        return alarmManager != null && alarmManager.canScheduleExactAlarms();
    }

    /** 测试提醒：1 分钟后弹一条 */
    static boolean scheduleTest(Context context) {
        ensureChannel(context);
        return scheduleOne(context, "", "记念 · 测试提醒",
                "看到这条说明到点提醒已经通了。",
                System.currentTimeMillis() + 60_000L, false, 0L, false);
    }

    /** 重启 / 应用更新后闹钟会被系统清掉，用上次的计划重新排一遍 */
    static void rearmFromCache(Context context) {
        String plan = prefs(context).getString(KEY_PLAN, "");
        if (plan == null || plan.isEmpty()) return;
        reschedule(context, plan);
    }

    static void cancelAll(Context context) {
        Context app = context.getApplicationContext();
        AlarmManager alarmManager = (AlarmManager) app.getSystemService(Context.ALARM_SERVICE);
        Set<String> ids = prefs(app).getStringSet(KEY_IDS, new HashSet<String>());
        if (alarmManager == null) return;
        Intent intent = new Intent(app, ReminderReceiver.class).setAction(ACTION_REMIND);
        for (String raw : ids) {
            int requestCode;
            try {
                requestCode = Integer.parseInt(raw);
            } catch (NumberFormatException e) {
                continue;
            }
            PendingIntent pending = PendingIntent.getBroadcast(
                    app, requestCode, intent,
                    PendingIntent.FLAG_NO_CREATE | PendingIntent.FLAG_IMMUTABLE);
            if (pending != null) {
                alarmManager.cancel(pending);
                pending.cancel();
            }
        }
        prefs(app).edit().remove(KEY_IDS).apply();
    }

    static void postNotification(Context context, String scheduleId, String title, String content,
                                 long at, boolean anniversary) {
        Context app = context.getApplicationContext();
        ensureChannel(app);
        if (!areNotificationsEnabled(app)) return;

        // 加一个 action，和桌面卡片点击（无 action，requestCode 用 widgetId）的 PendingIntent 区分开，
        // 避免两者的 filterEquals 恰好撞上时互相覆盖点击 extras
        Intent open = new Intent(app, MainActivity.class)
                .setAction("com.jinian.app.REMINDER_OPEN")
                .setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP)
                .putExtra(EXTRA_SCHEDULE_ID, scheduleId)
                .putExtra(EXTRA_ANNIVERSARY, anniversary);
        // 同一分钟多条日程时，光用 at 当通知 id 会互相覆盖；带上所属记录 id 与类型才唯一
        String idBase = (anniversary ? "a:" : "s:")
                + (scheduleId == null || scheduleId.isEmpty() ? "test|" : scheduleId + "|") + at;
        int notificationId = idBase.hashCode();
        PendingIntent contentIntent = PendingIntent.getActivity(
                app, notificationId, open,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);

        NotificationCompat.Builder builder = new NotificationCompat.Builder(app, CHANNEL_ID)
                .setSmallIcon(android.R.drawable.ic_lock_idle_alarm)
                .setContentTitle(title == null || title.isEmpty() ? "记念" : title)
                .setContentText(content == null ? "" : content)
                .setStyle(new NotificationCompat.BigTextStyle().bigText(content == null ? "" : content))
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setCategory(NotificationCompat.CATEGORY_REMINDER)
                .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
                .setDefaults(NotificationCompat.DEFAULT_SOUND | NotificationCompat.DEFAULT_VIBRATE)
                .setAutoCancel(true)
                .setWhen(at)
                .setShowWhen(true)
                .setContentIntent(contentIntent);

        try {
            NotificationManagerCompat.from(app).notify(notificationId, builder.build());
        } catch (SecurityException ignored) {
            // 没给通知权限就不弹
        }
    }

    private static SharedPreferences prefs(Context context) {
        return context.getApplicationContext()
                .getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    private static void rememberId(Context context, int requestCode) {
        SharedPreferences pref = prefs(context);
        Set<String> ids = new HashSet<>(pref.getStringSet(KEY_IDS, new HashSet<String>()));
        ids.add(String.valueOf(requestCode));
        pref.edit().putStringSet(KEY_IDS, ids).apply();
    }
}
