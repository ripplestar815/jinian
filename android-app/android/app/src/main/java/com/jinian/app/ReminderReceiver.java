package com.jinian.app;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

import java.util.Calendar;

/**
 * 闹钟到点：弹通知；每天打卡类提醒顺手把下一次也排上。
 */
public class ReminderReceiver extends BroadcastReceiver {

    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent == null) return;
        String scheduleId = intent.getStringExtra(ReminderScheduler.EXTRA_SCHEDULE_ID);
        String title = intent.getStringExtra(ReminderScheduler.EXTRA_TITLE);
        String content = intent.getStringExtra(ReminderScheduler.EXTRA_CONTENT);
        long at = intent.getLongExtra(ReminderScheduler.EXTRA_AT, System.currentTimeMillis());
        boolean daily = intent.getBooleanExtra(ReminderScheduler.EXTRA_WEEKLY, false);
        long until = intent.getLongExtra(ReminderScheduler.EXTRA_UNTIL, 0L);
        boolean anniversary = intent.getBooleanExtra(ReminderScheduler.EXTRA_ANNIVERSARY, false);

        ReminderScheduler.postNotification(context, scheduleId, title, content, at, anniversary);

        if (daily) {
            Calendar next = Calendar.getInstance();
            next.setTimeInMillis(at);
            next.add(Calendar.DAY_OF_MONTH, 1);
            long nextAt = next.getTimeInMillis();
            if (until <= 0L || nextAt <= until) {
                ReminderScheduler.scheduleOne(context, scheduleId, title, content, nextAt, true, until, anniversary);
            }
        }
    }
}