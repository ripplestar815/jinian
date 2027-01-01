/**
 * 「编辑这一天」的纯数据草稿与一次性提交计划（不碰 DOM）：
 * - 保留当天原有每一条随感的 id 与 createdAt，不合并不同批次，贴纸/摆位尽量不受影响；
 * - 删除采用「先标记待删、可撤销，保存时才软删除进回收站」，完全空白的新建行直接忽略不创建也不报错；
 * - 新建行时间戳按抽屉从上到下（与木板一致、sortMoments 新到旧）严格递减且互不重合，保存后位置不跳、顺序不乱；
 * - 先整体验证（仅「已有随感被清空且未标删除」才整体拦下），再产出 upserts / deletes，避免写到一半被校验拦下。
 */
import { fromISO } from './date.ts';
import { localDayKey } from './day-wall.ts';
import { newId } from './id.ts';
import { momentPhotos } from './moments.ts';
import type { Moment } from '../types.ts';

export interface DraftMomentRow {
  /** 列表 React key（沿用 id，新行也在创建时一次生成固定 id） */
  key: string;
  id: string;
  isNew: boolean;
  /** 原随感快照；新建为 null */
  base: Moment | null;
  /** 该随感归属的本地时间戳（新建行经 assignDayDraftCreatedAt 分配后落在目标 day 且互不重合） */
  createdAt: number;
  photos: string[];
  note: string;
  markedDelete: boolean;
}

export interface DayEditCommitPlan {
  upserts: Moment[];
  deletes: string[];
  savedCount: number;
  deletedCount: number;
  /** 已有随感被清空（既无照片也无文字且未标删除）时返回该行下标（0 基），upserts / deletes 均为空；空白新建行忽略不报错 */
  invalidRowIndex: number | null;
}

/** 目标 day 的新建补记时间戳：若编辑的就是今天用当前时刻，过去某天用当天本地中午（保证 localDayKey 落在 day） */
export function dayDraftRowCreatedAt(day: string, now: number = Date.now()): number {
  if (localDayKey(now) === day) return now;
  return fromISO(day).getTime() + 12 * 3_600_000;
}

/**
 * 按抽屉行顺序（从上到下 = 木板上从新到旧）给新建行分配 createdAt：
 * - 保持原有行 createdAt 不动；新建行从上到下严格递减（相邻优先差 1 分钟，空间不足退 1ms），绝不重合；
 * - 全部落在目标 day 本地时间范围内；抽屉里排在底部的新行保存后仍在当天末尾，不会跳去中间或顶部，多条补记顺序也与抽屉一致。
 */
export function assignDayDraftCreatedAt(
  rows: readonly DraftMomentRow[],
  day: string,
  now: number = Date.now(),
): DraftMomentRow[] {
  const startDate = fromISO(day);
  const dayStart = startDate.getTime();
  const dayCeil = new Date(startDate.getFullYear(), startDate.getMonth(), startDate.getDate() + 1).getTime() - 1;
  const isToday = localDayKey(now) === day;
  let remainingNew = rows.reduce((n, r) => n + (r.isNew ? 1 : 0), 0);
  let prevTs = dayCeil;

  return rows.map((row, index) => {
    if (!row.isNew) {
      prevTs = row.createdAt;
      return row;
    }
    remainingNew -= 1; // 当前行之后还剩多少个新建行要占位
    const minAllowed = dayStart + remainingNew; // 给下方每个新行至少留 1ms，且不早于当天零点
    let ts: number;
    if (index === 0 && isToday) {
      ts = Math.min(prevTs - 1, Math.min(now, dayCeil));
    } else if (prevTs - 60_000 >= minAllowed) {
      ts = prevTs - 60_000;
    } else {
      ts = prevTs - 1;
    }
    ts = Math.max(dayStart, Math.min(dayCeil, ts));
    if (ts >= prevTs && prevTs - 1 >= dayStart) ts = prevTs - 1;
    prevTs = ts;
    return { ...row, createdAt: ts };
  });
}

/**
 * 保存中途部分成功后回写草稿快照：把已落库的新行标成 isNew:false 并更新 base 为该次已保存结果。
 * 这样用户重试前把它「标记删除」再保存会真正删除已落库记录，不会残留；直接重试也不会重复写已成功项。
 */
