import {
  getAllBatch,
  putMany,
  runTx,
  STORE_ANNIVERSARIES,
  STORE_MEMOS,
  STORE_MOMENTS,
  STORE_RECORD_ENTRIES,
  STORE_RECORD_SECTIONS,
  STORE_SCHEDULES,
} from './db.ts';
import { toISO } from './date.ts';
import { addStats, emptyStats, mergeRecords } from './merge.ts';
import type { MergeStats } from './merge.ts';
import {
  normalizeAnniversary,
  normalizeMemo,
  normalizeMoment,
  normalizeRecordEntry,
  normalizeRecordSection,
  normalizeSchedule,
} from './normalize.ts';
import type { Anniversary, Memo, Moment, RecordEntry, RecordSection, Schedule } from '../types.ts';
import { parseCustomMelodies, parseUnlockedMelodies } from './melody.ts';
import type { MelodySong } from './melody.ts';
import { WHACK_LEVELS, sanitizeWhackScore, sanitizeWhackSettings } from './whack.ts';
import type { WhackSettings } from './whack.ts';
import type { CatCompanionData } from './cat-companion.ts';
import type { FocusDurations, FocusHistory } from './focus.ts';
import { sanitizeStickerBackup } from './stickers.ts';
import type { StickerBackupState } from './stickers.ts';
import { sanitizePhotoLayouts } from './photo-layout.ts';
import type { PhotoLayoutEntry } from './photo-layout.ts';

/** 备份文件里的 app 标记。改名后仍保留 quick-do，旧备份才认得出 */
export const BACKUP_APP = 'quick-do';
/**
 * v1：只有三份数组；v2：补 deletedAt / 设置 / 设备信息；v3：加记录分区与记录条目；
 * v4：加纪念日；v5：加 extras（专注、乐谱、打地鼠、小猫、通知与格子音效偏好），
 * 并把主题和静态背景图纳入 settings。旧版本 App 读到 v5 会提示「来自更新版本」。
 */
export const BACKUP_VERSION = 5;

/** 80MB 上限：超过基本是选错文件，先在解析前挡住，别把页面内存打爆 */
const MAX_TEXT_LENGTH = 80 * 1024 * 1024;

const DATA_STORES = [
  STORE_SCHEDULES,
  STORE_MEMOS,
  STORE_MOMENTS,
  STORE_RECORD_SECTIONS,
  STORE_RECORD_ENTRIES,
  STORE_ANNIVERSARIES,
] as const;

export interface BackupBackground {
  image: string | null;
  wide: string | null;
  blur: number;
  veil: number;
}

export interface BackupSettings {
  theme?: string;
  /** v5 起导出；旧备份可能只有竖屏 image，缺少 wide。null 表示明确清空背景 */
  background?: BackupBackground | null;
}

/** 本地进度与偏好：旧版本没有这些字段，导入时按缺省处理，不覆盖本机 */
export interface BackupExtras {
  focusHistory?: FocusHistory;
  focusDurations?: FocusDurations;
  melodyUnlocked?: string[];
  customMelodies?: MelodySong[];
  whackBest?: number;
  whackSettings?: WhackSettings;
  whackSound?: boolean;
  catCompanion?: CatCompanionData;
  notifyEnabled?: boolean;
  notifyTime?: string;
  heatmapSound?: boolean;
  /** 随感贴纸库与摆放（照片贴纸以透明 PNG data URL 保存） */
  stickers?: StickerBackupState;
  /** 随感照片手动摆位（相对默认排布的偏移与拖动顺序） */
  photoLayout?: PhotoLayoutEntry[];
  /** 随感手动摆位是否为按天木板 V2 坐标系；无此字段的旧备份恢复时清零旧偏移只保留层级 */
  photoLayoutBoardV2?: boolean;
}

const THEME_VALUES = new Set(['system', 'light', 'dark']);
const DATE_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;
const IMAGE_DATA_RE = /^data:image\/(?:png|jpe?g|webp|gif|avif);base64,[A-Za-z0-9+/=]+$/i;

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  return isFiniteNumber(value) ? Math.min(max, Math.max(min, Math.round(value))) : fallback;
}

function sanitizeImage(value: unknown): string | null {
  return typeof value === 'string' && IMAGE_DATA_RE.test(value) ? value : null;
}

/** 与 background.ts 的默认值与上限保持一致 */
function sanitizeBackground(value: unknown): BackupBackground | null {
  if (value === null) return null;
  if (!isObject(value)) {
    return { image: null, wide: null, blur: 12, veil: 58 };
  }
  return {
    image: sanitizeImage(value.image),
    wide: sanitizeImage(value.wide),
    blur: clampNumber(value.blur, 0, 24, 12),
    veil: clampNumber(value.veil, 0, 80, 58),
  };
}

function sanitizeSettings(value: unknown): BackupSettings | undefined {
  if (!isObject(value)) return undefined;
  const out: BackupSettings = {};
  if (typeof value.theme === 'string' && THEME_VALUES.has(value.theme)) {
    out.theme = value.theme;
  }
  if (value.background === null) out.background = null;
  else if (isObject(value.background)) {
    const background = value.background;
    // 一个可识别字段都没有（空对象 / 垃圾对象）视为无效，跳过以保持本机背景
    const hasField = ['image', 'wide', 'blur', 'veil'].some(
      (key) => background[key] !== undefined,
    );
    if (hasField) out.background = sanitizeBackground(background);
  }
  return out.theme !== undefined || out.background !== undefined ? out : undefined;
}

