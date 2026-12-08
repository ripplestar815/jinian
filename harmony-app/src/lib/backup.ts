import {
  getAll,
  runTx,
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
  normalizeMemo,
  normalizeMoment,
  normalizeRecordEntry,
  normalizeRecordSection,
  normalizeSchedule,
} from './normalize.ts';
import type { Memo, Moment, RecordEntry, RecordSection, Schedule } from '../types.ts';

/** 备份文件里的 app 标记。改名后仍保留 quick-do，旧备份才认得出 */
export const BACKUP_APP = 'quick-do';
/** v1：只有三份数组；v2：补 deletedAt / 设置 / 设备信息；v3：加记录分区与记录条目 */
export const BACKUP_VERSION = 3;

/** 80MB 上限：超过基本是选错文件，先在解析前挡住，别把页面内存打爆 */
const MAX_TEXT_LENGTH = 80 * 1024 * 1024;

export interface BackupSettings {
  theme?: string;
  background?: { image: string | null; blur: number; veil: number } | null;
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
  settings?: BackupSettings;
  /** 分批导出时的分片信息（单文件备份没有这个字段） */
  chunk?: { year: string; index: number; count: number };
}

export type BackupData = Pick<
  BackupPayload,
  'schedules' | 'memos' | 'moments' | 'recordSections' | 'recordEntries'
>;

export interface RestorePreview {
  schedules: MergeStats;
  memos: MergeStats;
  moments: MergeStats;
  recordSections: MergeStats;
  recordEntries: MergeStats;
  total: MergeStats;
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
}): BackupPayload {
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
    settings: input.settings,
  };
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
    Array.isArray(raw.recordEntries);
  if (raw.app !== BACKUP_APP && !hasData) {
    throw new Error('这不是 记念的备份文件');
  }

  const version = typeof raw.version === 'number' ? raw.version : 1;
  if (version > BACKUP_VERSION) {
    throw new Error('备份来自更新版本的 记念，请先升级 App');
  }

  const settings = isObject(raw.settings) ? (raw.settings as BackupSettings) : undefined;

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
    settings,
  };
}

/** 读取本机全部记录（含回收站），用于合并 */
export async function collectLocal(): Promise<BackupData> {
  const [schedules, memos, moments, recordSections, recordEntries] = await Promise.all([
    getAll<unknown>(STORE_SCHEDULES),
    getAll<unknown>(STORE_MEMOS),
    getAll<unknown>(STORE_MOMENTS),
    getAll<unknown>(STORE_RECORD_SECTIONS),
    getAll<unknown>(STORE_RECORD_ENTRIES),
  ]);
  return {
    schedules: schedules.map(normalizeSchedule),
    memos: memos.map(normalizeMemo),
    moments: moments.map(normalizeMoment),
    recordSections: recordSections.map(normalizeRecordSection),
    recordEntries: recordEntries.map(normalizeRecordEntry),
  };
}

function summarize(
  local: BackupData,
  payload: BackupData,
): { merged: BackupData; preview: RestorePreview } {
  const schedules = mergeRecords(local.schedules, payload.schedules);
  const memos = mergeRecords(local.memos, payload.memos);
  const moments = mergeRecords(local.moments, payload.moments);
  const recordSections = mergeRecords(local.recordSections, payload.recordSections);
  const recordEntries = mergeRecords(local.recordEntries, payload.recordEntries);
  const total = [schedules, memos, moments, recordSections, recordEntries]
    .map((result) => result.stats)
    .reduce(addStats, emptyStats());
  return {
    merged: {
      schedules: schedules.items,
      memos: memos.items,
      moments: moments.items,
      recordSections: recordSections.items,
      recordEntries: recordEntries.items,
    },
    preview: {
      schedules: schedules.stats,
      memos: memos.stats,
      moments: moments.stats,
      recordSections: recordSections.stats,
      recordEntries: recordEntries.stats,
      total,
    },
  };
}

/** 只算不改：先给用户看会新增/更新/删除多少条 */
export async function previewRestore(payload: BackupPayload): Promise<RestorePreview> {
  const local = await collectLocal();
  return summarize(local, payload).preview;
}

