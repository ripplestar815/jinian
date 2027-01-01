import { useCallback, useEffect, useRef, useState } from 'react';
import { isArchivedOn } from '../lib/completion';
import {
  getAll,
  getAllBatch,
  putMany,
  putRecord,
  runTx,
  STORE_ANNIVERSARIES,
  STORE_MEMOS,
  STORE_MOMENTS,
  STORE_RECORD_ENTRIES,
  STORE_RECORD_SECTIONS,
  STORE_SCHEDULES,
} from '../lib/db';
import {
  normalizeAnniversary,
  normalizeMemo,
  normalizeMoment,
  normalizeRecordEntry,
  normalizeRecordSection,
  normalizeSchedule,
} from '../lib/normalize';
import {
  buildTrashEntries,
  findExpiredRows,
  normalizeTrashRows,
  purgeExpiredRows,
  TRASH_TTL_DAYS,
  trashEntryKey,
} from '../lib/trash';
import type { TrashEntry } from '../lib/trash';
import type { Anniversary, Memo, Moment, RecordEntry, RecordSection, Schedule } from '../types';
import { momentPhotos } from '../lib/moments';
import {
  mapMomentPhotoIndices,
  momentPhotosChanged,
  remapPhotoLayoutEntries,
  remapPlacedStickerAnchors,
} from '../lib/moment-photo-remap';
import { loadPhotoLayouts, savePhotoLayouts } from '../lib/photo-layout-store';
import { loadPlacedStickers, savePlacedStickers } from '../lib/sticker-store';

interface Tracked {
  id: string;
  deletedAt: number | null;
}

const ALL_STORES = [
  STORE_SCHEDULES,
  STORE_MEMOS,
  STORE_MOMENTS,
  STORE_RECORD_SECTIONS,
  STORE_RECORD_ENTRIES,
  STORE_ANNIVERSARIES,
] as const;

interface AppCollectionState {
  schedules: Schedule[];
  memos: Memo[];
  moments: Moment[];
  recordSections: RecordSection[];
  recordEntries: RecordEntry[];
  anniversaries: Anniversary[];
}

function upsertActive<T extends Tracked>(list: readonly T[], value: T): T[] {
  const next = list.filter((item) => item.id !== value.id);
  if (value.deletedAt === null) next.push(value);
  return next;
}

export interface ReloadResult {
  ok: boolean;
  error: string | null;
}

/**
 * 统一六表状态钩子：
 * - 首次加载与恢复/回收站全量刷新通过单次 readonly 事务读取全部 6 张表，
 *   并在一次 React 状态提交中同步更新，消除 6 个并发事务与 6 次重渲染；
 * - 单条增删改同步刷新 dataRef.current 再提交 state，杜绝连续快速操作读取滞后引用的竞态。
 */
