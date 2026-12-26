// 专注番茄钟：预设、时间格式、进度与今日统计
import {
  FOCUS_PRESETS,
  clampFocusDurations,
  clockText,
  endClockText,
  focusHistoryTotals,
  focusLevelOf,
  focusMinutesMap,
  formatTimer,
  matchingPresetId,
  mergeFocusStats,
  parseFocusHistory,
  parseLegacyFocusStats,
  progressRatio,
  readFocusHistory,
  readFocusStats,
  recordFocusSession,
  stepFocusMinutes,
  stepRestMinutes,
} from '../src/lib/focus.ts';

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

check('三档预设', FOCUS_PRESETS.map((p) => p.label), ['25 / 5', '45 / 10', '60 / 15']);
check('25 分钟计时', formatTimer(1500), '25:00');
check('1 秒进位', formatTimer(61), '01:01');
check('剩余不足 1 秒按 1 秒', formatTimer(0.4), '00:01');
check('负数归零', formatTimer(-5), '00:00');

const now = new Date(2026, 11, 26, 9, 30, 45);
check('当前时间', clockText(now), '09:30');
check('预计结束时间', endClockText(1500, now), '09:55');

check('初始进度 0', progressRatio(1500, 1500), 0);
check('过半进度 0.5', progressRatio(750, 1500), 0.5);
check('结束进度 1', progressRatio(0, 1500), 1);
check('进度夹紧上下限', [progressRatio(2000, 1500), progressRatio(-10, 1500)], [0, 1]);
check('总时长为 0 不除零', progressRatio(10, 0), 0);

check('新的一天从零开始', mergeFocusStats(null, '2026-12-26', 25), {
  date: '2026-12-26',
  sessions: 1,
  minutes: 25,
});
check('同一天累加', mergeFocusStats({ date: '2026-12-26', sessions: 2, minutes: 50 }, '2026-12-26', 45), {
  date: '2026-12-26',
  sessions: 3,
  minutes: 95,
});
check('跨天重新计数', mergeFocusStats({ date: '2026-12-25', sessions: 4, minutes: 100 }, '2026-12-26', 25), {
  date: '2026-12-26',
  sessions: 1,
  minutes: 25,
});

// 自定义时长
check('专注时长按 5 分钟增减', [stepFocusMinutes(25, 1), stepFocusMinutes(25, -1)], [30, 20]);
check('专注时长下限 5 分钟', stepFocusMinutes(5, -1), 5);
check('专注时长上限 180 分钟', stepFocusMinutes(180, 1), 180);
check('休息时长按 1 分钟增减', [stepRestMinutes(5, 1), stepRestMinutes(5, -1)], [6, 4]);
check('休息时长下限 1 分钟', stepRestMinutes(1, -1), 1);
check('休息时长上限 60 分钟', stepRestMinutes(60, 1), 60);
check('时长读取异常回退默认', clampFocusDurations({ focusMinutes: 'x', restMinutes: null }), {
  focusMinutes: 25,
  restMinutes: 5,
});
check('时长读取越界夹紧', clampFocusDurations({ focusMinutes: 999, restMinutes: 0 }), {
  focusMinutes: 180,
  restMinutes: 1,
});
check('命中预设档位', [matchingPresetId(25, 5), matchingPresetId(45, 10), matchingPresetId(60, 15)], [
  '25',
  '45',
  '60',
]);
check('自定义时长不对应预设', matchingPresetId(30, 5), null);

// 按天保存的专注历史与五周方格
check(
  '解析历史记录并过滤坏数据',
  parseFocusHistory(
    JSON.stringify({
      '2026-12-26': { sessions: 2, minutes: 55.8 },
      '2026-12-25': { sessions: 1, minutes: 25 },
      'bad-date': { sessions: 9, minutes: 900 },
      '2026-12-24': { sessions: 'x', minutes: 10 },
      '2026-12-23': { sessions: 1, minutes: -5 },
    }),
  ),
  {
    '2026-12-26': { sessions: 2, minutes: 55 },
    '2026-12-25': { sessions: 1, minutes: 25 },
    '2026-12-23': { sessions: 1, minutes: 0 },
  },
);
check('解析非法历史记录返回空', [parseFocusHistory('not json'), parseFocusHistory('[]')], [{}, {}]);
check('解析旧版当天记录', parseLegacyFocusStats('{"date":"2026-12-26","sessions":1,"minutes":25}'), {
  date: '2026-12-26',
  sessions: 1,
  minutes: 25,
});
check('旧版坏记录忽略', parseLegacyFocusStats('{"date":"bad","sessions":1,"minutes":25}'), null);

check('专注方格档位', [
  focusLevelOf(0),
  focusLevelOf(-3),
  focusLevelOf(5),
  focusLevelOf(25),
  focusLevelOf(26),
  focusLevelOf(50),
  focusLevelOf(60),
  focusLevelOf(100),
  focusLevelOf(101),
], [0, 0, 1, 1, 2, 2, 3, 3, 4]);

const sampleHistory = {
  '2026-12-24': { sessions: 1, minutes: 25 },
  '2026-12-25': { sessions: 2, minutes: 50 },
  '2026-12-26': { sessions: 0, minutes: 0 },
};
check('分钟数映射忽略零分钟', [...focusMinutesMap(sampleHistory)], [
  ['2026-12-24', 25],
  ['2026-12-25', 50],
]);
check('统计窗口累计', focusHistoryTotals(sampleHistory, '2026-12-25', '2026-12-26'), {
  minutes: 50,
  sessions: 2,
});

// 旧版单日记录迁移 + 写入历史
const store = new Map<string, string>();
Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => {
      store.set(key, value);
    },
    removeItem: (key: string) => {
      store.delete(key);
    },
  },
});
store.set('quick-do-focus-stats', JSON.stringify({ date: '2026-12-26', sessions: 1, minutes: 25 }));
check('旧版记录迁移到历史', readFocusHistory(), {
  '2026-12-26': { sessions: 1, minutes: 25 },
});
check('迁移后清理旧 key', store.has('quick-do-focus-stats'), false);
check('记录一轮专注写入历史', recordFocusSession('2026-12-26', 30), {
  date: '2026-12-26',
  sessions: 2,
  minutes: 55,
});
check('跨天记录保留历史', recordFocusSession('2026-12-27', 5), {
  date: '2026-12-27',
  sessions: 1,
  minutes: 5,
});
check('重新读取今日与历史', [readFocusStats('2026-12-26'), readFocusHistory()['2026-12-27']], [
  { date: '2026-12-26', sessions: 2, minutes: 55 },
  { sessions: 1, minutes: 5 },
]);

if (failed > 0) {
  throw new Error(`${failed} 项未通过`);
}
console.log('全部通过');