/**
 * 真正写入：五张表一个事务，中途失败整体回滚。
 * 只写 updatedAt 真的变了的行——恢复一份和本机几乎一样的备份时，
 * 不会把上千条记录（含照片 base64）再原样写一遍。
 */
export async function applyRestore(payload: BackupPayload): Promise<RestorePreview> {
  const local = await collectLocal();
  const { merged, preview } = summarize(local, payload);
  const versions = versionMapsOf(local);
  const changed = changedRowsOf(versions, merged);
  const totalChanged = Object.values(changed).reduce((sum, rows) => sum + rows.length, 0);

  if (totalChanged > 0) {
    await runTx(
      [
        STORE_SCHEDULES,
        STORE_MEMOS,
        STORE_MOMENTS,
        STORE_RECORD_SECTIONS,
        STORE_RECORD_ENTRIES,
      ],
      (tx) => {
        for (const row of changed.schedules) tx.objectStore(STORE_SCHEDULES).put(row);
        for (const row of changed.memos) tx.objectStore(STORE_MEMOS).put(row);
        for (const row of changed.moments) tx.objectStore(STORE_MOMENTS).put(row);
        for (const row of changed.recordSections) tx.objectStore(STORE_RECORD_SECTIONS).put(row);
        for (const row of changed.recordEntries) tx.objectStore(STORE_RECORD_ENTRIES).put(row);
      },
    );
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
  /**
   * 已经拼好的 JSON 文本。记录片段在切分时各自序列化过一次，这里只是拼接，
   * 导出时直接用 text，不要再对 payload 做一次全量 stringify（照片 base64 很占内存）。
   */
  text: string;
  /** 估算的 JSON 字符数（base64 照片占大头） */
  size: number;
  /** 分片所属年份；没有数据时的兜底备份为 null */
  year: string | null;
}

type ChunkKind = 'schedules' | 'memos' | 'moments' | 'recordEntries';
type ChunkRecord = Schedule | Memo | Moment | RecordEntry;

interface ChunkItem {
  kind: ChunkKind;
  record: ChunkRecord;
  /** 这条记录的 JSON 片段，只序列化这一次 */
  text: string;
  size: number;
}

interface YearBucket {
  schedules: Schedule[];
  memos: Memo[];
  moments: Moment[];
  recordEntries: RecordEntry[];
}

const CHUNK_OVERHEAD = 400;

function yearOfDate(iso: string, fallbackMs: number): string {
  if (typeof iso === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso.slice(0, 4);
  return toISO(new Date(fallbackMs)).slice(0, 4);
}

function yearOfTimestamp(ms: number): string {
  return toISO(new Date(ms)).slice(0, 4);
}

/** 一条记录拆成 JSON 片段 + 估算体积，序列化只做这一次 */
function pieceOf(kind: ChunkKind, record: ChunkRecord): ChunkItem {
  const text = JSON.stringify(record);
  return { kind, record, text, size: text.length + 2 };
}

/**
 * 把分片拼成 JSON 文本。
 * 各条记录是 JSON.stringify 出来的完整片段，这里只做拼接，所以不会二次转义；
 * 字段顺序和 BackupPayload 保持一致，解析回来与 payload 等价。
 */
function chunkText(
  input: { deviceId: string; deviceName: string; settings?: BackupSettings },
  exportedAt: string,
  chunk: BackupPayload['chunk'],
  items: ChunkItem[],
  sectionsText: string[],
  includeSettings: boolean,
): string {
  const rowsOf = (kind: ChunkKind): string =>
    items
      .filter((item) => item.kind === kind)
      .map((item) => item.text)
      .join(',');
  const head =
    `{"app":${JSON.stringify(BACKUP_APP)},"version":${BACKUP_VERSION}` +
    `,"exportedAt":${JSON.stringify(exportedAt)}` +
    `,"deviceId":${JSON.stringify(input.deviceId)}` +
    `,"deviceName":${JSON.stringify(input.deviceName)}`;
  const settings =
    includeSettings && input.settings !== undefined
      ? `,"settings":${JSON.stringify(input.settings)}`
      : '';
  const meta = chunk ? `,"chunk":${JSON.stringify(chunk)}` : '';
  return (
    `${head},"schedules":[${rowsOf('schedules')}]` +
    `,"memos":[${rowsOf('memos')}]` +
    `,"moments":[${rowsOf('moments')}]` +
    `,"recordSections":[${sectionsText.join(',')}]` +
    `,"recordEntries":[${rowsOf('recordEntries')}]` +
    `${settings}${meta}}`
  );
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
  },
  options: { maxBytes?: number; today?: string } = {},
): BackupChunk[] {
  const maxBytes = Math.max(1024, Math.floor(options.maxBytes ?? CHUNK_MAX_BYTES));
  const today = options.today ?? toISO(new Date());
  const exportedAt = new Date().toISOString();
  const sectionsText = input.recordSections.map((record) => JSON.stringify(record));
  const sectionsSize = sectionsText.reduce((sum, text) => sum + text.length + 2, 0);

  const buckets = new Map<string, YearBucket>();
  const bucketOf = (year: string): YearBucket => {
    let bucket = buckets.get(year);
    if (!bucket) {
      bucket = { schedules: [], memos: [], moments: [], recordEntries: [] };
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

  const makePayload = (
    year: string | null,
    items: ChunkItem[],
    index: number,
    count: number,
    includeSettings: boolean,
  ): BackupPayload => {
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
      settings: includeSettings ? input.settings : undefined,
    };
    for (const item of items) {
      if (item.kind === 'schedules') payload.schedules.push(item.record as Schedule);
      else if (item.kind === 'memos') payload.memos.push(item.record as Memo);
      else if (item.kind === 'moments') payload.moments.push(item.record as Moment);
      else payload.recordEntries.push(item.record as RecordEntry);
    }
    if (year !== null) payload.chunk = { year, index, count };
    return payload;
  };

  const chunks: BackupChunk[] = [];
  const years = Array.from(buckets.keys()).sort((a, b) => a.localeCompare(b));

  for (const year of years) {
    const bucket = buckets.get(year) as YearBucket;
    const items: ChunkItem[] = [];
    for (const record of bucket.schedules) {
      items.push(pieceOf('schedules', record));
    }
    for (const record of bucket.memos) {
      items.push(pieceOf('memos', record));
    }
    for (const record of bucket.moments) {
      items.push(pieceOf('moments', record));
    }
    for (const record of bucket.recordEntries) {
      items.push(pieceOf('recordEntries', record));
    }

    const baseSize = sectionsSize + CHUNK_OVERHEAD;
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
      const partSize = part.reduce((sum, item) => sum + item.size, baseSize);
      const includeSettings = chunks.length === 0;
      const meta = { year, index: partIndex + 1, count: parts.length };
      chunks.push({
        name:
          parts.length === 1
            ? `jinian-backup-${year}.json`
            : `jinian-backup-${year}-${partIndex + 1}.json`,
        payload: makePayload(year, part, partIndex + 1, parts.length, includeSettings),
        text: chunkText(input, exportedAt, meta, part, sectionsText, includeSettings),
        size: partSize,
        year,
      });
    });
  }

  // 完全没有记录时也导出一份空备份，保留分区和设置
  if (chunks.length === 0) {
    chunks.push({
      name: `jinian-backup-${today}.json`,
      payload: makePayload(null, [], 0, 1, true),
      text: chunkText(input, exportedAt, undefined, [], sectionsText, true),
      size: sectionsSize + CHUNK_OVERHEAD,
      year: null,
    });
  }

  return chunks;
}

