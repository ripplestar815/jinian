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

    /** 点通知进来要看的日程（冷启动先存着，网页启动后 take 取走） */
    private static volatile String pendingLaunch = "";
    private QuickDoJsBridge jsBridge;
    private volatile int lastTopInsetDp = 0;
    private volatile int lastBottomInsetDp = 0;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        configureSystemBars(false);
        ReminderScheduler.ensureChannel(this);
        WebView webView = getBridge() == null ? null : getBridge().getWebView();
        if (webView != null) {
            jsBridge = new QuickDoJsBridge(this, webView);
            webView.addJavascriptInterface(jsBridge, "QuickDoNative");
            setupWindowInsetsBridge(webView);
        }
        handleLaunchIntent(getIntent(), false);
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
        handleLaunchIntent(intent, true);
    }

    /** 通知里带了 qdScheduleId / 点桌面卡片进来 就记下来；热启动直接推给页面 */
    private void handleLaunchIntent(Intent intent, boolean pushToWeb) {
        if (intent == null) return;
        String payload;
        try {
            JSONObject json = new JSONObject();
            if (intent.getBooleanExtra(AnniversaryWidgetProvider.EXTRA_OPEN_ANNIVERSARY, false)) {
                // 点纪念日卡片进来：切到「纪念」并打开对应那条（空 id 时只切页）
                String anniversaryId = intent.getStringExtra(AnniversaryWidgetProvider.EXTRA_ANNIVERSARY_ID);
                json.put("scheduleId", "");
                json.put("date", "");
                json.put("openAnniversary", true);
                json.put("anniversaryId", anniversaryId == null ? "" : anniversaryId);
            } else if (intent.getBooleanExtra(TodayWidgetProvider.EXTRA_OPEN_TODAY, false)) {
                json.put("scheduleId", "");
                json.put("date", "");
                json.put("openToday", true);
            } else {
                String scheduleId = intent.getStringExtra(ReminderScheduler.EXTRA_SCHEDULE_ID);
                if (scheduleId == null || scheduleId.isEmpty()) return;
                if (intent.getBooleanExtra(ReminderScheduler.EXTRA_ANNIVERSARY, false)) {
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
            return;
        }
        pendingLaunch = payload;
        if (pushToWeb && jsBridge != null) {
            pendingLaunch = "";
            jsBridge.pushLaunch(payload);
        }
    }

    static synchronized String takePendingLaunch() {
        String value = pendingLaunch;
        pendingLaunch = "";
        return value == null ? "" : value;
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

    @Override
    public void onRequestPermissionsResult(int requestCode, @NonNull String[] permissions,
                                           @NonNull int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == REQ_NOTIFICATION && jsBridge != null) {
            boolean granted = grantResults.length > 0
                    && grantResults[0] == PackageManager.PERMISSION_GRANTED;
            jsBridge.onPermissionResult(granted);
        }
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