export function useAppData() {
  const [data, setData] = useState<AppCollectionState>({
    schedules: [],
    memos: [],
    moments: [],
    recordSections: [],
    recordEntries: [],
    anniversaries: [],
  });
  const [trashEntries, setTrashEntries] = useState<TrashEntry[]>([]);
  const [ready, setReady] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const mounted = useRef(true);
  const loadSequence = useRef(0);
  const dataRef = useRef<AppCollectionState>(data);

  const commit = useCallback((updater: (prev: AppCollectionState) => AppCollectionState) => {
    const next = updater(dataRef.current);
    dataRef.current = next;
    setData(next);
  }, []);

  /**
   * 单次只读事务读六张表，再从同一份快照派生活跃列表、回收站和到期清理项。
   * 只有确有过期项时才按 id 重读确认后删除；quiet 用于操作后的静默刷新，不闪加载态。
   */
  const reloadAll = useCallback(
    async (options: { quiet?: boolean } = {}): Promise<ReloadResult> => {
      const sequence = ++loadSequence.current;
      const quiet = options.quiet === true;
      if (!quiet) setReady(false);
      setLoadError(null);
      try {
        const raw = await getAllBatch(ALL_STORES);
        const now = Date.now();
        const rows = normalizeTrashRows(raw);
        const next: AppCollectionState = {
          schedules: rows.schedules.filter((item) => item.deletedAt === null),
          memos: rows.memos.filter((item) => item.deletedAt === null),
          moments: rows.moments.filter((item) => item.deletedAt === null),
          recordSections: rows.recordSections.filter((item) => item.deletedAt === null),
          recordEntries: rows.recordEntries.filter((item) => item.deletedAt === null),
          anniversaries: rows.anniversaries.filter((item) => item.deletedAt === null),
        };

        let trash = buildTrashEntries(rows);
        const expired = findExpiredRows(rows, TRASH_TTL_DAYS, now);
        if (expired.count > 0) {
          try {
            const deleted = await purgeExpiredRows(expired.expired, expired.cutoff);
            if (deleted.size > 0) {
              trash = trash.filter(
                (entry) => !deleted.has(trashEntryKey(entry.kind, entry.id)),
              );
            }
          } catch {
            /* 清理失败保留条目，下次再试；不影响本次读取 */
          }
        }

        if (mounted.current && sequence === loadSequence.current) {
          dataRef.current = next;
          setData(next);
          setTrashEntries(trash);
          setReady(true);
        }
        return { ok: true, error: null };
      } catch (e) {
        const message = (e instanceof Error && e.message) || '读取本地数据失败';
        if (mounted.current && sequence === loadSequence.current) setLoadError(message);
        return { ok: false, error: message };
      }
    },
    [],
  );

  useEffect(() => {
    mounted.current = true;
    void reloadAll();
    return () => {
      mounted.current = false;
    };
  }, [reloadAll]);

  const saveSchedule = useCallback(
    async (value: Schedule) => {
      await putRecord(STORE_SCHEDULES, value);
      commit((prev) => ({ ...prev, schedules: upsertActive(prev.schedules, value) }));
    },
    [commit],
  );

  const removeSchedule = useCallback(
    async (id: string) => {
      const current = dataRef.current.schedules.find((item) => item.id === id);
      if (!current) return;
      const now = Date.now();
      await putRecord(STORE_SCHEDULES, { ...current, deletedAt: now, updatedAt: now });
      commit((prev) => ({
        ...prev,
        schedules: prev.schedules.filter((item) => item.id !== id),
      }));
    },
    [commit],
  );

  const saveMemo = useCallback(
    async (value: Memo) => {
      await putRecord(STORE_MEMOS, value);
      commit((prev) => ({ ...prev, memos: upsertActive(prev.memos, value) }));
    },
    [commit],
  );

  const removeMemo = useCallback(
    async (id: string) => {
      const current = dataRef.current.memos.find((item) => item.id === id);
      if (!current) return;
      const now = Date.now();
      await putRecord(STORE_MEMOS, { ...current, deletedAt: now, updatedAt: now });
      commit((prev) => ({
        ...prev,
        memos: prev.memos.filter((item) => item.id !== id),
      }));
    },
    [commit],
  );

  /**
   * 只处理确认过的日程。事务内复核状态，状态已变化的记录跳过而不是中止整批，
   * 避免一条误触导致整次清空失败。
   */
  const clearCompleted = useCallback(
    async (ids: readonly string[], today: string): Promise<{ cleared: number; skipped: number }> => {
      const selected = new Set(ids);
      if (selected.size === 0) return { cleared: 0, skipped: 0 };
      const now = Date.now();
      const clearedIds: string[] = [];

      await runTx([STORE_SCHEDULES], (tx) => {
        const store = tx.objectStore(STORE_SCHEDULES);
        for (const id of selected) {
          const req = store.get(id);
          req.onsuccess = () => {
            const row = req.result;
            const completed = row != null && isArchivedOn(normalizeSchedule(row), today);
            if (!completed || row.deletedAt != null) return;
            store.put({ ...row, deletedAt: now, updatedAt: now });
            clearedIds.push(id);
          };
        }
      });

      if (clearedIds.length > 0) {
        const cleared = new Set(clearedIds);
        commit((prev) => ({
          ...prev,
          schedules: prev.schedules.filter((s) => !cleared.has(s.id)),
        }));
      }
      return { cleared: clearedIds.length, skipped: selected.size - clearedIds.length };
    },
    [commit],
  );

  const saveMoment = useCallback(
    async (value: Moment) => {
      const previous = dataRef.current.moments.find((item) => item.id === value.id);
      await putRecord(STORE_MOMENTS, value);
      commit((prev) => ({ ...prev, moments: upsertActive(prev.moments, value) }));
      if (!previous) return;
      const oldPhotos = momentPhotos(previous);
      const newPhotos = momentPhotos(value);
      if (!momentPhotosChanged(oldPhotos, newPhotos)) return;
      // 已有随感删/加/调了照片：贴纸瓦片锚点与照片摆位按新下标重映射，避免错贴到另一张或从导出消失
      try {
        const remap = mapMomentPhotoIndices(oldPhotos, newPhotos);
        const layouts = await loadPhotoLayouts();
        const layoutResult = remapPhotoLayoutEntries(layouts, value.id, remap);
        if (layoutResult.changed) await savePhotoLayouts(layoutResult.entries);
        const placed = await loadPlacedStickers();
        const stickerResult = remapPlacedStickerAnchors(placed, value.id, remap);
        if (stickerResult.changed) await savePlacedStickers(stickerResult.stickers);
      } catch {
        // 锚点重映射失败不影响随感本身保存；残留旧锚点渲染/导出时仍会按同随感瓦片回退
      }
    },
    [commit],
  );

  const removeMoment = useCallback(
    async (id: string) => {
      const current = dataRef.current.moments.find((item) => item.id === id);
      if (!current) return;
      const now = Date.now();
      await putRecord(STORE_MOMENTS, { ...current, deletedAt: now, updatedAt: now });
      commit((prev) => ({
        ...prev,
        moments: prev.moments.filter((item) => item.id !== id),
      }));
    },
    [commit],
  );

  const saveSection = useCallback(
    async (value: RecordSection) => {
      await putRecord(STORE_RECORD_SECTIONS, value);
      commit((prev) => ({
        ...prev,
        recordSections: upsertActive(prev.recordSections, value),
      }));
    },
    [commit],
  );

  /** 原子化软删除分区及其下属记录条目：单事务落盘 + 单次状态更新 */
  const removeSectionWithEntries = useCallback(
    async (id: string) => {
      const section = dataRef.current.recordSections.find((item) => item.id === id);
      if (!section) return;
      const now = Date.now();
      const deletedSection: RecordSection = { ...section, deletedAt: now, updatedAt: now };
      const deletedChildren: RecordEntry[] = dataRef.current.recordEntries
        .filter((entry) => entry.sectionId === id)
        .map((entry) => ({ ...entry, deletedAt: now, updatedAt: now }));

      await runTx([STORE_RECORD_SECTIONS, STORE_RECORD_ENTRIES], (tx) => {
        tx.objectStore(STORE_RECORD_SECTIONS).put(deletedSection);
        putMany(tx, STORE_RECORD_ENTRIES, deletedChildren);
      });

      commit((prev) => ({
        ...prev,
        recordSections: prev.recordSections.filter((item) => item.id !== id),
        recordEntries: prev.recordEntries.filter((entry) => entry.sectionId !== id),
      }));
    },
    [commit],
  );

  const saveEntry = useCallback(
    async (value: RecordEntry) => {
      await putRecord(STORE_RECORD_ENTRIES, value);
      commit((prev) => ({
        ...prev,
        recordEntries: upsertActive(prev.recordEntries, value),
      }));
    },
    [commit],
  );

  const removeEntry = useCallback(
    async (id: string) => {
      const current = dataRef.current.recordEntries.find((item) => item.id === id);
      if (!current) return;
      const now = Date.now();
      await putRecord(STORE_RECORD_ENTRIES, { ...current, deletedAt: now, updatedAt: now });
      commit((prev) => ({
        ...prev,
        recordEntries: prev.recordEntries.filter((item) => item.id !== id),
      }));
    },
    [commit],
  );

  const saveAnniversary = useCallback(
    async (value: Anniversary) => {
      await putRecord(STORE_ANNIVERSARIES, value);
      commit((prev) => ({ ...prev, anniversaries: upsertActive(prev.anniversaries, value) }));
    },
    [commit],
  );

  const removeAnniversary = useCallback(
    async (id: string) => {
      const current = dataRef.current.anniversaries.find((item) => item.id === id);
      if (!current) return;
      const now = Date.now();
      await putRecord(STORE_ANNIVERSARIES, { ...current, deletedAt: now, updatedAt: now });
      commit((prev) => ({
        ...prev,
        anniversaries: prev.anniversaries.filter((item) => item.id !== id),
      }));
    },
    [commit],
  );

  return {
    schedules: data.schedules,
    memos: data.memos,
    moments: data.moments,
    recordSections: data.recordSections,
    recordEntries: data.recordEntries,
    anniversaries: data.anniversaries,
    trashEntries,
    ready,
    loadError,
    reloadAll,
    saveSchedule,
    removeSchedule,
    saveMemo,
    removeMemo,
    clearCompleted,
    saveMoment,
    removeMoment,
    saveSection,
    removeSectionWithEntries,
    saveEntry,
    removeEntry,
    saveAnniversary,
    removeAnniversary,
  };
}

