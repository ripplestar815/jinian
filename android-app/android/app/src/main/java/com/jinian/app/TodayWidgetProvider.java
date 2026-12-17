package com.jinian.app;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.res.Configuration;
import android.graphics.Color;
import android.os.Bundle;
import android.view.View;
import android.widget.RemoteViews;

import org.json.JSONArray;
import org.json.JSONObject;

import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;

/**
 * 记念 · 今日待办桌面卡片（AppWidget）。
 *
 * 网页把今日待办生成只读快照推过来（QuickDoNative.setWidgetSnapshot），这里落盘并刷新所有卡片；
 * 小号 2×2 只显示前两条，宽卡 2×4 显示前四条。卡片不碰数据库，只读快照。
 */
public class TodayWidgetProvider extends AppWidgetProvider {

    static final String EXTRA_OPEN_TODAY = "com.jinian.app.OPEN_TODAY";
    private static final String PREFS = "qd_widget_state";
    private static final String KEY_SNAPSHOT = "snapshot_json";
    private static final int MAX_ITEMS = 4;
    private static final int WIDE_MIN_WIDTH_DP = 180;

    /** 网页调用入口：校验并落盘快照，然后刷新全部卡片。 */
    static void saveSnapshot(Context context, String raw) throws Exception {
        JSONObject snapshot = normalizeSnapshot(raw);
        Context app = context.getApplicationContext();
        prefs(app).edit().putString(KEY_SNAPSHOT, snapshot.toString()).apply();
        refreshAll(app);
    }

