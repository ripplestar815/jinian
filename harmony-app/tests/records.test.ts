// 记录分区 / 记录条目：归一化、时间线分组、备份往返（纯函数，不碰 IndexedDB）
import { BACKUP_VERSION, buildBackup, parseBackup } from '../src/lib/backup.ts';
import { toISO } from '../src/lib/date.ts';
import { normalizeRecordEntry, normalizeRecordSection } from '../src/lib/normalize.ts';
import {
  formatDelta,
  formatValue,
  groupByMonth,
  latestEntry,
  sortEntries,
  valueDelta,
} from '../src/lib/records.ts';
import type { RecordEntry, RecordSection } from '../src/types.ts';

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

const section = (overrides: Partial<RecordSection> = {}): RecordSection => ({
  id: 'rs1',
  title: '头发长度',
  unit: 'cm',
  createdAt: 1,
  updatedAt: 1,
  deletedAt: null,
  ...overrides,
});

const entry = (overrides: Partial<RecordEntry> = {}): RecordEntry => ({
  id: 're1',
  sectionId: 'rs1',
  date: '2026-12-01',
  value: 42.5,
  text: '',
  photos: [],
  createdAt: 1,
  updatedAt: 1,
  deletedAt: null,
  ...overrides,
});

// ---- 归一化：旧数据 / 缺字段 / 坏字段 ----
{
  const bare = normalizeRecordSection({});
  check('分区缺名称', bare.title, '未命名分区');
  check('分区缺单位', bare.unit, '');
  check('分区缺 deletedAt', bare.deletedAt, null);

  const bad = normalizeRecordEntry({
    id: 'x',
    sectionId: 'rs1',
    date: '2026-13-40',
    value: 'abc',
    photos: ['data:a', 3, '', 'data:b'],
    createdAt: 100,
  });
  check('坏日期退回创建日', bad.date, toISO(new Date(100)));
  check('数值不是数字就置空', bad.value, null);
  check('照片只留非空字符串', bad.photos, ['data:a', 'data:b']);
  check('缺 updatedAt 用 createdAt', bad.updatedAt, 100);
}

// ---- 时间线排序与分组 ----
{
  const list = [
    entry({ id: 'a', date: '2026-10-03', createdAt: 10 }),
    entry({ id: 'b', date: '2026-12-05', createdAt: 50 }),
    entry({ id: 'c', date: '2026-12-05', createdAt: 60 }),
    entry({ id: 'd', date: '2026-11-20', createdAt: 40 }),
  ];
  check('排序：日期倒序 + 同日后来者在前', sortEntries(list).map((item) => item.id), [
    'c',
    'b',
    'd',
    'a',
  ]);
  const groups = groupByMonth(list);
  check('分组月份', groups.map((group) => group.key), ['2026-12', '2026-11', '2026-10']);
  check('分组标题', groups[0].label, '2026 年 12 月');
  check('同月合并', groups[0].items.length, 2);
  check('跨年月份不带前导零', groupByMonth([entry({ date: '2027-01-01' })])[0].label, '2027 年 1 月');
  check('最近一条', latestEntry(list)?.id, 'c');
}

// ---- 数值展示 ----
{
  check('带单位', formatValue(entry(), 'cm'), '42.5 cm');
  check('无单位', formatValue(entry(), ''), '42.5');
  check('整数不留小数', formatValue(entry({ value: 42 }), 'kg'), '42 kg');
  check('没有数值', formatValue(entry({ value: null }), 'cm'), '');
  check('正变化带加号', formatDelta(0.5, 'cm'), '+0.5 cm');
  check('负变化', formatDelta(-0.4, 'cm'), '-0.4 cm');

  const ups = [entry({ id: '1', date: '2026-12-01', value: 41 }), entry({ id: '2', date: '2026-12-08', value: 42.5 })];
  check('较上次的变化', valueDelta(ups), 1.5);
  check('只有一条时没有变化', valueDelta([entry()]), null);
  check('跳过没有数值的记录', valueDelta([entry({ id: '1', date: '2026-12-01', value: null }), entry({ id: '2', date: '2026-12-08', value: 43 })]), null);
}

// ---- 备份 v3 往返 ----
{
  const payload = buildBackup({
    schedules: [],
    memos: [],
    moments: [],
    recordSections: [section()],
    recordEntries: [entry({ photos: ['data:image/jpeg;base64,AAA'] })],
    anniversaries: [],
    deviceId: 'dev-1',
    deviceName: '鸿蒙手机',
  });
  check('备份版本升到 v3', payload.version, BACKUP_VERSION);
  check('备份带分区', payload.recordSections.length, 1);

  const parsed = parseBackup(JSON.stringify(payload));
  check('往返分区名称', parsed.recordSections[0].title, '头发长度');
  check('往返记录数值', parsed.recordEntries[0].value, 42.5);
  check('往返记录照片', parsed.recordEntries[0].photos.length, 1);
}

// ---- v2 旧备份没有记录表：补成空数组 ----
{
  const parsed = parseBackup(
    JSON.stringify({
      app: 'quick-do',
      version: 2,
      exportedAt: '2026-06-01T00:00:00.000Z',
      schedules: [],
      memos: [],
      moments: [],
    }),
  );
  check('v2 备份版本号', parsed.version, 2);
  check('v2 补空分区', parsed.recordSections.length, 0);
  check('v2 补空记录', parsed.recordEntries.length, 0);
}

if (failed > 0) {
  throw new Error(` ${failed} 项未通过 `);
}
console.log('全部通过');