/**
 * 保留单集合独立 Hook（供外部/单测兼容调用）
 */
function useCollection<T extends Tracked>(
  storeName: string,
  normalize: (row: unknown) => T,
) {
  const [items, setItems] = useState<T[]>([]);
  const [ready, setReady] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const mounted = useRef(true);
  const itemsRef = useRef<T[]>([]);

  const apply = useCallback((next: T[]) => {
    itemsRef.current = next;
    setItems(next);
  }, []);

  const reload = useCallback(async (): Promise<T[]> => {
    try {
      const rows = await getAll<unknown>(storeName);
      const active = rows.map(normalize).filter((row) => row.deletedAt === null);
      if (mounted.current) {
        apply(active);
        setLoadError(null);
      }
      return active;
    } catch (e) {
      if (mounted.current) setLoadError(e instanceof Error ? e.message : '读取本地数据失败');
      return [];
    }
  }, [storeName, normalize, apply]);

  useEffect(() => {
    mounted.current = true;
    void reload().finally(() => {
      if (mounted.current) setReady(true);
    });
    return () => {
      mounted.current = false;
    };
  }, [reload]);

  const save = useCallback(
    async (value: T) => {
      await putRecord(storeName, value);
      const next = itemsRef.current.filter((item) => item.id !== value.id);
      if (value.deletedAt === null) next.push(value);
      apply(next);
    },
    [storeName, apply],
  );

  const remove = useCallback(
    async (id: string) => {
      const current = itemsRef.current.find((item) => item.id === id);
      if (!current) return;
      const now = Date.now();
      await putRecord(storeName, { ...current, deletedAt: now, updatedAt: now });
      apply(itemsRef.current.filter((item) => item.id !== id));
    },
    [storeName, apply],
  );

  return { items, ready, loadError, save, remove, reload };
}

