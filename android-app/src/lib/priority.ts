/**
 * 紧急程度：10 个等级，数值越大越紧急。
 *
 * 排序规则（今天 / 全部的当前与未来列表）：
 *   1. 等级降序，10 级排最前，1 级排最后；
 *   2. 同级内结束日较早的在前；
 *   3. 结束日相同则创建时间较新的在前；
 *   4. 最后用 ID 稳定收尾。
 *
 * 颜色映射：等级越高越鲜艳（红 → 橙 → 琥珀 → 橄榄 → 绿 → 青 → 蓝 → 灰），
 * 等级越低越柔和。浅色与深色各有一组，对应 CSS 变量 --lv-1 … --lv-10。
 *
 * 分区：10 级按紧急程度归入四档，用于列表分组与概览。
 */

export type Priority = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10;

/** 面板与文档里的展示顺序：从最紧急到最不紧急 */
export const PRIORITY_LEVELS: readonly Priority[] = [10, 9, 8, 7, 6, 5, 4, 3, 2, 1];

/** 新建日程的默认等级 */
export const DEFAULT_PRIORITY: Priority = 5;

export const PRIORITY_LABEL: Record<Priority, string> = {
  10: '危急',
  9: '紧急',
  8: '紧迫',
  7: '重要',
  6: '偏重',
  5: '普通',
  4: '偏轻',
  3: '较缓',
  2: '舒缓',
  1: '最低',
};

export type BandKey = 'urgent' | 'important' | 'normal' | 'calm';

export interface Band {
  key: BandKey;
  name: string;
  /** 含两端的等级区间，[低, 高] */
  range: readonly [Priority, Priority];
  /** 分区代表色取该档最高等级 */
  top: Priority;
}

export const BANDS: readonly Band[] = [
  { key: 'urgent', name: '紧急', range: [9, 10], top: 10 },
  { key: 'important', name: '重要', range: [7, 8], top: 8 },
  { key: 'normal', name: '普通', range: [4, 6], top: 6 },
  { key: 'calm', name: '轻缓', range: [1, 3], top: 3 },
];

export function bandOf(p: Priority): BandKey {
  for (const band of BANDS) {
    if (p >= band.range[0] && p <= band.range[1]) return band.key;
  }
  return 'normal';
}

export function bandByKey(key: BandKey): Band {
  return BANDS.find((b) => b.key === key) ?? BANDS[2];
}

export function bandNameOf(p: Priority): string {
  return bandByKey(bandOf(p)).name;
}

/** 该等级对应的 CSS 变量 */
export function levelVar(p: Priority): string {
  return `var(--lv-${p})`;
}

/** 旧版三档优先级 → 新版 10 级 */
const LEGACY: Record<string, Priority> = { high: 9, normal: 5, low: 2 };

/** 兼容旧数据：'high' / 'normal' / 'low' 与任何非法值都归一到 1–10 */
export function normalizePriority(value: unknown): Priority {
  if (typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 10) {
    return value as Priority;
  }
  if (typeof value === 'string') {
    if (value in LEGACY) return LEGACY[value];
    const n = Number.parseInt(value, 10);
    if (Number.isInteger(n) && n >= 1 && n <= 10) return n as Priority;
  }
  return DEFAULT_PRIORITY;
}
