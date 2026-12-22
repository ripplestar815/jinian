import {
  deleteRecord,
  getAll,
  getAllBatch,
  getRecord,
  putRecord,
  runTx,
  STORE_ANNIVERSARIES,
  STORE_MEMOS,
  STORE_MOMENTS,
  STORE_RECORD_ENTRIES,
  STORE_RECORD_SECTIONS,
  STORE_SCHEDULES,
} from './db.ts';
import { formatMD, formatRange, formatYMD } from './date.ts';
import {
  normalizeAnniversary,
  normalizeMemo,
  normalizeMoment,
  normalizeRecordEntry,
  normalizeRecordSection,
  normalizeSchedule,
} from './normalize.ts';
import type { Anniversary, Memo, Moment, RecordEntry, RecordSection, Schedule } from '../types.ts';

/** 回收站保留天数 */
export const TRASH_TTL_DAYS = 30;

const TRASH_STORES = [
  STORE_SCHEDULES,
  STORE_MEMOS,
  STORE_MOMENTS,
  STORE_RECORD_SECTIONS,
  STORE_RECORD_ENTRIES,
  STORE_ANNIVERSARIES,
] as const;

export type TrashKind =
  | 'schedule'
  | 'memo'
  | 'moment'
  | 'record-section'
  | 'record-entry'
  | 'anniversary';

export type TrashRecord = Schedule | Memo | Moment | RecordSection | RecordEntry | Anniversary;

/** 与 getAllBatch 的返回键名保持一致，便于启动时复用同一份读取结果 */
export interface TrashRawRows {
  schedules?: readonly unknown[];
  memos?: readonly unknown[];
  moments?: readonly unknown[];
  recordSections?: readonly unknown[];
  recordEntries?: readonly unknown[];
  anniversaries?: readonly unknown[];
}

export interface NormalizedTrashRows {
  schedules: Schedule[];
  memos: Memo[];
  moments: Moment[];
  recordSections: RecordSection[];
  recordEntries: RecordEntry[];
  anniversaries: Anniversary[];
}

export function normalizeTrashRows(raw: TrashRawRows): NormalizedTrashRows {
  return {
    schedules: (raw.schedules ?? []).map(normalizeSchedule),
    memos: (raw.memos ?? []).map(normalizeMemo),
    moments: (raw.moments ?? []).map(normalizeMoment),
    recordSections: (raw.recordSections ?? []).map(normalizeRecordSection),
    recordEntries: (raw.recordEntries ?? []).map(normalizeRecordEntry),
    anniversaries: (raw.anniversaries ?? []).map(normalizeAnniversary),
  };
}

export interface ExpiredRows {
  schedules: Schedule[];
  memos: Memo[];
  moments: Moment[];
  recordSections: RecordSection[];
  recordEntries: RecordEntry[];
  anniversaries: Anniversary[];
}

export interface ExpiredInfo {
  expired: ExpiredRows;
  cutoff: number;
  count: number;
}

export function trashEntryKey(kind: TrashKind, id: string): string {
  return `${kind}:${id}`;
}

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
    case 'anniversary':
      return STORE_ANNIVERSARIES;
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
    case 'anniversary': {
      const a = record as Anniversary;
      return {
        title: a.title.trim() || '未命名纪念日',
        subtitle: `${a.mode === 'since' ? '纪念' : '倒数'} · ${formatYMD(a.date)}`,
      };
    }
  }
}

/** 从已规范化的全表行里派生回收站列表（按删除时间倒序，新的在前） */
export function buildTrashEntries(rows: NormalizedTrashRows): TrashEntry[] {
  const sections = rows.recordSections;
  const sectionById = new Map(sections.map((section) => [section.id, section]));
  const entries = rows.recordEntries;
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

  for (const row of rows.schedules) push('schedule', row);
  for (const row of rows.memos) push('memo', row);
  for (const row of rows.moments) push('moment', row);
  for (const row of sections) push('record-section', row);
  for (const row of entries) push('record-entry', row);
  for (const row of rows.anniversaries) push('anniversary', row);

  return result.sort((a, b) => b.deletedAt - a.deletedAt);
}

/**
 * 单次只读事务读取回收站（按删除时间倒序，新的在前）。
 * 消除原先 5 个并发独立事务对首屏重载与恢复流程的拖累。
 */