export function useSchedules() {
  const { items, ready, loadError, save, remove, reload } = useCollection<Schedule>(
    STORE_SCHEDULES,
    normalizeSchedule,
  );
  return {
    schedules: items,
    ready,
    loadError,
    saveSchedule: save,
    removeSchedule: remove,
    reloadSchedules: reload,
  };
}

export function useMemos() {
  const { items, ready, loadError, save, remove, reload } = useCollection<Memo>(
    STORE_MEMOS,
    normalizeMemo,
  );
  return {
    memos: items,
    ready,
    loadError,
    saveMemo: save,
    removeMemo: remove,
    reloadMemos: reload,
  };
}

export function useMoments() {
  const { items, ready, loadError, save, remove, reload } = useCollection<Moment>(
    STORE_MOMENTS,
    normalizeMoment,
  );
  return {
    moments: items,
    ready,
    loadError,
    saveMoment: save,
    removeMoment: remove,
    reloadMoments: reload,
  };
}

export function useRecordSections() {
  const { items, ready, loadError, save, remove, reload } = useCollection<RecordSection>(
    STORE_RECORD_SECTIONS,
    normalizeRecordSection,
  );
  return {
    sections: items,
    ready,
    loadError,
    saveSection: save,
    removeSection: remove,
    reloadSections: reload,
  };
}

export function useRecordEntries() {
  const { items, ready, loadError, save, remove, reload } = useCollection<RecordEntry>(
    STORE_RECORD_ENTRIES,
    normalizeRecordEntry,
  );
  return {
    entries: items,
    ready,
    loadError,
    saveEntry: save,
    removeEntry: remove,
    reloadEntries: reload,
  };
}

export function useToday() {
  const [today, setToday] = useState(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  });

  useEffect(() => {
    const sync = () => {
      const d = new Date();
      const next = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      setToday((prev) => (prev === next ? prev : next));
    };
    const timer = window.setInterval(sync, 30_000);
    const onVisible = () => {
      if (document.visibilityState === 'visible') sync();
    };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', sync);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', sync);
    };
  }, []);

  return today;
}
