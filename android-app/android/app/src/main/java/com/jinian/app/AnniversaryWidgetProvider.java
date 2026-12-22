package com.jinian.app;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.os.Bundle;
import android.util.Base64;
import android.util.TypedValue;
import android.view.View;
import android.widget.RemoteViews;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.time.LocalDate;
import java.time.YearMonth;
import java.time.temporal.ChronoUnit;

/**
 * 记念 · 纪念日桌面卡片（AppWidget，2×2）。
 *
 * 网页把纪念日只读快照（QuickDoNative.setAnniversaryWidget）和照片封面推过来，这里落盘并刷新全部卡片；
 * 天数由原生按目标日期每天自己重算（日期变化广播 / 系统周期刷新 / 打开应用同步），不依赖网页。
 * 每张卡片可以单独绑定某一条纪念日（设置页里换绑），未绑定时默认显示排序最前的那条（置顶优先）。
 */
public class AnniversaryWidgetProvider extends AppWidgetProvider {

    static final String EXTRA_OPEN_ANNIVERSARY = "com.jinian.app.OPEN_ANNIVERSARY";
    static final String EXTRA_ANNIVERSARY_ID = "com.jinian.app.ANNIVERSARY_ID";

    private static final String PREFS = "qd_anniversary_widget_state";
    private static final String KEY_SNAPSHOT = "snapshot_json";
    private static final String KEY_BINDINGS = "bindings_json";
    private static final String COVER_PREFIX = "anniv-cover-";
    private static final int MAX_PAYLOAD_CHARS = 200000;
    private static final long MAX_COVERS_CHARS = 32L * 1024 * 1024;
    private static final int PHOTO_EDGE_PX = 256;
    private static final int WIDE_MIN_WIDTH_DP = 180;

    /** 网页调用入口：校验并落盘快照与照片封面，然后刷新全部纪念日卡片。 */
    static synchronized void saveSnapshot(Context context, String payloadJson, String coversJson) throws Exception {
        if (payloadJson == null || payloadJson.length() > MAX_PAYLOAD_CHARS) {
            throw new IllegalArgumentException("纪念日卡片数据过大");
        }
        if (coversJson == null) coversJson = "";
        if (coversJson.length() > MAX_COVERS_CHARS) {
            throw new IllegalArgumentException("纪念日封面过大");
        }
        JSONObject snapshot = normalizeSnapshot(payloadJson);
        Context app = context.getApplicationContext();
        writeCovers(app, coversJson);
        pruneCovers(app, snapshot);
        prefs(app).edit().putString(KEY_SNAPSHOT, snapshot.toString()).apply();
        refreshAll(app);
    }

    /** 重新渲染所有已添加的纪念日卡片。 */
    static void refreshAll(Context context) {
        Context app = context.getApplicationContext();
        AppWidgetManager manager = AppWidgetManager.getInstance(app);
        int[] ids = manager.getAppWidgetIds(new ComponentName(app, AnniversaryWidgetProvider.class));
        for (int id : ids) {
            updateWidget(app, manager, id);
        }
    }

    @Override
    public void onUpdate(Context context, AppWidgetManager appWidgetManager, int[] appWidgetIds) {
        if (appWidgetIds == null) return;
        for (int id : appWidgetIds) {
            updateWidget(context, appWidgetManager, id);
        }
    }

    @Override
    public void onAppWidgetOptionsChanged(Context context, AppWidgetManager appWidgetManager,
                                          int appWidgetId, Bundle newOptions) {
        updateWidget(context, appWidgetManager, appWidgetId);
    }

    @Override
    public void onDeleted(Context context, int[] appWidgetIds) {
        if (appWidgetIds == null || appWidgetIds.length == 0) return;
        clearBindings(context.getApplicationContext(), appWidgetIds);
    }

    /** 与 saveSnapshot / bind 共用类锁，避免主线程与桥接线程同时读改写 bindings 丢更新 */
    private static synchronized void clearBindings(Context app, int[] widgetIds) {
        JSONObject bindings = readBindings(app);
        for (int id : widgetIds) {
            bindings.remove(String.valueOf(id));
        }
        prefs(app).edit().putString(KEY_BINDINGS, bindings.toString()).apply();
    }

