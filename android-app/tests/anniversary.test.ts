// 纪念日 / 倒计时：日期计算、每年重复、排序与旧数据兜底（纯函数，不碰 IndexedDB）
import { anniversaryStatus, nextOccurrence, sortAnniversaries } from '../src/lib/anniversary.ts';
import { autoCoverId, randomCoverId, PRESET_COVER_IDS } from '../src/lib/cover-presets.ts';
import { normalizeAnniversary } from '../src/lib/normalize.ts';
import type { Anniversary } from '../src/types.ts';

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

const TODAY = '2026-12-22';

function item(overrides: Partial<Anniversary> = {}): Anniversary {
  return {
    id: 'a1',
    title: '在一起',
    date: '2026-01-01',
    mode: 'until',
    yearly: false,
    note: '',
    pinned: false,
    cover: null,
    reminder: { enabled: false, timing: 'same-day', time: '09:00', status: 'off' },
    createdAt: 1,
    updatedAt: 1,
    deletedAt: null,
    ...overrides,
  };
}

// ---- 倒数 ----
{
  const future = anniversaryStatus(item({ date: '2027-01-01' }), TODAY);
  check('倒数：还有 10 天', [future.days, future.unit, future.headline, future.tone], [
    10,
    '天后',
    '还有 10 天',
    'upcoming',
  ]);
  check('倒数：副行是目标日', future.subline, '2027 年 1 月 1 日');

  const today = anniversaryStatus(item({ date: TODAY }), TODAY);
  check('倒数：就是今天', [today.days, today.unit, today.headline, today.tone], [
    0,
    '今天',
    '就是今天',
    'today',
  ]);

  const past = anniversaryStatus(item({ date: '2026-12-01' }), TODAY);
  check('倒数：已过 21 天', [past.days, past.unit, past.headline, past.tone], [
    21,
    '天前',
    '已过 21 天',
    'passed',
  ]);
}

// ---- 每年重复 ----
{
  check('今年还没过就用今年', nextOccurrence('2026-12-31', TODAY), '2026-12-31');
  check('今年已过推到明年', nextOccurrence('2026-01-01', TODAY), '2027-01-01');
  check('今天当天算今年', nextOccurrence('2026-12-22', TODAY), '2026-12-22');
  check('平年 2 月 29 日落到 2 月 28 日', nextOccurrence('2024-02-29', '2026-01-01'), '2026-02-28');
  check('闰年 2 月 29 日保持不变', nextOccurrence('2024-02-29', '2028-01-01'), '2028-02-29');

  const birthday = anniversaryStatus(
    item({ date: '1998-05-20', yearly: true }),
    TODAY,
  );
  check('每年倒数：算下一次', [birthday.days, birthday.headline, birthday.subline], [
    149,
    '还有 149 天',
    '2027 年 5 月 20 日 · 每年',
  ]);

  const todayBirthday = anniversaryStatus(item({ date: '1998-12-22', yearly: true }), TODAY);
  check('每年倒数：今天就是', todayBirthday.headline, '就是今天');
}

// ---- 纪念 ----
{
  const since = anniversaryStatus(item({ mode: 'since', date: '2025-06-23' }), TODAY);
  check('纪念：已经 547 天', [since.days, since.unit, since.headline, since.tone], [
    547,
    '天',
    '已经 547 天',
    'since',
  ]);
  check('纪念：副行是起始日', since.subline, '2025 年 6 月 23 日');

  const startToday = anniversaryStatus(item({ mode: 'since', date: TODAY }), TODAY);
  check('纪念：今天开始', [startToday.days, startToday.headline], [0, '从今天开始']);

  const startLater = anniversaryStatus(item({ mode: 'since', date: '2026-12-25' }), TODAY);
  check('纪念：起始日在未来', [startLater.days, startLater.headline], [3, '还有 3 天开始']);

  const yearlySince = anniversaryStatus(
    item({ mode: 'since', date: '2024-12-22', yearly: true }),
    TODAY,
  );
  check('纪念忽略每年重复', yearlySince.subline, '2024 年 12 月 22 日');
}

