// 分批备份：按年份切分、超限再切 part、空数据兜底（纯函数，不碰 IndexedDB）
import {
  BACKUP_VERSION,
  analyzeChunkSelection,
  buildBackup,
  formatSize,
  parseBackup,
  splitBackup,
  summarizeBackupText,
} from '../src/lib/backup.ts';
import type { BackupFileSummary } from '../src/lib/backup.ts';
import type { Anniversary, Memo, Moment, RecordEntry, RecordSection, Schedule } from '../src/types.ts';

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

const anniversary = (id: string, date: string): Anniversary => ({
  id,
  title: id,
  date,
  mode: 'until',
  yearly: false,
  note: '',
  pinned: false,
  cover: null,
  reminder: { enabled: false, timing: 'same-day', time: '09:00', status: 'off' },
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
      anniversaries: [],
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

// ---- 纪念日按日期归年 ----
{
  const chunks = splitBackup(
    {
      ...meta,
      schedules: [],
      memos: [],
      moments: [],
      recordSections: [],
      recordEntries: [],
      anniversaries: [anniversary('a24', '2024-05-20'), anniversary('a27', '2027-01-01')],
    },
    { today: '2026-12-08' },
  );
  check(
    '纪念日按日期分到不同年份',
    chunks.map((chunk) => [chunk.year, chunk.payload.anniversaries.map((row) => row.id)]),
    [
      ['2024', ['a24']],
      ['2027', ['a27']],
    ],
  );
}

// ---- 同年超限切 part ----
{
  const rows = Array.from({ length: 6 }, (_, index) =>
    schedule(`big${index}`, '2025-06-01', 'X'.repeat(700)),
  );
  const chunks = splitBackup(
    {
      ...meta,
      schedules: rows,
      memos: [],
      moments: [],
      recordSections: [],
      recordEntries: [],
      anniversaries: [],
    },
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
      anniversaries: [],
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
    {
      ...meta,
      schedules: [tombstone],
      memos: [],
      moments: [],
      recordSections: [],
      recordEntries: [],
      anniversaries: [],
    },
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
      anniversaries: [],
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

// ---- 背景图与进度随第一份导出，后续分片不重复 ----
{
  const tall = 'data:image/png;base64,AAAA';
  const wide = 'data:image/jpeg;base64,BBBB';
  const settings = {
    theme: 'dark',
    background: { image: tall, wide, blur: 10, veil: 30 },
  };
  const extras = {
    focusHistory: { '2026-12-30': { sessions: 2, minutes: 50 } },
    whackBest: 9,
  };
  const input = {
    ...meta,
    settings,
    extras,
    memos: [],
    recordEntries: [],
    recordSections: [],
    anniversaries: [],
    schedules: [schedule('a', '2025-01-01'), schedule('b', '2026-01-01')],
    moments: [moment('photo', Date.UTC(2026, 1, 1))],
  };
  const legacy = parseBackup(JSON.stringify({ ...input, version: 4, extras: undefined }));
  check('v4 旧备份没有 extras', legacy.extras, undefined);
  const backup = buildBackup(legacy);
  check('旧备份重新导出保留主题与背景', backup.settings, settings);
  check('随感照片保留', backup.moments[0].photo, input.moments[0].photo);

  const chunks = splitBackup(input);
  check('第一份带设置与进度', [
    chunks[0].payload.settings?.theme,
    chunks[0].payload.extras?.whackBest,
  ], ['dark', 9]);
  check(
    '后续分片不重复设置与进度',
    chunks.slice(1).every(
      (chunk) => chunk.payload.settings === undefined && chunk.payload.extras === undefined,
    ),
    true,
  );
  const back = parseBackup(chunks[0].text);
  check('背景图往返无损', back.settings?.background, settings.background);
  check('专注进度往返', back.extras?.focusHistory, extras.focusHistory);
}

// ---- 分片完整性预检 ----
{
  const info = (
    name: string,
    chunk: { year: string; index: number; count: number } | null,
    overrides: Partial<BackupFileSummary> = {},
  ): BackupFileSummary => ({
    name,
    deviceId: 'dev-1',
    deviceName: '测试机',
    exportedAt: '2026-12-14T08:00:00.000Z',
    chunk,
    error: null,
    ...overrides,
  });

  const single = analyzeChunkSelection([info('a.json', { year: '2026', index: 1, count: 3 })]);
  check('单选 1/3 判为不完整', single.complete, false);
  check('单选 1/3 提示缺 2、3', single.issues.some((x) => x.includes('缺少第 2、3 份')), true);

  const missingMiddle = analyzeChunkSelection([
    info('a.json', { year: '2026', index: 1, count: 3 }),
    info('c.json', { year: '2026', index: 3, count: 3 }),
  ]);
  check('选 1/3 与 3/3 仍提示缺第 2 份', missingMiddle.complete, false);
  check('缺片文案', missingMiddle.issues.some((x) => x.includes('缺少第 2 份')), true);

  const outOfOrder = analyzeChunkSelection([
    info('c.json', { year: '2026', index: 3, count: 3 }),
    info('a.json', { year: '2026', index: 1, count: 3 }),
    info('b.json', { year: '2026', index: 2, count: 3 }),
  ]);
  check('乱序选全判为完整', [outOfOrder.complete, outOfOrder.issues.length], [true, 0]);

  const duplicated = analyzeChunkSelection([
    info('a.json', { year: '2026', index: 1, count: 3 }),
    info('a-copy.json', { year: '2026', index: 1, count: 3 }),
    info('b.json', { year: '2026', index: 2, count: 3 }),
    info('c.json', { year: '2026', index: 3, count: 3 }),
  ]);
  check('重复选片判为不完整', duplicated.complete, false);
  check('重复片文案', duplicated.issues.some((x) => x.includes('第 1 份重复选择了 2 次')), true);

  const mixed = analyzeChunkSelection([
    info('a.json', { year: '2026', index: 1, count: 1 }),
    info('b.json', { year: '2026', index: 1, count: 1 }, { exportedAt: '2026-12-13T08:00:00.000Z' }),
  ]);
  check('跨批次混选判为不完整', mixed.complete, false);
  check('混选文案', mixed.issues.some((x) => x.includes('2 个不同批次')), true);

  const crossYear = analyzeChunkSelection([
    info('y24.json', { year: '2024', index: 1, count: 1 }),
    info('y26.json', { year: '2026', index: 1, count: 1 }),
  ]);
  check('同一次导出的不同年份可一起恢复', [crossYear.complete, crossYear.issues.length], [true, 0]);

  const legacyOne = analyzeChunkSelection([info('old.json', null)]);
  check('旧备份无法判断完整性', legacyOne.complete, null);
  check('旧备份不显示缺片', legacyOne.issues.some((x) => x.includes('旧版备份不含分片信息')), true);
  check('旧备份不误报缺片/重复', /缺少|重复选择了|不同批次/.test(legacyOne.issues.join(' ')), false);

  const legacyTwo = analyzeChunkSelection([info('old-1.json', null), info('old-2.json', null)]);
  check('同年份旧备份不误判成一批', [legacyTwo.complete, /缺少|重复选择了/.test(legacyTwo.issues.join(' '))], [
    null,
    false,
  ]);

  const broken = analyzeChunkSelection([
    info('a.json', { year: '2026', index: 1, count: 2 }),
    info('b.json', null, { error: '这个文件不是有效的备份文件' }),
  ]);
  check('损坏文件判为不完整', broken.complete, false);
  check('损坏文件带文件名与原因', broken.issues.some((x) => x.includes('b.json 无法读取：这个文件不是有效的备份文件')), true);

  const inconsistent = analyzeChunkSelection([
    info('a.json', { year: '2026', index: 1, count: 2 }),
    info('b.json', { year: '2026', index: 2, count: 3 }),
  ]);
  check('同批次总数不一致给出提示', inconsistent.issues.some((x) => x.includes('分片总数不一致')), true);

  // 预检摘要只保留元信息，不保留照片正文
  const parsed = summarizeBackupText(
    'jinian-backup-2026.json',
    chunksJson({ year: '2026', index: 1, count: 2 }),
  );
  check('预检摘要保留分片', parsed.chunk, { year: '2026', index: 1, count: 2 });
  check('预检摘要标记旧备份', summarizeBackupText('old.json', JSON.stringify({ app: 'quick-do', version: 3, schedules: [] })).chunk, null);
  check('预检摘要记录错误', summarizeBackupText('bad.json', 'broken').error, '这个文件不是有效的备份文件');
}

function chunksJson(chunk: { year: string; index: number; count: number }): string {
  return JSON.stringify({
    app: 'quick-do',
    version: 3,
    exportedAt: '2026-12-14T08:00:00.000Z',
    deviceId: 'dev-1',
    deviceName: '测试机',
    schedules: [],
    memos: [],
    moments: [],
    recordSections: [],
    recordEntries: [],
    chunk,
  });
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
