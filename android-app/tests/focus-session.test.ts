import assert from 'node:assert/strict';
import {
  FOCUS_DONE_SESSIONS_KEY,
  FOCUS_SESSION_KEY,
  clearFocusSession,
  createPausedSession,
  createRunningSession,
  focusSessionCreditDay,
  focusTimerEndNotification,
  markFocusSessionDone,
  readFocusKeepScreenOn,
  readFocusSession,
  remainingSecondsFor,
  sanitizeFocusSession,
  writeFocusKeepScreenOn,
  writeFocusSession,
} from '../src/lib/focus-session.ts';
import type { FocusSessionStore } from '../src/lib/focus-session.ts';

function memoryStore(): FocusSessionStore & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (k) => (data.has(k) ? (data.get(k) as string) : null),
    setItem: (k, v) => {
      data.set(k, String(v));
    },
    removeItem: (k) => {
      data.delete(k);
    },
  };
}

const store = memoryStore();
const now = 1_700_000_000_000;

// 1. 运行会话写盘后能恢复，剩余秒按 endAt 差值向上取整
const running = createRunningSession({
  id: 's1',
  mode: 'focus',
  seconds: 25 * 60,
  totalSeconds: 25 * 60,
  plannedMinutes: 25,
  now,
});
writeFocusSession(running, store);
const restored = readFocusSession(now + 65_000, store);
assert.ok(restored);
assert.equal(restored.id, 's1');
assert.equal(restored.status, 'running');
assert.equal(remainingSecondsFor(restored, now + 65_000), 25 * 60 - 65);

// 2. 暂停会话存 remainingSeconds、endAt 为 null；恢复后切回运行复用同一 id
const paused = createPausedSession(running, {
  mode: 'focus',
  remainingSeconds: 812,
  totalSeconds: 25 * 60,
  plannedMinutes: 25,
  now: now + 90_000,
});
assert.equal(paused.endAt, null);
assert.equal(paused.id, 's1');
writeFocusSession(paused, store);
assert.equal(readFocusSession(now + 120_000, store)?.status, 'paused');
assert.equal(focusTimerEndNotification(paused, now + 120_000), null);

// 3. 进程重启恢复已完成会话：标记去重只在第一次成功
store.setItem(FOCUS_SESSION_KEY, JSON.stringify({ ...running, endAt: now + 1000 }));
assert.equal(markFocusSessionDone('s1', store), true);
assert.equal(markFocusSessionDone('s1', store), false);
const store2 = memoryStore();
store2.data.set(FOCUS_DONE_SESSIONS_KEY, store.getItem(FOCUS_DONE_SESSIONS_KEY) as string);
assert.equal(markFocusSessionDone('s1', store2), false);

clearFocusSession(store);
assert.equal(readFocusSession(now + 120_000, store), null);

// 4. 脏数据 / 超 24 小时残留会话丢弃
assert.equal(sanitizeFocusSession({ id: 'x', mode: 'bad' }, now), null);
assert.equal(
  sanitizeFocusSession({ ...running, updatedAt: now - 25 * 3600 * 1000 }, now),
  null,
);

// 5. 系统通知内容：专注 / 休息标题区分、结束时间准确
const future = createRunningSession({
  mode: 'rest',
  seconds: 300,
  totalSeconds: 300,
  plannedMinutes: 5,
  now,
});
const payload = focusTimerEndNotification(future, now);
assert.ok(payload);
assert.equal(payload.at, now + 300_000);
assert.match(payload.title, /休息结束/);

// 6. 常亮开关默认开
assert.equal(readFocusKeepScreenOn(memoryStore()), true);
writeFocusKeepScreenOn(false, store);
assert.equal(readFocusKeepScreenOn(store), false);

// 7. 跨天恢复补记归属日期：按 endAt 所在自然日，而不是打开 App 的 today
const lateNight = createRunningSession({
  mode: 'focus',
  seconds: 25 * 60,
  totalSeconds: 25 * 60,
  plannedMinutes: 25,
  now: new Date(2026, 11, 30, 23, 0, 0).getTime(),
});
assert.equal(focusSessionCreditDay(lateNight, '2026-12-31'), '2026-12-30');
const pausedNight = createPausedSession(lateNight, {
  mode: 'focus',
  remainingSeconds: 600,
  totalSeconds: 25 * 60,
  plannedMinutes: 25,
  now: new Date(2026, 11, 30, 23, 15, 0).getTime(),
});
assert.equal(focusSessionCreditDay(pausedNight, '2026-12-31'), '2026-12-31');
assert.equal(focusSessionCreditDay(null, '2026-12-31'), '2026-12-31');
assert.equal(sanitizeFocusSession({ ...lateNight, endAt: 1e20 }, now + 1000), null);
assert.equal(focusSessionCreditDay({ ...lateNight, endAt: 1e20 }, '2026-12-31'), '2026-12-31');

console.log('focus-session.test.ts: OK');
