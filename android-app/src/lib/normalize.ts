import { isValidISODate, toISO } from './date.ts';
import { normalizePriority } from './priority.ts';
import { MAX_MOMENT_PHOTOS } from './moments.ts';
import { defaultReminder } from '../types.ts';
import type {
  Anniversary,
  AnniversaryCover,
  AnniversaryCoverCrop,
  Memo,
  Moment,
  RecordEntry,
  RecordSection,
  ReminderConfig,
  Schedule,
} from '../types.ts';

/**
 * 读库 / 读备份时把旧数据补齐成当前结构。
 * 纯函数、不碰 DOM，方便单测直接跑。
 */

function finiteOr(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function optionalTime(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

const LEGACY_TIMING: Record<string, ReminderConfig['timing']> = {
  'start-day-9': 'same-day',
  'day-before-9': 'prev-day',
};

/** 提醒配置：旧版本的 timing 是 'start-day-9' / 'day-before-9'，这里迁移成 same-day / prev-day */
function normalizeReminder(value: unknown): ReminderConfig {
  const base = defaultReminder();
  if (typeof value !== 'object' || value === null) return base;
  const r = value as Partial<ReminderConfig> & { timing?: unknown };
  const rawTiming = typeof r.timing === 'string' ? r.timing : '';
  const timing: ReminderConfig['timing'] =
    rawTiming === 'same-day' || rawTiming === 'prev-day'
      ? rawTiming
      : (LEGACY_TIMING[rawTiming] ?? base.timing);
  const timeMatch = /^(\d{2}):(\d{2})$/.exec(typeof r.time === 'string' ? r.time : '');
  const timeOk =
    timeMatch !== null && Number(timeMatch[1]) <= 23 && Number(timeMatch[2]) <= 59;
  const time = timeOk ? (r.time as string) : base.time;
  const status =
    r.status === 'pending' || r.status === 'scheduled' || r.status === 'unsupported'
      ? r.status
      : 'off';
  // 旧数据里 enabled 为 true 但没有真正排程，启动后由 App 统一重排
  return { enabled: r.enabled === true, timing, time, status };
}

export function normalizeSchedule(row: unknown): Schedule {
  const r = (row ?? {}) as Partial<Schedule> & { priority?: unknown };
  const now = Date.now();
  return {
    ...(r as Schedule),
    id: typeof r.id === 'string' ? r.id : `s-${now}`,
    title: typeof r.title === 'string' ? r.title : '',
    startDate: typeof r.startDate === 'string' ? r.startDate : '',
    durationDays: Math.max(1, Math.trunc(finiteOr(r.durationDays, 1))),
    priority: normalizePriority(r.priority),
    details: typeof r.details === 'string' ? r.details : '',
    reminder: normalizeReminder(r.reminder),
    completionMode: r.completionMode === 'daily' ? 'daily' : 'once',
    completedDays: Array.isArray(r.completedDays)
      ? r.completedDays.filter((day): day is string => typeof day === 'string')
      : [],
    completedAt: optionalTime(r.completedAt),
    deletedAt: optionalTime(r.deletedAt),
    createdAt: finiteOr(r.createdAt, now),
    updatedAt: finiteOr(r.updatedAt, now),
  };
}

export function normalizeMemo(row: unknown): Memo {
  const r = (row ?? {}) as Partial<Memo>;
  const now = Date.now();
  return {
    ...(r as Memo),
    id: typeof r.id === 'string' ? r.id : `m-${now}`,
    title: typeof r.title === 'string' ? r.title : '',
    body: typeof r.body === 'string' ? r.body : '',
    completedAt: optionalTime(r.completedAt),
    deletedAt: optionalTime(r.deletedAt),
    createdAt: finiteOr(r.createdAt, now),
    updatedAt: finiteOr(r.updatedAt, now),
  };
}

export function normalizeMoment(row: unknown): Moment {
  const r = (row ?? {}) as Partial<Moment> & { cover?: unknown };
  const now = Date.now();
  // photos 是 V1.4 才有的字段；旧数据/旧备份只有单张 photo，这里统一补齐
  const listed = Array.isArray(r.photos)
    ? r.photos.filter((photo): photo is string => typeof photo === 'string' && photo.length > 0)
    : [];
  const legacy = typeof r.photo === 'string' && r.photo.length > 0 ? [r.photo] : [];
  const photos = (listed.length > 0 ? listed : legacy).slice(0, MAX_MOMENT_PHOTOS);
  // 封面设置已取消：旧数据里的 cover 不再保留，统一用照片本身
  const { cover: _legacyCover, ...rest } = r;
  void _legacyCover;
  return {
    ...(rest as Moment),
    id: typeof r.id === 'string' ? r.id : `p-${now}`,
    photo: photos.length > 0 ? photos[0] : '',
    photos,
    note: typeof r.note === 'string' ? r.note : '',
    deletedAt: optionalTime(r.deletedAt),
    createdAt: finiteOr(r.createdAt, now),
    updatedAt: finiteOr(r.updatedAt, now),
  };
}

function normalizeCoverCrop(value: unknown): AnniversaryCoverCrop | null {
  if (typeof value !== 'object' || value === null) return null;
  const c = value as Partial<AnniversaryCoverCrop>;
  if (typeof c.zoom !== 'number' || !Number.isFinite(c.zoom)) return null;
  const zoom = Math.min(4, Math.max(1, c.zoom));
  const x = typeof c.x === 'number' && Number.isFinite(c.x) ? c.x : 0;
  const y = typeof c.y === 'number' && Number.isFinite(c.y) ? c.y : 0;
  return {
    zoom: Math.round(zoom * 100) / 100,
    x: Math.round(x * 1000) / 1000,
    y: Math.round(y * 1000) / 1000,
  };
}

function normalizeCover(value: unknown): AnniversaryCover | null {
  if (typeof value !== 'object' || value === null) return null;
  const c = value as Partial<AnniversaryCover>;
  if (c.kind !== 'preset' && c.kind !== 'photo') return null;
  if (typeof c.value !== 'string' || c.value.length === 0) return null;
  const cover: AnniversaryCover = { kind: c.kind, value: c.value };
  if (c.kind === 'photo') {
    // 可选字段：向后兼容保留重新裁剪所需原图和裁剪参数；预置封面不携带
    if (typeof c.source === 'string' && c.source.length > 0) {
      cover.source = c.source;
      const crop = normalizeCoverCrop(c.crop);
      if (crop) cover.crop = crop;
    }
  }
  return cover;
}

export function normalizeAnniversary(row: unknown): Anniversary {
  const r = (row ?? {}) as Partial<Anniversary>;
  const now = Date.now();
  const createdAt = finiteOr(r.createdAt, now);
  return {
    ...(r as Anniversary),
    id: typeof r.id === 'string' ? r.id : `a-${now}`,
    title: typeof r.title === 'string' ? r.title : '',
    // 日期坏了就退回创建那天，别让列表漏掉这条
    date:
      typeof r.date === 'string' && isValidISODate(r.date) ? r.date : toISO(new Date(createdAt)),
    mode: r.mode === 'since' ? 'since' : 'until',
    yearly: r.yearly === true,
    note: typeof r.note === 'string' ? r.note : '',
    pinned: r.pinned === true,
    cover: normalizeCover(r.cover),
    reminder: normalizeReminder(r.reminder),
    deletedAt: optionalTime(r.deletedAt),
    createdAt,
    updatedAt: finiteOr(r.updatedAt, createdAt),
  };
}

export function normalizeRecordSection(row: unknown): RecordSection {
  const r = (row ?? {}) as Partial<RecordSection>;
  const now = Date.now();
  const title = typeof r.title === 'string' ? r.title.trim() : '';
  return {
    ...(r as RecordSection),
    id: typeof r.id === 'string' ? r.id : `rs-${now}`,
    title: title || '未命名分区',
    unit: typeof r.unit === 'string' ? r.unit.trim().slice(0, 8) : '',
    deletedAt: optionalTime(r.deletedAt),
    createdAt: finiteOr(r.createdAt, now),
    updatedAt: finiteOr(r.updatedAt, now),
  };
}

export function normalizeRecordEntry(row: unknown): RecordEntry {
  const r = (row ?? {}) as Partial<RecordEntry>;
  const now = Date.now();
  const createdAt = finiteOr(r.createdAt, now);
  const value = typeof r.value === 'number' && Number.isFinite(r.value) ? r.value : null;
  return {
    ...(r as RecordEntry),
    id: typeof r.id === 'string' ? r.id : `re-${now}`,
    sectionId: typeof r.sectionId === 'string' ? r.sectionId : '',
    // 日期坏了就退回创建那天，别让时间线漏掉这条
    date:
      typeof r.date === 'string' && isValidISODate(r.date) ? r.date : toISO(new Date(createdAt)),
    value,
    text: typeof r.text === 'string' ? r.text : '',
    photos: Array.isArray(r.photos)
      ? r.photos.filter((photo): photo is string => typeof photo === 'string' && photo.length > 0)
      : [],
    deletedAt: optionalTime(r.deletedAt),
    createdAt,
    updatedAt: finiteOr(r.updatedAt, createdAt),
  };
}