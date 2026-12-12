// 紧急度自动提升（纯函数）
import { halfDateOf, urgencyOf, urgencyTextOf } from '../src/lib/urgency.ts';
import type { Schedule } from '../src/types.ts';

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

function schedule(overrides: Partial<Schedule> = {}): Schedule {
  return {
    id: 's1',
    title: '交报告',
    startDate: '2026-12-08',
    durationDays: 10, // 结束 12-17，过半 12-13
    priority: 5,
    details: '',
    reminder: { enabled: true, timing: 'same-day', time: '09:00', status: 'pending' },
    completionMode: 'once',
    completedAt: null,
    completedDays: [],
    createdAt: 1,
    updatedAt: 1,
    deletedAt: null,
    ...overrides,
  };
}

const brief = (s: Schedule, today: string) => {
  const u = urgencyOf(s, today);
  return [u.base, u.boost, u.current, u.reason];
};

// ---- 各档触发 ----
check('没到任何触发点', brief(schedule(), '2026-12-08'), [5, 0, 5, null]);
check('任务过半 +1', brief(schedule(), '2026-12-13'), [5, 1, 6, 'half']);
check('剩余 2 天 +1', brief(schedule(), '2026-12-15'), [5, 1, 6, 'left-2']);
check('剩余 1 天 +2', brief(schedule(), '2026-12-16'), [5, 2, 7, 'left-1']);
check('到期当天 +3', brief(schedule(), '2026-12-17'), [5, 3, 8, 'due']);
check('已过期按最低', brief(schedule(), '2026-12-18'), [5, 0, 1, 'overdue']);
check('不叠加：过半 + 剩余 1 天取大', urgencyOf(schedule(), '2026-12-16').boost, 2);

// ---- 封顶 ----
check('封顶 10', urgencyOf(schedule({ priority: 9 }), '2026-12-17').current, 10);
check('本来就是 10', urgencyOf(schedule({ priority: 10 }), '2026-12-17').current, 10);

// ---- 不参与提升 ----
check('未开始', brief(schedule({ startDate: '2026-12-20', durationDays: 5 }), '2026-12-08'), [5, 0, 5, null]);
check('每天打卡', brief(schedule({ completionMode: 'daily' }), '2026-12-17'), [5, 0, 5, null]);
check('已完成', brief(schedule({ completedAt: 5 }), '2026-12-17'), [5, 0, 5, null]);
check('已删除', brief(schedule({ deletedAt: 5 }), '2026-12-17'), [5, 0, 5, null]);

// ---- 过半日 ----
check('5 天任务过半在第 3 天', halfDateOf(schedule({ durationDays: 5 })), '2026-12-10');
check('3 天任务过半在第 2 天', halfDateOf(schedule({ durationDays: 3 })), '2026-12-09');
check('1 天任务就是当天', halfDateOf(schedule({ durationDays: 1 })), '2026-12-08');

// ---- 详情文案 ----
check('未提升', urgencyTextOf(urgencyOf(schedule(), '2026-12-08')), '5 级');
check(
  '提升后',
  urgencyTextOf(urgencyOf(schedule(), '2026-12-16')),
  '初始 5 级 → 当前 7 级（剩余 1 天 · 自动 +2）',
);
check(
  '封顶时的文案',
  urgencyTextOf(urgencyOf(schedule({ priority: 10 }), '2026-12-17')),
  '10 级（今天到期 · 自动 +3，已到最高）',
);
check('过期文案', urgencyTextOf(urgencyOf(schedule(), '2026-12-18')), '已过期 · 按最低显示');

if (failed > 0) {
  throw new Error(`${failed} 项未通过`);
}
console.log('全部通过');
