// 分批备份：按年份切分、超限再切 part、空数据兜底（纯函数，不碰 IndexedDB）
import { BACKUP_VERSION, formatSize, parseBackup, splitBackup } from '../src/lib/backup.ts';
import type { Memo, Moment, RecordEntry, RecordSection, Schedule } from '../src/types.ts';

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

const schedule = (id: string, startDate: string, details = ''): Schedule => ({
  id,
  title: id,
  startDate,
  durationDays: 1,
  priority: 5,
  details,
  reminder: { enabled: false, timing: 'same-day', time: '09:00', status: 'off' },
  completionMode: 'once',
  completedAt: null,
  completedDays: [],
  createdAt: 1,
  updatedAt: 1,
  deletedAt: null,
});

const memo = (id: string, createdAt: number): Memo => ({
  id,
  title: '',
  body: id,
  completedAt: null,
  createdAt,
  updatedAt: 1,
  deletedAt: null,
});

const moment = (id: string, createdAt: number): Moment => ({
  id,
  photo: `data:image/jpeg;base64,${'A'.repeat(200)}`,
  note: id,
  createdAt,
  updatedAt: 1,
  deletedAt: null,
});

const section = (id: string): RecordSection => ({
  id,
  title: id,
  unit: 'cm',
  createdAt: 1,
  updatedAt: 1,
  deletedAt: null,
});

const entry = (id: string, sectionId: string, date: string): RecordEntry => ({
  id,
  sectionId,
  date,
  value: 1,
  text: id,
  photos: [],
  createdAt: 1,
  updatedAt: 1,
  deletedAt: null,
});

const meta = { deviceId: 'dev-1', deviceName: '测试机' };

// ---- 按年份切分 ----
{
  const chunks = splitBackup(
    {
      ...meta,
      settings: { theme: 'dark' },
      schedules: [schedule('s24', '2024-05-01'), schedule('s26', '2026-12-08')],
      memos: [memo('m24', Date.UTC(2024, 0, 1))],
      moments: [moment('p26', Date.UTC(2026, 0, 1))],
      recordSections: [section('rs1')],
      recordEntries: [entry('e24', 'rs1', '2024-03-02'), entry('e26', 'rs1', '2026-12-08')],
    },
    { today: '2026-12-08' },
  );
  check('两年 → 两份', chunks.length, 2);
  check('文件名按年份', chunks.map((chunk) => chunk.name), [
    'jinian-backup-2024.json',
    'jinian-backup-2026.json',
  ]);
  check('2024 的日程/备忘/记录', [
    chunks[0].payload.schedules.length,
    chunks[0].payload.memos.length,
    chunks[0].payload.recordEntries.length,
  ], [1, 1, 1]);
  check('2026 的日程/随感/记录', [
    chunks[1].payload.schedules.length,
    chunks[1].payload.moments.length,
    chunks[1].payload.recordEntries.length,
  ], [1, 1, 1]);
  check('每份都带全部分区', chunks.map((chunk) => chunk.payload.recordSections.length), [1, 1]);
  check('设置只放第一份', [
    chunks[0].payload.settings?.theme,
    chunks[1].payload.settings === undefined,
  ], ['dark', true]);
  check('分片元信息', chunks[1].payload.chunk, { year: '2026', index: 1, count: 1 });
  check('分片版本', chunks[0].payload.version, BACKUP_VERSION);
  check('所有记录只出现一次', [
    chunks.flatMap((chunk) => chunk.payload.schedules.map((row) => row.id)),
    chunks.flatMap((chunk) => chunk.payload.memos.map((row) => row.id)),
    chunks.flatMap((chunk) => chunk.payload.moments.map((row) => row.id)),
    chunks.flatMap((chunk) => chunk.payload.recordEntries.map((row) => row.id)),
  ], [['s24', 's26'], ['m24'], ['p26'], ['e24', 'e26']]);
}

// ---- 同年超限切 part ----
{
  const rows = Array.from({ length: 6 }, (_, index) =>
    schedule(`big${index}`, '2025-06-01', 'X'.repeat(700)),
  );
  const chunks = splitBackup(
    { ...meta, schedules: rows, memos: [], moments: [], recordSections: [], recordEntries: [] },
    { today: '2026-12-08', maxBytes: 2000 },
  );
  check('超限切成多份', chunks.length > 1, true);
  check('文件名带 part 序号', chunks[0].name, 'jinian-backup-2025-1.json');
  check('每份都小于上限（单条除外）', chunks.every((chunk) => chunk.size <= 2000), true);
  check('记录一份不少', chunks.flatMap((chunk) => chunk.payload.schedules.map((row) => row.id)).sort(), [
    'big0',
    'big1',
    'big2',
    'big3',
    'big4',
    'big5',
  ]);
  check('part 计数', chunks[0].payload.chunk, { year: '2025', index: 1, count: chunks.length });
  check('每份的分区为空也不算错', chunks.every((chunk) => chunk.payload.recordSections.length === 0), true);
}

// ---- 只有分区、没有记录：导出一份 ----
{
  const chunks = splitBackup(
    {
      ...meta,
      schedules: [],
      memos: [],
      moments: [],
      recordSections: [section('rs1')],
      recordEntries: [],
    },
    { today: '2026-12-08' },
  );
  check('空数据也有一份', chunks.length, 1);
  check('空备份用日期命名', chunks[0].name, 'jinian-backup-2026-12-08.json');
  check('空备份保留分区', chunks[0].payload.recordSections.length, 1);
  check('空备份没有年份', chunks[0].year, null);
}

// ---- 删除记录（墓碑）也按年份带走 ----
{
  const tombstone = { ...schedule('gone', '2023-01-02'), deletedAt: 99 };
  const chunks = splitBackup(
    { ...meta, schedules: [tombstone], memos: [], moments: [], recordSections: [], recordEntries: [] },
    { today: '2026-12-08' },
  );
  check('墓碑保留在分片里', chunks[0].payload.schedules[0].deletedAt, 99);
  check('墓碑按开始日归年', chunks[0].year, '2023');
}

// ---- 分片文本：导出直接用，必须是和 payload 等价的紧凑 JSON ----
{
  const tricky = '引号"反斜杠\\换行\n英文 A, 中文，emoji 🎉';
  const chunks = splitBackup(
    {
      ...meta,
      settings: { theme: 'light' },
      schedules: [schedule('s1', '2026-12-08', tricky)],
      memos: [],
      moments: [moment('p1', Date.UTC(2026, 0, 1))],
      recordSections: [section('rs1')],
      recordEntries: [entry('e1', 'rs1', '2026-12-08')],
    },
    { today: '2026-12-08' },
  );
  check('每份都是紧凑 JSON（无缩进换行）', chunks.every((chunk) => !/[\n\r]/.test(chunk.text)), true);
  check(
    '文本解析后与 payload 完全等价',
    chunks.every(
      (chunk) => JSON.stringify(JSON.parse(chunk.text)) === JSON.stringify(chunk.payload),
    ),
    true,
  );
  const back = parseBackup(chunks[0].text);
  check('转义来回无损', back.schedules[0].details, tricky);
  check('解析后仍是同一份备份', [back.schedules.length, back.recordEntries.length, back.settings?.theme], [
    1,
    1,
    'light',
  ]);
}

// ---- 体积文案 ----
{
  check('KB', formatSize(1536), '2 KB');
  check('MB', formatSize(5 * 1024 * 1024), '5.0 MB');
}

if (failed > 0) {
  throw new Error(` ${failed} 项未通过 `);
}
console.log('全部通过');