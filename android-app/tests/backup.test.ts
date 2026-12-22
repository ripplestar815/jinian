// 备份解析 / 打包验收用例（纯函数，不碰 IndexedDB）
import {
  buildBackup,
  changedRows,
  parseBackup,
  versionMapOf,
  BACKUP_APP,
  BACKUP_VERSION,
} from '../src/lib/backup.ts';
import type { Anniversary, Memo, Moment, Schedule } from '../src/types.ts';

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

function throws(name: string, fn: () => void, keyword: string) {
  try {
    fn();
    failed++;
    console.log(`✗ ${name}：没有抛错`);
  } catch (e) {
    const message = e instanceof Error ? e.message : '';
    if (message.includes(keyword)) console.log(`✓ ${name}`);
    else {
      failed++;
      console.log(`✗ ${name}：错误文案是「${message}」，期望包含「${keyword}」`);
    }
  }
}

const schedule = (id: string, updatedAt: number): Schedule => ({
  id,
  title: id,
  startDate: '2026-12-07',
  durationDays: 1,
  priority: 5,
  details: '',
  reminder: { enabled: false, timing: 'same-day', time: '09:00', status: 'off' },
  completionMode: 'once',
  completedAt: null,
  completedDays: [],
  createdAt: 1,
  updatedAt,
  deletedAt: null,
});

const memo = (id: string): Memo => ({
  id,
  title: '',
  body: id,
  completedAt: null,
  createdAt: 1,
  updatedAt: 1,
  deletedAt: null,
});

const moment = (id: string): Moment => ({
  id,
  photo: 'data:image/jpeg;base64,AAA',
  note: id,
  createdAt: 1,
  updatedAt: 1,
  deletedAt: null,
});

const anniversary = (id: string): Anniversary => ({
  id,
  title: '在一起',
  date: '2024-05-20',
  mode: 'since',
  yearly: true,
  note: '',
  pinned: true,
  cover: null,
  reminder: { enabled: false, timing: 'same-day', time: '09:00', status: 'off' },
  createdAt: 1,
  updatedAt: 1,
  deletedAt: null,
});

// ---- v2 打包 + 解析往返 ----
{
  const payload = buildBackup({
    schedules: [schedule('s1', 10)],
    memos: [memo('m1')],
    moments: [moment('p1')],
    recordSections: [],
    recordEntries: [],
    anniversaries: [anniversary('a1')],
    deviceId: 'dev-1',
    deviceName: '安卓手机',
    settings: { theme: 'dark' },
  });
  check('打包带 app 名', payload.app, BACKUP_APP);
  check('打包版本', payload.version, BACKUP_VERSION);

  const parsed = parseBackup(JSON.stringify(payload));
  check('往返日程条数', parsed.schedules.length, 1);
  check('往返备忘条数', parsed.memos.length, 1);
  check('往返随感条数', parsed.moments.length, 1);
  check('往返纪念日条数', parsed.anniversaries.length, 1);
  check('往返纪念日字段', [parsed.anniversaries[0].mode, parsed.anniversaries[0].yearly, parsed.anniversaries[0].pinned], ['since', true, true]);
  check('往返设备名', parsed.deviceName, '安卓手机');
  check('往返保留 retired 字段', parsed.schedules[0].deletedAt, null);
}

// ---- 照片封面原图与裁剪参数随备份往返 ----
{
  const cover = {
    kind: 'photo' as const,
    value: 'data:image/jpeg;base64,thumb',
    source: 'data:image/jpeg;base64,src',
    crop: { zoom: 2.5, x: 0.125, y: -0.044 },
  };
  const payload = buildBackup({
    schedules: [],
    memos: [],
    moments: [],
    recordSections: [],
    recordEntries: [],
    anniversaries: [{ ...anniversary('a-cover'), cover }],
    deviceId: 'dev-1',
    deviceName: '安卓手机',
  });
  const parsed = parseBackup(JSON.stringify(payload));
  check('备份往返保留封面原图与裁剪参数', parsed.anniversaries[0].cover, cover);
}

// ---- 旧备份没有纪念日：解析成空数组 ----
{
  const parsed = parseBackup(
    JSON.stringify({ app: 'quick-do', version: 3, schedules: [], memos: [], moments: [] }),
  );
  check('旧备份纪念日为空', parsed.anniversaries, []);
}

