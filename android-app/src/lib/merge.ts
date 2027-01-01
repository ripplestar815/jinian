/**
 * 备份合并：纯函数，不碰 IndexedDB / DOM，单测直接跑。
 *
 * 规则：同 id 的记录按 updatedAt 大者胜（后写覆盖先写）。
 * - 本地没有、备份里是墓碑（deletedAt 非空）→ 不落地，避免凭空多出已删除条目；
 * - 本地在回收站、备份里是正常记录 → 以备份为准恢复，回收站不阻止恢复；
 * - 两边都有、备份更新 → 覆盖（墓碑也算一次"删除"）；
 * - 备份更旧 → 保留本地，计入 unchanged。
 */

export interface RecordLike {
  id: string;
  updatedAt: number;
  deletedAt: number | null;
}

export interface MergeStats {
  /** 本地没有、备份新增的条数 */
  inserted: number;
  /** 两边都有、被备份覆盖的条数 */
  updated: number;
  /** 备份里是删除状态、本地被同步删掉的条数 */
  removed: number;
  /** 备份较旧、保留本地的条数 */
  unchanged: number;
}

export const emptyStats = (): MergeStats => ({
  inserted: 0,
  updated: 0,
  removed: 0,
  unchanged: 0,
});

export function addStats(a: MergeStats, b: MergeStats): MergeStats {
  return {
    inserted: a.inserted + b.inserted,
    updated: a.updated + b.updated,
    removed: a.removed + b.removed,
    unchanged: a.unchanged + b.unchanged,
  };
}

export function isEmptyStats(stats: MergeStats): boolean {
  return (
    stats.inserted === 0 && stats.updated === 0 && stats.removed === 0 && stats.unchanged === 0
  );
}

export function mergeRecords<T extends RecordLike>(
  local: T[],
  incoming: T[],
): { items: T[]; stats: MergeStats } {
  const map = new Map<string, T>();
  for (const row of local) map.set(row.id, row);
  const stats = emptyStats();

  for (const record of incoming) {
    const current = map.get(record.id);

    if (!current) {
      if (record.deletedAt === null) {
        map.set(record.id, record);
        stats.inserted++;
      } else {
        // 本地不知道这条，且别处已删：不写墓碑，免得回收站凭空多一条
        stats.unchanged++;
      }
      continue;
    }

    // 本地已在回收站、备份里仍是正常内容：回收站不阻止备份恢复
    if (current.deletedAt !== null && record.deletedAt === null) {
      map.set(record.id, record);
      stats.updated++;
      continue;
    }

    if (record.updatedAt <= current.updatedAt) {
      stats.unchanged++;
      continue;
    }

    map.set(record.id, record);
    if (record.deletedAt !== null && current.deletedAt === null) stats.removed++;
    else stats.updated++;
  }

  return { items: Array.from(map.values()), stats };
}