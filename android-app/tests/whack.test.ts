// 专注五周方格里的番茄打地鼠：诱饵、节奏、洞口与历史最佳
import {
  DEFAULT_WHACK_SETTINGS,
  WHACK_LIVES,
  WHACK_LURE_CHANCE,
  nextWhackBest,
  nextWhackLives,
  parseWhackBest,
  parseWhackSettings,
  pickWhackHole,
  pickWhackLure,
  sanitizeWhackScore,
  sanitizeWhackSettings,
  shouldShowWhackLure,
  whackDifficulty,
  whackEligibleDates,
  whackLives,
} from '../src/lib/whack.ts';
import type { WhackSettings } from '../src/lib/whack.ts';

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

const cells = [
  { date: '2026-12-20', future: false },
  { date: '2026-12-21', future: false },
  { date: '2026-12-22', future: false },
  { date: '2026-12-23', future: true },
  { date: '2026-12-24', future: false },
];

const history = {
  '2026-12-21': { sessions: 1, minutes: 25 },
  '2026-12-24': { sessions: 0, minutes: 0 },
};

check('只挑非未来且没有专注的格子', whackEligibleDates(cells, history), [
  '2026-12-20',
  '2026-12-22',
  '2026-12-24',
]);
check('随机 0 取第一个空格', pickWhackLure(cells, history, () => 0), '2026-12-20');
check('随机接近 1 取最后一个空格', pickWhackLure(cells, history, () => 0.9999), '2026-12-24');
check('没有空格时返回 null', pickWhackLure(cells, {
  '2026-12-20': { sessions: 1, minutes: 5 },
  '2026-12-21': { sessions: 1, minutes: 25 },
  '2026-12-22': { sessions: 1, minutes: 1 },
  '2026-12-24': { sessions: 1, minutes: 1 },
}), null);

check('出现概率调到 40%', WHACK_LURE_CHANCE, 0.4);
check('低随机值命中', shouldShowWhackLure(0), true);
check('概率内命中', shouldShowWhackLure(0.39), true);
check('概率边界不命中', shouldShowWhackLure(0.4), false);
check('高随机值不命中', shouldShowWhackLure(0.99), false);
check('非法随机值不命中', shouldShowWhackLure(Number.NaN), false);

check('三次机会', WHACK_LIVES, 3);
check('点错一次扣一次机会', [nextWhackLives(3), nextWhackLives(2), nextWhackLives(1), nextWhackLives(0)], [
  2,
  1,
  0,
  0,
]);
check('机会数非法值按 0 处理', [nextWhackLives(-2), nextWhackLives(Number.NaN)], [0, 0]);
check('开局停留 1300ms、间隔 320ms、同时 2 个', whackDifficulty(0), {
  visibleMs: 1300,
  gapMs: 320,
  maxActive: 2,
  speed: 1,
});
check('10 分后间隔缩短且 3 个同时出现', whackDifficulty(10), {
  visibleMs: 1300,
  gapMs: 280,
  maxActive: 3,
  speed: 1.14,
});
check('24 分后 4 个同时出现', whackDifficulty(24), {
  visibleMs: 1300,
  gapMs: 224,
  maxActive: 4,
  speed: 1.43,
});
check('40 分后出现间隔最高两倍速', whackDifficulty(40), {
  visibleMs: 1300,
  gapMs: 160,
  maxActive: 4,
  speed: 2,
});
check('更高分保持两倍速封顶且停留不变', [whackDifficulty(60), whackDifficulty(120), whackDifficulty(300)], [
  { visibleMs: 1300, gapMs: 160, maxActive: 4, speed: 2 },
  { visibleMs: 1300, gapMs: 160, maxActive: 4, speed: 2 },
  { visibleMs: 1300, gapMs: 160, maxActive: 4, speed: 2 },
]);
check('非法分数按开局算', [whackDifficulty(-5), whackDifficulty(Number.NaN)], [
  { visibleMs: 1300, gapMs: 320, maxActive: 2, speed: 1 },
  { visibleMs: 1300, gapMs: 320, maxActive: 2, speed: 1 },
]);

check('第一个番茄可落在首格', pickWhackHole(35, [], null, () => 0), 0);
check('避开已占用的格子', pickWhackHole(35, [0, 1], null, () => 0), 2);
check('尽量不连续落在同一格', pickWhackHole(35, [], 0, () => 0), 1);
check('同时避开占用格和上一格', pickWhackHole(35, [0, 1], 2, () => 0), 3);
check('只剩一格时也能落子', pickWhackHole(3, [0, 2], null, () => 0.5), 1);
check('格子全满返回 -1', pickWhackHole(3, [0, 1, 2], null, () => 0.5), -1);
check('没有格子返回 -1', pickWhackHole(0, [], null, () => 0.5), -1);
check('非法随机值回落到可用第一格', pickWhackHole(35, [0], null, () => Number.NaN), 1);

