package com.jinian.app;

import android.app.Application;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;

/**
 * 记念 · 应用进程入口。
 *
 * 桌面卡片跟随系统深浅色时，布局引用 values-night 资源、桌面重绘即变色；
 * 这里再监听配置变化主动刷新卡片，兜住桌面不重绘、进程还活着的场景。
 */
public class JinianApplication extends Application {

    @Override
    public void onCreate() {
        super.onCreate();
        // 系统广播：不导出即可；registerReceiver 三参重载自 API 26 起可用（minSdk 26）
        registerReceiver(
                new BroadcastReceiver() {
                    @Override
                    public void onReceive(Context context, Intent intent) {
                        TodayWidgetProvider.refreshAll(context);
                        AnniversaryWidgetProvider.refreshAll(context);
                    }
                },
                new IntentFilter(Intent.ACTION_CONFIGURATION_CHANGED),
                Context.RECEIVER_NOT_EXPORTED);
    }
}
