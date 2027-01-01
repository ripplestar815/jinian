package com.jinian.app;

import android.Manifest;
import android.app.Activity;
import android.content.ContentValues;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;
import android.provider.Settings;
import android.util.Base64;
import android.util.Log;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;

import androidx.core.content.FileProvider;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.io.IOException;
import java.io.OutputStream;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.RejectedExecutionException;

/**
 * 注入到网页的 window.QuickDoNative。
 *
 * Capacitor 自带的插件管不到「到点提醒 / 通知点击回到哪条日程」，这两件事由这里转给
 * ReminderScheduler。异步结果统一回灌 window.__qdResolve(id, ok, message)，跟鸿蒙侧一致。
 */
final class QuickDoJsBridge {

    /** startActivityForResult 的请求码：选动态照片 */
    static final int REQ_MOVING_PHOTO = 1002;

    private final Activity activity;
    private final WebView webView;
    /** 桌面卡片同步串行执行：网页连续调用按提交顺序落盘，避免多线程乱序覆盖新旧快照 */
    private final ExecutorService widgetExecutor = Executors.newSingleThreadExecutor((runnable) -> {
        Thread thread = new Thread(runnable, "qd-widget-sync");
        thread.setDaemon(true);
        return thread;
    });
    /** 提醒计划同步串行执行：连续改动按提交顺序重排闹钟 */
    private final ExecutorService reminderExecutor = Executors.newSingleThreadExecutor((runnable) -> {
        Thread thread = new Thread(runnable, "qd-reminder-sync");
        thread.setDaemon(true);
        return thread;
    });
    private volatile String pendingPermissionCallback;
    private volatile String pendingMovingSlot;
    private volatile String pendingMovingCallback;
    private volatile String pendingSaveItems;
    private volatile String pendingSaveCallback;
    private volatile String pendingExportPayload;
    private volatile String pendingExportCallback;
    /** 高清海报多页会话保存串行执行：append/commit/abort 按调用顺序处理 */
    private final ExecutorService exportExecutor = Executors.newSingleThreadExecutor((runnable) -> {
        Thread thread = new Thread(runnable, "qd-export-save");
        thread.setDaemon(true);
        return thread;
    });
    /** 会话 id -> 已暂存的临时文件列表；只保存在内存，进程被杀后由孤儿清扫兜底 */
    private final Map<String, List<StagedExportFile>> exportSessions = new HashMap<>();
    private static final int MAX_EXPORT_SESSION_ITEMS = 100;

    private static final class StagedExportFile {
        final File file;
        final String name;
        final boolean isPng;

        StagedExportFile(File file, String name, boolean isPng) {
            this.file = file;
            this.name = name;
            this.isPng = isPng;
        }
    }

    QuickDoJsBridge(Activity activity, WebView webView) {
        this.activity = activity;
        this.webView = webView;
    }

    @JavascriptInterface
    public void setThemeMode(String mode) {
        if (activity instanceof MainActivity) {
            boolean isDark = "dark".equalsIgnoreCase(mode);
            activity.runOnUiThread(() -> ((MainActivity) activity).configureSystemBars(isDark));
        }
    }

    /** 网页调用：QuickDoNative.setReminders(planJson, callbackId) */
    @JavascriptInterface
    public void setReminders(String planJson, String callbackId) {
        runReminder(() -> {
            int count = -1;
            try {
                count = ReminderScheduler.reschedule(activity, planJson);
            } catch (Exception ignored) {
            }
            if (count < 0) {
                resolve(callbackId, false, "提醒计划格式错误，已保留原有提醒");
                return;
            }
            boolean allowed = ReminderScheduler.areNotificationsEnabled(activity);
            try {
                JSONObject result = new JSONObject();
                result.put("published", count);
                result.put("confirmed", count);
                result.put("allowed", allowed);
                result.put("agentBlocked", false);
                result.put("local", count);
                result.put("error", "");
                resolve(callbackId, true, result.toString());
            } catch (Exception e) {
                resolve(callbackId, false, "提醒同步失败");
            }
        });
    }

