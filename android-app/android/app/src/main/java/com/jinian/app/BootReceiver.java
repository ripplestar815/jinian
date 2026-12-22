package com.jinian.app;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/**
 * 手机重启、应用被更新之后，系统的闹钟会全部清掉。
 * 拿上次推上来的计划补排一遍，用户不开应用也能继续收到提醒。
 */
public class BootReceiver extends BroadcastReceiver {

    @Override
    public void onReceive(Context context, Intent intent) {
        if (context == null || intent == null) return;
        String action = intent.getAction();
        if (Intent.ACTION_DATE_CHANGED.equals(action)) {
            // 跨天只需要刷新卡片上原生计算的天数；不要在这里重排闹钟——
            // 零点重排会先 cancelAll，把正好设在 00:00 的一次性提醒取消并因已过点而丢掉
            TodayWidgetProvider.refreshAll(context);
            AnniversaryWidgetProvider.refreshAll(context);
            return;
        }
        if (Intent.ACTION_BOOT_COMPLETED.equals(action)
                || Intent.ACTION_MY_PACKAGE_REPLACED.equals(action)
                || Intent.ACTION_TIME_CHANGED.equals(action)
                || Intent.ACTION_TIMEZONE_CHANGED.equals(action)) {
            ReminderScheduler.rearmFromCache(context);
            TodayWidgetProvider.refreshAll(context);
            AnniversaryWidgetProvider.refreshAll(context);
        }
    }
}
