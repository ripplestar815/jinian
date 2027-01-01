package com.jinian.app;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/**
 * 闹钟到点：弹通知；每天打卡类提醒顺手把下一次也排上。
 */
public class ReminderReceiver extends BroadcastReceiver {

    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent == null) return;
        if (ReminderScheduler.ACTION_FOCUS_TIMER_END.equals(intent.getAction())) {
            ReminderScheduler.onFocusTimerAlarm(context, intent);
            return;
        }
        String scheduleId = intent.getStringExtra(ReminderScheduler.EXTRA_SCHEDULE_ID);
        String title = intent.getStringExtra(ReminderScheduler.EXTRA_TITLE);
        String content = intent.getStringExtra(ReminderScheduler.EXTRA_CONTENT);
        long at = intent.getLongExtra(ReminderScheduler.EXTRA_AT, System.currentTimeMillis());
        boolean daily = intent.getBooleanExtra(ReminderScheduler.EXTRA_WEEKLY, false);
        long until = intent.getLongExtra(ReminderScheduler.EXTRA_UNTIL, 0L);
        boolean anniversary = intent.getBooleanExtra(ReminderScheduler.EXTRA_ANNIVERSARY, false);
        boolean backup = intent.getBooleanExtra(ReminderScheduler.EXTRA_BACKUP, false);
        int hour = intent.getIntExtra(ReminderScheduler.EXTRA_HOUR, -1);
        int minute = intent.getIntExtra(ReminderScheduler.EXTRA_MINUTE, -1);

        ReminderScheduler.onAlarm(context, scheduleId, title, content, at, daily, until,
                anniversary, hour, minute, backup);
    }
}