    /** 重新渲染所有已添加的卡片（应用同步、重启后都可调用）。 */
    static void refreshAll(Context context) {
        Context app = context.getApplicationContext();
        AppWidgetManager manager = AppWidgetManager.getInstance(app);
        int[] ids = manager.getAppWidgetIds(new ComponentName(app, TodayWidgetProvider.class));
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

    private static void updateWidget(Context context, AppWidgetManager manager, int widgetId) {
        if (context == null || manager == null) return;
        Context app = context.getApplicationContext();
        JSONObject snapshot = loadSnapshot(app);
        boolean wide = isWide(manager, widgetId);
        RemoteViews views = buildViews(app, widgetId, snapshot, wide);
        manager.updateAppWidget(widgetId, views);
    }

    private static boolean isWide(AppWidgetManager manager, int widgetId) {
        Bundle options = manager.getAppWidgetOptions(widgetId);
        if (options == null) return false;
        int minWidth = options.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH, 0);
        int maxWidth = options.getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_WIDTH, 0);
        return Math.max(minWidth, maxWidth) >= WIDE_MIN_WIDTH_DP;
    }

    private static RemoteViews buildViews(Context context, int widgetId, JSONObject snapshot, boolean wide) {
        int layout = wide ? R.layout.widget_today_wide : R.layout.widget_today_small;
        RemoteViews views = new RemoteViews(context.getPackageName(), layout);

        // themePreference=system（或还没有快照）时绝不把颜色固化进 RemoteViews：
        // 布局默认引用 values / values-night 资源，系统深浅色一切换、桌面重绘就即时变色；
        // 显式浅 / 深色才按当时主题固化（用户手动指定，不跟系统走）。
        String preference = snapshot == null ? "system" : snapshot.optString("themePreference", "");
        boolean followSystem = snapshot == null || "system".equals(preference);
        boolean dark = followSystem
                ? isSystemDark(context)
                : "dark".equals(snapshot.optString("theme", ""));
        int ink = Color.parseColor(dark ? "#F4EBDD" : "#2E2A25");
        int soft = Color.parseColor(dark ? "#B9AD9B" : "#746A5E");

        if (!followSystem) {
            views.setInt(R.id.widget_root, "setBackgroundResource",
                    dark ? R.drawable.widget_bg_dark : R.drawable.widget_bg_light);
            views.setTextColor(R.id.widget_header, ink);
            views.setTextColor(R.id.widget_counts, soft);
            views.setTextColor(R.id.widget_placeholder, soft);
        }

        Intent open = new Intent(context, MainActivity.class)
                .setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP)
                .putExtra(EXTRA_OPEN_TODAY, true);
        PendingIntent pending = PendingIntent.getActivity(
                context,
                widgetId,
                open,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        views.setOnClickPendingIntent(R.id.widget_root, pending);

        int[] itemRowIds = wide
                ? new int[]{R.id.widget_item1, R.id.widget_item2, R.id.widget_item3, R.id.widget_item4}
                : new int[]{R.id.widget_item1, R.id.widget_item2};
        int[] titleIds = wide
                ? new int[]{R.id.widget_title1, R.id.widget_title2, R.id.widget_title3, R.id.widget_title4}
                : new int[]{R.id.widget_title1, R.id.widget_title2};
        int[] metaIds = wide
                ? new int[]{R.id.widget_meta1, R.id.widget_meta2, R.id.widget_meta3, R.id.widget_meta4}
                : new int[]{R.id.widget_meta1, R.id.widget_meta2};
        int[] barIds = wide
                ? new int[]{R.id.widget_bar1, R.id.widget_bar2, R.id.widget_bar3, R.id.widget_bar4}
                : new int[]{R.id.widget_bar1, R.id.widget_bar2};

        if (snapshot == null) {
            views.setTextViewText(R.id.widget_header, "记念 · 今日待办");
            views.setTextViewText(R.id.widget_counts, "");
            views.setViewVisibility(R.id.widget_counts, View.GONE);
            views.setViewVisibility(R.id.widget_items, View.GONE);
            views.setViewVisibility(R.id.widget_placeholder, View.VISIBLE);
            views.setTextViewText(R.id.widget_placeholder, "打开记念查看今日待办");
            return views;
        }

        boolean hidden = snapshot.optBoolean("hidden", false);
        int pendingCount = Math.max(0, snapshot.optInt("pendingCount", 0));
        int completedToday = Math.max(0, snapshot.optInt("completedToday", 0));
        String date = snapshot.optString("date", "");
        String dateLabel = snapshot.optString("dateLabel", "");
        String weekday = snapshot.optString("weekday", "");
        String header = dateLabel.isEmpty()
                ? "记念 · 今日待办"
                : (weekday.isEmpty() ? dateLabel : dateLabel + " · " + weekday);
        views.setTextViewText(R.id.widget_header, header);

        JSONArray items = snapshot.optJSONArray("items");
        if (items == null) items = new JSONArray();
        int limit = Math.min(MAX_ITEMS, itemRowIds.length);
        int shown = hidden ? 0 : Math.min(limit, items.length());
        boolean stale = !isToday(date);

        StringBuilder countsText = new StringBuilder();
        countsText.append("待办 ").append(pendingCount)
                .append(" · 今日完成 ").append(completedToday);
        if (shown < pendingCount) {
            countsText.append(" · 还有 ").append(pendingCount - shown).append(" 条");
        }
        if (stale) countsText.append(" · 数据可能已过期");
        views.setTextViewText(R.id.widget_counts, countsText.toString());
        views.setViewVisibility(R.id.widget_counts, View.VISIBLE);

        if (hidden || shown == 0) {
            views.setViewVisibility(R.id.widget_items, View.GONE);
            views.setViewVisibility(R.id.widget_placeholder, View.VISIBLE);
            views.setTextViewText(R.id.widget_placeholder, hidden ? "内容已隐藏" : "今天没有待办");
        } else {
            views.setViewVisibility(R.id.widget_items, View.VISIBLE);
            views.setViewVisibility(R.id.widget_placeholder, View.GONE);
            for (int index = 0; index < limit; index++) {
                if (index < shown) {
                    JSONObject item = items.optJSONObject(index);
                    if (item == null) item = new JSONObject();
                    views.setViewVisibility(itemRowIds[index], View.VISIBLE);
                    views.setTextViewText(titleIds[index], trimTitle(item.optString("title", "未命名日程")));
                    if (!followSystem) {
                        views.setTextColor(titleIds[index], ink);
                    }
                    if (wide) {
                        views.setTextViewText(metaIds[index], item.optString("meta", ""));
                        if (!followSystem) {
                            views.setTextColor(metaIds[index], soft);
                        }
                        views.setViewVisibility(metaIds[index], View.VISIBLE);
                    } else {
                        views.setViewVisibility(metaIds[index], View.GONE);
                    }
                    int color = parseColor(item.optString("color", ""), Color.parseColor("#1f7038"));
                    views.setInt(barIds[index], "setBackgroundColor", color);
                } else {
                    views.setViewVisibility(itemRowIds[index], View.GONE);
                }
            }
        }
        return views;
    }

    private static boolean isSystemDark(Context context) {
        Configuration configuration = context.getResources().getConfiguration();
        int mode = configuration.uiMode & Configuration.UI_MODE_NIGHT_MASK;
        return mode == Configuration.UI_MODE_NIGHT_YES;
    }

    private static boolean isToday(String date) {
        if (date == null || date.isEmpty()) return false;
        String today = new SimpleDateFormat("yyyy-MM-dd", Locale.US).format(new Date());
        return date.equals(today);
    }

    private static String trimTitle(String title) {
        if (title == null) return "未命名日程";
        String value = title.trim();
        if (value.isEmpty()) return "未命名日程";
        return value.length() > 60 ? value.substring(0, 60) : value;
    }

    private static int parseColor(String value, int fallback) {
        if (value == null || !value.matches("^#[0-9a-fA-F]{6}$")) return fallback;
        try {
            return Color.parseColor(value);
        } catch (Exception e) {
            return fallback;
        }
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

    private static JSONObject normalizeSnapshot(String raw) throws Exception {
        if (raw == null || raw.length() > 20000) {
            throw new IllegalArgumentException("桌面卡片数据过大");
        }
        JSONObject value = new JSONObject(raw);
        Object hiddenRaw = value.opt("hidden");
        if (value.optInt("version", 0) != 1
                || !(value.opt("date") instanceof String)
                || !(value.opt("dateLabel") instanceof String)
                || !(value.opt("weekday") instanceof String)
                || !(hiddenRaw instanceof Boolean)
                || !(value.opt("pendingCount") instanceof Number)
                || !(value.opt("completedToday") instanceof Number)
                || !(value.opt("items") instanceof JSONArray)) {
            throw new IllegalArgumentException("桌面卡片快照格式错误");
        }
        JSONArray items = value.getJSONArray("items");
        JSONArray cleanItems = new JSONArray();
        for (int index = 0; index < items.length() && cleanItems.length() < MAX_ITEMS; index++) {
            JSONObject item = items.optJSONObject(index);
            if (item == null) continue;
            Object title = item.opt("title");
            Object meta = item.opt("meta");
            Object color = item.opt("color");
            if (!(title instanceof String) || !(meta instanceof String) || !(color instanceof String)) {
                continue;
            }
            JSONObject clean = new JSONObject();
            clean.put("title", trimTitle((String) title));
            clean.put("meta", (String) meta);
            clean.put("color", (String) color);
            cleanItems.put(clean);
        }
        JSONObject normalized = new JSONObject();
        normalized.put("version", 1);
        normalized.put("date", value.getString("date"));
        normalized.put("dateLabel", value.getString("dateLabel"));
        normalized.put("weekday", value.getString("weekday"));
        normalized.put("theme", "dark".equals(value.optString("theme", "")) ? "dark" : "light");
        // 主题偏好：旧快照没有该字段时留空，按固化的 theme 渲染（老行为）；system 交给系统资源
        String themePreference = value.optString("themePreference", "");
        normalized.put("themePreference",
                "system".equals(themePreference) || "light".equals(themePreference) || "dark".equals(themePreference)
                        ? themePreference : "");
        normalized.put("hidden", ((Boolean) hiddenRaw).booleanValue());
        normalized.put("pendingCount", Math.max(0, value.optInt("pendingCount", 0)));
        normalized.put("completedToday", Math.max(0, value.optInt("completedToday", 0)));
        normalized.put("items", cleanItems);
        normalized.put("generatedAt", value.optLong("generatedAt", 0L));
        return normalized;
    }

    private static SharedPreferences prefs(Context context) {
        return context.getApplicationContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }
}