    /** 已添加到桌面的卡片列表（今日待办 + 纪念日），给设置页换绑用；与鸿蒙 getWidgetForms 返回结构一致。 */
    static JSONArray listForms(Context context) throws Exception {
        Context app = context.getApplicationContext();
        AppWidgetManager manager = AppWidgetManager.getInstance(app);
        JSONArray out = new JSONArray();
        int[] todayIds = manager.getAppWidgetIds(new ComponentName(app, TodayWidgetProvider.class));
        for (int id : todayIds) {
            JSONObject form = new JSONObject();
            form.put("formId", String.valueOf(id));
            form.put("dimension", dimensionOf(manager, id));
            form.put("kind", "today");
            form.put("itemId", "");
            out.put(form);
        }
        JSONObject bindings = readBindings(app);
        int[] anniversaryIds = manager.getAppWidgetIds(new ComponentName(app, AnniversaryWidgetProvider.class));
        for (int id : anniversaryIds) {
            JSONObject form = new JSONObject();
            form.put("formId", String.valueOf(id));
            form.put("dimension", "2*2");
            form.put("kind", "anniversary");
            form.put("itemId", bindings.optString(String.valueOf(id), ""));
            out.put(form);
        }
        return out;
    }

    /** 给某张纪念日卡片换绑纪念日；返回是否找到这张卡片并已刷新。 */
    static synchronized boolean bind(Context context, String formId, String itemId) throws Exception {
        if (formId == null) return false;
        int id;
        try {
            id = Integer.parseInt(formId);
        } catch (NumberFormatException e) {
            return false;
        }
        Context app = context.getApplicationContext();
        AppWidgetManager manager = AppWidgetManager.getInstance(app);
        int[] ids = manager.getAppWidgetIds(new ComponentName(app, AnniversaryWidgetProvider.class));
        boolean found = false;
        for (int existing : ids) {
            if (existing == id) {
                found = true;
                break;
            }
        }
        if (!found) return false;
        JSONObject bindings = readBindings(app);
        // 统一用规范化的整数 id 作 key（bindingOf 按 String.valueOf(widgetId) 查）；传 "012" 之类也能生效
        bindings.remove(formId);
        bindings.put(String.valueOf(id), itemId == null ? "" : itemId);
        prefs(app).edit().putString(KEY_BINDINGS, bindings.toString()).apply();
        updateWidget(app, manager, id);
        return true;
    }

    private static void updateWidget(Context context, AppWidgetManager manager, int widgetId) {
        if (context == null || manager == null) return;
        Context app = context.getApplicationContext();
        RemoteViews views = buildViews(app, widgetId);
        manager.updateAppWidget(widgetId, views);
    }

    private static RemoteViews buildViews(Context context, int widgetId) {
        RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.widget_anniversary);
        JSONObject snapshot = loadSnapshot(context);
        JSONObject item = null;
        String prompt = "打开记念同步纪念日";
        if (snapshot != null) {
            JSONArray items = snapshot.optJSONArray("items");
            if (items == null) items = new JSONArray();
            if (items.length() == 0) {
                prompt = "打开记念添加纪念日";
            } else {
                String wanted = bindingOf(context, widgetId);
                if (wanted.isEmpty()) wanted = firstItemId(items);
                item = findItem(items, wanted);
                if (item == null) prompt = "打开记念选择纪念日";
            }
        }