// ---- v1 旧备份：没有 deletedAt / completionMode ----
{
  const legacy = {
    app: 'quick-do',
    version: 1,
    exportedAt: '2026-01-01T00:00:00.000Z',
    schedules: [
      {
        id: 'old',
        title: '旧日程',
        startDate: '2026-01-02',
        durationDays: 3,
        priority: 'high',
        createdAt: 5,
        updatedAt: 5,
      },
    ],
    memos: [{ id: 'oldm', body: '旧备忘', createdAt: 5, updatedAt: 5 }],
    moments: [{ id: 'oldp', photo: 'data:x', createdAt: 5, updatedAt: 5 }],
  };
  const parsed = parseBackup(JSON.stringify(legacy));
  check('v1 版本号', parsed.version, 1);
  check('v1 日程补 deletedAt', parsed.schedules[0].deletedAt, null);
  check('v1 旧三档优先级迁移', parsed.schedules[0].priority, 9);
  check('v1 补完成方式', parsed.schedules[0].completionMode, 'once');
  check('v1 补详细说明', parsed.schedules[0].details, '');
  check('v1 备忘补 completedAt', parsed.memos[0].completedAt, null);
  check('v1 随感补 note', parsed.moments[0].note, '');
}

// ---- 出错情况 ----
throws('非 JSON', () => parseBackup('not json'), '不是有效的备份文件');
throws('别的应用的备份', () => parseBackup(JSON.stringify({ app: 'other-app' })), '不是 记念');
throws(
  '版本太新',
  () => parseBackup(JSON.stringify({ app: 'quick-do', version: 99, schedules: [] })),
  '更新版本',
);

// ---- 分片信息：保留并校验年份 / 序号 / 总数 ----
{
  const withChunk = parseBackup(
    JSON.stringify({
      app: 'quick-do',
      version: 3,
      schedules: [],
      chunk: { year: '2026', index: 2, count: 3 },
    }),
  );
  check('解析保留 chunk', withChunk.chunk, { year: '2026', index: 2, count: 3 });

  const old = parseBackup(JSON.stringify({ app: 'quick-do', version: 3, schedules: [] }));
  check('旧备份没有 chunk', old.chunk, undefined);

  const base = { app: 'quick-do', version: 3, schedules: [] };
  throws(
    'chunk 不是对象',
    () => parseBackup(JSON.stringify({ ...base, chunk: '2026' })),
    '分片信息格式错误',
  );
  throws(
    'chunk 年份无效',
    () => parseBackup(JSON.stringify({ ...base, chunk: { year: '26', index: 1, count: 2 } })),
    '年份无效',
  );
  throws(
    'chunk 总数为 0',
    () => parseBackup(JSON.stringify({ ...base, chunk: { year: '2026', index: 1, count: 0 } })),
    '分片总数无效',
  );
  throws(
    'chunk 序号为 0',
    () => parseBackup(JSON.stringify({ ...base, chunk: { year: '2026', index: 0, count: 2 } })),
    '序号越界',
  );
  throws(
    'chunk 序号超过总数',
    () => parseBackup(JSON.stringify({ ...base, chunk: { year: '2026', index: 4, count: 3 } })),
    '序号越界',
  );
  throws(
    'chunk 序号非整数',
    () => parseBackup(JSON.stringify({ ...base, chunk: { year: '2026', index: 1.5, count: 3 } })),
    '序号越界',
  );
}

// ---- 空备份也能解析 ----
{
  const parsed = parseBackup(JSON.stringify({ schedules: [], memos: [], moments: [] }));
  check('没有 app 字段但有三份数组也接受', parsed.schedules.length, 0);
}

// ---- 恢复时只写变化的行（备份里没动过的记录不重写） ----
{
  const local = [schedule('keep', 10), schedule('old', 5)];
  const versions = versionMapOf(local);
  const merged = [
    schedule('keep', 10), // 一样 → 不用写
    schedule('old', 9), // 备份里更新 → 写
    schedule('new', 1), // 本地没有 → 写
  ];
  check('版本表按 id 记 updatedAt', [versions.get('keep'), versions.get('old'), versions.get('new')], [
    10,
    5,
    undefined,
  ]);
  check('只写变化的行', changedRows(versions, merged).map((row) => row.id), ['old', 'new']);
  check('没有变化时一行都不写', changedRows(versions, [schedule('keep', 10), schedule('old', 5)]).length, 0);
}

if (failed > 0) {
  throw new Error(` ${failed} 项未通过 `);
}
console.log('全部通过');