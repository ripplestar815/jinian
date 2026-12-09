import { useCallback, useEffect, useRef, useState } from 'react';
import {
  getAll,
  getAllBatch,
  putMany,
  putRecord,
  runTx,
  STORE_MEMOS,
  STORE_MOMENTS,
  STORE_RECORD_ENTRIES,
  STORE_RECORD_SECTIONS,
  STORE_SCHEDULES,
} from '../lib/db';
import {
  normalizeMemo,
  normalizeMoment,
  normalizeRecordEntry,
  normalizeRecordSection,
  normalizeSchedule,
} from '../lib/normalize';
import type { Memo, Moment, RecordEntry, RecordSection, Schedule } from '../types';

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
] as const;

interface AppCollectionState {
  schedules: Schedule[];
  memos: Memo[];
  moments: Moment[];
  recordSections: RecordSection[];
  recordEntries: RecordEntry[];
}

function activeOnly<T extends Tracked>(rows: readonly unknown[], normalize: (row: unknown) => T): T[] {
  const out: T[] = [];
  for (const raw of rows) {
    const item = normalize(raw);
    if (item.deletedAt === null) out.push(item);
  }
  return out;
}

function upsertActive<T extends Tracked>(list: readonly T[], value: T): T[] {
  const next = list.filter((item) => item.id !== value.id);
  if (value.deletedAt === null) next.push(value);
  return next;
}

/**
 * 统一五表状态钩子：
 * - 首次加载与恢复/回收站全量刷新通过单次 readonly 事务读取全部 5 张表，
 *   并在一次 React 状态提交中同步更新，消除 5 个并发事务与 5 次重渲染；
 * - 单条增删改同步刷新 dataRef.current 再提交 state，杜绝连续快速操作读取滞后引用的竞态。
 */
export function useAppData() {
  const [data, setData] = useState<AppCollectionState>({
    schedules: [],
    memos: [],
    moments: [],
    recordSections: [],
    recordEntries: [],
  });
  const [ready, setReady] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const mounted = useRef(true);
  const dataRef = useRef<AppCollectionState>(data);

  const commit = useCallback((updater: (prev: AppCollectionState) => AppCollectionState) => {
    const next = updater(dataRef.current);
    dataRef.current = next;
    setData(next);
  }, []);

  const reloadAll = useCallback(async (): Promise<void> => {
    try {
      const raw = await getAllBatch(ALL_STORES);
      const next: AppCollectionState = {
        schedules: activeOnly(raw[STORE_SCHEDULES], normalizeSchedule),
        memos: activeOnly(raw[STORE_MEMOS], normalizeMemo),
        moments: activeOnly(raw[STORE_MOMENTS], normalizeMoment),
        recordSections: activeOnly(raw[STORE_RECORD_SECTIONS], normalizeRecordSection),
        recordEntries: activeOnly(raw[STORE_RECORD_ENTRIES], normalizeRecordEntry),
      };
      if (mounted.current) {
        dataRef.current = next;
        setData(next);
        setLoadError(null);
      }
    } catch (e) {
      if (mounted.current) {
        setLoadError(e instanceof Error ? e.message : '读取本地数据失败');
      }
    }
  }, []);

  useEffect(() => {
    mounted.current = true;
    void reloadAll().finally(() => {
      if (mounted.current) setReady(true);
    });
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

  const saveMoment = useCallback(
    async (value: Moment) => {
      await putRecord(STORE_MOMENTS, value);
      commit((prev) => ({ ...prev, moments: upsertActive(prev.moments, value) }));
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

  return {
    schedules: data.schedules,
    memos: data.memos,
    moments: data.moments,
    recordSections: data.recordSections,
    recordEntries: data.recordEntries,
    ready,
    loadError,
    reloadAll,
    saveSchedule,
    removeSchedule,
    saveMemo,
    removeMemo,
    saveMoment,
    removeMoment,
    saveSection,
    removeSectionWithEntries,
    saveEntry,
    removeEntry,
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