function sanitizeFocusHistory(value: unknown): FocusHistory | undefined {
  if (!isObject(value)) return undefined;
  const out: FocusHistory = {};
  let count = 0;
  for (const [date, raw] of Object.entries(value)) {
    if (count >= 5000) break;
    if (!DATE_KEY_RE.test(date) || !isObject(raw)) continue;
    if (!isFiniteNumber(raw.sessions) || !isFiniteNumber(raw.minutes)) continue;
    out[date] = {
      sessions: Math.max(0, Math.floor(raw.sessions)),
      minutes: Math.max(0, Math.floor(raw.minutes)),
    };
    count += 1;
  }
  return out;
}

function sanitizeFocusDurations(value: unknown): FocusDurations | undefined {
  if (!isObject(value)) return undefined;
  if (!isFiniteNumber(value.focusMinutes) || !isFiniteNumber(value.restMinutes)) return undefined;
  return {
    focusMinutes: Math.min(180, Math.max(5, Math.round(value.focusMinutes))),
    restMinutes: Math.min(60, Math.max(1, Math.round(value.restMinutes))),
  };
}

function sanitizeCatCompanion(value: unknown): CatCompanionData | undefined {
  if (!isObject(value)) return undefined;
  const out: Partial<CatCompanionData> = {};
  if (typeof value.enabled === 'boolean') out.enabled = value.enabled;
  if (value.edge === 'left' || value.edge === 'right' || value.edge === 'bottom') {
    out.edge = value.edge;
  }
  if (isFiniteNumber(value.yRatio)) out.yRatio = Math.min(1, Math.max(0, value.yRatio));
  if (isFiniteNumber(value.xRatio)) out.xRatio = Math.min(1, Math.max(0, value.xRatio));
  if (typeof value.catSoundEnabled === 'boolean') {
    out.catSoundEnabled = value.catSoundEnabled;
  }
  if (isFiniteNumber(value.focusCount)) {
    out.focusCount = Math.max(0, Math.floor(value.focusCount));
  }
  // 安卓端多存的「最近一次完成专注时间」：鸿蒙备份没有这个字段，有就一起带走
  if (isFiniteNumber(value.lastFocusAt) && value.lastFocusAt > 0) {
    out.lastFocusAt = Math.floor(value.lastFocusAt);
  }
  if (Array.isArray(value.unlockedAccessories)) {
    out.unlockedAccessories = value.unlockedAccessories.filter(
      (item): item is 'party' => item === 'party',
    );
  }
  return Object.keys(out).length > 0 ? (out as CatCompanionData) : undefined;
}

