import {
  deleteRecord,
  getAll,
  getAllBatch,
  getRecord,
  putRecord,
  runTx,
  STORE_MEMOS,
  STORE_MOMENTS,
  STORE_RECORD_ENTRIES,
  STORE_RECORD_SECTIONS,
  STORE_SCHEDULES,
} from './db.ts';
import { formatMD, formatRange } from './date.ts';
import {
  normalizeMemo,
  normalizeMoment,
  normalizeRecordEntry,
  normalizeRecordSection,
  normalizeSchedule,
} from './normalize.ts';
import type { Memo, Moment, RecordEntry, RecordSection, Schedule } from '../types.ts';

/** 回收站保留天数 */
export const TRASH_TTL_DAYS = 30;

const TRASH_STORES = [
  STORE_SCHEDULES,
  STORE_MEMOS,
  STORE_MOMENTS,
  STORE_RECORD_SECTIONS,
  STORE_RECORD_ENTRIES,
] as const;

export type TrashKind = 'schedule' | 'memo' | 'moment' | 'record-section' | 'record-entry';

export type TrashRecord = Schedule | Memo | Moment | RecordSection | RecordEntry;

export interface TrashEntry {
  kind: TrashKind;
  id: string;
  title: string;
  subtitle: string;
  deletedAt: number;
  record: TrashRecord;
}

function storeOf(kind: TrashKind): string {
  switch (kind) {
    case 'schedule':
      return STORE_SCHEDULES;
    case 'memo':
      return STORE_MEMOS;
    case 'moment':
      return STORE_MOMENTS;
    case 'record-section':
      return STORE_RECORD_SECTIONS;
    case 'record-entry':
      return STORE_RECORD_ENTRIES;
  }
}

function firstLine(text: string): string {
  return (
    text
      .split('\n')
      .map((line) => line.trim())
      .find((line) => line.length > 0) ?? ''
  );
}

function describe(
  record: TrashRecord,
  kind: TrashKind,
  context: { sectionTitle: string; sectionUnit: string; entryCount: number },
): { title: string; subtitle: string } {
  switch (kind) {
    case 'schedule': {
      const s = record as Schedule;
      return {
        title: s.title || '未命名日程',
        subtitle: formatRange(s.startDate, s.durationDays),
      };
    }
    case 'memo': {
      const m = record as Memo;
      return {
        title: m.title.trim() || firstLine(m.body) || '未命名备忘',
        subtitle: '备忘',
      };
    }
    case 'moment': {
      const p = record as Moment;
      return {
        title: p.note.trim() || '一张照片',
        subtitle: '随感',
      };
    }
    case 'record-section': {
      const s = record as RecordSection;
      return {
        title: s.title,
        subtitle: `记录分区 · ${context.entryCount} 条`,
      };
    }
    case 'record-entry': {
      const e = record as RecordEntry;
      const valueText =
        e.value !== null
          ? `${e.value}${context.sectionUnit ? ` ${context.sectionUnit}` : ''}`
          : '';
      return {
        title: firstLine(e.text) || valueText || '一条记录',
        subtitle: `${context.sectionTitle || '记录'} · ${formatMD(e.date)}`,
      };
    }
  }
}

/**
 * 单次只读事务读取回收站（按删除时间倒序，新的在前）。
 * 消除原先 5 个并发独立事务对首屏重载与恢复流程的拖累。
 */
export async function loadTrash(): Promise<TrashEntry[]> {
  const raw = await getAllBatch(TRASH_STORES);

  const sections = raw[STORE_RECORD_SECTIONS].map(normalizeRecordSection);
  const sectionById = new Map(sections.map((section) => [section.id, section]));
  const entries = raw[STORE_RECORD_ENTRIES].map(normalizeRecordEntry);
  const entryCount = new Map<string, number>();
  for (const entry of entries) {
    entryCount.set(entry.sectionId, (entryCount.get(entry.sectionId) ?? 0) + 1);
  }

  const result: TrashEntry[] = [];

  const push = (kind: TrashKind, record: { id: string; deletedAt: number | null }) => {
    if (record.deletedAt === null) return;
    const section =
      kind === 'record-entry'
        ? sectionById.get((record as RecordEntry).sectionId)
        : undefined;
    const { title, subtitle } = describe(record as TrashRecord, kind, {
      sectionTitle: section?.title ?? '',
      sectionUnit: section?.unit ?? '',
      entryCount: entryCount.get(record.id) ?? 0,
    });
    result.push({
      kind,
      id: record.id,
      title,
      subtitle,
      deletedAt: record.deletedAt,
      record: record as TrashRecord,
    });
  };

  for (const row of raw[STORE_SCHEDULES].map(normalizeSchedule)) push('schedule', row);
  for (const row of raw[STORE_MEMOS].map(normalizeMemo)) push('memo', row);
  for (const row of raw[STORE_MOMENTS].map(normalizeMoment)) push('moment', row);
  for (const row of sections) push('record-section', row);
  for (const row of entries) push('record-entry', row);

  return result.sort((a, b) => b.deletedAt - a.deletedAt);
}

/**
 * 恢复：清掉 deletedAt，并按普通编辑刷新 updatedAt。
 * - 恢复分区会连同它下面被删的记录一起恢复；
 * - 恢复记录时，如果分区也被删了，顺手把分区恢复，避免出现看不见的孤儿条目。
 */