        Intent open = new Intent(context, MainActivity.class)
                .setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP)
                .putExtra(EXTRA_OPEN_ANNIVERSARY, true)
                .putExtra(EXTRA_ANNIVERSARY_ID, item == null ? "" : item.optString("id", ""))
                .putExtra(MainActivity.EXTRA_LAUNCH_NONCE,
                        "w:" + System.currentTimeMillis() + ":" + System.nanoTime());
        PendingIntent pending = PendingIntent.getActivity(
                context,
                widgetId,
                open,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        views.setOnClickPendingIntent(R.id.anniv_root, pending);

        applyCover(context, views, item);

        if (item == null) {
            views.setViewVisibility(R.id.anniv_days_row, View.GONE);
            views.setViewVisibility(R.id.anniv_title, View.GONE);
            views.setViewVisibility(R.id.anniv_status, View.GONE);
            views.setViewVisibility(R.id.anniv_prompt, View.VISIBLE);
            views.setTextViewText(R.id.anniv_prompt, prompt);
            return views;
        }

        StatusText status = statusOf(item, LocalDate.now().toString());
        String title = item.optString("title", "").trim();
        views.setViewVisibility(R.id.anniv_prompt, View.GONE);
        views.setViewVisibility(R.id.anniv_days_row, View.VISIBLE);
        views.setViewVisibility(R.id.anniv_title, View.VISIBLE);
        views.setViewVisibility(R.id.anniv_status, View.VISIBLE);

        if (status.daysText.isEmpty()) {
            views.setViewVisibility(R.id.anniv_days, View.GONE);
            views.setTextViewText(R.id.anniv_unit, "今天".equals(status.unitText) ? "就是今天" : status.unitText);
            views.setTextViewTextSize(R.id.anniv_unit, TypedValue.COMPLEX_UNIT_SP, 22f);
            views.setTextColor(R.id.anniv_unit, 0xFFFFFDF6);
        } else {
            views.setViewVisibility(R.id.anniv_days, View.VISIBLE);
            views.setTextViewText(R.id.anniv_days, status.daysText);
            views.setTextViewText(R.id.anniv_unit, status.unitText);
            views.setTextViewTextSize(R.id.anniv_unit, TypedValue.COMPLEX_UNIT_SP, 13f);
            views.setTextColor(R.id.anniv_unit, 0xFFE8DFCF);
        }
        views.setTextViewText(R.id.anniv_title, title.isEmpty() ? "未命名纪念日" : title);
        views.setTextViewText(R.id.anniv_status, status.statusText);
        return views;
    }

    private static void applyCover(Context context, RemoteViews views, JSONObject item) {
        if (item != null && "photo".equals(item.optString("coverKind", ""))) {
            String itemId = item.optString("id", "");
            String version = item.optString("coverVersion", "");
            if (validCoverId(itemId) && !version.isEmpty()) {
                File file = coverFile(context, itemId);
                if (file.isFile()) {
                    Bitmap bitmap = decodeCover(file);
                    if (bitmap != null) {
                        views.setImageViewBitmap(R.id.anniv_cover, bitmap);
                        return;
                    }
                }
            }
        }
        String coverId = item == null ? "cover-01" : item.optString("coverId", "cover-01");
        if (coverId.isEmpty()) coverId = "cover-01";
        views.setImageViewResource(R.id.anniv_cover, presetRes(coverId));
    }

    private static Bitmap decodeCover(File file) {
        try {
            BitmapFactory.Options bounds = new BitmapFactory.Options();
            bounds.inJustDecodeBounds = true;
            BitmapFactory.decodeFile(file.getAbsolutePath(), bounds);
            int maxEdge = Math.max(bounds.outWidth, bounds.outHeight);
            if (maxEdge <= 0) return null;
            int sample = 1;
            while (maxEdge / sample > PHOTO_EDGE_PX) {
                sample *= 2;
            }
            BitmapFactory.Options opts = new BitmapFactory.Options();
            opts.inSampleSize = sample;
            return BitmapFactory.decodeFile(file.getAbsolutePath(), opts);
        } catch (Exception e) {
            return null;
        }
    }

    private static int presetRes(String coverId) {
        switch (coverId) {
            case "cover-02": return R.drawable.anniv_cover_02;
            case "cover-03": return R.drawable.anniv_cover_03;
            case "cover-04": return R.drawable.anniv_cover_04;
            case "cover-05": return R.drawable.anniv_cover_05;
            case "cover-06": return R.drawable.anniv_cover_06;
            case "cover-07": return R.drawable.anniv_cover_07;
            case "cover-08": return R.drawable.anniv_cover_08;
            case "cover-09": return R.drawable.anniv_cover_09;
            case "cover-10": return R.drawable.anniv_cover_10;
            case "cover-11": return R.drawable.anniv_cover_11;
            case "cover-12": return R.drawable.anniv_cover_12;
            default: return R.drawable.anniv_cover_01;
        }
    }

    /** 与网页端 anniversaryStatus 同一套文案规则；卡片每天原生重算，无需打开应用。 */
    static final class StatusText {
        final String daysText;
        final String unitText;
        final String statusText;

        StatusText(String daysText, String unitText, String statusText) {
            this.daysText = daysText;
            this.unitText = unitText;
            this.statusText = statusText;
        }
    }

    static StatusText statusOf(JSONObject item, String today) {
        LocalDate todayDate = parseDate(today);
        LocalDate itemDate = parseDate(item.optString("date", ""));
        if ("since".equals(item.optString("mode", ""))) {
            long elapsed = ChronoUnit.DAYS.between(itemDate, todayDate);
            long days = Math.abs(elapsed);
            String status = elapsed > 0 ? "已经 " + elapsed + " 天" : elapsed == 0 ? "从今天开始" : "还有 " + days + " 天开始";
            return new StatusText(elapsed == 0 ? "" : String.valueOf(days), elapsed == 0 ? "今天" : "天", status);
        }
        boolean yearly = item.optBoolean("yearly", false);
        LocalDate target = yearly ? nextOccurrence(itemDate, todayDate) : itemDate;
        long left = ChronoUnit.DAYS.between(todayDate, target);
        String status;
        String unit;
        if (left > 0) {
            status = "还有 " + left + " 天";
            unit = "天后";
        } else if (left == 0) {
            status = "就是今天";
            unit = "今天";
        } else {
            status = "已过 " + (-left) + " 天";
            unit = "天前";
        }
        return new StatusText(left == 0 ? "" : String.valueOf(Math.abs(left)), unit, status);
    }

    private static LocalDate parseDate(String value) {
        try {
            return LocalDate.parse(value);
        } catch (Exception e) {
            return LocalDate.of(1970, 1, 1);
        }
    }

    private static LocalDate nextOccurrence(LocalDate date, LocalDate today) {
        LocalDate thisYear = occurrenceInYear(date, today.getYear());
        return !thisYear.isBefore(today) ? thisYear : occurrenceInYear(date, today.getYear() + 1);
    }

    /** 2 月 29 日在平年落到 2 月 28 日 */
    private static LocalDate occurrenceInYear(LocalDate date, int year) {
        int lastDay = YearMonth.of(year, date.getMonthValue()).lengthOfMonth();
        return LocalDate.of(year, date.getMonthValue(), Math.min(date.getDayOfMonth(), lastDay));
    }

    private static String firstItemId(JSONArray items) {
        for (int i = 0; i < items.length(); i++) {
            JSONObject row = items.optJSONObject(i);
            if (row != null) {
                String id = row.optString("id", "");
                if (!id.isEmpty()) return id;
            }
        }
        return "";
    }

    private static JSONObject findItem(JSONArray items, String wanted) {
        if (wanted == null || wanted.isEmpty()) return null;
        for (int i = 0; i < items.length(); i++) {
            JSONObject row = items.optJSONObject(i);
            if (row != null && wanted.equals(row.optString("id", ""))) return row;
        }
        return null;
    }

    private static boolean validCoverId(String id) {
        return id != null && id.matches("^[A-Za-z0-9_-]{1,80}$");
    }

    private static File coverFile(Context context, String itemId) {
        return new File(context.getFilesDir(), COVER_PREFIX + itemId + ".jpg");
    }

    /** 把网页传来的照片封面（id -> dataURL）落盘成 JPEG，卡片渲染时再按需解码 */
    private static void writeCovers(Context context, String coversJson) {
        if (coversJson.isEmpty()) return;
        JSONObject parsed;
        try {
            parsed = new JSONObject(coversJson);
        } catch (Exception e) {
            return;
        }
        JSONArray keys = parsed.names();
        if (keys == null) return;
        for (int i = 0; i < keys.length(); i++) {
            String id = keys.optString(i, "");
            if (!validCoverId(id)) continue;
            String dataUrl = parsed.optString(id, "");
            int comma = dataUrl.indexOf(',');
            if (!dataUrl.startsWith("data:image/") || comma <= 0) continue;
            try {
                byte[] bytes = Base64.decode(dataUrl.substring(comma + 1), Base64.DEFAULT);
                File target = coverFile(context, id);
                // 先写临时文件再原子改名，避免渲染线程读到写了一半的图
                File temp = new File(target.getParentFile(), target.getName() + ".tmp");
                FileOutputStream out = new FileOutputStream(temp);
                try {
                    out.write(bytes);
                } finally {
                    out.close();
                }
                if (!temp.renameTo(target)) {
                    FileOutputStream direct = new FileOutputStream(target);
                    try {
                        direct.write(bytes);
                    } finally {
                        direct.close();
                    }
                    //noinspection ResultOfMethodCallIgnored
                    temp.delete();
                }
            } catch (Exception e) {
                // 单张封面写失败不影响其他记录
            }
        }
    }

    /** 清理已不被任何纪念日引用的照片封面，避免旧文件残留占空间或随系统备份带出去 */
    private static void pruneCovers(Context context, JSONObject snapshot) {
        File dir = context.getFilesDir();
        if (dir == null) return;
        JSONArray items = snapshot.optJSONArray("items");
        java.util.HashSet<String> keep = new java.util.HashSet<>();
        if (items != null) {
            for (int i = 0; i < items.length(); i++) {
                JSONObject item = items.optJSONObject(i);
                if (item == null) continue;
                String id = item.optString("id", "");
                if ("photo".equals(item.optString("coverKind", "")) && validCoverId(id)
                        && !item.optString("coverVersion", "").isEmpty()) {
                    keep.add(id);
                }
            }
        }
        File[] files = dir.listFiles();
        if (files == null) return;
        for (File file : files) {
            String name = file.getName();
            if (!name.startsWith(COVER_PREFIX) || !name.endsWith(".jpg")) continue;
            String id = name.substring(COVER_PREFIX.length(), name.length() - 4);
            if (!keep.contains(id)) {
                //noinspection ResultOfMethodCallIgnored
                file.delete();
            }
        }
    }

    private static JSONObject normalizeSnapshot(String raw) throws Exception {
        JSONObject value = new JSONObject(raw);
        if (value.optInt("version", 0) != 1
                || !(value.opt("today") instanceof String)
                || !(value.opt("items") instanceof JSONArray)) {
            throw new IllegalArgumentException("纪念日卡片数据格式错误");
        }
        JSONArray rows = value.getJSONArray("items");
        JSONArray cleanItems = new JSONArray();
        for (int i = 0; i < rows.length(); i++) {
            JSONObject row = rows.optJSONObject(i);
            if (row == null) continue;
            Object id = row.opt("id");
            Object title = row.opt("title");
            Object date = row.opt("date");
            Object mode = row.opt("mode");
            Object coverKind = row.opt("coverKind");
            Object coverId = row.opt("coverId");
            if (!(id instanceof String) || ((String) id).isEmpty()
                    || !(title instanceof String) || !(date instanceof String) || !(mode instanceof String)
                    || !(coverKind instanceof String) || !(coverId instanceof String)) {
                continue;
            }
            JSONObject clean = new JSONObject();
            clean.put("id", id);
            clean.put("title", title);
            clean.put("date", date);
            clean.put("mode", "since".equals(mode) ? "since" : "until");
            clean.put("yearly", row.optBoolean("yearly", false));
            clean.put("pinned", row.optBoolean("pinned", false));
            clean.put("coverKind", "photo".equals(coverKind) ? "photo" : "preset");
            clean.put("coverId", coverId);
            clean.put("coverVersion", row.optString("coverVersion", ""));
            cleanItems.put(clean);
        }
        JSONObject normalized = new JSONObject();
        normalized.put("version", 1);
        normalized.put("today", value.getString("today"));
        normalized.put("items", cleanItems);
        normalized.put("generatedAt", value.optLong("generatedAt", 0L));
        return normalized;
    }

    private static JSONObject loadSnapshot(Context context) {
        String raw = prefs(context).getString(KEY_SNAPSHOT, "");
        if (raw == null || raw.isEmpty()) return null;
        try {
            return normalizeSnapshot(raw);
        } catch (Exception e) {
            return null;
        }
    }

    private static JSONObject readBindings(Context context) {
        try {
            return new JSONObject(prefs(context).getString(KEY_BINDINGS, "{}"));
        } catch (Exception e) {
            return new JSONObject();
        }
    }

    private static String bindingOf(Context context, int widgetId) {
        return readBindings(context).optString(String.valueOf(widgetId), "");
    }

    private static String dimensionOf(AppWidgetManager manager, int widgetId) {
        Bundle options = manager.getAppWidgetOptions(widgetId);
        if (options == null) return "2*2";
        int minWidth = options.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH, 0);
        int maxWidth = options.getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_WIDTH, 0);
        return Math.max(minWidth, maxWidth) >= WIDE_MIN_WIDTH_DP ? "2*4" : "2*2";
    }

    private static SharedPreferences prefs(Context context) {
        return context.getApplicationContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }
}