    /** 网页调用：QuickDoNative.setWidgetSnapshot(snapshotJson, callbackId) —— 同步桌面卡片快照 */
    @JavascriptInterface
    public void setWidgetSnapshot(String snapshotJson, String callbackId) {
        runWidget(() -> {
            try {
                TodayWidgetProvider.saveSnapshot(activity, snapshotJson);
                resolve(callbackId, true, "");
            } catch (Exception e) {
                String message = e.getMessage();
                resolve(callbackId, false,
                        message == null || message.isEmpty() ? "同步桌面卡片失败" : message);
            }
        });
    }

    /** 网页调用：QuickDoNative.setAnniversaryWidget(payloadJson, coversJson, callbackId) —— 同步纪念日卡片 */
    @JavascriptInterface
    public void setAnniversaryWidget(String payloadJson, String coversJson, String callbackId) {
        runWidget(() -> {
            try {
                AnniversaryWidgetProvider.saveSnapshot(activity, payloadJson, coversJson);
                resolve(callbackId, true, "");
            } catch (Exception e) {
                String message = e.getMessage();
                resolve(callbackId, false,
                        message == null || message.isEmpty() ? "同步纪念日卡片失败" : message);
            }
        });
    }

    /** 网页调用：QuickDoNative.getWidgetForms(callbackId) —— 读取已添加到桌面的卡片列表 */
    @JavascriptInterface
    public void getWidgetForms(String callbackId) {
        runWidget(() -> {
            try {
                resolve(callbackId, true, AnniversaryWidgetProvider.listForms(activity).toString());
            } catch (Exception e) {
                resolve(callbackId, false, "读取卡片失败");
            }
        });
    }

    /** 网页调用：QuickDoNative.bindWidgetForm(formId, itemId, callbackId) —— 给某张纪念日卡片换绑 */
    @JavascriptInterface
    public void bindWidgetForm(String formId, String itemId, String callbackId) {
        runWidget(() -> {
            try {
                boolean ok = AnniversaryWidgetProvider.bind(activity, formId, itemId);
                resolve(callbackId, ok, ok ? "" : "没有找到这张卡片，请删掉后重新添加");
            } catch (Exception e) {
                resolve(callbackId, false, "更新卡片失败");
            }
        });
    }

    /**
     * 网页调用：QuickDoNative.openAnniversaryWidgetManager(itemId, callbackId)
     * 弹出系统「添加到桌面」确认框，确认添加的新纪念日卡片会直接绑定到 itemId。
     */
    @JavascriptInterface
    public void openAnniversaryWidgetManager(String itemId, String callbackId) {
        // 走 widgetExecutor 串行：保证 App 刚同步的纪念日快照先落盘，再拉系统确认框
        runWidget(() -> activity.runOnUiThread(() -> {
            try {
                boolean requested = AnniversaryWidgetProvider.requestPin(activity, itemId);
                if (requested) {
                    resolve(callbackId, true, "");
                } else {
                    resolve(callbackId, false, "当前桌面不支持一键添加卡片，请手动添加到桌面");
                }
            } catch (Exception e) {
                String message = e.getMessage();
                resolve(callbackId, false,
                        message == null || message.isEmpty() ? "添加到桌面失败" : message);
            }
        }));
    }

    /** 网页调用：QuickDoNative.setKeepScreenOn(keep) —— 专注计时期间保持屏幕常亮 */
    @JavascriptInterface
    public void setKeepScreenOn(final boolean keep) {
        activity.runOnUiThread(() -> {
            try {
                if (activity.getWindow() == null) return;
                if (keep) {
                    activity.getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                } else {
                    activity.getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                }
            } catch (Exception ignored) {
                // 保持常亮失败不影响计时
            }
        });
    }

    /** 网页调用：QuickDoNative.testReminder(callbackId) */
    @JavascriptInterface
    public void testReminder(String callbackId) {
        runReminder(() -> {
            boolean ok = ReminderScheduler.scheduleTest(activity);
            resolve(callbackId, ok, ok ? "" : "测试提醒排程失败");
        });
    }