export async function restoreEntry(entry: TrashEntry): Promise<void> {
  const now = Date.now();

  if (entry.kind === 'record-section') {
    const section = entry.record as RecordSection;
    const children = (await getAll<unknown>(STORE_RECORD_ENTRIES))
      .map(normalizeRecordEntry)
      .filter((child) => child.sectionId === section.id && child.deletedAt !== null);
    await runTx([STORE_RECORD_SECTIONS, STORE_RECORD_ENTRIES], (tx) => {
      tx.objectStore(STORE_RECORD_SECTIONS).put({ ...section, deletedAt: null, updatedAt: now });
      for (const child of children) {
        tx.objectStore(STORE_RECORD_ENTRIES).put({ ...child, deletedAt: null, updatedAt: now });
      }
    });
    return;
  }

  if (entry.kind === 'record-entry') {
    const target = entry.record as RecordEntry;
    const sectionRow = await getRecord<unknown>(STORE_RECORD_SECTIONS, target.sectionId);
    const section = sectionRow ? normalizeRecordSection(sectionRow) : null;
    await runTx([STORE_RECORD_SECTIONS, STORE_RECORD_ENTRIES], (tx) => {
      if (section && section.deletedAt !== null) {
        tx.objectStore(STORE_RECORD_SECTIONS).put({
          ...section,
          deletedAt: null,
          updatedAt: now,
        });
      }
      tx.objectStore(STORE_RECORD_ENTRIES).put({ ...target, deletedAt: null, updatedAt: now });
    });
    return;
  }

  await putRecord(storeOf(entry.kind), { ...entry.record, deletedAt: null, updatedAt: now });
}

/**
 * 删除记录分区：分区和它下面的记录**在同一个事务里**一起进回收站。
 */
export async function trashSectionWithEntries(
  section: RecordSection,
  children: readonly RecordEntry[],
): Promise<number> {
  const now = Date.now();
  await runTx([STORE_RECORD_SECTIONS, STORE_RECORD_ENTRIES], (tx) => {
    tx.objectStore(STORE_RECORD_SECTIONS).put({ ...section, deletedAt: now, updatedAt: now });
    const entries = tx.objectStore(STORE_RECORD_ENTRIES);
    for (const child of children) {
      entries.put({ ...child, deletedAt: now, updatedAt: now });
    }
  });
  return children.length;
}

/** 彻底删除（不进回收站）；删分区时连它下面的记录一起清掉，避免留下孤儿 */
export async function purgeEntry(entry: TrashEntry): Promise<void> {
  if (entry.kind === 'record-section') {
    const children = (await getAll<unknown>(STORE_RECORD_ENTRIES))
      .map(normalizeRecordEntry)
      .filter((child) => child.sectionId === entry.id);
    await runTx([STORE_RECORD_SECTIONS, STORE_RECORD_ENTRIES], (tx) => {
      tx.objectStore(STORE_RECORD_SECTIONS).delete(entry.id);
      for (const child of children) tx.objectStore(STORE_RECORD_ENTRIES).delete(child.id);
    });
    return;
  }
  await deleteRecord(storeOf(entry.kind), entry.id);
}

/** 清空回收站，返回清掉的条数 */
export async function emptyTrash(): Promise<number> {
  const entries = await loadTrash();
  if (entries.length === 0) return 0;
  await runTx([...TRASH_STORES], (tx) => {
    for (const entry of entries) tx.objectStore(storeOf(entry.kind)).delete(entry.id);
  });
  return entries.length;
}

/** 自动清理超过保留期的条目（单次批量读 + 单次跨表写事务完成物理清理），返回清掉的条数 */
export async function purgeExpired(days: number = TRASH_TTL_DAYS): Promise<number> {
  const cutoff = Date.now() - days * 86_400_000;
  const raw = await getAllBatch(TRASH_STORES);

  const expiredSchedules = raw[STORE_SCHEDULES]
    .map(normalizeSchedule)
    .filter((row) => row.deletedAt !== null && row.deletedAt < cutoff);
  const expiredMemos = raw[STORE_MEMOS]
    .map(normalizeMemo)
    .filter((row) => row.deletedAt !== null && row.deletedAt < cutoff);
  const expiredMoments = raw[STORE_MOMENTS]
    .map(normalizeMoment)
    .filter((row) => row.deletedAt !== null && row.deletedAt < cutoff);
  const expiredSections = raw[STORE_RECORD_SECTIONS]
    .map(normalizeRecordSection)
    .filter((row) => row.deletedAt !== null && row.deletedAt < cutoff);
  const expiredSectionIds = new Set(expiredSections.map((s) => s.id));
  const expiredEntries = raw[STORE_RECORD_ENTRIES]
    .map(normalizeRecordEntry)
    .filter(
      (row) =>
        (row.deletedAt !== null && row.deletedAt < cutoff) || expiredSectionIds.has(row.sectionId),
    );

  const count =
    expiredSchedules.length +
    expiredMemos.length +
    expiredMoments.length +
    expiredSections.length +
    expiredEntries.length;

  if (count === 0) return 0;

  await runTx([...TRASH_STORES], (tx) => {
    for (const row of expiredSchedules) tx.objectStore(STORE_SCHEDULES).delete(row.id);
    for (const row of expiredMemos) tx.objectStore(STORE_MEMOS).delete(row.id);
    for (const row of expiredMoments) tx.objectStore(STORE_MOMENTS).delete(row.id);
    for (const row of expiredSections) tx.objectStore(STORE_RECORD_SECTIONS).delete(row.id);
    for (const row of expiredEntries) tx.objectStore(STORE_RECORD_ENTRIES).delete(row.id);
  });

  return count;
}

/** 剩余保留天数（0 表示今天到期） */
export function daysLeft(entry: TrashEntry, days: number = TRASH_TTL_DAYS): number {
  const deadline = entry.deletedAt + days * 86_400_000;
  return Math.max(0, Math.ceil((deadline - Date.now()) / 86_400_000));
}