export interface RestoreSequenceSummary {
  preview: RestorePreview;
  files: number;
  settings?: BackupSettings;
}

interface Versioned {
  id: string;
  updatedAt: number;
}

/** 五张表各自的 id → updatedAt 版本表，合并时用它判断哪些行真的变了 */
export interface VersionMaps {
  schedules: Map<string, number>;
  memos: Map<string, number>;
  moments: Map<string, number>;
  recordSections: Map<string, number>;
  recordEntries: Map<string, number>;
}

export function versionMapOf<T extends Versioned>(rows: readonly T[]): Map<string, number> {
  const map = new Map<string, number>();
  for (const row of rows) map.set(row.id, row.updatedAt);
  return map;
}

export function versionMapsOf(data: BackupData): VersionMaps {
  return {
    schedules: versionMapOf(data.schedules),
    memos: versionMapOf(data.memos),
    moments: versionMapOf(data.moments),
    recordSections: versionMapOf(data.recordSections),
    recordEntries: versionMapOf(data.recordEntries),
  };
}

/** 合并结果里真正需要写回的行：本机没有这条，或者 updatedAt 变了 */
export function changedRows<T extends Versioned>(
  versions: Map<string, number>,
  merged: readonly T[],
): T[] {
  return merged.filter((row) => versions.get(row.id) !== row.updatedAt);
}