    /** 网页调用：QuickDoNative.requestNotificationPermission(callbackId) */
    @JavascriptInterface
    public void requestNotificationPermission(String callbackId) {
        if (ReminderScheduler.areNotificationsEnabled(activity)) {
            resolve(callbackId, true, "{\"allowed\":true}");
            return;
        }
        if (Build.VERSION.SDK_INT < 33) {
            // 13 以下没有运行时通知权限，只能去系统设置里开
            resolve(callbackId, true, "{\"allowed\":false}");
            return;
        }
        if (pendingPermissionCallback != null) {
            // 上一次申请还开着系统弹窗，别覆盖回调让它干等超时
            resolve(callbackId, true, "{\"allowed\":false}");
            return;
        }
        pendingPermissionCallback = callbackId;
        if (activity instanceof MainActivity) {
            activity.runOnUiThread(
                    () -> ((MainActivity) activity).requestNotificationPermissionInternal());
        } else {
            onPermissionResult(false);
        }
    }

    /** 网页调用：QuickDoNative.openNotificationSettings(callbackId) —— 跳到本应用通知设置 */
    @JavascriptInterface
    public void openNotificationSettings(String callbackId) {
        String pkg = activity.getPackageName();
        activity.runOnUiThread(() -> {
            try {
                Intent intent;
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    intent = new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                            .putExtra(Settings.EXTRA_APP_PACKAGE, pkg);
                } else {
                    intent = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS)
                            .setData(Uri.fromParts("package", pkg, null));
                }
                activity.startActivity(intent);
                resolve(callbackId, true, "");
            } catch (Exception e) {
                // 个别定制系统没有通知设置页，降级到应用详情
                try {
                    Intent fallback = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS)
                            .setData(Uri.fromParts("package", pkg, null));
                    activity.startActivity(fallback);
                    resolve(callbackId, true, "");
                } catch (Exception ignored) {
                    resolve(callbackId, false, "打不开系统通知设置");
                }
            }
        });
    }

    /** 网页调用：QuickDoNative.takeLaunchIntent(callbackId) */
    @JavascriptInterface
    public void takeLaunchIntent(String callbackId) {
        resolve(callbackId, true, MainActivity.takePendingLaunch());
    }

    /** 网页调用：QuickDoNative.savePhotos(itemsJson, callbackId) —— 存进系统相册 */
    @JavascriptInterface
    public void savePhotos(String itemsJson, String callbackId) {
        if (Build.VERSION.SDK_INT < 29
                && activity.checkSelfPermission(Manifest.permission.WRITE_EXTERNAL_STORAGE)
                != PackageManager.PERMISSION_GRANTED) {
            // Android 8/9 写公共相册需要运行时存储权限；先申请，授权后再继续保存
            if (!(activity instanceof MainActivity)) {
                resolve(callbackId, false, "没有存储权限，无法保存到相册");
                return;
            }
            if (pendingSaveCallback != null || pendingExportCallback != null) {
                resolve(callbackId, false, "正在申请存储权限，请稍候再试");
                return;
            }
            pendingSaveItems = itemsJson;
            pendingSaveCallback = callbackId;
            activity.runOnUiThread(
                    () -> ((MainActivity) activity).requestLegacyStoragePermissionInternal());
            return;
        }
        savePhotosInternal(itemsJson, callbackId);
    }

    /** 网页调用：QuickDoNative.setFocusTimerEnd(payloadJson, callbackId) —— 登记独立专注到点提醒 */
    @JavascriptInterface
    public void setFocusTimerEnd(String payloadJson, String callbackId) {
        runReminder(() -> {
            boolean ok = ReminderScheduler.setFocusTimerEnd(activity, payloadJson);
            resolve(callbackId, ok, ok ? "" : "专注提醒未开启或登记失败");
        });
    }

    /** 网页调用：QuickDoNative.clearFocusTimerEnd(callbackId) —— 撤销专注到点提醒 */
    @JavascriptInterface
    public void clearFocusTimerEnd(String callbackId) {
        runReminder(() -> {
            try {
                ReminderScheduler.clearFocusTimerEnd(activity);
                resolve(callbackId, true, "");
            } catch (Exception e) {
                Log.w("QuickDoJsBridge", "clearFocusTimerEnd failed", e);
                resolve(callbackId, false, "清除专注提醒失败");
            }
        });
    }

    /**
     * 网页调用：QuickDoNative.saveExportSession(payloadJson, callbackId)
     * 高清海报多页会话保存：append 只把当页写入缓存临时文件并立刻回执；commit 逐张写入相册后清理临时文件；
     * abort 静默清理。
     */
    @JavascriptInterface
    public void saveExportSession(String payloadJson, String callbackId) {
        boolean needsPermission = false;
        try {
            JSONObject payload = new JSONObject(payloadJson == null ? "" : payloadJson);
            needsPermission = "commit".equals(payload.optString("action", ""));
        } catch (Exception ignored) {
        }
        if (needsPermission
                && Build.VERSION.SDK_INT < 29
                && activity.checkSelfPermission(Manifest.permission.WRITE_EXTERNAL_STORAGE)
                != PackageManager.PERMISSION_GRANTED) {
            if (!(activity instanceof MainActivity)) {
                resolve(callbackId, false, "没有存储权限，无法保存到相册");
                return;
            }
            if (pendingSaveCallback != null || pendingExportCallback != null) {
                resolve(callbackId, false, "正在申请存储权限，请稍候再试");
                return;
            }
            pendingExportPayload = payloadJson;
            pendingExportCallback = callbackId;
            activity.runOnUiThread(
                    () -> ((MainActivity) activity).requestLegacyStoragePermissionInternal());
            return;
        }
        runExport(() -> handleExportSession(payloadJson, callbackId));
    }

    /** 网页调用：QuickDoNative.shareImage(payloadJson, callbackId) —— 系统分享面板分享一张图片 */
    @JavascriptInterface
    public void shareImage(String payloadJson, String callbackId) {
        runExport(() -> handleShareImage(payloadJson, callbackId));
    }

    /** MainActivity 转发：Android 8/9 存储权限申请结果 */
    void onLegacyStorageResult(boolean granted) {
        String itemsJson = pendingSaveItems;
        String saveCallback = pendingSaveCallback;
        String exportPayload = pendingExportPayload;
        String exportCallback = pendingExportCallback;
        pendingSaveItems = null;
        pendingSaveCallback = null;
        pendingExportPayload = null;
        pendingExportCallback = null;
        if (saveCallback != null) {
            if (!granted) {
                resolve(saveCallback, false, "没有存储权限，无法保存到相册，请在系统设置里允许后再试");
            } else {
                savePhotosInternal(itemsJson == null ? "[]" : itemsJson, saveCallback);
            }
        }
        if (exportCallback != null) {
            if (!granted) {
                resolve(exportCallback, false, "没有存储权限，无法保存到相册，请在系统设置里允许后再试");
            } else {
                String payload = exportPayload == null ? "{}" : exportPayload;
                runExport(() -> handleExportSession(payload, exportCallback));
            }
        }
    }

    private void savePhotosInternal(String itemsJson, String callbackId) {
        new Thread(() -> {
            int saved = 0;
            try {
                JSONArray items = new JSONArray(itemsJson);
                for (int i = 0; i < items.length(); i++) {
                    JSONObject item = items.optJSONObject(i);
                    if (item == null) continue;
                    String dataUrl = item.optString("dataUrl", "");
                    String name = item.optString("name", "");
                    int comma = dataUrl.indexOf(',');
                    if (comma < 0) continue;
                    byte[] bytes;
                    try {
                        bytes = Base64.decode(dataUrl.substring(comma + 1), Base64.DEFAULT);
                    } catch (Exception e) {
                        continue;
                    }
                    if (bytes.length == 0) continue;
                    boolean isPng = dataUrl.startsWith("data:image/png")
                            || name.toLowerCase(Locale.ROOT).endsWith(".png");
                    if (name.isEmpty()) {
                        name = "jinian-" + System.currentTimeMillis() + (isPng ? ".png" : ".jpg");
                    }
                    if (savePhotoBytes(bytes, name, isPng ? "image/png" : "image/jpeg")) saved += 1;
                }
                JSONObject result = new JSONObject();
                result.put("saved", saved);
                resolve(callbackId, true, result.toString());
            } catch (Exception e) {
                resolve(callbackId, false, "保存失败，请重试");
            }
        }).start();
    }

    /** 高清海报多页会话保存：append 暂存到缓存目录，commit 写入相册并清理，abort 清理 */
    private void handleExportSession(String payloadJson, String callbackId) {
        List<File> created = new ArrayList<>();
        String appendKey = null;
        int appendPrevLen = -1;
        try {
            JSONObject payload = new JSONObject(payloadJson == null ? "" : payloadJson);
            String safeId = payload.optString("sessionId", "").replaceAll("[^a-zA-Z0-9_-]", "");
            if (safeId.length() > 40) safeId = safeId.substring(0, 40);
            if (safeId.isEmpty()) {
                resolve(callbackId, false, "会话参数无效，请重试");
                return;
            }
            String action = payload.optString("action", "");
            if ("abort".equals(action)) {
                List<StagedExportFile> oldList;
                synchronized (exportSessions) {
                    oldList = exportSessions.remove(safeId);
                }
                if (oldList != null) {
                    for (StagedExportFile item : oldList) deleteQuietly(item.file);
                }
                resolve(callbackId, true, "{\"staged\":0}");
                return;
            }
            if ("append".equals(action)) {
                sweepOrphanCacheFiles("qd-psession-", 24L * 3600L * 1000L);
                JSONArray items = payload.optJSONArray("items");
                String stagedJson;
                synchronized (exportSessions) {
                    List<StagedExportFile> existing = exportSessions.get(safeId);
                    List<StagedExportFile> list = existing == null
                            ? new ArrayList<StagedExportFile>() : existing;
                    appendPrevLen = list.size();
                    appendKey = safeId;
                    int incoming = items == null ? 0 : items.length();
                    if (incoming == 0 || list.size() + incoming > MAX_EXPORT_SESSION_ITEMS) {
                        resolve(callbackId, false, "单次暂存页数不合法或超出上限");
                        return;
                    }
                    for (int i = 0; i < incoming; i++) {
                        JSONObject item = items.optJSONObject(i);
                        if (item == null) continue;
                        String dataUrl = item.optString("dataUrl", "");
                        int comma = dataUrl.indexOf(',');
                        if (comma < 0) continue;
                        String name = item.optString("name", "");
                        boolean isPng = dataUrl.startsWith("data:image/png")
                                || name.toLowerCase(Locale.ROOT).endsWith(".png");
                        byte[] bytes = Base64.decode(dataUrl.substring(comma + 1), Base64.DEFAULT);
                        if (bytes.length == 0) continue;
                        File file = new File(activity.getCacheDir(),
                                "qd-psession-" + safeId + "-" + System.currentTimeMillis()
                                        + "-" + list.size() + "-" + i + (isPng ? ".png" : ".jpg"));
                        Files.write(file.toPath(), bytes);
                        created.add(file);
                        list.add(new StagedExportFile(file, name, isPng));
                    }
                    exportSessions.put(safeId, list);
                    JSONObject result = new JSONObject();
                    result.put("staged", list.size());
                    stagedJson = result.toString();
                }
                resolve(callbackId, true, stagedJson);
                return;
            }
            if ("commit".equals(action)) {
                List<StagedExportFile> staged;
                synchronized (exportSessions) {
                    staged = exportSessions.remove(safeId);
                }
                if (staged == null || staged.isEmpty()) {
                    resolve(callbackId, false, "还没有可保存的页面，请先重试");
                    return;
                }
                int saved = 0;
                try {
                    for (StagedExportFile item : staged) {
                        try {
                            String displayName = item.name == null ? "" : item.name;
                            if (displayName.isEmpty()) {
                                displayName = "jinian-" + System.currentTimeMillis()
                                        + (item.isPng ? ".png" : ".jpg");
                            }
                            byte[] bytes = Files.readAllBytes(item.file.toPath());
                            if (savePhotoBytes(bytes, displayName, item.isPng ? "image/png" : "image/jpeg")) {
                                saved += 1;
                            }
                        } catch (Exception ignored) {
                        }
                    }
                } finally {
                    for (StagedExportFile item : staged) deleteQuietly(item.file);
                }
                JSONObject result = new JSONObject();
                result.put("saved", saved);
                resolve(callbackId, true, result.toString());
                return;
            }
            resolve(callbackId, false, "未知的保存指令");
        } catch (Exception e) {
            for (File file : created) deleteQuietly(file);
            if (appendKey != null) {
                synchronized (exportSessions) {
                    List<StagedExportFile> list = exportSessions.get(appendKey);
                    if (list != null && appendPrevLen >= 0) {
                        while (list.size() > appendPrevLen) list.remove(list.size() - 1);
                        if (list.isEmpty()) exportSessions.remove(appendKey);
                    }
                }
            }
            Log.w("QuickDoJsBridge", "saveExportSession failed", e);
            resolve(callbackId, false, "保存图片失败，请重试");
        }
    }

    /** 系统分享面板分享图片：写缓存文件后只把 FileProvider uri 交给面板 */
    private void handleShareImage(String payloadJson, String callbackId) {
        File file = null;
        try {
            sweepOrphanCacheFiles("qd-share-", 10L * 60L * 1000L);
            JSONObject item = new JSONObject(payloadJson == null ? "" : payloadJson);
            String dataUrl = item.optString("dataUrl", "");
            String name = item.optString("name", "");
            if (dataUrl.isEmpty()) {
                resolve(callbackId, false, "图片数据为空，请重试");
                return;
            }
            int comma = dataUrl.indexOf(',');
            if (comma < 0) {
                resolve(callbackId, false, "图片格式不正确");
                return;
            }
            boolean isPng = dataUrl.startsWith("data:image/png")
                    || name.toLowerCase(Locale.ROOT).endsWith(".png");
            byte[] bytes = Base64.decode(dataUrl.substring(comma + 1), Base64.DEFAULT);
            if (bytes.length == 0) {
                resolve(callbackId, false, "图片数据为空，请重试");
                return;
            }
            String displayName = name == null || name.isEmpty()
                    ? (isPng ? "jinian-moment.png" : "jinian-moment.jpg") : name;
            String safeName = displayName.replaceAll("[^0-9A-Za-z._\\-\\u4e00-\\u9fa5]", "_");
            if (safeName.isEmpty()) safeName = isPng ? "jinian-moment.png" : "jinian-moment.jpg";
            if (safeName.length() > 80) safeName = safeName.substring(safeName.length() - 80);
            file = new File(activity.getCacheDir(), "qd-share-" + System.currentTimeMillis()
                    + "-" + (int) (Math.random() * 1000000) + "-" + safeName);
            Files.write(file.toPath(), bytes);
            Uri uri = FileProvider.getUriForFile(activity,
                    activity.getPackageName() + ".fileprovider", file);
            Intent send = new Intent(Intent.ACTION_SEND)
                    .setType(isPng ? "image/png" : "image/jpeg")
                    .putExtra(Intent.EXTRA_STREAM, uri)
                    .putExtra(Intent.EXTRA_TITLE, displayName)
                    .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            Intent chooser = Intent.createChooser(send, displayName)
                    .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            final File shareFile = file;
            activity.runOnUiThread(() -> {
                try {
                    activity.startActivity(chooser);
                    resolve(callbackId, true, "{\"shared\":true}");
                } catch (Exception e) {
                    Log.w("QuickDoJsBridge", "start share chooser failed", e);
                    deleteQuietly(shareFile);
                    resolve(callbackId, false, "分享失败，请重试");
                }
            });
        } catch (Exception e) {
            if (file != null) deleteQuietly(file);
            Log.w("QuickDoJsBridge", "shareImage failed", e);
            resolve(callbackId, false, "分享失败，请重试");
        }
    }

    private static void deleteQuietly(File file) {
        try {
            if (file != null && file.exists()) {
                //noinspection ResultOfMethodCallIgnored
                file.delete();
            }
        } catch (Exception ignored) {
        }
    }

    /** 清扫超过 24 小时未被清理的缓存临时文件（会话暂存 / 分享临时图） */
    private void sweepOrphanCacheFiles(String prefix, long maxAgeMs) {
        sweepCacheFiles(activity, prefix, maxAgeMs);
    }

    /** 应用回到前台 / 启动时清理超过 10 分钟的历史分享临时图 */
    static void sweepOldShareFiles(Activity activity) {
        sweepCacheFiles(activity, "qd-share-", 10L * 60L * 1000L);
    }

    private static void sweepCacheFiles(Activity activity, String prefix, long maxAgeMs) {
        try {
            File dir = activity == null ? null : activity.getCacheDir();
            File[] files = dir == null ? null : dir.listFiles();
            if (files == null) return;
            long now = System.currentTimeMillis();
            for (File file : files) {
                String name = file.getName();
                if (name.startsWith(prefix)
                        && (name.endsWith(".png") || name.endsWith(".jpg"))
                        && now - file.lastModified() > maxAgeMs) {
                    deleteQuietly(file);
                }
            }
        } catch (Exception ignored) {
        }
    }

    /** 网页调用：QuickDoNative.pickMovingPhoto(slot, callbackId) —— 选一张动态照片并导出短视频 */
    @JavascriptInterface
    public void pickMovingPhoto(String slot, String callbackId) {
        pendingMovingSlot = "wide".equals(slot) ? "wide" : "tall";
        pendingMovingCallback = callbackId;
        activity.runOnUiThread(() -> {
            try {
                activity.startActivityForResult(buildPickIntent(), REQ_MOVING_PHOTO);
            } catch (Exception e) {
                pendingMovingCallback = null;
                resolve(callbackId, false, "打不开系统相册，换个方式选照片试试");
            }
        });
    }

    private Intent buildPickIntent() {
        if (Build.VERSION.SDK_INT >= 33) {
            // 系统相册选择器：不需要任何存储权限
            return new Intent(MediaStore.ACTION_PICK_IMAGES)
                    .putExtra(MediaStore.EXTRA_PICK_IMAGES_MAX, 1);
        }
        return new Intent(Intent.ACTION_OPEN_DOCUMENT)
                .addCategory(Intent.CATEGORY_OPENABLE)
                .setType("image/*");
    }

    /** 网页调用：QuickDoNative.getMovingPhoto(callbackId) —— 读取已保存的横竖屏动态壁纸 */
    @JavascriptInterface
    public void getMovingPhoto(String callbackId) {
        new Thread(() -> resolve(callbackId, true, DynamicWallpaperStore.mediaJson(activity))).start();
    }

    /** 网页调用：QuickDoNative.clearMovingPhoto(callbackId) —— 删除已保存的动态壁纸 */
    @JavascriptInterface
    public void clearMovingPhoto(String callbackId) {
        new Thread(() -> {
            DynamicWallpaperStore.clear(activity);
            resolve(callbackId, true, "");
        }).start();
    }

    /** MainActivity 转发：用户选完动态照片，或者取消了 */
    void onMovingPhotoPicked(int resultCode, Intent data) {
        String callbackId = pendingMovingCallback;
        String slot = pendingMovingSlot;
        pendingMovingCallback = null;
        pendingMovingSlot = null;
        if (callbackId == null) return;

        Uri uri = data == null ? null : data.getData();
        if (resultCode != Activity.RESULT_OK || uri == null) {
            // 用户取消：按「没选」处理，不算错误
            resolve(callbackId, true, "");
            return;
        }

        new Thread(() -> {
            try {
                DynamicWallpaperStore.export(activity, uri, slot);
                resolve(callbackId, true, DynamicWallpaperStore.mediaJson(activity));
            } catch (Exception e) {
                String message = e.getMessage();
                resolve(callbackId, false, message == null || message.isEmpty()
                        ? "读取动态照片失败，请重试" : message);
            }
        }).start();
    }

    /** 写进 MediaStore：Android 10+ 落在「图片/记念」，更老的系统需要存储权限；按真实格式写 image/png 或 image/jpeg */
    private boolean savePhotoBytes(byte[] bytes, String name, String mime) {
        Uri uri = null;
        try {
            ContentValues values = new ContentValues();
            values.put(MediaStore.Images.Media.DISPLAY_NAME, name);
            values.put(MediaStore.Images.Media.MIME_TYPE,
                    mime == null || mime.isEmpty() ? "image/jpeg" : mime);
            if (Build.VERSION.SDK_INT >= 29) {
                values.put(MediaStore.Images.Media.RELATIVE_PATH, Environment.DIRECTORY_PICTURES + "/记念");
                values.put(MediaStore.Images.Media.IS_PENDING, 1);
            }
            uri = activity.getContentResolver().insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values);
            if (uri == null) return false;
            try (OutputStream out = activity.getContentResolver().openOutputStream(uri)) {
                if (out == null) throw new IOException("无法打开相册输出流");
                out.write(bytes);
                out.flush();
            }
            if (Build.VERSION.SDK_INT >= 29) {
                ContentValues done = new ContentValues();
                done.put(MediaStore.Images.Media.IS_PENDING, 0);
                activity.getContentResolver().update(uri, done, null, null);
            }
            return true;
        } catch (Exception e) {
            // 权限不足 / 磁盘满：把半成品删掉，别在相册里留个空图
            if (uri != null) {
                try {
                    activity.getContentResolver().delete(uri, null, null);
                } catch (Exception ignored) {
                }
            }
            return false;
        }
    }

    void onPermissionResult(boolean granted) {
        String callbackId = pendingPermissionCallback;
        pendingPermissionCallback = null;
        if (callbackId != null) {
            resolve(callbackId, true, "{\"allowed\":" + granted + "}");
        }
    }

    /**
     * 热启动：把「点通知要看的日程」推给已经加载好的页面。
     * 页面还没注册 __qdLaunch 时脚本返回 pending，暂存载荷留给页面启动后 take 取走。
     */
    void pushLaunch(String payloadJson) {
        if (payloadJson == null || webView == null) return;
        String script = "(function(){try{if(typeof window.__qdLaunch==='function'){"
                + "window.__qdLaunch(" + JSONObject.quote(payloadJson) + ");return 'ok';}"
                + "}catch(e){}return 'pending';})()";
        webView.post(() -> {
            try {
                webView.evaluateJavascript(script, value -> {
                    if (value != null && value.contains("\"ok\"")) {
                        MainActivity.consumePendingLaunch(payloadJson);
                    }
                });
            } catch (Exception ignored) {
            }
        });
    }

    /** Activity 销毁时关掉后台线程池，别让重建残留空闲线程 */
    void shutdown() {
        pendingPermissionCallback = null;
        pendingMovingCallback = null;
        pendingMovingSlot = null;
        pendingSaveCallback = null;
        pendingSaveItems = null;
        pendingExportCallback = null;
        pendingExportPayload = null;
        widgetExecutor.shutdown();
        reminderExecutor.shutdown();
        exportExecutor.shutdown();
    }

    /** Activity 销毁过程中 JS 仍可能回调；线程池已关闭时安静丢弃即可 */
    private void runWidget(Runnable task) {
        try {
            widgetExecutor.execute(task);
        } catch (RejectedExecutionException ignored) {
        }
    }

    private void runReminder(Runnable task) {
        try {
            reminderExecutor.execute(task);
        } catch (RejectedExecutionException ignored) {
        }
    }

    private void runExport(Runnable task) {
        try {
            exportExecutor.execute(task);
        } catch (RejectedExecutionException ignored) {
        }
    }

    private void resolve(String callbackId, boolean ok, String message) {
        String script = "window.__qdResolve&&window.__qdResolve("
                + JSONObject.quote(callbackId == null ? "" : callbackId)
                + "," + ok
                + "," + JSONObject.quote(message == null ? "" : message)
                + ")";
        evaluate(script);
    }

    private void evaluate(String script) {
        if (webView == null) return;
        webView.post(() -> {
            try {
                webView.evaluateJavascript(script, null);
            } catch (Exception ignored) {
            }
        });
    }
}