function sanitizeExtras(value: unknown): BackupExtras | undefined {
  if (!isObject(value)) return undefined;
  const out: BackupExtras = {};
  if (value.focusHistory !== undefined) {
    const history = sanitizeFocusHistory(value.focusHistory);
    // 空对象 {} 是合法的「没有专注记录」；有键但全部无效视为损坏，跳过以保持本机记录
    const rawKeys = isObject(value.focusHistory) ? Object.keys(value.focusHistory).length : 0;
    if (history !== undefined && (rawKeys === 0 || Object.keys(history).length > 0)) {
      out.focusHistory = history;
    }
  }
  if (value.focusDurations !== undefined) {
    const durations = sanitizeFocusDurations(value.focusDurations);
    if (durations !== undefined) out.focusDurations = durations;
  }
  if (Array.isArray(value.melodyUnlocked)) {
    const unlocked = parseUnlockedMelodies(JSON.stringify(value.melodyUnlocked));
    // 空数组是合法的「一首都没解锁」；有内容但全部无效视为损坏，保持本机现状
    if (value.melodyUnlocked.length === 0 || unlocked.length > 0) out.melodyUnlocked = unlocked;
  }
  if (Array.isArray(value.customMelodies)) {
    const custom = parseCustomMelodies(JSON.stringify(value.customMelodies));
    if (value.customMelodies.length === 0 || custom.length > 0) out.customMelodies = custom;
  }
  if (isFiniteNumber(value.whackBest) && value.whackBest >= 0) {
    out.whackBest = sanitizeWhackScore(value.whackBest);
  }
  if (isObject(value.whackSettings)) {
    const rawLevel = value.whackSettings.level;
    const rawChance = value.whackSettings.lureChance;
    const validLevel =
      typeof rawLevel === 'string' && WHACK_LEVELS.some((level) => level.id === rawLevel);
    const validChance = isFiniteNumber(rawChance) && rawChance >= 0 && rawChance <= 1;
    if (validLevel && validChance) {
      out.whackSettings = sanitizeWhackSettings(value.whackSettings);
    }
  }
  if (typeof value.whackSound === 'boolean') out.whackSound = value.whackSound;
  if (value.catCompanion !== undefined) {
    const cat = sanitizeCatCompanion(value.catCompanion);
    if (cat !== undefined) out.catCompanion = cat;
  }
  if (typeof value.notifyEnabled === 'boolean') out.notifyEnabled = value.notifyEnabled;
  if (typeof value.notifyTime === 'string' && /^\d{2}:\d{2}$/.test(value.notifyTime)) {
    const [hour, minute] = value.notifyTime.split(':').map(Number);
    if (hour >= 0 && hour <= 23 && minute >= 0 && minute <= 59) {
      out.notifyTime = value.notifyTime;
    }
  }
  if (typeof value.heatmapSound === 'boolean') out.heatmapSound = value.heatmapSound;
  if (value.stickers !== undefined) {
    const stickers = sanitizeStickerBackup(value.stickers);
    if (stickers !== undefined) out.stickers = stickers;
  }
  if (Array.isArray(value.photoLayout)) {
    const layout = sanitizePhotoLayouts(value.photoLayout);
    // 空数组是合法的「没有手动摆位」；有内容但全部无效视为损坏，保持本机摆位
    if (value.photoLayout.length === 0 || layout.length > 0) out.photoLayout = layout;
  }
  if (value.photoLayoutBoardV2 === true) {
    out.photoLayoutBoardV2 = true;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

function exportSettings(settings?: BackupSettings): BackupSettings | undefined {
  if (!settings) return undefined;
  const out: BackupSettings = {};
  if (typeof settings.theme === 'string' && THEME_VALUES.has(settings.theme)) {
    out.theme = settings.theme;
  }
  if (settings.background !== undefined) {
    out.background = sanitizeBackground(settings.background);
  }
  return out.theme !== undefined || out.background !== undefined ? out : undefined;
}

function exportExtras(extras?: BackupExtras): BackupExtras | undefined {
  return extras ? sanitizeExtras(extras) : undefined;
}

export interface BackupChunkInfo {
  year: string;
  index: number;
  count: number;
}

export interface BackupPayload {
  app: string;
  version: number;
  exportedAt: string;
  deviceId: string;
  deviceName: string;
  schedules: Schedule[];
  memos: Memo[];
  moments: Moment[];
  recordSections: RecordSection[];
  recordEntries: RecordEntry[];
  anniversaries: Anniversary[];
  settings?: BackupSettings;
  /** 专注、乐谱、打地鼠、小猫、通知等本地进度与偏好 */
  extras?: BackupExtras;
  /** 分批导出时的分片信息（单文件备份没有这个字段） */
  chunk?: BackupChunkInfo;
}

/** 多文件预检只保留这份摘要，不把整份备份（含照片）留在内存里 */
export interface BackupFileSummary {
  name: string;
  deviceId: string;
  deviceName: string;
  exportedAt: string;
  chunk: BackupChunkInfo | null;
  error: string | null;
}

export interface ChunkAnalysis {
  /** true：所选分片齐全；false：缺片/重复/混批/无法解析；null：旧格式无法判断 */
  complete: boolean | null;
  issues: string[];
}

export type BackupData = Pick<
  BackupPayload,
  'schedules' | 'memos' | 'moments' | 'recordSections' | 'recordEntries' | 'anniversaries'
>;

export interface RestorePreview {
  schedules: MergeStats;
  memos: MergeStats;
  moments: MergeStats;
  recordSections: MergeStats;
  recordEntries: MergeStats;
  anniversaries: MergeStats;
  total: MergeStats;
}

export interface RestorePlan {
  preview: RestorePreview;
  changed: BackupData;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function rowsOf(value: unknown): unknown[] {
  return Array.isArray(value) ? value.filter(isObject) : [];
}

/** 打包：带上回收站记录（墓碑），否则导入后已删的条目会"复活" */
export function buildBackup(input: BackupData & {
  deviceId: string;
  deviceName: string;
  settings?: BackupSettings;
  extras?: BackupExtras;
}): BackupPayload {
  const settings = exportSettings(input.settings);
  const extras = exportExtras(input.extras);
  return {
    app: BACKUP_APP,
    version: BACKUP_VERSION,
    exportedAt: new Date().toISOString(),
    deviceId: input.deviceId,
    deviceName: input.deviceName,
    schedules: input.schedules,
    memos: input.memos,
    moments: input.moments,
    recordSections: input.recordSections,
    recordEntries: input.recordEntries,
    anniversaries: input.anniversaries,
    ...(settings !== undefined ? { settings } : {}),
    ...(extras !== undefined ? { extras } : {}),
  };
}

export function parseChunkInfo(value: unknown): BackupChunkInfo | undefined {
  if (value === undefined || value === null) return undefined;
  if (!isObject(value)) throw new Error('备份分片信息格式错误');
  const { year, index, count } = value;
  if (typeof year !== 'string' || !/^\d{4}$/.test(year)) {
    throw new Error('备份分片信息格式错误：年份无效');
  }
  if (typeof count !== 'number' || !Number.isInteger(count) || count < 1) {
    throw new Error('备份分片信息格式错误：分片总数无效');
  }
  if (typeof index !== 'number' || !Number.isInteger(index) || index < 1 || index > count) {
    throw new Error('备份分片信息格式错误：分片序号越界');
  }
  return { year, index, count };
}

/** 解析并校验：兼容 v1 / v2（没有记录表、没有 deletedAt），其余结构由 normalize 补齐 */
export function parseBackup(text: string): BackupPayload {
  if (text.length > MAX_TEXT_LENGTH) {
    throw new Error('备份文件太大，请确认选的是 记念的备份');
  }
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error('这个文件不是有效的备份文件');
  }
  if (!isObject(raw)) throw new Error('这个文件不是有效的备份文件');

  const hasData =
    Array.isArray(raw.schedules) ||
    Array.isArray(raw.memos) ||
    Array.isArray(raw.moments) ||
    Array.isArray(raw.recordSections) ||
    Array.isArray(raw.recordEntries) ||
    Array.isArray(raw.anniversaries);
  if (raw.app !== BACKUP_APP && !hasData) {
    throw new Error('这不是 记念的备份文件');
  }

  const version = typeof raw.version === 'number' ? raw.version : 1;
  if (version > BACKUP_VERSION) {
    throw new Error('备份来自更新版本的 记念，请先升级 App');
  }

  const settings = sanitizeSettings(raw.settings);
  const extras = sanitizeExtras(raw.extras);
  const chunk = parseChunkInfo(raw.chunk);

  return {
    app: BACKUP_APP,
    version,
    exportedAt: typeof raw.exportedAt === 'string' ? raw.exportedAt : '',
    deviceId: typeof raw.deviceId === 'string' ? raw.deviceId : '',
    deviceName: typeof raw.deviceName === 'string' ? raw.deviceName : '',
    schedules: rowsOf(raw.schedules).map(normalizeSchedule),
    memos: rowsOf(raw.memos).map(normalizeMemo),
    moments: rowsOf(raw.moments).map(normalizeMoment),
    recordSections: rowsOf(raw.recordSections).map(normalizeRecordSection),
    recordEntries: rowsOf(raw.recordEntries).map(normalizeRecordEntry),
    anniversaries: rowsOf(raw.anniversaries).map(normalizeAnniversary),
    ...(settings !== undefined ? { settings } : {}),
    ...(extras !== undefined ? { extras } : {}),
    ...(chunk ? { chunk } : {}),
  };
}

/** 预检单个文件：成功时只返回设备/时间/分片摘要，失败时带上错误文案 */
export function summarizeBackupText(name: string, text: string): BackupFileSummary {
  try {
    const payload = parseBackup(text);
    return {
      name,
      deviceId: payload.deviceId,
      deviceName: payload.deviceName,
      exportedAt: payload.exportedAt,
      chunk: payload.chunk ?? null,
      error: null,
    };
  } catch (e) {
    return {
      name,
      deviceId: '',
      deviceName: '',
      exportedAt: '',
      chunk: null,
      error: e instanceof Error ? e.message : '读取备份失败',
    };
  }
}

export function summarizeBackupPayload(name: string, payload: BackupPayload): BackupFileSummary {
  return {
    name,
    deviceId: payload.deviceId,
    deviceName: payload.deviceName,
    exportedAt: payload.exportedAt,
    chunk: payload.chunk ?? null,
    error: null,
  };
}

function exportKeyOf(file: BackupFileSummary): string {
  return `${file.deviceId}\u0000${file.exportedAt}`;
}

/**
 * 检查所选备份文件的分片完整性：
 * - 同一批次按设备标识 + 导出时间区分，年份再分子组；不同年份但同一次导出可以一起恢复；
 * - 同批次同年份检查缺片、重复片、总数不一致；
 * - 选中多个不同批次时提示混选；
 * - 旧备份没有 chunk 字段，只能给出“无法核对”，不按同年误判成同一批。
 */
export function analyzeChunkSelection(files: readonly BackupFileSummary[]): ChunkAnalysis {
  const issues: string[] = [];
  if (files.length === 0) return { complete: null, issues };

  let hasError = false;
  let hasUnknown = false;
  const chunked: BackupFileSummary[] = [];

  for (const file of files) {
    if (file.error) {
      hasError = true;
      issues.push(`${file.name} 无法读取：${file.error}`);
      continue;
    }
    if (file.chunk) chunked.push(file);
    else hasUnknown = true;
  }

  if (hasUnknown) {
    issues.push(
      files.length === 1
        ? '旧版备份不含分片信息，无法核对是否完整。'
        : '所选文件包含不含分片信息的旧版备份，无法核对整批是否完整。',
    );
  }

  const exports = new Map<
    string,
    { deviceName: string; exportedAt: string; years: Map<string, BackupFileSummary[]> }
  >();
  for (const file of chunked) {
    const key = exportKeyOf(file);
    let group = exports.get(key);
    if (!group) {
      group = {
        deviceName: file.deviceName,
        exportedAt: file.exportedAt,
        years: new Map(),
      };
      exports.set(key, group);
    }
    const year = file.chunk?.year ?? '';
    const list = group.years.get(year) ?? [];
    list.push(file);
    group.years.set(year, list);
  }

  if (exports.size > 1) {
    const labels = Array.from(exports.values()).map(
      (group) =>
        `${group.deviceName || '未知设备'} / ${group.exportedAt || '导出时间未知'}`,
    );
    issues.push(
      `所选分片来自 ${exports.size} 个不同批次（${labels.join('；')}），请确认没有混选。`,
    );
  }

  let hasChunkIssue = false;
  for (const group of exports.values()) {
    for (const [year, list] of group.years) {
      const counts = Array.from(new Set(list.map((file) => file.chunk?.count ?? 0))).sort(
        (a, b) => a - b,
      );
      if (counts.length > 1) {
        hasChunkIssue = true;
        issues.push(
          `${year} 年备份的分片总数不一致（${counts.join(' / ')}），可能混入了其他导出。`,
        );
      }

      const byIndex = new Map<number, string[]>();
      for (const file of list) {
        const index = file.chunk?.index ?? 0;
        const names = byIndex.get(index) ?? [];
        names.push(file.name);
        byIndex.set(index, names);
      }
      for (const [index, names] of byIndex) {
        if (names.length > 1) {
          hasChunkIssue = true;
          issues.push(
            `${year} 年备份第 ${index} 份重复选择了 ${names.length} 次（${names.join('、')}）。`,
          );
        }
      }

      const expected = Math.max(...counts);
      const missing: number[] = [];
      for (let index = 1; index <= expected; index += 1) {
        if (!byIndex.has(index)) missing.push(index);
      }
      if (missing.length > 0) {
        hasChunkIssue = true;
        issues.push(
          `${year} 年备份缺少第 ${missing.join('、')} 份（共 ${expected} 份）。`,
        );
      }
    }
  }

  const failed = hasError || hasChunkIssue || exports.size > 1;
  return {
    complete: failed ? false : hasUnknown ? null : true,
    issues,
  };
}

/** 单次只读事务读取本机全部记录（含回收站），用于合并 */
export async function collectLocal(): Promise<BackupData> {
  const raw = await getAllBatch(DATA_STORES);
  return {
    schedules: raw[STORE_SCHEDULES].map(normalizeSchedule),
    memos: raw[STORE_MEMOS].map(normalizeMemo),
    moments: raw[STORE_MOMENTS].map(normalizeMoment),
    recordSections: raw[STORE_RECORD_SECTIONS].map(normalizeRecordSection),
    recordEntries: raw[STORE_RECORD_ENTRIES].map(normalizeRecordEntry),
    anniversaries: raw[STORE_ANNIVERSARIES].map(normalizeAnniversary),
  };
}

function diffByUpdatedAt<T extends { id: string; updatedAt: number }>(
  before: readonly T[],
  merged: readonly T[],
): T[] {
  const beforeMap = new Map(before.map((row) => [row.id, row.updatedAt]));
  return merged.filter((row) => beforeMap.get(row.id) !== row.updatedAt);
}

/** 构造 id → updatedAt 版本表；恢复时基于它比对哪些行需要落盘 */
export function versionMapOf<T extends { id: string; updatedAt: number }>(
  rows: readonly T[],
): Map<string, number> {
  return new Map(rows.map((row) => [row.id, row.updatedAt]));
}

/** 纯检查：返回 updatedAt 与版本表不一致的行，不修改版本表本身 */
export function changedRows<T extends { id: string; updatedAt: number }>(
  before: ReadonlyMap<string, number>,
  merged: readonly T[],
): T[] {
  return merged.filter((row) => before.get(row.id) !== row.updatedAt);
}

function summarize(
  local: BackupData,
  payload: BackupData,
): { merged: BackupData; changed: BackupData; preview: RestorePreview } {
  const schedules = mergeRecords(local.schedules, payload.schedules);
  const memos = mergeRecords(local.memos, payload.memos);
  const moments = mergeRecords(local.moments, payload.moments);
  const recordSections = mergeRecords(local.recordSections, payload.recordSections);
  const recordEntries = mergeRecords(local.recordEntries, payload.recordEntries);
  const anniversaries = mergeRecords(local.anniversaries, payload.anniversaries);
  const total = [schedules, memos, moments, recordSections, recordEntries, anniversaries]
    .map((result) => result.stats)
    .reduce(addStats, emptyStats());
  return {
    merged: {
      schedules: schedules.items,
      memos: memos.items,
      moments: moments.items,
      recordSections: recordSections.items,
      recordEntries: recordEntries.items,
      anniversaries: anniversaries.items,
    },
    changed: {
      schedules: diffByUpdatedAt(local.schedules, schedules.items),
      memos: diffByUpdatedAt(local.memos, memos.items),
      moments: diffByUpdatedAt(local.moments, moments.items),
      recordSections: diffByUpdatedAt(local.recordSections, recordSections.items),
      recordEntries: diffByUpdatedAt(local.recordEntries, recordEntries.items),
      anniversaries: diffByUpdatedAt(local.anniversaries, anniversaries.items),
    },
    preview: {
      schedules: schedules.stats,
      memos: memos.stats,
      moments: moments.stats,
      recordSections: recordSections.stats,
      recordEntries: recordEntries.stats,
      anniversaries: anniversaries.stats,
      total,
    },
  };
}

/** 预演计算并返回预演统计 + 增量变更集，供确认恢复时直接复用来消除二次读库 */
export async function planRestore(payload: BackupPayload): Promise<RestorePlan> {
  const local = await collectLocal();
  const { changed, preview } = summarize(local, payload);
  return { preview, changed };
}

/** 只算不改：先给用户看会新增/更新/删除多少条 */
export async function previewRestore(payload: BackupPayload): Promise<RestorePreview> {
  const { preview } = await planRestore(payload);
  return preview;
}

/** 真正写入：六张表一个事务，仅落盘变化行；可传入预演阶段已算好的 plan 避免二次扫库 */
export async function applyRestore(
  payload: BackupPayload,
  precomputed?: RestorePlan,
): Promise<RestorePreview> {
  const { changed, preview } = precomputed ?? (await planRestore(payload));

  if (
    changed.schedules.length +
      changed.memos.length +
      changed.moments.length +
      changed.recordSections.length +
      changed.recordEntries.length +
      changed.anniversaries.length >
    0
  ) {
    await runTx([...DATA_STORES], (tx) => {
      putMany(tx, STORE_SCHEDULES, changed.schedules);
      putMany(tx, STORE_MEMOS, changed.memos);
      putMany(tx, STORE_MOMENTS, changed.moments);
      putMany(tx, STORE_RECORD_SECTIONS, changed.recordSections);
      putMany(tx, STORE_RECORD_ENTRIES, changed.recordEntries);
      putMany(tx, STORE_ANNIVERSARIES, changed.anniversaries);
    });
  }

  return preview;
}

/** 单份备份的目标体积：数据多时按年份切成多个文件，恢复时一次多选、逐个合并 */
export const CHUNK_MAX_BYTES = 50 * 1024 * 1024;

/** 给界面看的体积文案（分片体积按 JSON 字符数估算，base64 基本一字符一字节） */
export function formatSize(chars: number): string {
  if (chars < 1024) return `${chars} B`;
  if (chars < 1024 * 1024) return `${Math.max(1, Math.round(chars / 1024))} KB`;
  return `${(chars / (1024 * 1024)).toFixed(1)} MB`;
}

/** 一个备份分片的建议文件名、内容和估算体积 */
export interface BackupChunk {
  name: string;
  payload: BackupPayload;
  /** 预序列化的 JSON 字符串：分片阶段已计算单条序列化，直接拼接避免二次全量 stringify 大图 */
  jsonText?: string;
  /** 与 jsonText 同值的别名，供调用方统一用 text 读取 */
  text: string;
  /** 估算的 JSON 字符数（base64 照片占大头） */
  size: number;
  /** 分片所属年份；没有数据时的兜底备份为 null */
  year: string | null;
}

type ChunkKind = 'schedules' | 'memos' | 'moments' | 'recordEntries' | 'anniversaries';
type ChunkRecord = Schedule | Memo | Moment | RecordEntry | Anniversary;

interface ChunkItem {
  kind: ChunkKind;
  record: ChunkRecord;
  serialized: string;
  size: number;
}

interface YearBucket {
  schedules: Schedule[];
  memos: Memo[];
  moments: Moment[];
  recordEntries: RecordEntry[];
  anniversaries: Anniversary[];
}

const CHUNK_OVERHEAD = 400;

function serializeItem(value: unknown): { serialized: string; size: number } {
  const serialized = JSON.stringify(value);
  return { serialized, size: serialized.length + 2 };
}

function yearOfDate(iso: string, fallbackMs: number): string {
  if (typeof iso === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso.slice(0, 4);
  return toISO(new Date(fallbackMs)).slice(0, 4);
}

function yearOfTimestamp(ms: number): string {
  return toISO(new Date(ms)).slice(0, 4);
}

/** 直接复用已序列化的记录片段拼接完整 JSON，避免大图 base64 二次 stringify */
function assembleChunkJson(
  payload: BackupPayload,
  sectionsJson: string,
  scheduleParts: string[],
  memoParts: string[],
  momentParts: string[],
  entryParts: string[],
  anniversaryParts: string[],
): string {
  const fields: string[] = [
    `"app":${JSON.stringify(payload.app)}`,
    `"version":${payload.version}`,
    `"exportedAt":${JSON.stringify(payload.exportedAt)}`,
    `"deviceId":${JSON.stringify(payload.deviceId)}`,
    `"deviceName":${JSON.stringify(payload.deviceName)}`,
    `"schedules":[${scheduleParts.join(',')}]`,
    `"memos":[${memoParts.join(',')}]`,
    `"moments":[${momentParts.join(',')}]`,
    `"recordSections":${sectionsJson}`,
    `"recordEntries":[${entryParts.join(',')}]`,
    `"anniversaries":[${anniversaryParts.join(',')}]`,
  ];
  if (payload.settings !== undefined) {
    fields.push(`"settings":${JSON.stringify(payload.settings)}`);
  }
  if (payload.extras !== undefined) {
    fields.push(`"extras":${JSON.stringify(payload.extras)}`);
  }
  if (payload.chunk !== undefined) {
    fields.push(`"chunk":${JSON.stringify(payload.chunk)}`);
  }
  return `{${fields.join(',')}}`;
}

/**
 * 把本机数据切成若干份可独立导入的备份：
 * 先按记录的年份分组（日程取开始日、记录取记录日、备忘/随感取创建日），
 * 单年超过 maxBytes 再按顺序切成 part1/part2。
 * 分区很小且被记录引用，所以每一份都带上全部分区。
 */
export function splitBackup(
  input: BackupData & {
    deviceId: string;
    deviceName: string;
    settings?: BackupSettings;
    extras?: BackupExtras;
  },
  options: { maxBytes?: number; today?: string } = {},
): BackupChunk[] {
  const maxBytes = Math.max(1024, Math.floor(options.maxBytes ?? CHUNK_MAX_BYTES));
  const today = options.today ?? toISO(new Date());
  const exportedAt = new Date().toISOString();
  const sectionsJson = JSON.stringify(input.recordSections);
  const sectionsSize = sectionsJson.length;
  const exportedSettings = exportSettings(input.settings);
  const exportedExtras = exportExtras(input.extras);
  // 设置、背景图与进度只放在第一份里，但切分时要预留它们的体积
  const metaSize =
    (exportedSettings !== undefined ? JSON.stringify(exportedSettings).length + 12 : 0) +
    (exportedExtras !== undefined ? JSON.stringify(exportedExtras).length + 11 : 0);

  const buckets = new Map<string, YearBucket>();
  const bucketOf = (year: string): YearBucket => {
    let bucket = buckets.get(year);
    if (!bucket) {
      bucket = { schedules: [], memos: [], moments: [], recordEntries: [], anniversaries: [] };
      buckets.set(year, bucket);
    }
    return bucket;
  };

  for (const record of input.schedules) {
    bucketOf(yearOfDate(record.startDate, record.createdAt)).schedules.push(record);
  }
  for (const record of input.memos) {
    bucketOf(yearOfTimestamp(record.createdAt)).memos.push(record);
  }
  for (const record of input.moments) {
    bucketOf(yearOfTimestamp(record.createdAt)).moments.push(record);
  }
  for (const record of input.recordEntries) {
    bucketOf(yearOfDate(record.date, record.createdAt)).recordEntries.push(record);
  }
  for (const record of input.anniversaries) {
    bucketOf(yearOfDate(record.date, record.createdAt)).anniversaries.push(record);
  }

  const buildChunkEntry = (
    name: string,
    year: string | null,
    items: ChunkItem[],
    index: number,
    count: number,
    includeSettings: boolean,
  ): BackupChunk => {
    const payload: BackupPayload = {
      app: BACKUP_APP,
      version: BACKUP_VERSION,
      exportedAt,
      deviceId: input.deviceId,
      deviceName: input.deviceName,
      schedules: [],
      memos: [],
      moments: [],
      recordSections: input.recordSections,
      recordEntries: [],
      anniversaries: [],
      ...(includeSettings && exportedSettings !== undefined ? { settings: exportedSettings } : {}),
      ...(includeSettings && exportedExtras !== undefined ? { extras: exportedExtras } : {}),
    };
    const scheduleParts: string[] = [];
    const memoParts: string[] = [];
    const momentParts: string[] = [];
    const entryParts: string[] = [];
    const anniversaryParts: string[] = [];

    for (const item of items) {
      if (item.kind === 'schedules') {
        payload.schedules.push(item.record as Schedule);
        scheduleParts.push(item.serialized);
      } else if (item.kind === 'memos') {
        payload.memos.push(item.record as Memo);
        memoParts.push(item.serialized);
      } else if (item.kind === 'moments') {
        payload.moments.push(item.record as Moment);
        momentParts.push(item.serialized);
      } else if (item.kind === 'anniversaries') {
        payload.anniversaries.push(item.record as Anniversary);
        anniversaryParts.push(item.serialized);
      } else {
        payload.recordEntries.push(item.record as RecordEntry);
        entryParts.push(item.serialized);
      }
    }
    if (year !== null) payload.chunk = { year, index, count };
    const jsonText = assembleChunkJson(
      payload,
      sectionsJson,
      scheduleParts,
      memoParts,
      momentParts,
      entryParts,
      anniversaryParts,
    );
    return {
      name,
      payload,
      jsonText,
      text: jsonText,
      size: jsonText.length,
      year,
    };
  };

  const chunks: BackupChunk[] = [];
  const years = Array.from(buckets.keys()).sort((a, b) => a.localeCompare(b));

  for (const year of years) {
    const bucket = buckets.get(year) as YearBucket;
    const items: ChunkItem[] = [];
    for (const record of bucket.schedules) {
      items.push({ kind: 'schedules', record, ...serializeItem(record) });
    }
    for (const record of bucket.memos) {
      items.push({ kind: 'memos', record, ...serializeItem(record) });
    }
    for (const record of bucket.moments) {
      items.push({ kind: 'moments', record, ...serializeItem(record) });
    }
    for (const record of bucket.recordEntries) {
      items.push({ kind: 'recordEntries', record, ...serializeItem(record) });
    }
    for (const record of bucket.anniversaries) {
      items.push({ kind: 'anniversaries', record, ...serializeItem(record) });
    }

    const baseSize = sectionsSize + CHUNK_OVERHEAD + (chunks.length === 0 ? metaSize : 0);
    const parts: ChunkItem[][] = [];
    let current: ChunkItem[] = [];
    let currentSize = baseSize;
    for (const item of items) {
      // 单条记录本身超过上限时也单独成一份，不拆记录
      if (current.length > 0 && currentSize + item.size > maxBytes) {
        parts.push(current);
        current = [];
        currentSize = baseSize;
      }
      current.push(item);
      currentSize += item.size;
    }
    if (current.length > 0) parts.push(current);

    parts.forEach((part, partIndex) => {
      const fileName =
        parts.length === 1
          ? `jinian-backup-${year}.json`
          : `jinian-backup-${year}-${partIndex + 1}.json`;
      chunks.push(
        buildChunkEntry(
          fileName,
          year,
          part,
          partIndex + 1,
          parts.length,
          chunks.length === 0,
        ),
      );
    });
  }

  // 完全没有记录时也导出一份空备份，保留分区和设置
  if (chunks.length === 0) {
    chunks.push(
      buildChunkEntry(`jinian-backup-${today}.json`, null, [], 0, 1, true),
    );
  }

  return chunks;
}

export interface RestoreSequenceSummary {
  preview: RestorePreview;
  files: number;
  settings?: BackupSettings;
  extras?: BackupExtras;
}

function diffAndSyncVersionMap<T extends { id: string; updatedAt: number }>(
  versionMap: Map<string, number>,
  merged: readonly T[],
): T[] {
  const changed: T[] = [];
  for (const row of merged) {
    if (versionMap.get(row.id) !== row.updatedAt) {
      versionMap.set(row.id, row.updatedAt);
      changed.push(row);
    }
  }
  return changed;
}

/**
 * 逐个导入分片：每次只解析一份、只写变化行，全部导完等于完整恢复。
 * 顺序无关（按 updatedAt 合并），同一份重复导入也不会重复。
 */
export async function importBackupSequence(
  payloads: AsyncIterable<BackupPayload>,
  onProgress?: (done: number) => void,
): Promise<RestoreSequenceSummary> {
  const local = await collectLocal();
  const state: BackupData = {
    schedules: local.schedules.slice(),
    memos: local.memos.slice(),
    moments: local.moments.slice(),
    recordSections: local.recordSections.slice(),
    recordEntries: local.recordEntries.slice(),
    anniversaries: local.anniversaries.slice(),
  };

  // 持久维护各表 id -> updatedAt 版本映射，避免每个分片重建 Map
  const versions = {
    schedules: new Map(state.schedules.map((row) => [row.id, row.updatedAt])),
    memos: new Map(state.memos.map((row) => [row.id, row.updatedAt])),
    moments: new Map(state.moments.map((row) => [row.id, row.updatedAt])),
    recordSections: new Map(state.recordSections.map((row) => [row.id, row.updatedAt])),
    recordEntries: new Map(state.recordEntries.map((row) => [row.id, row.updatedAt])),
    anniversaries: new Map(state.anniversaries.map((row) => [row.id, row.updatedAt])),
  };

  const stats = {
    schedules: emptyStats(),
    memos: emptyStats(),
    moments: emptyStats(),
    recordSections: emptyStats(),
    recordEntries: emptyStats(),
    anniversaries: emptyStats(),
  };
  let files = 0;
  let settings: BackupSettings | undefined;
  let extras: BackupExtras | undefined;

  for await (const payload of payloads) {
    files += 1;
    if (!settings && payload.settings) settings = payload.settings;
    if (!extras && payload.extras) extras = payload.extras;

    const scheduleResult = mergeRecords(state.schedules, payload.schedules);
    const memoResult = mergeRecords(state.memos, payload.memos);
    const momentResult = mergeRecords(state.moments, payload.moments);
    const sectionResult = mergeRecords(state.recordSections, payload.recordSections);
    const entryResult = mergeRecords(state.recordEntries, payload.recordEntries);
    const anniversaryResult = mergeRecords(state.anniversaries, payload.anniversaries);

    const changedSchedules = diffAndSyncVersionMap(versions.schedules, scheduleResult.items);
    const changedMemos = diffAndSyncVersionMap(versions.memos, memoResult.items);
    const changedMoments = diffAndSyncVersionMap(versions.moments, momentResult.items);
    const changedSections = diffAndSyncVersionMap(versions.recordSections, sectionResult.items);
    const changedEntries = diffAndSyncVersionMap(versions.recordEntries, entryResult.items);
    const changedAnniversaries = diffAndSyncVersionMap(
      versions.anniversaries,
      anniversaryResult.items,
    );

    if (
      changedSchedules.length +
        changedMemos.length +
        changedMoments.length +
        changedSections.length +
        changedEntries.length +
        changedAnniversaries.length >
      0
    ) {
      await runTx([...DATA_STORES], (tx) => {
        putMany(tx, STORE_SCHEDULES, changedSchedules);
        putMany(tx, STORE_MEMOS, changedMemos);
        putMany(tx, STORE_MOMENTS, changedMoments);
        putMany(tx, STORE_RECORD_SECTIONS, changedSections);
        putMany(tx, STORE_RECORD_ENTRIES, changedEntries);
        putMany(tx, STORE_ANNIVERSARIES, changedAnniversaries);
      });
    }

    state.schedules = scheduleResult.items;
    state.memos = memoResult.items;
    state.moments = momentResult.items;
    state.recordSections = sectionResult.items;
    state.recordEntries = entryResult.items;
    state.anniversaries = anniversaryResult.items;

    stats.schedules = addStats(stats.schedules, scheduleResult.stats);
    stats.memos = addStats(stats.memos, memoResult.stats);
    stats.moments = addStats(stats.moments, momentResult.stats);
    stats.recordSections = addStats(stats.recordSections, sectionResult.stats);
    stats.recordEntries = addStats(stats.recordEntries, entryResult.stats);
    stats.anniversaries = addStats(stats.anniversaries, anniversaryResult.stats);

    onProgress?.(files);
  }

  const total = [
    stats.schedules,
    stats.memos,
    stats.moments,
    stats.recordSections,
    stats.recordEntries,
    stats.anniversaries,
  ].reduce(addStats, emptyStats());

  return {
    preview: { ...stats, total },
    files,
    ...(settings !== undefined ? { settings } : {}),
    ...(extras !== undefined ? { extras } : {}),
  };
}

export { emptyStats };
export type { MergeStats };
