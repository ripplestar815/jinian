import { useCallback, useEffect, useRef, useState } from 'react';
import {
  getAll,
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

/**
 * 三个集合共用的读写钩子。
 * - 只把 deletedAt === null 的记录放进 items（视图用）；
 * - 删除是软删（写 deletedAt），回收站读原始记录；
 * - reload() 用于导入备份 / 回收站操作后整体刷新。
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

  /** 软删除：写 deletedAt，进回收站 */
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

  /**
   * 只改界面：把这几条从 items 里摘掉（写库由调用方自己在一个事务里做）。
   * 用于「分区 + 记录一起进回收站」这种需要跨表原子写的场景。
   */
  const dropMany = useCallback(
    (ids: readonly string[]) => {
      const wanted = new Set(ids);
      apply(itemsRef.current.filter((item) => !wanted.has(item.id)));
    },
    [apply],
  );

  /**
   * 批量软删除：一次事务里把这一批都写上 deletedAt，界面上一起消失。
   * 返回真正改动的条数（不认识的 id 忽略）。
   */
  const removeMany = useCallback(
    async (ids: readonly string[]) => {
      const wanted = new Set(ids);
      const targets = itemsRef.current.filter((item) => wanted.has(item.id));
      if (targets.length === 0) return 0;
      const now = Date.now();
      await runTx([storeName], (tx) => {
        const store = tx.objectStore(storeName);
        for (const item of targets) {
          store.put({ ...item, deletedAt: now, updatedAt: now });
        }
      });
      dropMany(targets.map((item) => item.id));
      return targets.length;
    },
    [storeName, dropMany],
  );

  return { items, ready, loadError, save, remove, removeMany, dropMany, reload };
}

export function useSchedules() {
  const { items, ready, loadError, save, remove, removeMany, reload } = useCollection<Schedule>(
    STORE_SCHEDULES,
    normalizeSchedule,
  );
  return {
    schedules: items,
    ready,
    loadError,
    saveSchedule: save,
    removeSchedule: remove,
    removeSchedules: removeMany,
    reloadSchedules: reload,
  };
}

export function useMemos() {
  const { items, ready, loadError, save, remove, removeMany, reload } = useCollection<Memo>(
    STORE_MEMOS,
    normalizeMemo,
  );
  return {
    memos: items,
    ready,
    loadError,
    saveMemo: save,
    removeMemo: remove,
    removeMemos: removeMany,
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
  const { items, ready, loadError, save, remove, dropMany, reload } = useCollection<RecordSection>(
    STORE_RECORD_SECTIONS,
    normalizeRecordSection,
  );
  return {
    sections: items,
    ready,
    loadError,
    saveSection: save,
    removeSection: remove,
    dropSections: dropMany,
    reloadSections: reload,
  };
}

export function useRecordEntries() {
  const { items, ready, loadError, save, remove, dropMany, reload } = useCollection<RecordEntry>(
    STORE_RECORD_ENTRIES,
    normalizeRecordEntry,
  );
  return {
    entries: items,
    ready,
    loadError,
    saveEntry: save,
    removeEntry: remove,
    dropEntries: dropMany,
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