let seed = 123456789;
const seededRandom = () => {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return seed / 4294967296;
};
const picked: number[] = [];
let previousHole: number | null = null;
for (let i = 0; i < 200; i += 1) {
  const hole = pickWhackHole(35, [], previousHole, seededRandom);
  picked.push(hole);
  previousHole = hole;
}
check('随机分布覆盖多个不同格子', new Set(picked).size > 20, true);
check(
  '相邻两次不落在同一格',
  picked.every((hole, index) => index === 0 || hole !== picked[index - 1]),
  true,
);

check('历史最佳解析', [
  parseWhackBest(null),
  parseWhackBest(''),
  parseWhackBest('12.8'),
  parseWhackBest('-3'),
  parseWhackBest('abc'),
], [0, 0, 12, 0, 0]);
check('分数清洗', [sanitizeWhackScore(0), sanitizeWhackScore(3.9), sanitizeWhackScore(Number.NaN)], [
  0,
  3,
  0,
]);
check('历史最佳只增不减', [nextWhackBest(8, 12), nextWhackBest(15, 12)], [12, 15]);

const easy: WhackSettings = { level: 'easy', lureChance: 0.4 };
const normal: WhackSettings = { level: 'normal', lureChance: 0.4 };
const hard: WhackSettings = { level: 'hard', lureChance: 0.4 };

check('默认设置是普通 40%', DEFAULT_WHACK_SETTINGS, { level: 'normal', lureChance: 0.4 });
check('默认普通档与旧数值一致', whackDifficulty(10), whackDifficulty(10, normal));
check('三档机会数', [whackLives(easy), whackLives(normal), whackLives(hard)], [4, 3, 2]);

check('轻松档开局更慢更久', whackDifficulty(0, easy), {
  visibleMs: 1600,
  gapMs: 400,
  maxActive: 2,
  speed: 1,
});
check('轻松档 14 分三只同场', whackDifficulty(14, easy), {
  visibleMs: 1600,
  gapMs: 358,
  maxActive: 3,
  speed: 1.12,
});
check('轻松档 30 分四只同场', whackDifficulty(30, easy), {
  visibleMs: 1600,
  gapMs: 310,
  maxActive: 4,
  speed: 1.29,
});
check('轻松档最低间隔 220ms', whackDifficulty(60, easy), {
  visibleMs: 1600,
  gapMs: 220,
  maxActive: 4,
  speed: 1.82,
});

check('挑战档开局三只同场', whackDifficulty(0, hard), {
  visibleMs: 1000,
  gapMs: 260,
  maxActive: 3,
  speed: 1,
});
check('挑战档 10 分四只同场', whackDifficulty(10, hard), {
  visibleMs: 1000,
  gapMs: 210,
  maxActive: 4,
  speed: 1.24,
});
check('挑战档 22 分五只同场', whackDifficulty(22, hard), {
  visibleMs: 1000,
  gapMs: 150,
  maxActive: 5,
  speed: 1.73,
});
check('挑战档最高两倍速', whackDifficulty(40, hard), {
  visibleMs: 1000,
  gapMs: 130,
  maxActive: 5,
  speed: 2,
});
check('未知难度回落普通档', whackDifficulty(0, { level: 'nope' as WhackSettings['level'], lureChance: 0.4 }), {
  visibleMs: 1300,
  gapMs: 320,
  maxActive: 2,
  speed: 1,
});

check('自定义诱饵概率', [
  shouldShowWhackLure(0.1, 0.2),
  shouldShowWhackLure(0.2, 0.2),
  shouldShowWhackLure(0.5, 0.6),
  shouldShowWhackLure(0.6, 0.6),
], [true, false, true, false]);
check('非法诱饵概率回落默认', [shouldShowWhackLure(0.39, Number.NaN), shouldShowWhackLure(0.4, Number.NaN)], [
  true,
  false,
]);

check('未设置时用默认配置', parseWhackSettings(null), { level: 'normal', lureChance: 0.4 });
check('损坏设置回落默认', [parseWhackSettings('{oops'), parseWhackSettings('[]')], [
  { level: 'normal', lureChance: 0.4 },
  { level: 'normal', lureChance: 0.4 },
]);
check('解析保存的困难配置', parseWhackSettings('{"level":"hard","lureChance":0.6}'), {
  level: 'hard',
  lureChance: 0.6,
});
check('清洗未知难度与越界概率', sanitizeWhackSettings({ level: 'nope', lureChance: 5 }), {
  level: 'normal',
  lureChance: 0.4,
});
check('清洗空概率不当作 0', sanitizeWhackSettings({ level: 'easy', lureChance: null }), {
  level: 'easy',
  lureChance: 0.4,
});
check('清洗非法值', sanitizeWhackSettings('bad'), { level: 'normal', lureChance: 0.4 });

if (failed > 0) {
  console.log(`\n${failed} 项失败`);
  process.exit(1);
}
