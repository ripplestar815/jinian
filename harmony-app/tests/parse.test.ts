import { extractTimeOfDay, parseScheduleInput } from '../src/lib/parse.ts';
import { addDays, endDateOf, formatRange } from '../src/lib/date.ts';

const BASE = '2026-12-06'; // 周日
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

function parse(raw: string) {
  return parseScheduleInput(raw, BASE);
}

// 1
let r = parse('下周六英语六级');
check('1 标题', r.title, '英语六级');
check('1 开始日', r.startDate, '2026-12-12');
check('1 错误', r.error, null);

// 2
r = parse('接下来三周复习英语');
check('2 标题', r.title, '复习英语');
check('2 开始日', r.startDate, '2026-12-06');
check('2 天数', r.durationDays, 21);
check('2 结束日', endDateOf(r.startDate!, r.durationDays!), '2026-12-26');
check('2 范围文案', formatRange(r.startDate!, r.durationDays!), '12 月 6 日–26 日 · 21 天');

// 3
r = parse('明天开始学 7 天');
check('3 开始日', r.startDate, '2026-12-07');
check('3 天数', r.durationDays, 7);
check('3 标题', r.title, '学');

// 4
r = parse('2 月 30 日查成绩');
check('4 错误码', r.error?.code, 'invalid-date');
check('4 开始日', r.startDate, null);
check('4 提示', r.error?.message, '「2 月 30 日」不是有效日期，请选择开始日期');

// 5-7
check('5 月日', parse('12 月 12 日').startDate, '2026-12-12');
r = parse('12 月 7 日到 12 月 27 日');
check('6 区间开始', r.startDate, '2026-12-07');
check('6 区间天数', r.durationDays, 21);
check('7 持续天数', parse('持续 10 天').durationDays, 10);

// 8-11
check('8 本周六', parse('本周六 交作业').startDate, '2026-12-05');
r = parse('下周');
check('9 下周开始', r.startDate, '2026-12-07');
check('9 下周天数', r.durationDays, 7);
r = parse('周末 看球');
check('10 周末开始', r.startDate, '2026-12-05');
check('10 周末天数', r.durationDays, 2);
r = parse('下周末');
check('11 下周末开始', r.startDate, '2026-12-12');
check('11 下周末天数', r.durationDays, 2);

// 12-16
r = parse('接下来 10 天背单词');
check('12 接下来 N 天', [r.startDate, r.durationDays, r.title], ['2026-12-06', 10, '背单词']);
r = parse('三周后考试');
check('13 N 周后', [r.startDate, r.title], ['2026-12-27', '考试']);
r = parse('下午三点开会');
check('14 时间段保留', [r.startDate, r.title], [null, '下午三点开会']);
r = parse('2027 年 3 月 5 日交材料');
check('15 指定年份', [r.startDate, r.title], ['2027-03-05', '交材料']);
r = parse('12 月 30 日到 1 月 3 日');
check('16 跨年区间', [r.startDate, r.durationDays], ['2026-12-30', 5]);

// 17
r = parse('明天 下周六 取快递');
check('17 冲突', r.error?.code, 'conflict');

// 18
r = parse('英语六级 3 天');
check('18 裸时长', [r.title, r.durationDays], ['英语六级', 3]);

// 19 中文数字
r = parse('十二月二十日交表');
check('19 中文数字日期', r.startDate, '2026-12-20');

// 20 全角数字
check('20 全角数字', parse('１２月１４日 考试').startDate, '2026-12-14');

// 21 无日期
r = parse('买洗衣液');
check('21 无日期', [r.startDate, r.hasTimeFragment, r.title], [null, false, '买洗衣液']);

// 22 以周一为起点：本周一
check('22 本周一', parse('本周一').startDate, '2026-11-30');

// 23 明天 + 天数
r = parse('明天开始复习三天');
check('23 中文时长', [r.startDate, r.durationDays], ['2026-12-07', 3]);

// 24 标准时刻 14:30
check('24 extract 14:30', extractTimeOfDay('14:30 交材料'), '14:30');
check('24 reminderTime 14:30', parse('14:30 交材料').reminderTime, '14:30');

// 25 下午三点半
check('25 extract 下午三点半', extractTimeOfDay('下午三点半开会'), '15:30');
check('25 reminderTime', parse('下午三点半开会').reminderTime, '15:30');

// 26 明早 8 点
check('26 extract 明早8点', extractTimeOfDay('明早8点出发'), '08:00');
r = parse('明早8点出发');
check('26 开始日', r.startDate, '2026-12-07');
check('26 reminderTime', r.reminderTime, '08:00');

// 27 今晚九点十五
check('27 extract 今晚九点十五', extractTimeOfDay('今晚九点十五散步'), '21:15');
r = parse('今晚九点十五散步');
check('27 开始日', r.startDate, '2026-12-06');
check('27 reminderTime', r.reminderTime, '21:15');

// 28 中午 12 点
check('28 extract 中午12点', extractTimeOfDay('中午12点吃饭'), '12:00');
check('28 reminderTime', parse('中午12点吃饭').reminderTime, '12:00');

// 29 下午三点：标题与开始日保持原样
r = parse('下午三点开会');
check('29 标题', r.title, '下午三点开会');
check('29 开始日', r.startDate, null);
check('29 reminderTime', r.reminderTime, '15:00');

// 30 裸星期顺延 / 显式周前缀不顺延
check('30 裸周三顺延', parse('周三开会').startDate, '2026-12-09');
check('30 本周三不顺延', parse('本周三开会').startDate, '2026-12-02');

console.log(failed === 0 ? '\n全部通过' : `\n${failed} 项失败`);
if (failed > 0) throw new Error(`${failed} 项未通过`);
