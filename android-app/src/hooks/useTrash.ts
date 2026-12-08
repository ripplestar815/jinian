import { useCallback, useEffect, useState } from 'react';
import { loadTrash } from '../lib/trash';
import type { TrashEntry } from '../lib/trash';

/** 只在面板打开时读库，避免每次渲染都扫三张表 */
export function useTrash(active: boolean) {
  const [items, setItems] = useState<TrashEntry[]>([]);
  const [loading, setLoading] = useState(false);

  const reload = useCallback(async (): Promise<TrashEntry[]> => {
    setLoading(true);
    try {
      const next = await loadTrash();
      setItems(next);
      return next;
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (active) void reload();
  }, [active, reload]);

  return { items, loading, reload };
}