// ---- 排序 ----
{
  const rows: Anniversary[] = [
    item({ id: 'far', date: '2027-06-01' }),
    item({ id: 'near', date: '2026-12-25' }),
    item({ id: 'passed', date: '2026-11-01' }),
    item({ id: 'since-old', mode: 'since', date: '2020-01-01' }),
    item({ id: 'since-new', mode: 'since', date: '2026-10-01' }),
    item({ id: 'pinned', date: '2028-01-01', pinned: true }),
  ];
  check(
    '置顶优先，未到期近的在前，纪念与已过期靠后',
    sortAnniversaries(rows, TODAY).map((row) => row.id),
    ['pinned', 'near', 'far', 'since-new', 'since-old', 'passed'],
  );
  check('排序不改动原数组', rows[0].id, 'far');
}

// ---- 旧数据 / 坏数据兜底 ----
{
  const fallback = normalizeAnniversary({ id: 'x', title: '只有标题', createdAt: 0 });
  check('缺字段补默认', [fallback.mode, fallback.yearly, fallback.pinned, fallback.note], [
    'until',
    false,
    false,
    '',
  ]);
  check('日期坏了退回创建那天', fallback.date, '1970-01-01');

  const bad = normalizeAnniversary({ id: 'y', date: '2026-02-30', mode: 'since', createdAt: 1 });
  check('非法日期退回创建那天', bad.date, '1970-01-01');
  check('保留合法模式', bad.mode, 'since');

  check('缺封面时为 null', fallback.cover, null);
  const withCover = normalizeAnniversary({ id: 'z', cover: { kind: 'preset', value: 'cover-03' } });
  check('保留预置封面', withCover.cover, { kind: 'preset', value: 'cover-03' });
  const badCover = normalizeAnniversary({ id: 'w', cover: { kind: 'sticker', value: 'x' } });
  check('非法封面丢掉', badCover.cover, null);
  const photoCover = normalizeAnniversary({
    id: 'pc',
    cover: {
      kind: 'photo',
      value: 'data:image/jpeg;base64,thumb',
      source: 'data:image/jpeg;base64,src',
      crop: { zoom: 2.345, x: -0.12345, y: 0.5 },
    },
  });
  check('保留照片封面的原图与裁剪参数', photoCover.cover, {
    kind: 'photo',
    value: 'data:image/jpeg;base64,thumb',
    source: 'data:image/jpeg;base64,src',
    crop: { zoom: 2.35, x: -0.123, y: 0.5 },
  });
  const presetExtra = normalizeAnniversary({
    id: 'pe',
    cover: { kind: 'preset', value: 'cover-02', source: 'x', crop: { zoom: 2, x: 0.1, y: 0.2 } },
  });
  check('预置封面不带原图/裁剪字段', presetExtra.cover, { kind: 'preset', value: 'cover-02' });
  const badCrop = normalizeAnniversary({
    id: 'bc',
    cover: { kind: 'photo', value: 'v', crop: { zoom: 'x' } },
  });
  check('非法裁剪参数丢弃但保留封面', badCrop.cover, { kind: 'photo', value: 'v' });
  const badCropWithSource = normalizeAnniversary({
    id: 'bcs',
    cover: { kind: 'photo', value: 'v', source: 's', crop: { zoom: 'x' } },
  });
  check('有原图但裁剪参数非法时只保留原图', badCropWithSource.cover, {
    kind: 'photo',
    value: 'v',
    source: 's',
  });
}

// ---- 预置封面自动分配 ----
{
  check('自动封面稳定', autoCoverId('在一起'), autoCoverId('在一起'));
  check('自动封面落在预置列表里', PRESET_COVER_IDS.includes(autoCoverId('她的生日')), true);
  check(
    '不同标题不会全挤在同一张',
    new Set(['在一起', '她的生日', '考试', '周年', '旅行', '毕业'].map(autoCoverId)).size > 1,
    true,
  );
  check('随机封面落在预置列表里', PRESET_COVER_IDS.includes(randomCoverId()), true);
  check('换一张不会抽到当前那张', randomCoverId('cover-01') === 'cover-01', false);
}

if (failed > 0) {
  throw new Error(`${failed} 项未通过`);
}
console.log('全部通过');
