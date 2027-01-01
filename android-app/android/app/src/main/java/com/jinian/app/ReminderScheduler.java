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

import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalTime;
import java.time.ZoneId;
import java.time.ZonedDateTime;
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
    /** 备份提醒（计划条目带 backup:true）：点通知打开设置页的备份区域 */
    static final String EXTRA_BACKUP = "backup";
    static final String EXTRA_HOUR = "hour";
    static final String EXTRA_MINUTE = "minute";
    /** 专注/休息到点独立提醒：独立 Action + 独立 requestCode + 独立偏好键，不进入日程提醒的 KEY_IDS，全量重排不会清掉它 */
    static final String ACTION_FOCUS_TIMER_END = "com.jinian.app.FOCUS_TIMER_END";
    static final String EXTRA_FOCUS_TIMER_END = "focusTimerEnd";
    private static final int FOCUS_TIMER_REQUEST_CODE = 0x0F0C0502;
    private static final int FOCUS_TIMER_NOTIFICATION_ID = 0x0F0C0501;
    private static final String KEY_FOCUS_AT = "focus_end_at";
    private static final String KEY_FOCUS_TITLE = "focus_end_title";
    private static final String KEY_FOCUS_CONTENT = "focus_end_content";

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
        channel.setDescription("日程、专注与休息到点提醒");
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
     * 同步方法：桥接线程 / 广播接收器 / 测试提醒共用一把锁，避免 cancelAll 竞态残留闹钟。
     */
    static synchronized int reschedule(Context context, String planJson) {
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
            boolean backup = item.optBoolean("backup", false) && !daily && !anniversary;
            int hour = item.optInt("hour", 9);
            int minute = item.optInt("minute", 0);
            long until = untilOf(item);
            long atMillis;
            if (daily) {
                int year = item.optInt("year", Calendar.getInstance().get(Calendar.YEAR));
                int month = item.optInt("month", 1);
                int day = item.optInt("day", 1);
                long first = firstDailyAt(year, month, day, hour, minute, now);
                if (first <= 0L) continue;
                if (until > 0 && first > until) continue;
                atMillis = first;
            } else {
                Calendar at = Calendar.getInstance();
                at.set(Calendar.YEAR, item.optInt("year", at.get(Calendar.YEAR)));
                at.set(Calendar.MONTH, Math.max(0, item.optInt("month", 1) - 1));
                at.set(Calendar.DAY_OF_MONTH, item.optInt("day", at.get(Calendar.DAY_OF_MONTH)));
                at.set(Calendar.HOUR_OF_DAY, hour);
                at.set(Calendar.MINUTE, minute);
                at.set(Calendar.SECOND, 0);
                at.set(Calendar.MILLISECOND, 0);
                atMillis = at.getTimeInMillis();
                if (atMillis <= now) continue;
            }

            if (scheduleOne(context, scheduleId, title, content, atMillis, daily, until,
                    anniversary, hour, minute, backup)) {
                count++;
            }
        }
        return count;
    }

    static synchronized boolean scheduleOne(Context context, String scheduleId, String title, String content,
                                            long at, boolean daily, long until, boolean anniversary) {
        Calendar base = Calendar.getInstance();
        base.setTimeInMillis(at);
        return scheduleOne(context, scheduleId, title, content, at, daily, until, anniversary,
                base.get(Calendar.HOUR_OF_DAY), base.get(Calendar.MINUTE));
    }

    static synchronized boolean scheduleOne(Context context, String scheduleId, String title, String content,
                                            long at, boolean daily, long until, boolean anniversary,
                                            int hour, int minute) {
        return scheduleOne(context, scheduleId, title, content, at, daily, until, anniversary, hour, minute, false);
    }

    static synchronized boolean scheduleOne(Context context, String scheduleId, String title, String content,
                                            long at, boolean daily, long until, boolean anniversary,
                                            int hour, int minute, boolean backup) {
        Context app = context.getApplicationContext();
        AlarmManager alarmManager = (AlarmManager) app.getSystemService(Context.ALARM_SERVICE);
        if (alarmManager == null) return false;
        // 纪念日、日程与备份提醒各自命名空间，避免同一 id 撞码
        int requestCode = ((backup ? "b:" : anniversary ? "a:" : "s:") + scheduleId + "|" + at).hashCode();

        Intent intent = new Intent(app, ReminderReceiver.class)
                .setAction(ACTION_REMIND)
                .putExtra(EXTRA_SCHEDULE_ID, scheduleId)
                .putExtra(EXTRA_TITLE, title)
                .putExtra(EXTRA_CONTENT, content)
                .putExtra(EXTRA_AT, at)
                .putExtra(EXTRA_WEEKLY, daily)
                .putExtra(EXTRA_UNTIL, until)
                .putExtra(EXTRA_ANNIVERSARY, anniversary)
                .putExtra(EXTRA_BACKUP, backup)
                .putExtra(EXTRA_HOUR, hour)
                .putExtra(EXTRA_MINUTE, minute);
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
    static synchronized boolean scheduleTest(Context context) {
        ensureChannel(context);
        return scheduleOne(context, "", "记念 · 测试提醒",
                "看到这条说明到点提醒已经通了。",
                System.currentTimeMillis() + 60_000L, false, 0L, false);
    }

    /**
     * 登记专注/休息到点提醒（独立于日程提醒全量计划）：载荷 JSON { at, title, content }。
     * at 需晚于当前 500ms（与前端 focusTimerEndNotification 阈值一致）；系统通知关闭时不登记返回 false。
     */
    static synchronized boolean setFocusTimerEnd(Context context, String payloadJson) {
        JSONObject payload;
        try {
            payload = new JSONObject(payloadJson == null ? "" : payloadJson);
        } catch (Exception e) {
            return false;
        }
        long at = payload.optLong("at", 0L);
        long now = System.currentTimeMillis();
        // 覆盖上一次登记：先撤旧闹钟/旧通知，避免暂停重开后残留
        clearFocusTimerEnd(context);
        if (at <= now + 500L) return false;
        String title = payload.optString("title", "");
        if (title == null || title.isEmpty()) title = "专注完成";
        String content = payload.optString("content", "");
        if (!areNotificationsEnabled(context)) return false;
        if (!scheduleFocusTimerAlarm(context, at, title, content)) return false;
        prefs(context).edit()
                .putLong(KEY_FOCUS_AT, at)
                .putString(KEY_FOCUS_TITLE, title)
                .putString(KEY_FOCUS_CONTENT, content)
                .apply();
        return true;
    }

    /** 撤销当前登记的专注到点提醒（暂停/重置/已完成时调用）；不影响任何日程提醒 */
    static synchronized void clearFocusTimerEnd(Context context) {
        Context app = context.getApplicationContext();
        AlarmManager alarmManager = (AlarmManager) app.getSystemService(Context.ALARM_SERVICE);
        if (alarmManager != null) {
            try {
                Intent intent = new Intent(app, ReminderReceiver.class).setAction(ACTION_FOCUS_TIMER_END);
                PendingIntent pending = PendingIntent.getBroadcast(
                        app, FOCUS_TIMER_REQUEST_CODE, intent,
                        PendingIntent.FLAG_NO_CREATE | PendingIntent.FLAG_IMMUTABLE);
                if (pending != null) {
                    alarmManager.cancel(pending);
                    pending.cancel();
                }
            } catch (Exception ignored) {
            }
        }
        prefs(app).edit()
                .remove(KEY_FOCUS_AT)
                .remove(KEY_FOCUS_TITLE)
                .remove(KEY_FOCUS_CONTENT)
                .apply();
        try {
            NotificationManagerCompat.from(app).cancel(FOCUS_TIMER_NOTIFICATION_ID);
        } catch (Exception ignored) {
        }
    }

    private static boolean scheduleFocusTimerAlarm(Context context, long at, String title, String content) {
        Context app = context.getApplicationContext();
        AlarmManager alarmManager = (AlarmManager) app.getSystemService(Context.ALARM_SERVICE);
        if (alarmManager == null) return false;
        Intent intent = new Intent(app, ReminderReceiver.class)
                .setAction(ACTION_FOCUS_TIMER_END)
                .putExtra(EXTRA_FOCUS_TIMER_END, true)
                .putExtra(EXTRA_TITLE, title)
                .putExtra(EXTRA_CONTENT, content)
                .putExtra(EXTRA_AT, at);
        PendingIntent pending = PendingIntent.getBroadcast(
                app, FOCUS_TIMER_REQUEST_CODE, intent,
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
        return true;
    }

    /** 专注到点闹钟触发：弹一条本地通知（固定通知 id，可与 clearFocusTimerEnd 对应撤回），点通知进专注页 */
    static synchronized void onFocusTimerAlarm(Context context, Intent intent) {
        Context app = context.getApplicationContext();
        String title = intent == null ? null : intent.getStringExtra(EXTRA_TITLE);
        String content = intent == null ? null : intent.getStringExtra(EXTRA_CONTENT);
        long at = intent == null ? System.currentTimeMillis()
                : intent.getLongExtra(EXTRA_AT, System.currentTimeMillis());
        prefs(app).edit()
                .remove(KEY_FOCUS_AT)
                .remove(KEY_FOCUS_TITLE)
                .remove(KEY_FOCUS_CONTENT)
                .apply();
        ensureChannel(app);
        if (!areNotificationsEnabled(app)) return;
        Intent open = new Intent(app, MainActivity.class)
                .setAction("com.jinian.app.FOCUS_TIMER_OPEN")
                .setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP)
                .putExtra(EXTRA_FOCUS_TIMER_END, true)
                .putExtra(MainActivity.EXTRA_LAUNCH_NONCE,
                        "f:" + at + ":" + System.currentTimeMillis());
        PendingIntent contentIntent = PendingIntent.getActivity(
                app, FOCUS_TIMER_NOTIFICATION_ID, open,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        NotificationCompat.Builder builder = new NotificationCompat.Builder(app, CHANNEL_ID)
                .setSmallIcon(android.R.drawable.ic_lock_idle_alarm)
                .setContentTitle(title == null || title.isEmpty() ? "专注完成" : title)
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
            NotificationManagerCompat.from(app).notify(FOCUS_TIMER_NOTIFICATION_ID, builder.build());
        } catch (SecurityException ignored) {
        }
    }

    /** 重启 / 应用更新后闹钟会被系统清掉，用上次的计划重新排一遍 */
    static synchronized void rearmFromCache(Context context) {
        String plan = prefs(context).getString(KEY_PLAN, "");
        if (plan != null && !plan.isEmpty()) {
            reschedule(context, plan);
        }
        rearmFocusTimerEnd(context);
    }

    /** 重启后把尚未到点的专注提醒补排回来（与日程计划互不影响） */
    private static synchronized void rearmFocusTimerEnd(Context context) {
        SharedPreferences pref = prefs(context);
        long at = pref.getLong(KEY_FOCUS_AT, 0L);
        if (at <= 0L) return;
        if (at <= System.currentTimeMillis() + 500L) {
            clearFocusTimerEnd(context);
            return;
        }
        String title = pref.getString(KEY_FOCUS_TITLE, "专注完成");
        String content = pref.getString(KEY_FOCUS_CONTENT, "");
        scheduleFocusTimerAlarm(context, at,
                title == null || title.isEmpty() ? "专注完成" : title,
                content == null ? "" : content);
    }

    static synchronized void cancelAll(Context context) {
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

    /**
     * 闹钟到点统一入口（同步执行）：先弹通知；每天重复的提醒再按最新计划排下一次。
     * 与 reschedule 互斥，并校验计划里仍存在同一 daily 条目、时间未改，避免把已删除/已改时间的旧计划加回来。
     */
    static synchronized void onAlarm(Context context, String scheduleId, String title, String content,
                                     long at, boolean daily, long until, boolean anniversary,
                                     int hour, int minute) {
        onAlarm(context, scheduleId, title, content, at, daily, until, anniversary, hour, minute, false);
    }

    static synchronized void onAlarm(Context context, String scheduleId, String title, String content,
                                     long at, boolean daily, long until, boolean anniversary,
                                     int hour, int minute, boolean backup) {
        postNotification(context, scheduleId, title, content, at, anniversary, daily, backup);
        if (!daily) return;

        JSONObject planned = findDailyPlan(context, scheduleId, anniversary);
        if (planned == null) return;
        int planHour = planned.optInt("hour", 9);
        int planMinute = planned.optInt("minute", 0);
        if (hour >= 0 && minute >= 0 && (hour != planHour || minute != planMinute)) {
            // 计划里的提醒时间已经变了，交给 reschedule 排新的，不要再用旧时间排下一次
            return;
        }
        int nextHour = hour >= 0 ? hour : planHour;
        int nextMinute = minute >= 0 ? minute : planMinute;
        long nextUntil = untilOf(planned);
        String nextTitle = planned.optString("title", title);
        String nextContent = planned.optString("content", content);

        // 按日期 + 原始墙钟时间重建下一次，避免夏令时春令时当天被规范化后永久漂移；
        // 同时一直推到当前时间之后，别补发因省电/Doze 晚触发的过期提醒
        long nextAt = nextDailyAt(at, nextHour, nextMinute, System.currentTimeMillis());
        try {
            int py = planned.optInt("year", 1970);
            int pm = Math.max(1, Math.min(12, planned.optInt("month", 1)));
            int pd = planned.optInt("day", 1);
            LocalDate plannedDate = LocalDate.of(py, pm, pd);
            // 计划里的首个日期若被改到更晚，交给 reschedule 处理，别用旧闹钟节奏提前续排
            if (plannedDate.isAfter(dateOf(nextAt))) return;
        } catch (Exception ignored) {
        }
        if (nextUntil <= 0L || nextAt <= nextUntil) {
            scheduleOne(context, scheduleId, nextTitle, nextContent, nextAt, true, nextUntil,
                    anniversary, nextHour, nextMinute);
        }
    }

    static void postNotification(Context context, String scheduleId, String title, String content,
                                 long at, boolean anniversary, boolean daily, boolean backup) {
        Context app = context.getApplicationContext();
        ensureChannel(app);
        if (!areNotificationsEnabled(app)) return;

        // 加一个 action，和桌面卡片点击（无 action，requestCode 用 widgetId）的 PendingIntent 区分开，
        // 避免两者的 filterEquals 恰好撞上时互相覆盖点击 extras
        Intent open = new Intent(app, MainActivity.class)
                .setAction("com.jinian.app.REMINDER_OPEN")
                .setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP)
                .putExtra(EXTRA_SCHEDULE_ID, scheduleId)
                .putExtra(EXTRA_ANNIVERSARY, anniversary)
                .putExtra(EXTRA_BACKUP, backup)
                .putExtra(MainActivity.EXTRA_LAUNCH_NONCE,
                        "n:" + at + ":" + System.currentTimeMillis());
        // 同一分钟多条日程时，光用 at 当通知 id 会互相覆盖；带上所属记录 id 与类型才唯一。
        // 每日重复提醒用稳定的 id（不含当天时间戳），否则每天换 id 会在通知栏越堆越多。
        String idBase = (backup ? "b:" : anniversary ? "a:" : "s:")
                + (scheduleId == null || scheduleId.isEmpty() ? "test|" : scheduleId + "|")
                + (daily ? "daily" : String.valueOf(at));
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

    /** 从计划里的 y/m/d 墙钟时间出发，找到严格晚于 now 的第一次每日触发时间 */
    private static long firstDailyAt(int year, int month, int day, int hour, int minute, long now) {
        try {
            ZoneId zone = ZoneId.systemDefault();
            LocalTime time = LocalTime.of(clampHour(hour), clampMinute(minute));
            LocalDate date = LocalDate.of(year, month, day);
            ZonedDateTime trigger = ZonedDateTime.of(date, time, zone);
            while (trigger.toInstant().toEpochMilli() <= now) {
                date = date.plusDays(1);
                trigger = ZonedDateTime.of(date, time, zone);
            }
            return trigger.toInstant().toEpochMilli();
        } catch (Exception e) {
            return 0L;
        }
    }

    /** 以 at 的日期次日为起点，按原始墙钟时间找到严格晚于 now 的下一次每日触发时间 */
    private static long nextDailyAt(long at, int hour, int minute, long now) {
        ZoneId zone = ZoneId.systemDefault();
        LocalTime time = LocalTime.of(clampHour(hour), clampMinute(minute));
        LocalDate date = Instant.ofEpochMilli(at).atZone(zone).toLocalDate().plusDays(1);
        ZonedDateTime next = ZonedDateTime.of(date, time, zone);
        while (next.toInstant().toEpochMilli() <= now) {
            date = date.plusDays(1);
            next = ZonedDateTime.of(date, time, zone);
        }
        return next.toInstant().toEpochMilli();
    }

    private static LocalDate dateOf(long millis) {
        return Instant.ofEpochMilli(millis).atZone(ZoneId.systemDefault()).toLocalDate();
    }

    private static int clampHour(int hour) {
        return Math.max(0, Math.min(23, hour));
    }

    private static int clampMinute(int minute) {
        return Math.max(0, Math.min(59, minute));
    }

    /** 计划里 until 日期（当天 23:59:59）；没有则返回 0 */
    private static long untilOf(JSONObject item) {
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
        return until;
    }

    /** 从最近一次下发的计划里找同一 scheduleId 的 daily 条目；找不到说明已删除或不再每天重复 */
    private static JSONObject findDailyPlan(Context context, String scheduleId, boolean anniversary) {
        if (scheduleId == null || scheduleId.isEmpty()) return null;
        String plan = prefs(context).getString(KEY_PLAN, "");
        if (plan == null || plan.isEmpty()) return null;
        try {
            JSONArray items = new JSONArray(plan);
            for (int i = 0; i < items.length(); i++) {
                JSONObject item = items.optJSONObject(i);
                if (item == null) continue;
                if (!item.optBoolean("daily", false)) continue;
                if (item.optBoolean("anniversary", false) != anniversary) continue;
                String sid = item.optString("scheduleId", "");
                if (sid.isEmpty()) {
                    String id = item.optString("id", "");
                    int split = id.indexOf('@');
                    sid = split > 0 ? id.substring(0, split) : id;
                }
                if (scheduleId.equals(sid)) return item;
            }
        } catch (Exception ignored) {
        }
        return null;
    }

    private static synchronized void rememberId(Context context, int requestCode) {
        SharedPreferences pref = prefs(context);
        Set<String> ids = new HashSet<>(pref.getStringSet(KEY_IDS, new HashSet<String>()));
        ids.add(String.valueOf(requestCode));
        pref.edit().putStringSet(KEY_IDS, ids).apply();
    }
}
