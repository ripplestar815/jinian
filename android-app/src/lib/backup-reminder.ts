import { addDays, diffDays, formatMD, toISO } from './date.ts';

/**
 * 备份提醒的本机时间记录（只存 localStorage，不随备份导出）。
 *
 * 规则：从「上次完整导出备份」或「本机开始有数据」起算，满 30 天的当天
 * 在设置页轻轻提醒一句；开启通知时，再把一条一次性系统提醒并入代理提醒计划。
 * 如果当天已经过了默认提醒时间，系统提醒不再补发，设置页提示仍然保留。
 */

export const BACKUP_REMIND_AFTER_DAYS = 30;
export const BACKUP_LAST_EXPORT_KEY = 'jinian.backup.lastExportAt';
export const BACKUP_TRACKING_SINCE_KEY = 'jinian.backup.trackingSince';

export interface BackupReminderStatus {
  lastExportAt: number | null;
  trackingSince: number;
  /** 计算 30 天间隔的起点：优先上次完整导出时间，从未导出则从开始有数据算 */
  baselineAt: number;
  /** 距起点经过的自然日天数 */
  daysSince: number;
  /** 第 30 天对应的日期（YYYY-MM-DD） */
  dueDate: string;
  overdue: boolean;
  neverExported: boolean;
}

function validTimestamp(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null;
}

export function backupReminderStatusOf(
  lastExportAt: number | null,
  trackingSince: number,
  today: string,
): BackupReminderStatus {
  const baselineAt = lastExportAt ?? trackingSince;
  const baselineDate = toISO(new Date(baselineAt));
  const daysSince = Math.max(0, diffDays(baselineDate, today));
  const dueDate = addDays(baselineDate, BACKUP_REMIND_AFTER_DAYS);
  return {
    lastExportAt,
    trackingSince,
    baselineAt,
    daysSince,
    dueDate,
    overdue: daysSince >= BACKUP_REMIND_AFTER_DAYS,
    neverExported: lastExportAt === null,
  };
}

function storage(): Storage | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function readTimestamp(key: string): number | null {
  const store = storage();
  if (!store) return null;
  try {
    const raw = store.getItem(key);
    if (!raw) return null;
    return validTimestamp(Number(raw));
  } catch {
    return null;
  }
}

function writeTimestamp(key: string, value: number): void {
  const store = storage();
  if (!store) return;
  try {
    store.setItem(key, String(value));
  } catch {
    /* 隐私模式写不进去时按内存里的时间继续，不影响本次使用 */
  }
}

export function readLastBackupExportAt(): number | null {
  return readTimestamp(BACKUP_LAST_EXPORT_KEY);
}

export function readBackupTrackingSince(): number | null {
  return readTimestamp(BACKUP_TRACKING_SINCE_KEY);
}

/** 首次开始有数据时落一个起点；已经记过返回 false，不覆盖原来的时间 */
export function ensureBackupTrackingSince(now = Date.now()): boolean {
  if (readBackupTrackingSince() !== null) return false;
  writeTimestamp(BACKUP_TRACKING_SINCE_KEY, now);
  return true;
}

/** 导出全部文件都成功后调用，重置下一次 30 天提醒的起点 */
export function markBackupExportComplete(at = Date.now()): void {
  writeTimestamp(BACKUP_LAST_EXPORT_KEY, at);
  if (readBackupTrackingSince() === null) writeTimestamp(BACKUP_TRACKING_SINCE_KEY, at);
}

export function readBackupReminderStatus(today = toISO(new Date())): BackupReminderStatus {
  const lastExportAt = readLastBackupExportAt();
  const trackingSince = readBackupTrackingSince() ?? Date.now();
  return backupReminderStatusOf(lastExportAt, trackingSince, today);
}

export function describeLastBackupExport(status: BackupReminderStatus, today: string): string {
  if (status.lastExportAt === null) return '尚未导出';
  const date = toISO(new Date(status.lastExportAt));
  if (date === today) return '今天';
  const label = formatMD(date);
  return status.daysSince > 0 ? `${label}（${status.daysSince} 天前）` : label;
}
