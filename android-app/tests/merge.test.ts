// 备份合并（LWW）验收用例
import { mergeRecords, addStats, emptyStats } from '../src/lib/merge.ts';
import type { RecordLike } from '../src/lib/merge.ts';

let failed = 0;

function check(name: string, actual: unknown, expected: unknown) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (!ok) {
    failed++;
    console.log(`✗ ${name}\n   期望 ${JSON.stringify(expected)}\n   实际 ${JSON.stringify(actual)}`);
  } else {
    console.log(`✓ ${name}`);
  }
}

const row = (id: string, updatedAt: number, deletedAt: number | null = null): RecordLike & {
  id: string;
} => ({ id, updatedAt, deletedAt });

// ---- 新增 ----
{
  const { items, stats } = mergeRecords([], [row('a', 100)]);
  check('本地为空 → 全部新增', items.length, 1);
  check('新增计数', stats.inserted, 1);
}

// ---- 更新：备份较新 ----
{
  const { items, stats } = mergeRecords([row('a', 100)], [row('a', 200)]);
  check('备份更新 → 覆盖', items[0].updatedAt, 200);
  check('更新计数', stats.updated, 1);
}

// ---- 保留：备份较旧 ----
{
  const { items, stats } = mergeRecords([row('a', 300)], [row('a', 200)]);
  check('备份较旧 → 保留本地', items[0].updatedAt, 300);
  check('保留计数', stats.unchanged, 1);
}

// ---- 远程删除（墓碑）同步到本地 ----
{
  const { items, stats } = mergeRecords([row('a', 100)], [row('a', 200, 250)]);
  check('较新的墓碑 → 本地变删除', items[0].deletedAt, 250);
  check('删除计数', stats.removed, 1);
}

// ---- 本地在回收站：旧备份仍能恢复它，回收站不阻止恢复 ----
{
  const { items, stats } = mergeRecords([row('a', 400, 450)], [row('a', 100)]);
  check('本地墓碑不阻止备份恢复', [items[0].deletedAt, items[0].updatedAt], [null, 100]);
  check('回收站恢复计入更新', stats.updated, 1);
}

// ---- 本地墓碑与备份墓碑：仍按更新时间合并，不复活 ----
{
  const older = mergeRecords([row('a', 400, 450)], [row('a', 300, 350)]);
  check('备份墓碑更旧保留本地墓碑', [older.items[0].deletedAt, older.items[0].updatedAt], [450, 400]);
  const newer = mergeRecords([row('a', 100, 120)], [row('a', 200, 250)]);
  check('备份墓碑更新覆盖墓碑', [newer.items[0].deletedAt, newer.items[0].updatedAt], [250, 200]);
}

// ---- 本地没有的墓碑不落地 ----
{
  const { items, stats } = mergeRecords([], [row('ghost', 100, 120)]);
  check('陌生人墓碑不凭空出现', items.length, 0);
  check('不落地计入保留', stats.unchanged, 1);
}

// ---- 幂等：同一份备份应用两次结果一致 ----
{
  const local = [row('a', 100)];
  const incoming = [row('a', 200), row('b', 150)];
  const first = mergeRecords(local, incoming);
  const second = mergeRecords(first.items, incoming);
  check('重复应用结果相同', second.items.length, first.items.length);
  check('重复应用全部保留', second.stats.unchanged, 2);
}

// ---- addStats ----
{
  const a = { ...emptyStats(), inserted: 1, updated: 2 };
  const b = { ...emptyStats(), inserted: 3, removed: 4 };
  const sum = addStats(a, b);
  check('stats 相加 inserted', sum.inserted, 4);
  check('stats 相加 updated', sum.updated, 2);
  check('stats 相加 removed', sum.removed, 4);
}

if (failed > 0) {
  throw new Error(` ${failed} 项未通过 `);
}
console.log('全部通过');