export async function loadTrash(): Promise<TrashEntry[]> {
  const raw = await getAllBatch(TRASH_STORES);
  return buildTrashEntries(normalizeTrashRows(raw));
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

/** 从已规范化的全表行里找出到期应清理的条目（纯函数，不改库） */
export function findExpiredRows(
  rows: NormalizedTrashRows,
  days: number = TRASH_TTL_DAYS,
  now: number = Date.now(),
): ExpiredInfo {
  const cutoff = now - days * 86_400_000;

  const expiredSchedules = rows.schedules.filter(
    (row) => row.deletedAt !== null && row.deletedAt < cutoff,
  );
  const expiredMemos = rows.memos.filter(
    (row) => row.deletedAt !== null && row.deletedAt < cutoff,
  );
  const expiredMoments = rows.moments.filter(
    (row) => row.deletedAt !== null && row.deletedAt < cutoff,
  );
  const expiredAnniversaries = rows.anniversaries.filter(
    (row) => row.deletedAt !== null && row.deletedAt < cutoff,
  );
  const expiredSections = rows.recordSections.filter(
    (row) => row.deletedAt !== null && row.deletedAt < cutoff,
  );
  const expiredSectionIds = new Set(expiredSections.map((section) => section.id));
  const expiredEntries = rows.recordEntries.filter(
    (row) =>
      (row.deletedAt !== null && row.deletedAt < cutoff) || expiredSectionIds.has(row.sectionId),
  );

  const count =
    expiredSchedules.length +
    expiredMemos.length +
    expiredMoments.length +
    expiredSections.length +
    expiredEntries.length +
    expiredAnniversaries.length;

  return {
    expired: {
      schedules: expiredSchedules,
      memos: expiredMemos,
      moments: expiredMoments,
      recordSections: expiredSections,
      recordEntries: expiredEntries,
      anniversaries: expiredAnniversaries,
    },
    cutoff,
    count,
  };
}

/**
 * 物理清理候选过期项：事务内逐条重读，确认条目仍处于过期删除状态再删除，
 * 避免读取与清理之间用户刚恢复了条目却被误删。只按 id 读取，不增加全表扫描。
 */
export async function purgeExpiredRows(
  expired: ExpiredRows,
  cutoff: number,
): Promise<Set<string>> {
  const deleted = new Set<string>();
  const total =
    expired.schedules.length +
    expired.memos.length +
    expired.moments.length +
    expired.recordSections.length +
    expired.recordEntries.length +
    expired.anniversaries.length;
  if (total === 0) return deleted;

  await runTx([...TRASH_STORES], (tx) => {
    const schedulesStore = tx.objectStore(STORE_SCHEDULES);
    const memosStore = tx.objectStore(STORE_MEMOS);
    const momentsStore = tx.objectStore(STORE_MOMENTS);
    const sectionsStore = tx.objectStore(STORE_RECORD_SECTIONS);
    const entriesStore = tx.objectStore(STORE_RECORD_ENTRIES);
    const anniversariesStore = tx.objectStore(STORE_ANNIVERSARIES);

    const plain = new Map<string, boolean>();
    const sections = new Map<string, boolean>();
    const entries = new Map<string, boolean>();

    let remaining = 0;
    let finished = false;

    const isStillExpired = (raw: unknown): boolean => {
      if (typeof raw !== 'object' || raw === null) return false;
      const value = (raw as { deletedAt?: unknown }).deletedAt;
      return typeof value === 'number' && value < cutoff;
    };

    const finishIfReady = () => {
      if (remaining !== 0 || finished) return;
      finished = true;

      const deleteRows = <T extends { id: string }>(
        rows: readonly T[],
        store: IDBObjectStore,
        kind: TrashKind,
        shouldDelete: (row: T) => boolean,
      ) => {
        for (const row of rows) {
          if (!shouldDelete(row)) continue;
          store.delete(row.id);
          deleted.add(trashEntryKey(kind, row.id));
        }
      };

      deleteRows(expired.schedules, schedulesStore, 'schedule', (row) =>
        plain.get(`${STORE_SCHEDULES}:${row.id}`) === true,
      );
      deleteRows(expired.memos, memosStore, 'memo', (row) =>
        plain.get(`${STORE_MEMOS}:${row.id}`) === true,
      );
      deleteRows(expired.moments, momentsStore, 'moment', (row) =>
        plain.get(`${STORE_MOMENTS}:${row.id}`) === true,
      );
      deleteRows(expired.recordSections, sectionsStore, 'record-section', (row) =>
        sections.get(row.id) === true,
      );
      deleteRows(expired.recordEntries, entriesStore, 'record-entry', (row) =>
        entries.get(row.id) === true || sections.get(row.sectionId) === true,
      );
      deleteRows(expired.anniversaries, anniversariesStore, 'anniversary', (row) =>
        plain.get(`${STORE_ANNIVERSARIES}:${row.id}`) === true,
      );
    };

    const queueCheck = (
      store: IDBObjectStore,
      id: string,
      target: Map<string, boolean>,
      key: string = id,
    ) => {
      remaining += 1;
      const req = store.get(id);
      req.onsuccess = () => {
        target.set(key, isStillExpired(req.result));
        remaining -= 1;
        finishIfReady();
      };
      req.onerror = () => {
        // 读失败按“不删”处理，宁可留到下次，也不误删
        target.set(key, false);
        remaining -= 1;
        finishIfReady();
      };
    };

    for (const row of expired.schedules) {
      queueCheck(schedulesStore, row.id, plain, `${STORE_SCHEDULES}:${row.id}`);
    }
    for (const row of expired.memos) {
      queueCheck(memosStore, row.id, plain, `${STORE_MEMOS}:${row.id}`);
    }
    for (const row of expired.moments) {
      queueCheck(momentsStore, row.id, plain, `${STORE_MOMENTS}:${row.id}`);
    }
    for (const row of expired.recordSections) {
      queueCheck(sectionsStore, row.id, sections);
    }
    for (const row of expired.recordEntries) {
      queueCheck(entriesStore, row.id, entries);
    }
    for (const row of expired.anniversaries) {
      queueCheck(anniversariesStore, row.id, plain, `${STORE_ANNIVERSARIES}:${row.id}`);
    }
  });

  return deleted;
}

/** 自动清理超过保留期的条目（单次批量读 + 重读确认后的跨表写事务），返回清掉的条数 */
export async function purgeExpired(days: number = TRASH_TTL_DAYS): Promise<number> {
  const raw = await getAllBatch(TRASH_STORES);
  const info = findExpiredRows(normalizeTrashRows(raw), days);
  if (info.count === 0) return 0;
  const deleted = await purgeExpiredRows(info.expired, info.cutoff);
  return deleted.size;
}

/** 剩余保留天数（0 表示今天到期） */
export function daysLeft(entry: TrashEntry, days: number = TRASH_TTL_DAYS): number {
  const deadline = entry.deletedAt + days * 86_400_000;
  return Math.max(0, Math.ceil((deadline - Date.now()) / 86_400_000));
}
