// 全局默认提醒策略：配置读写（localStorage mock）与 buildDefaultReminder 规则
import {
  REMINDER_DEFAULTS_STORAGE_KEY,
  buildDefaultReminder,
  defaultReminderDefaults,
  isValidTimeText,
  normalizeReminderDefaults,
  parseReminderDefaults,
  readReminderDefaults,
  resolveSmartTiming,
  writeReminderDefaults,
} from '../src/lib/reminder-defaults.ts';
import type { ReminderDefaults } from '../src/lib/reminder-defaults.ts';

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

/* ---------- localStorage mock（node 里没有 DOM storage） ---------- */
const store = new Map<string, string>();
(globalThis as unknown as { localStorage: Storage }).localStorage = {
  getItem: (k: string) => (store.has(k) ? (store.get(k) as string) : null),
  setItem: (k: string, v: string) => void store.set(k, String(v)),
  removeItem: (k: string) => void store.delete(k),
  clear: () => void store.clear(),
  key: (i: number) => {
    const keys = Array.from(store.keys());
    return i >= 0 && i < keys.length ? (keys[i] as string) : null;
  },
  get length() {
    return store.size;
  },
};

function customDefaults(): ReminderDefaults {
  // 两个时间字段用不同值，验证取值不会串
  return {
    autoEnable: true,
    dailyTime: '21:30',
    deadlineTime: '08:15',
    deadlineTiming: 'smart-urgent',
  };
}

/* ---------- 默认值 ---------- */
{
  check('默认策略四项', defaultReminderDefaults(), {
    autoEnable: true,
    dailyTime: '09:00',
    deadlineTime: '09:00',
    deadlineTiming: 'smart-urgent',
  });
}

/* ---------- 时间格式校验 ---------- */
{
  check('09:00 合法', isValidTimeText('09:00'), true);
  check('21:30 合法', isValidTimeText('21:30'), true);
  check('23:59 合法', isValidTimeText('23:59'), true);
  check('9:00 不合法（两位小时）', isValidTimeText('9:00'), false);
  check('24:00 不合法（小时越界）', isValidTimeText('24:00'), false);
  check('09:60 不合法（分钟越界）', isValidTimeText('09:60'), false);
  check('09:0 不合法（一位分钟）', isValidTimeText('09:0'), false);
  check('早上 不合法（非时间）', isValidTimeText('早上'), false);
  check('数字不合法', isValidTimeText(9), false);
}

/* ---------- 逐字段回退 ---------- */
{
  check('非对象输入回退默认', normalizeReminderDefaults('x'), defaultReminderDefaults());
  check('null 回退默认', normalizeReminderDefaults(null), defaultReminderDefaults());
  check('数组回退默认', normalizeReminderDefaults([1, 2]), defaultReminderDefaults());
  check(
    '字段类型错逐项回退',
    normalizeReminderDefaults({
      autoEnable: 'yes',
      dailyTime: '9:00',
      deadlineTime: '25:00',
      deadlineTiming: 'foo',
    }),
    defaultReminderDefaults(),
  );
  check(
    '部分有效部分无效：有效的保留、无效的回退',
    normalizeReminderDefaults({
      autoEnable: false,
      dailyTime: '12:30',
      deadlineTime: 'bad',
      deadlineTiming: 'one-day-before',
    }),
    {
      autoEnable: false,
      dailyTime: '12:30',
      deadlineTime: '09:00',
      deadlineTiming: 'one-day-before',
    },
  );
}

/* ---------- 原文解析 ---------- */
{
  check('null 解析为 null', parseReminderDefaults(null), null);
  check('空串解析为 null', parseReminderDefaults(''), null);
  check('坏 JSON 解析为 null', parseReminderDefaults('{not json'), null);
  check('数字 JSON 走逐字段回退', parseReminderDefaults('42'), defaultReminderDefaults());
  check(
    '合法 JSON 正常解析',
    parseReminderDefaults('{"autoEnable":false,"dailyTime":"12:30","deadlineTime":"18:45","deadlineTiming":"same-day"}'),
    {
      autoEnable: false,
      dailyTime: '12:30',
      deadlineTime: '18:45',
      deadlineTiming: 'same-day',
    },
  );
}

