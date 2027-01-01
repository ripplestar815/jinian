package com.jinian.app;

import android.Manifest;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.view.Window;
import android.webkit.WebView;

import androidx.annotation.NonNull;
import androidx.core.app.ActivityCompat;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;

import com.getcapacitor.BridgeActivity;

import org.json.JSONObject;

public class MainActivity extends BridgeActivity {

    private static final int REQ_NOTIFICATION = 1001;
    private static final int REQ_STORAGE = 1003;
    static final String EXTRA_LAUNCH_NONCE = "com.jinian.app.LAUNCH_NONCE";
    private static final String KEY_LAST_LAUNCH_SIG = "qd_last_launch_sig";
    private static final String KEY_INITIAL_LAUNCH_SIG = "qd_initial_launch_sig";
    private static final String KEY_PENDING_LAUNCH = "qd_pending_launch";

    /** 点通知进来要看的日程（冷启动先存着，网页启动后 take 取走） */
    private static volatile String pendingLaunch = "";
    private QuickDoJsBridge jsBridge;
    private boolean bridgeLoading = false;
    /** 首次启动时的基础 Intent 签名与最近一次处理的签名：系统恢复时命中任一即视为旧 Intent 重放 */
    private String initialLaunchSig = "";
    private String lastLaunchSig = "";
    private volatile int lastTopInsetDp = 0;
    private volatile int lastBottomInsetDp = 0;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        if (savedInstanceState != null) {
            initialLaunchSig = savedInstanceState.getString(KEY_INITIAL_LAUNCH_SIG, "");
            lastLaunchSig = savedInstanceState.getString(KEY_LAST_LAUNCH_SIG, "");
            String savedPending = savedInstanceState.getString(KEY_PENDING_LAUNCH, "");
            if (savedPending != null && !savedPending.isEmpty()) {
                // 页面还没 take 进程就被回收：把待消费的跳转载荷一起恢复，避免永久丢失
                setPendingLaunch(savedPending);
            }
        }
        // BridgeActivity.onCreate 内部会调用 onNewIntent(getIntent())；这里标记一下，统一交给 onCreate 处理
        bridgeLoading = true;
        super.onCreate(savedInstanceState);
        bridgeLoading = false;
        configureSystemBars(false);
        ReminderScheduler.ensureChannel(this);
        WebView webView = getBridge() == null ? null : getBridge().getWebView();
        if (webView != null) {
            jsBridge = new QuickDoJsBridge(this, webView);
            webView.addJavascriptInterface(jsBridge, "QuickDoNative");
            setupWindowInsetsBridge(webView);
        }
        Intent launch = getIntent();
        if (savedInstanceState == null && !hasLaunchExtras(launch)) {
            // 普通启动（桌面图标/最近任务）没有带跳转目标：清掉上次可能没被消费的陈旧载荷
            clearPendingLaunch();
        }
        QuickDoJsBridge.sweepOldShareFiles(this);
        handleLaunchIntent(launch, false);
    }

    @Override
    public void onResume() {
        super.onResume();
        // 分享面板关闭/切回前台时顺手清掉超过 10 分钟的历史分享临时图，避免缓存堆积
        QuickDoJsBridge.sweepOldShareFiles(this);
    }

    /** 配置全屏沉浸式状态栏/导航栏图标亮暗色，避免浅色背景下状态栏文字看不清 */
    void configureSystemBars(boolean isDarkTheme) {
        Window window = getWindow();
        if (window == null) return;
        WindowCompat.setDecorFitsSystemWindows(window, false);
        window.setStatusBarColor(Color.TRANSPARENT);
        window.setNavigationBarColor(Color.TRANSPARENT);
        View decorView = window.getDecorView();
        WindowInsetsControllerCompat controller =
                WindowCompat.getInsetsController(window, decorView);
        if (controller != null) {
            controller.setAppearanceLightStatusBars(!isDarkTheme);
            controller.setAppearanceLightNavigationBars(!isDarkTheme);
        }
    }

    /**
     * Android 15+ (targetSdk 35+) 强制 Edge-to-Edge 下部分 WebView 的 env(safe-area-inset-top)
     * 仍返回 0px；通过 WindowInsets 精确测量状态栏高度并写入 CSS 自定义属性 --android-safe-top。
     */
    private void setupWindowInsetsBridge(WebView webView) {
        ViewCompat.setOnApplyWindowInsetsListener(webView, (v, windowInsets) -> {
            Insets bars = windowInsets.getInsets(
                    WindowInsetsCompat.Type.statusBars() | WindowInsetsCompat.Type.displayCutout());
            Insets nav = windowInsets.getInsets(WindowInsetsCompat.Type.navigationBars());
            float density = getResources().getDisplayMetrics().density;
            int topDp = Math.round(bars.top / Math.max(1f, density));
            int bottomDp = Math.round(nav.bottom / Math.max(1f, density));
            lastTopInsetDp = topDp;
            lastBottomInsetDp = bottomDp;
            pushSafeAreaVars(webView, topDp, bottomDp);
            return windowInsets;
        });
        ViewCompat.requestApplyInsets(webView);
        webView.postDelayed(() -> pushSafeAreaVars(webView, lastTopInsetDp, lastBottomInsetDp), 250);
        webView.postDelayed(() -> pushSafeAreaVars(webView, lastTopInsetDp, lastBottomInsetDp), 800);
    }

    private void pushSafeAreaVars(WebView webView, int topDp, int bottomDp) {
        if (webView == null) return;
        String js = "document.documentElement.style.setProperty('--android-safe-top','" + topDp + "px');"
                + "document.documentElement.style.setProperty('--android-safe-bottom','" + bottomDp + "px');";
        webView.post(() -> {
            try {
                webView.evaluateJavascript(js, null);
            } catch (Exception ignored) {
            }
        });
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        if (bridgeLoading) return;
        handleLaunchIntent(intent, true);
    }

    /** 通知里带了 qdScheduleId / 点桌面卡片进来 就记下来；热启动直接推给页面 */
    private void handleLaunchIntent(Intent intent, boolean pushToWeb) {
        if (intent == null) return;
        if ((intent.getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0) {
            // 从最近任务恢复旧任务：不要重放当时带进来的通知/卡片跳转
            clearLaunchExtras(intent);
            return;
        }
        String payload;
        boolean fromTodayWidget = false;
        boolean fromAnniversaryWidget = false;
        try {
            JSONObject json = new JSONObject();
            if (intent.getBooleanExtra(ReminderScheduler.EXTRA_FOCUS_TIMER_END, false)) {
                // 点专注结束通知进来：切到专注页
                json.put("scheduleId", "");
                json.put("date", "");
                json.put("openFocus", true);
            } else if (intent.getBooleanExtra(AnniversaryWidgetProvider.EXTRA_OPEN_ANNIVERSARY, false)) {
                // 点纪念日卡片进来：切到「纪念」并打开对应那条（空 id 时只切页）
                fromAnniversaryWidget = true;
                String anniversaryId = intent.getStringExtra(AnniversaryWidgetProvider.EXTRA_ANNIVERSARY_ID);
                json.put("scheduleId", "");
                json.put("date", "");
                json.put("openAnniversary", true);
                json.put("anniversaryId", anniversaryId == null ? "" : anniversaryId);
            } else if (intent.getBooleanExtra(TodayWidgetProvider.EXTRA_OPEN_TODAY, false)) {
                fromTodayWidget = true;
                json.put("scheduleId", "");
                json.put("date", "");
                json.put("openToday", true);
            } else {
                String scheduleId = intent.getStringExtra(ReminderScheduler.EXTRA_SCHEDULE_ID);
                if (scheduleId == null || scheduleId.isEmpty()) {
                    clearLaunchExtras(intent);
                    return;
                }
                if (intent.getBooleanExtra(ReminderScheduler.EXTRA_BACKUP, false)) {
                    // 点备份提醒通知进来：打开设置页的备份区域
                    json.put("scheduleId", "");
                    json.put("date", "");
                    json.put("openSettings", true);
                } else if (intent.getBooleanExtra(ReminderScheduler.EXTRA_ANNIVERSARY, false)) {
                    // 点纪念日提醒通知进来：打开纪念日详情
                    json.put("scheduleId", "");
                    json.put("date", "");
                    json.put("openAnniversary", true);
                    json.put("anniversaryId", scheduleId);
                } else {
                    json.put("scheduleId", scheduleId);
                    json.put("date", "");
                }
            }
            payload = json.toString();
        } catch (Exception e) {
            clearLaunchExtras(intent);
            return;
        }
        String nonce = intent.getStringExtra(EXTRA_LAUNCH_NONCE);
        String signature = payload + "|" + (nonce == null ? "" : nonce);
        // 消费掉这次 Intent 的跳转标记：Activity 重建（如系统字号变化）时不要重复打开旧详情
        clearLaunchExtras(intent);
        if (!pushToWeb && (signature.equals(lastLaunchSig) || signature.equals(initialLaunchSig))) {
            return;
        }
        if (initialLaunchSig.isEmpty()) initialLaunchSig = signature;
        lastLaunchSig = signature;
        setPendingLaunch(payload);
        // 卡片点完换一枚 nonce：下次点卡片是新跳转，系统恢复重放旧 Intent 才不会被误当成新点击
        if (fromTodayWidget) {
            try {
                TodayWidgetProvider.refreshAll(this);
            } catch (Exception ignored) {
            }
        }
        if (fromAnniversaryWidget) {
            try {
                AnniversaryWidgetProvider.refreshAll(this);
            } catch (Exception ignored) {
            }
        }
        if (pushToWeb && jsBridge != null) {
            // 是否清空 pending 由 pushLaunch 确认页面已收到后再做；页面还没注册 __qdLaunch 时保留给启动后 take
            jsBridge.pushLaunch(payload);
        }
    }

    private static boolean hasLaunchExtras(Intent intent) {
        if (intent == null) return false;
        return intent.getBooleanExtra(AnniversaryWidgetProvider.EXTRA_OPEN_ANNIVERSARY, false)
                || intent.getBooleanExtra(TodayWidgetProvider.EXTRA_OPEN_TODAY, false)
                || intent.getBooleanExtra(ReminderScheduler.EXTRA_FOCUS_TIMER_END, false)
                || intent.hasExtra(ReminderScheduler.EXTRA_SCHEDULE_ID);
    }

    /** 清掉本次启动 Intent 上的一次性跳转标记 */
    private static void clearLaunchExtras(Intent intent) {
        intent.removeExtra(AnniversaryWidgetProvider.EXTRA_OPEN_ANNIVERSARY);
        intent.removeExtra(AnniversaryWidgetProvider.EXTRA_ANNIVERSARY_ID);
        intent.removeExtra(TodayWidgetProvider.EXTRA_OPEN_TODAY);
        intent.removeExtra(ReminderScheduler.EXTRA_SCHEDULE_ID);
        intent.removeExtra(ReminderScheduler.EXTRA_ANNIVERSARY);
        intent.removeExtra(ReminderScheduler.EXTRA_BACKUP);
        intent.removeExtra(ReminderScheduler.EXTRA_FOCUS_TIMER_END);
        intent.removeExtra(EXTRA_LAUNCH_NONCE);
    }

    private static synchronized void setPendingLaunch(String payload) {
        pendingLaunch = payload == null ? "" : payload;
    }

    private static synchronized void clearPendingLaunch() {
        pendingLaunch = "";
    }

    static synchronized String takePendingLaunch() {
        String value = pendingLaunch;
        pendingLaunch = "";
        return value == null ? "" : value;
    }

    /** 热启动载荷已经推给页面：只清掉这一份，别误删随后到达的新载荷 */
    static synchronized void consumePendingLaunch(String payload) {
        if (payload != null && payload.equals(pendingLaunch)) {
            pendingLaunch = "";
        }
    }

    @Override
    public void onSaveInstanceState(@NonNull Bundle outState) {
        super.onSaveInstanceState(outState);
        outState.putString(KEY_INITIAL_LAUNCH_SIG, initialLaunchSig);
        outState.putString(KEY_LAST_LAUNCH_SIG, lastLaunchSig);
        outState.putString(KEY_PENDING_LAUNCH, peekPendingLaunch());
    }

    private static synchronized String peekPendingLaunch() {
        return pendingLaunch == null ? "" : pendingLaunch;
    }

    /**
     * 系统返回 / 侧滑：不再一层层退 WebView 历史，把决定权交给网页——
     * 有弹层先关弹层，不在「今天」一步回「今天」，在「今天」连按两次才退出。
     * 网页返回 'exit' 才真的退出，其他值都当作页面已处理。
     */
    @Override
    public void onBackPressed() {
        WebView webView = getBridge() == null ? null : getBridge().getWebView();
        if (webView == null) {
            super.onBackPressed();
            return;
        }
        try {
            webView.evaluateJavascript(
                    "window.__qdBack ? window.__qdBack() : 'exit'",
                    value -> {
                        // 结果带引号，形如 "exit" / "handled"
                        if (value != null && value.contains("exit")) {
                            finishAffinity();
                        }
                    });
        } catch (Exception e) {
            // 网页还没加载好：别把返回键吞掉，直接退出
            finishAffinity();
        }
    }

    void requestNotificationPermissionInternal() {
        if (Build.VERSION.SDK_INT >= 33) {
            ActivityCompat.requestPermissions(
                    this,
                    new String[]{Manifest.permission.POST_NOTIFICATIONS},
                    REQ_NOTIFICATION);
        }
    }

    /** Android 8/9 保存到公共相册需要运行时存储权限 */
    void requestLegacyStoragePermissionInternal() {
        if (Build.VERSION.SDK_INT < 29) {
            ActivityCompat.requestPermissions(
                    this,
                    new String[]{Manifest.permission.WRITE_EXTERNAL_STORAGE},
                    REQ_STORAGE);
        }
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, @NonNull String[] permissions,
                                           @NonNull int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (jsBridge == null) return;
        if (requestCode == REQ_NOTIFICATION) {
            boolean granted = grantResults.length > 0
                    && grantResults[0] == PackageManager.PERMISSION_GRANTED;
            jsBridge.onPermissionResult(granted);
        } else if (requestCode == REQ_STORAGE) {
            boolean granted = grantResults.length > 0
                    && grantResults[0] == PackageManager.PERMISSION_GRANTED;
            jsBridge.onLegacyStorageResult(granted);
        }
    }

    @Override
    public void onDestroy() {
        if (isFinishing()) clearPendingLaunch();
        if (jsBridge != null) {
            jsBridge.shutdown();
            jsBridge = null;
        }
        super.onDestroy();
    }

    /** 动态照片壁纸：从系统相册选完照片后交给桥接层导出视频 */
    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == QuickDoJsBridge.REQ_MOVING_PHOTO && jsBridge != null) {
            jsBridge.onMovingPhotoPicked(resultCode, data);
        }
    }
}
