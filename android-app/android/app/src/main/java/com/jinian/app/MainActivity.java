package com.jinian.app;

import android.Manifest;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.Bundle;
import android.webkit.WebView;

import androidx.annotation.NonNull;
import androidx.core.app.ActivityCompat;

import com.getcapacitor.BridgeActivity;

import org.json.JSONObject;

public class MainActivity extends BridgeActivity {

    private static final int REQ_NOTIFICATION = 1001;

    /** 点通知进来要看的日程（冷启动先存着，网页启动后 take 取走） */
    private static volatile String pendingLaunch = "";
    private QuickDoJsBridge jsBridge;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        ReminderScheduler.ensureChannel(this);
        WebView webView = getBridge() == null ? null : getBridge().getWebView();
        if (webView != null) {
            jsBridge = new QuickDoJsBridge(this, webView);
            webView.addJavascriptInterface(jsBridge, "QuickDoNative");
        }
        handleLaunchIntent(getIntent(), false);
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleLaunchIntent(intent, true);
    }

    /** 通知里带了 qdScheduleId 就记下来；热启动直接推给页面 */
    private void handleLaunchIntent(Intent intent, boolean pushToWeb) {
        if (intent == null) return;
        String scheduleId = intent.getStringExtra(ReminderScheduler.EXTRA_SCHEDULE_ID);
        if (scheduleId == null || scheduleId.isEmpty()) return;
        String payload;
        try {
            JSONObject json = new JSONObject();
            json.put("scheduleId", scheduleId);
            json.put("date", "");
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
}