/* ---------- smart-urgent 节点判定 ---------- */
{
  // 需求原文：优先级 8–10 级或周期 ≥ 3 天 → 提前 1 天；其余 → 当天
  check('紧急度 8（下界）提前 1 天', resolveSmartTiming(8, 1), 'prev-day');
  check('紧急度 10（上界）提前 1 天', resolveSmartTiming(10, 30), 'prev-day');
  check('周期 3 天（下界）提前 1 天', resolveSmartTiming(5, 3), 'prev-day');
  check('紧急度 7 + 2 天：当天', resolveSmartTiming(7, 2), 'same-day');
  check('紧急度 1 + 1 天：当天', resolveSmartTiming(1, 1), 'same-day');
}

/* ---------- buildDefaultReminder ---------- */
{
  const d = customDefaults();
  check(
    '每天打卡：取 dailyTime、当天起、每天提醒',
    buildDefaultReminder('daily', 5, 14, d),
    { enabled: true, timing: 'same-day', time: '21:30', status: 'pending' },
  );
  check(
    '整体完成 + smart-urgent + 紧急度 5 + 1 天：当天、取 deadlineTime',
    buildDefaultReminder('once', 5, 1, d),
    { enabled: true, timing: 'same-day', time: '08:15', status: 'pending' },
  );
  check(
    '整体完成 + smart-urgent + 紧急度 9：提前 1 天',
    buildDefaultReminder('once', 9, 1, d),
    { enabled: true, timing: 'prev-day', time: '08:15', status: 'pending' },
  );
  check(
    '整体完成 + smart-urgent + 周期 3 天：提前 1 天',
    buildDefaultReminder('once', 3, 3, d),
    { enabled: true, timing: 'prev-day', time: '08:15', status: 'pending' },
  );
  check(
    '整体完成 + 到期当天：当天',
    buildDefaultReminder('once', 9, 30, { ...d, deadlineTiming: 'same-day' }),
    { enabled: true, timing: 'same-day', time: '08:15', status: 'pending' },
  );
  check(
    '整体完成 + 提前 1 天：提前 1 天',
    buildDefaultReminder('once', 1, 1, { ...d, deadlineTiming: 'one-day-before' }),
    { enabled: true, timing: 'prev-day', time: '08:15', status: 'pending' },
  );
  check(
    'autoEnable 关闭：默认不开提醒',
    buildDefaultReminder('daily', 5, 3, { ...d, autoEnable: false }),
    { enabled: false, timing: 'same-day', time: '21:30', status: 'off' },
  );
  check(
    '不传 defaults 用全局默认',
    buildDefaultReminder('once', 5, 1),
    { enabled: true, timing: 'same-day', time: '09:00', status: 'pending' },
  );
  check(
    '持续天数无效按 1 天算（smart-urgent 不触发提前）',
    buildDefaultReminder('once', 5, Number.NaN, d),
    { enabled: true, timing: 'same-day', time: '08:15', status: 'pending' },
  );
  check(
    '持续天数 0 按 1 天算',
    buildDefaultReminder('once', 5, 0, d),
    { enabled: true, timing: 'same-day', time: '08:15', status: 'pending' },
  );
  check(
    '持续天数 2.9 取整为 2 天：当天',
    buildDefaultReminder('once', 5, 2.9, d),
    { enabled: true, timing: 'same-day', time: '08:15', status: 'pending' },
  );
}

/* ---------- localStorage 读写 ---------- */
{
  store.clear();
  check('无记录时读默认', readReminderDefaults(), defaultReminderDefaults());

  const d: ReminderDefaults = {
    autoEnable: false,
    dailyTime: '07:45',
    deadlineTime: '22:10',
    deadlineTiming: 'one-day-before',
  };
  writeReminderDefaults(d);
  check('写入后读回一致', readReminderDefaults(), d);
  check(
    '落盘原文在预期键上',
    store.has(REMINDER_DEFAULTS_STORAGE_KEY),
    true,
  );

  store.set(REMINDER_DEFAULTS_STORAGE_KEY, 'garbage');
  check('存储损坏时读默认', readReminderDefaults(), defaultReminderDefaults());

  store.clear();
  writeReminderDefaults({ autoEnable: true, dailyTime: 'bad', deadlineTime: '09:00', deadlineTiming: 'same-day' });
  check(
    '写入非法时间被纠正后再落盘',
    readReminderDefaults(),
    { autoEnable: true, dailyTime: '09:00', deadlineTime: '09:00', deadlineTiming: 'same-day' },
  );
}

if (failed > 0) {
  throw new Error(`${failed} 项未通过`);
}
console.log('全部通过');