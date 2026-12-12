import {
  buildScheduleDetail,
  dailyProgress,
  nextReminderTextOf,
  reminderTextOf,
  scheduleStatus,
} from '../src/lib/schedule-detail.ts';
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

const base = {
  title: 'x',
  details: '',
  priority: 5 as const,
  reminder: { enabled: false, timing: 'same-day', time: '09:00', status: 'off' } as const,
  createdAt: 0,
  updatedAt: 0,
  deletedAt: null,
};

function make(overrides: Partial<Schedule>): Schedule {
  return {
    ...base,
    id: 's1',
    startDate: '2026-12-07',
    durationDays: 1,
    completionMode: 'once',
    completedAt: null,
    completedDays: [],
    ...overrides,
  };
}

// ---- 整体完成 ----
check('单日就是今天', scheduleStatus(make({}), '2026-12-07'), {
  label: '进行中',
  detail: '就是今天',
  tone: 'active',
});

check('多日显示第几天', scheduleStatus(make({ durationDays: 5 }), '2026-12-09'), {
  label: '进行中',
  detail: '第 3/5 天',
  tone: 'active',
});

check('明天开始', scheduleStatus(make({ startDate: '2026-12-08' }), '2026-12-07'), {
  label: '未开始',
  detail: '明天开始',
  tone: 'pending',
});

check('还有几天开始', scheduleStatus(make({ startDate: '2026-12-12' }), '2026-12-07'), {
  label: '未开始',
  detail: '还有 5 天开始',
  tone: 'pending',
});

check(
  '过期显示原定结束日',
  scheduleStatus(make({ startDate: '2026-12-01', durationDays: 3 }), '2026-12-07'),
  { label: '已过期', detail: '原定 12 月 3 日 结束', tone: 'expired' },
);

// 完成时间用本机时区格式化，测试环境是 UTC，所以固定一个已知时刻
const doneAt = new Date(2026, 11, 7, 21, 5).getTime();
check('已完成带完成时间', scheduleStatus(make({ completedAt: doneAt }), '2026-12-20'), {
  label: '已完成',
  detail: '完成于 12 月 7 日 21:05',
  tone: 'done',
});

// ---- 每天打卡 ----
const daily = make({
  id: 'daily',
  startDate: '2026-12-07',
  durationDays: 7,
  completionMode: 'daily',
  completedDays: ['2026-12-07', '2026-12-08', '2026-12-20'],
});

check('打卡进度只算区间内', dailyProgress(daily), { done: 2, total: 7 });
check('今天已打卡', scheduleStatus(daily, '2026-12-08'), {
  label: '今天已打卡',
  detail: '第 2/7 天 · 已打卡 2 天',
  tone: 'active',
});
check('今天还没打卡', scheduleStatus(daily, '2026-12-09'), {
  label: '今天还没打卡',
  detail: '第 3/7 天 · 已打卡 2 天',
  tone: 'active',
});
check('打卡未开始', scheduleStatus(daily, '2026-12-05'), {
  label: '未开始',
  detail: '还有 2 天开始',
  tone: 'pending',
});
check('打卡结束', scheduleStatus(daily, '2026-12-15'), {
  label: '已结束',
  detail: '打卡 2/7 天',
  tone: 'expired',
});

// ---- 提醒 ----
check('提醒关闭', reminderTextOf(make({})), '关闭');
check(
  '整体完成：倒计时提醒',
  reminderTextOf(
    make({ reminder: { enabled: true, timing: 'same-day', time: '21:00', status: 'scheduled' } }),
  ),
  '倒计时 3 天 · 21:00',
);
check(
  '每天打卡：每天提醒',
  reminderTextOf({
    ...daily,
    reminder: { enabled: true, timing: 'same-day', time: '09:00', status: 'scheduled' },
  }),
  '每天 09:00',
);

const nowBeforeReminder = new Date(2026, 11, 7, 7, 0).getTime();
const reminderOnce = make({
  reminder: { enabled: true, timing: 'same-day', time: '09:00', status: 'scheduled' },
});
check(
  '下一次提醒：今天到期',
  nextReminderTextOf(reminderOnce, '2026-12-07', nowBeforeReminder),
  '今天 09:00',
);
check(
  '下一次提醒：时间已过就没有了',
  nextReminderTextOf(reminderOnce, '2026-12-07', new Date(2026, 11, 7, 10, 0).getTime()),
  null,
);
check(
  '已完成不再提醒',
  nextReminderTextOf({ ...reminderOnce, completedAt: doneAt }, '2026-12-07', nowBeforeReminder),
  null,
);

// ---- 紧急度自动提升 ----
check('剩余 2 天自动 +1', buildScheduleDetail(make({ durationDays: 3 }), '2026-12-07').urgencyText, '初始 5 级 → 当前 6 级（剩余 2 天 · 自动 +1）');
check('今天到期自动 +3', buildScheduleDetail(make({}), '2026-12-07').urgencyText, '初始 5 级 → 当前 8 级（今天到期 · 自动 +3）');
check(
  '已过期按最低显示',
  buildScheduleDetail(make({ startDate: '2026-12-01', durationDays: 3 }), '2026-12-07').urgencyText,
  '已过期 · 按最低显示',
);
check('打卡任务不提升', buildScheduleDetail(daily, '2026-12-08').urgencyText, '5 级');

// ---- 详情整体 ----
const detail = buildScheduleDetail(
  make({
    startDate: '2026-12-07',
    durationDays: 3,
    createdAt: new Date(2026, 11, 1, 8, 30).getTime(),
    updatedAt: new Date(2026, 11, 2, 19, 0).getTime(),
  }),
  '2026-12-07',
);
check('详情开始日带星期', detail.startText, '2026 年 12 月 7 日 周一');
check('详情结束日', detail.endText, '2026 年 12 月 9 日 周三');
check('详情时长', detail.durationText, '3 天');
check('详情完成方式', detail.modeText, '整体完成');
check('整体完成没有打卡进度', detail.progress, null);
check('详情落款', detail.footText, '创建于 12 月 1 日 08:30 · 最后修改 12 月 2 日 19:00');

const single = buildScheduleDetail(make({}), '2026-12-07');
check('单日不显示结束日', single.endText, null);

const dailyDetail = buildScheduleDetail(daily, '2026-12-08');
check('打卡详情带进度', dailyDetail.progress, { done: 2, total: 7 });
check('打卡详情完成方式', dailyDetail.modeText, '每天打卡');

console.log(failed === 0 ? '\n全部通过' : `\n${failed} 项失败`);
if (failed > 0) throw new Error(`${failed} 项未通过`);