export function reconcileDraftRowsAfterPartialSave(
  rows: readonly DraftMomentRow[],
  succeededUpserts: readonly Moment[],
): DraftMomentRow[] {
  if (succeededUpserts.length === 0) return rows.slice();
  const byId = new Map(succeededUpserts.map((m) => [m.id, m]));
  return rows.map((row) => {
    const saved = byId.get(row.id);
    if (!saved) return row;
    return {
      ...row,
      isNew: false,
      base: saved,
      createdAt: saved.createdAt,
    };
  });
}

function sameStringList(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

export function createDayDraftRow(day: string, id: string = newId(), now: number = Date.now()): DraftMomentRow {
  const createdAt = dayDraftRowCreatedAt(day, now);
  return {
    key: id,
    id,
    isNew: true,
    base: null,
    createdAt,
    photos: [],
    note: '',
    markedDelete: false,
  };
}

/** 按传入顺序（与当天木板从上到下顺序一致）构建草稿行，保留原始分组 */
export function buildDayEditRows(moments: readonly Moment[]): DraftMomentRow[] {
  return moments.map((m) => ({
    key: m.id,
    id: m.id,
    isNew: false,
    base: m,
    createdAt: m.createdAt,
    photos: momentPhotos(m),
    note: m.note ?? '',
    markedDelete: false,
  }));
}

/** 该草稿行相对原随感是否有改动（文字首尾空格差异不计） */
export function isDayDraftRowDirty(row: DraftMomentRow): boolean {
  if (row.isNew || !row.base) return true;
  return (
    row.note.trim() !== (row.base.note ?? '').trim() ||
    !sameStringList(row.photos, momentPhotos(row.base))
  );
}

/** 是否有未保存改动（新建但仍完全空白的补记行不算改动，用户可随手关掉不打扰） */
export function dayDraftHasChanges(rows: readonly DraftMomentRow[]): boolean {
  for (const row of rows) {
    if (row.isNew) {
      if (!row.markedDelete && (row.photos.length > 0 || row.note.trim().length > 0)) return true;
      continue;
    }
    if (row.markedDelete || isDayDraftRowDirty(row)) return true;
  }
  return false;
}

export function buildMomentFromDraftRow(row: DraftMomentRow, now: number = Date.now()): Moment {
  const note = row.note.trim();
  const photos = row.photos.filter((p) => typeof p === 'string' && p.length > 0);
  return {
    id: row.id,
    photo: photos[0] ?? '',
    photos,
    note,
    createdAt: row.createdAt,
    deletedAt: row.base?.deletedAt ?? null,
    updatedAt: now,
  };
}

/** 一次性计划「保存这一天」要执行的写入与软删除（空白新建行自动忽略；提交前规范化新建行时间戳） */
export function planDayEditCommit(
  rows: readonly DraftMomentRow[],
  now: number = Date.now(),
): DayEditCommitPlan {
  const day = rows.length > 0 ? localDayKey(rows[0].createdAt) : localDayKey(now);
  const normalized = assignDayDraftCreatedAt(rows, day, now);
  const isBlankNew = (row: DraftMomentRow) =>
    row.isNew && row.photos.length === 0 && row.note.trim().length === 0;

  // 第一遍只做校验：仅「已有随感被清空且未标删除」整体拦下；空白新建行直接跳过（不创建）
  for (let i = 0; i < normalized.length; i += 1) {
    const row = normalized[i];
    if (row.markedDelete || isBlankNew(row)) continue;
    if (row.photos.length === 0 && row.note.trim().length === 0) {
      return { upserts: [], deletes: [], savedCount: 0, deletedCount: 0, invalidRowIndex: i };
    }
  }

  const upserts: Moment[] = [];
  const deletes: string[] = [];
  for (const row of normalized) {
    if (row.markedDelete) {
      if (!row.isNew) deletes.push(row.id);
      continue;
    }
    if (isBlankNew(row)) continue;
    if (row.isNew || isDayDraftRowDirty(row)) {
      upserts.push(buildMomentFromDraftRow(row, now));
    }
  }
  return {
    upserts,
    deletes,
    savedCount: upserts.length,
    deletedCount: deletes.length,
    invalidRowIndex: null,
  };
}
