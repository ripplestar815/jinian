import { dailyDoneDays, isPendingOn } from './completion.ts';
import { diffDays, endDateOf, fromISO, isActiveOn, toISO, WEEKDAY_CN } from './date.ts';
import { byCurrentPriority } from './sort.ts';
import { urgencyOf } from './urgency.ts';
import type { Schedule } from '../types.ts';

/** 卡片最多展示几条待办；超出部分只在卡片底部显示“还有 N 条” */
export const WIDGET_ITEM_LIMIT = 4;

/** 与 CSS 选项 --lv-1 … --lv-10 对应的固定色，供原生卡片直接使用 */
const PRIORITY_COLORS: Record<number, string> = {
  10: '#c22250',
  9: '#b8461c',
  8: '#9a4d0c',
  7: '#855f00',
  6: '#646d05',
  5: '#1f7038',
  4: '#0a6f62',
  3: '#13637d',
  2: '#4e5a94',
  1: '#6f6474',
};

export interface WidgetSnapshotItem {
  title: string;
  meta: string;
  color: string;
}

export type WidgetTheme = 'light' | 'dark';

/** 与 useTheme 的 ThemePreference 对齐：system 表示卡片应跟随系统深浅色即时变化 */
export type WidgetThemePreference = 'system' | 'light' | 'dark';

export interface WidgetSnapshot {
  version: 1;
  /** 快照对应的自然日 YYYY-MM-DD；跨天后原生卡片据此提示更新 */
  date: string;
  dateLabel: string;
  weekday: string;
  /** 跟随应用当前主题：浅色用纸张，深色用黑板；themePreference=system 时仅作旧壳兜底 */
  theme: WidgetTheme;
  /** 主题偏好：system 时原生不固化颜色，交给系统深浅色资源即时切换 */
  themePreference: WidgetThemePreference;
  /** 隐藏内容时不下发标题和条目，只保留数量 */
  hidden: boolean;
  pendingCount: number;
  completedToday: number;
  items: WidgetSnapshotItem[];
  generatedAt: number;
}

function metaOf(schedule: Schedule, today: string): string {
  if (schedule.completionMode === 'daily') return '每天打卡';
  const end = endDateOf(schedule.startDate, schedule.durationDays);
  const left = diffDays(today, end);
  if (left <= 0) return '今天到期';
  if (left === 1) return '明天到期';
  return `还剩 ${left} 天`;
}

function completedTodayOf(schedules: readonly Schedule[], today: string): number {
  let count = 0;
  for (const schedule of schedules) {
    if (!isActiveOn(schedule.startDate, schedule.durationDays, today)) continue;
    if (schedule.completionMode === 'daily') {
      if (dailyDoneDays(schedule).includes(today)) count += 1;
    } else if (schedule.completedAt !== null && toISO(new Date(schedule.completedAt)) === today) {
      count += 1;
    }
  }
  return count;
}

/** 生成桌面卡片只读快照（纯函数）：今日待办、完成数、日期文案 */
export function buildWidgetSnapshot(
  schedules: readonly Schedule[],
  today: string,
  options: {
    hidden: boolean;
    theme?: WidgetTheme;
    themePreference?: WidgetThemePreference;
    limit?: number;
    now?: number;
  } = {
    hidden: false,
  },
): WidgetSnapshot {
  const pending = schedules.filter((schedule) => isPendingOn(schedule, today)).sort(byCurrentPriority(today));
  const limit = Math.max(1, Math.trunc(options.limit ?? WIDGET_ITEM_LIMIT));
  const date = fromISO(today);
  const items: WidgetSnapshotItem[] = options.hidden
    ? []
    : pending.slice(0, limit).map((schedule) => ({
        title: (schedule.title.trim() || '未命名日程').slice(0, 60),
        meta: metaOf(schedule, today),
        color: PRIORITY_COLORS[urgencyOf(schedule, today).current] ?? '#1f7038',
      }));

  return {
    version: 1,
    date: today,
    dateLabel: `${date.getMonth() + 1} 月 ${date.getDate()} 日`,
    weekday: WEEKDAY_CN[date.getDay()],
    theme: options.theme === 'dark' ? 'dark' : 'light',
    themePreference: options.themePreference ?? 'system',
    hidden: options.hidden,
    pendingCount: pending.length,
    completedToday: completedTodayOf(schedules, today),
    items,
    generatedAt: options.now ?? Date.now(),
  };
}