function changedRowsOf(versions: VersionMaps, merged: BackupData) {
  return {
    schedules: changedRows(versions.schedules, merged.schedules),
    memos: changedRows(versions.memos, merged.memos),
    moments: changedRows(versions.moments, merged.moments),
    recordSections: changedRows(versions.recordSections, merged.recordSections),
    recordEntries: changedRows(versions.recordEntries, merged.recordEntries),
  };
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
  };
  // 版本表整个导入过程只建一次，每导完一份只把改过的行的 updatedAt 更新进去，
  // 避免「每份分片都把全部记录扫一遍建 Map」的 O(记录数 × 分片数)
  const versions = versionMapsOf(local);
  const stats = {
    schedules: emptyStats(),
    memos: emptyStats(),
    moments: emptyStats(),
    recordSections: emptyStats(),
    recordEntries: emptyStats(),
  };
  let files = 0;
  let settings: BackupSettings | undefined;

  for await (const payload of payloads) {
    files += 1;
    if (!settings && payload.settings) settings = payload.settings;

    const scheduleResult = mergeRecords(state.schedules, payload.schedules);
    const memoResult = mergeRecords(state.memos, payload.memos);
    const momentResult = mergeRecords(state.moments, payload.moments);
    const sectionResult = mergeRecords(state.recordSections, payload.recordSections);
    const entryResult = mergeRecords(state.recordEntries, payload.recordEntries);

    const changed = changedRowsOf(versions, {
      schedules: scheduleResult.items,
      memos: memoResult.items,
      moments: momentResult.items,
      recordSections: sectionResult.items,
      recordEntries: entryResult.items,
    });

    if (Object.values(changed).some((rows) => rows.length > 0)) {
      await runTx(
        [
          STORE_SCHEDULES,
          STORE_MEMOS,
          STORE_MOMENTS,
          STORE_RECORD_SECTIONS,
          STORE_RECORD_ENTRIES,
        ],
        (tx) => {
          for (const row of changed.schedules) tx.objectStore(STORE_SCHEDULES).put(row);
          for (const row of changed.memos) tx.objectStore(STORE_MEMOS).put(row);
          for (const row of changed.moments) tx.objectStore(STORE_MOMENTS).put(row);
          for (const row of changed.recordSections) tx.objectStore(STORE_RECORD_SECTIONS).put(row);
          for (const row of changed.recordEntries) tx.objectStore(STORE_RECORD_ENTRIES).put(row);
        },
      );
      // 写成功的行就是新版本，下一份分片拿它做比较
      for (const row of changed.schedules) versions.schedules.set(row.id, row.updatedAt);
      for (const row of changed.memos) versions.memos.set(row.id, row.updatedAt);
      for (const row of changed.moments) versions.moments.set(row.id, row.updatedAt);
      for (const row of changed.recordSections) {
        versions.recordSections.set(row.id, row.updatedAt);
      }
      for (const row of changed.recordEntries) versions.recordEntries.set(row.id, row.updatedAt);
    }

    state.schedules = scheduleResult.items;
    state.memos = memoResult.items;
    state.moments = momentResult.items;
    state.recordSections = sectionResult.items;
    state.recordEntries = entryResult.items;

    stats.schedules = addStats(stats.schedules, scheduleResult.stats);
    stats.memos = addStats(stats.memos, memoResult.stats);
    stats.moments = addStats(stats.moments, momentResult.stats);
    stats.recordSections = addStats(stats.recordSections, sectionResult.stats);
    stats.recordEntries = addStats(stats.recordEntries, entryResult.stats);

    onProgress?.(files);
  }

  const total = [
    stats.schedules,
    stats.memos,
    stats.moments,
    stats.recordSections,
    stats.recordEntries,
  ].reduce(addStats, emptyStats());

  return { preview: { ...stats, total }, files, settings };
}

export { emptyStats };
export type { MergeStats };