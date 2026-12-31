// 随感多图：读库/读备份时的补齐规则（纯函数，不碰 DOM）
import { normalizeMoment } from '../src/lib/normalize.ts';
import {
  MAX_MOMENT_PHOTOS,
  matchMomentSearch,
  momentPhotos,
  parseMomentDateQuery,
} from '../src/lib/moments.ts';
import type { Moment } from '../src/types.ts';

let failed = 0;

function check(name: string, actual: unknown, expected: unknown) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (!ok) {
    failed += 1;
    console.log(`✗ ${name}`);
    console.log(`  实际: ${JSON.stringify(actual)}`);
    console.log(`  期望: ${JSON.stringify(expected)}`);
  } else {
    console.log(`✓ ${name}`);
  }
}

function moment(row: unknown): Moment {
  return normalizeMoment({ id: 'p1', createdAt: 1, updatedAt: 1, ...(row as Record<string, unknown>) });
}

// ---- 旧数据：只有单张 photo ----
check('旧数据补成一张', moment({ photo: 'a' }).photos, ['a']);
check('旧数据 photo 保持不变', moment({ photo: 'a' }).photo, 'a');
check('旧数据没有照片 → 空数组', moment({}).photos, []);
check('旧数据没有照片 → photo 空串', moment({}).photo, '');

// ---- 新数据：photos 为准 ----
check('多图照原样', moment({ photo: 'a', photos: ['a', 'b', 'c'] }).photos, ['a', 'b', 'c']);
check('photo 同步成第一张', moment({ photo: 'zzz', photos: ['a', 'b'] }).photo, 'a');
check('只有 photos 没有 photo', moment({ photos: ['a', 'b'] }).photos, ['a', 'b']);
check('只有 photos 时 photo 补第一张', moment({ photos: ['a', 'b'] }).photo, 'a');

// ---- 清洗 ----
check('过滤空串和非字符串', moment({ photos: ['a', '', 3, null, 'b'] }).photos, ['a', 'b']);
check('photos 不是数组时回落 photo', moment({ photo: 'a', photos: 'oops' }).photos, ['a']);
check('超出上限截断', (moment({ photos: Array.from({ length: 20 }, (_, i) => `p${i}`) }).photos ?? []).length, MAX_MOMENT_PHOTOS);
check('上限是 9', MAX_MOMENT_PHOTOS, 9);

// ---- 取图工具 ----
const legacy = moment({ photo: 'a' });
const multi = moment({ photo: 'a', photos: ['a', 'b'] });
check('momentPhotos 旧数据', momentPhotos(legacy), ['a']);
check('momentPhotos 多图', momentPhotos(multi), ['a', 'b']);
check('封面功能已移除：旧 cover 字段被丢弃', 'cover' in moment({ photos: ['a'], cover: 'cropped' }), false);
check('纯文字随感可以没有照片', [moment({ note: '今天只写字' }).photos, moment({ note: '今天只写字' }).photo], [[], '']);
check('纯文字随感保留文字', moment({ note: '今天只写字' }).note, '今天只写字');

// ---- 幂等：normalize 两次结果一致 ----
check('normalize 幂等', moment(moment({ photos: ['a', 'b'] })), moment({ photos: ['a', 'b'] }));

// ---- 搜索日期解析与匹配 ----
check('解析 12月27日', parseMomentDateQuery('12月27日'), { month: 12, day: 27 });
check('解析带空格 12 月 27 日', parseMomentDateQuery('12 月 27 日'), { month: 12, day: 27 });
check('解析 12月27号', parseMomentDateQuery('12月27号'), { month: 12, day: 27 });
check('解析 12-27', parseMomentDateQuery('12-27'), { month: 12, day: 27 });
check('解析 12.27', parseMomentDateQuery('12.27'), { month: 12, day: 27 });
check('解析 12/27', parseMomentDateQuery('12/27'), { month: 12, day: 27 });
check('解析紧凑 1227', parseMomentDateQuery('1227'), { month: 12, day: 27 });
check('解析整月 12月 / 12月份', [parseMomentDateQuery('12月'), parseMomentDateQuery('12月份')], [{ month: 12 }, { month: 12 }]);
check('解析年份 2026 / 2026年', [parseMomentDateQuery('2026'), parseMomentDateQuery('2026年')], [{ year: 2026 }, { year: 2026 }]);
check('解析年月 2026-12 / 2026年12月', [parseMomentDateQuery('2026-12'), parseMomentDateQuery('2026年12月')], [{ year: 2026, month: 12 }, { year: 2026, month: 12 }]);
check('解析完整日期多种写法', [
  parseMomentDateQuery('2026-12-27'),
  parseMomentDateQuery('2026.12.27'),
  parseMomentDateQuery('2026/12/27'),
  parseMomentDateQuery('2026年12月27日'),
  parseMomentDateQuery('20261227'),
], Array.from({ length: 5 }, () => ({ year: 2026, month: 12, day: 27 })));
check('非法日期不当日期搜', [
  parseMomentDateQuery('2.30'),
  parseMomentDateQuery('13月'),
  parseMomentDateQuery('12-32'),
  parseMomentDateQuery('12-'),
  parseMomentDateQuery('abc'),
], [null, null, null, null, null]);
check('裸数字不当月份', parseMomentDateQuery('12'), null);
check('闰年 2月29日 允许解析', parseMomentDateQuery('2月29日'), { month: 2, day: 29 });

const dec27 = new Date(2026, 11, 27, 18, 30).getTime();
const dec27PrevYear = new Date(2025, 11, 27, 9, 0).getTime();
const dec26 = new Date(2026, 11, 26, 12, 0).getTime();
const noNotePhoto = moment({ createdAt: dec27, note: '' });
check('没写文字的照片也能按 12-27 搜到', matchMomentSearch(noNotePhoto, '12-27'), true);
check('点号写法 12.27 命中无文字照片', matchMomentSearch(noNotePhoto, '12.27'), true);
check('带空格中文日期命中无文字照片', matchMomentSearch(noNotePhoto, '12 月 27 日'), true);
check('不写年份的月日可跨年份搜到回忆', matchMomentSearch({ note: '', createdAt: dec27PrevYear }, '12-27'), true);
check('非当天日期不匹配', matchMomentSearch(noNotePhoto, '12-26'), false);
check('写全年份时不匹配其他年份', matchMomentSearch(noNotePhoto, '2025-12-27'), false);
check('整月筛选命中当天且排除邻月', [
  matchMomentSearch(noNotePhoto, '12月'),
  matchMomentSearch({ note: '', createdAt: new Date(2026, 10, 27).getTime() }, '12月'),
], [true, false]);
check('闰日只命中闰年的 2月29日', [
  matchMomentSearch({ note: '', createdAt: new Date(2024, 1, 29).getTime() }, '2月29日'),
  matchMomentSearch({ note: '', createdAt: new Date(2025, 1, 28).getTime() }, '2月29日'),
], [true, false]);
check('普通文字子串搜索不受影响', matchMomentSearch({ note: '傍晚的风把云吹成了橘子色', createdAt: dec26 }, '橘子色'), true);
check('文字与日期任一命中即可', matchMomentSearch({ note: '12-26 的晚霞', createdAt: dec27 }, '12-26'), true);
check('空查询全部命中', matchMomentSearch(noNotePhoto, '   '), true);

if (failed > 0) {
  throw new Error(`${failed} 项未通过`);
}
console.log('全部通过');