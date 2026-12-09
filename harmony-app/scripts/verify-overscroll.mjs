// 用 CDP 发真实触摸事件，验证越界缓冲：不接管正常滚动、贴边才拖出、回弹归零、不污染 scrollTop
import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const URL = process.argv[2] ?? 'http://localhost:5173/';
const port = 9555;
const profile = mkdtempSync(join(tmpdir(), 'qd-ov-'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const chrome = spawn(
  CHROME,
  ['--headless=new', '--disable-gpu', '--no-first-run', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, 'about:blank'],
  { stdio: 'ignore' },
);

let wsUrl;
for (let i = 0; i < 60; i++) {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/json/list`);
    const list = await res.json();
    const page = list.find((t) => t.type === 'page');
    if (page?.webSocketDebuggerUrl) {
      wsUrl = page.webSocketDebuggerUrl;
      break;
    }
  } catch {
    /* 还没起来 */
  }
  await sleep(200);
}

const ws = new WebSocket(wsUrl);
await new Promise((res, rej) => {
  ws.addEventListener('open', res, { once: true });
  ws.addEventListener('error', rej, { once: true });
});

let seq = 0;
const pending = new Map();
ws.addEventListener('message', (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id && pending.has(m.id)) {
    const { resolve, reject } = pending.get(m.id);
    pending.delete(m.id);
    if (m.error) reject(new Error(m.error.message));
    else resolve(m.result);
  }
});
const send = (method, params = {}) =>
  new Promise((resolve, reject) => {
    const id = ++seq;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });

const evaluate = async (expression) => {
  const { result, exceptionDetails } = await send('Runtime.evaluate', {
    expression,
    awaitPromise: true,
    returnByValue: true,
  });
  if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? 'evaluate failed');
  return result.value;
};

/** 与 src/lib/overscroll.ts 的 OVERSCROLL_MAX 保持一致 */
const MAX = 96;

let failed = 0;
const check = (name, actual, expected) => {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (!ok) {
    failed += 1;
    console.log(`✗ ${name}\n  实际: ${JSON.stringify(actual)}\n  期望: ${JSON.stringify(expected)}`);
  } else {
    console.log(`✓ ${name}`);
  }
};

await send('Page.enable');
await send('Runtime.enable');
await send('Emulation.setDeviceMetricsOverride', {
  width: 390,
  height: 844,
  deviceScaleFactor: 2,
  mobile: true,
});
await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 });
await send('Page.navigate', { url: URL });
await sleep(2500);

// 注入足够多的日程，让 .main 真的能滚动
await evaluate(`(async () => {
  const open = () => new Promise((res) => {
    const r = indexedDB.open('quick-do', 4);
    r.onsuccess = () => res(r.result);
    r.onerror = () => res(null);
    r.onsupports = () => res(null);
  });
  const db = await open();
  if (!db) return 'no-db';
  const names = Array.from(db.objectStoreNames);
  if (!names.includes('schedules')) return 'no-store:' + names.join(',');
  const now = Date.now();
  const iso = (offset) => {
    const d = new Date();
    d.setDate(d.getDate() + offset);
    return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-');
  };
  await new Promise((res) => {
    const tx = db.transaction('schedules', 'readwrite');
    const store = tx.objectStore('schedules');
    for (let i = 0; i < 40; i++) {
      store.put({
        id: 'ov-' + i,
        title: '越界测试日程 ' + i,
        startDate: iso(0),
        durationDays: 1,
        priority: 5,
        createdAt: now - i * 1000,
        updatedAt: now,
        reminder: { enabled: false, timing: 'start-day-9', time: '09:00', status: 'off' },
      });
    }
    tx.oncomplete = () => res(true);
    tx.onerror = () => res(false);
  });
  return 'seeded';
})()`);
await send('Page.reload');
await sleep(2000);

const metrics = () =>
  evaluate(`(() => {
    const el = document.querySelector('.main');
    if (!el) return null;
    const view = el.querySelector('.view');
    const shift = Number.parseFloat(getComputedStyle(view).translate.split(' ')[1]) || 0;
    return {
      scrollTop: Math.round(el.scrollTop),
      clientHeight: el.clientHeight,
      scrollHeight: el.scrollHeight,
      shift,
      emptyText: el.querySelector('.empty-text')?.textContent,
      emptyTop: el.querySelector('.empty-text')?.getBoundingClientRect().top,
    };
  })()`);

const state = await metrics();
console.log('初始:', JSON.stringify(state));
check('.main 存在且内容可滚动', state !== null && state.scrollHeight > state.clientHeight, true);

// 发一串触摸事件：x 固定在中间，y 从 fromY 走到 toY
const swipe = async (fromY, toY, steps = 12) => {
  const x = 195;
  await send('Input.dispatchTouchEvent', {
    type: 'touchStart',
    touchPoints: [{ x, y: fromY }],
  });
  for (let i = 1; i <= steps; i++) {
    await send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: [{ x, y: fromY + ((toY - fromY) * i) / steps }],
    });
    await sleep(16);
  }
  const mid = await metrics();
  await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  return mid;
};

// ---------- 1. 顶部继续下拉：应该拖出一段 ----------
const topMid = await swipe(300, 520);
console.log('顶部下拉中:', JSON.stringify(topMid));
check('顶部下拉时内容下移', topMid.shift > 0, true);
check('顶部越界不拨动 scrollTop（保持 0）', topMid.scrollTop, 0);
check('越界距离有上限', topMid.shift <= MAX, true);

await sleep(600);
const topAfter = await metrics();
console.log('回弹后:', JSON.stringify(topAfter));
check('回弹后位移归零', topAfter.shift, 0);
check('回弹后 scrollTop 仍是 0', topAfter.scrollTop, 0);

// ---------- 2. 中间位置滑动：不该被接管（正常滚动照旧） ----------
await evaluate(`document.querySelector('.main').scrollTop = 300`);
await sleep(150);
const before = await metrics();
const midSwipe = await swipe(500, 300);
console.log('中间上滑中:', JSON.stringify(midSwipe));
check('中间位置滑动没有越界位移', midSwipe.shift, 0);
check('中间位置上滑时列表继续滚动', midSwipe.scrollTop > before.scrollTop, true);
await sleep(600);

// ---------- 3. 底部继续上推 ----------
await evaluate(`(() => {
  const el = document.querySelector('.main');
  el.scrollTop = el.scrollHeight;
})()`);
await sleep(200);
const atBottom = await metrics();
console.log('滚到底:', JSON.stringify(atBottom));

const bottomMid = await swipe(500, 300);
console.log('底部上推中:', JSON.stringify(bottomMid));
check('底部上推时内容上移', bottomMid.shift < 0, true);
check('底部上推时越界距离有上限', Math.abs(bottomMid.shift) <= MAX, true);
check('上推时列表滚动位置保持在底部', bottomMid.scrollTop, atBottom.scrollTop);

// 松手后趁回弹还在进行时切页，保存的仍是实际列表位置。
const selectTab = (name) => evaluate(`Array.from(document.querySelectorAll('button.nav-tab'))
  .find((tab) => tab.textContent.trim() === ${JSON.stringify(name)})?.click()`);
await selectTab('备忘');
await sleep(450);
const emptyMemo = await metrics();
check('备忘页确实没有内容可滚动', emptyMemo.emptyText === '还没有备忘'
  && emptyMemo.scrollHeight === emptyMemo.clientHeight, true);
const emptyMemoUp = await swipe(550, 300);
check('空备忘上推时占位文字上移至少 40px', emptyMemo.emptyTop - emptyMemoUp.emptyTop >= 40, true);
check('空备忘上推时 scrollTop 保持 0', emptyMemoUp.scrollTop, 0);
await sleep(450);
const emptyMemoAfter = await metrics();
check('空备忘松手后文字回到原位', Math.abs(emptyMemoAfter.emptyTop - emptyMemo.emptyTop) < 1, true);
const emptyMemoDown = await swipe(300, 550);
check('空备忘下拉时占位文字下移至少 40px', emptyMemoDown.emptyTop - emptyMemo.emptyTop >= 40, true);

await selectTab('今天');
await sleep(450);
const bottomAfter = await metrics();
console.log('底部回弹后:', JSON.stringify(bottomAfter));
check('切回列表后位移归零', bottomAfter.shift, 0);
check('切回列表后恢复到原来的底部位置', bottomAfter.scrollTop, atBottom.scrollTop);

// ---------- 4. 点击不受影响 ----------
await evaluate(`document.querySelector('.main').scrollTop = 0`);
await sleep(200);
// 点击区域在 .row-open 上（.row 只是容器），用真实坐标点一下更接近用户操作
const clickResult = await evaluate(`(() => {
  const target = document.querySelector('.row-open') || document.querySelector('.row');
  if (!target) return 'no-row';
  const rect = target.getBoundingClientRect();
  return JSON.stringify({ x: Math.round(rect.left + rect.width / 2), y: Math.round(rect.top + rect.height / 2) });
})()`);
check('找到可点击的列表行', clickResult !== 'no-row', true);
const point = JSON.parse(clickResult);
await send('Input.dispatchTouchEvent', {
  type: 'touchStart',
  touchPoints: [{ x: point.x, y: point.y }],
});
await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
await sleep(600);
const sheetOpen = await evaluate(`!!document.querySelector('.sheet')`);
check('真实触摸点击列表行仍能打开面板', sheetOpen, true);

// ---------- 5. reduced-motion 下直接归零 ----------
await send('Emulation.setEmulatedMedia', {
  features: [{ name: 'prefers-reduced-motion', value: 'reduce' }],
});
await evaluate(`document.querySelector('.sheet-close')?.click()`);
await sleep(400);
await evaluate(`document.querySelector('.main').scrollTop = 0`);
await sleep(200);
await swipe(300, 520);
await sleep(120);
const reduced = await metrics();
console.log('reduced-motion 松手后:', JSON.stringify(reduced));
check('reduced-motion 下立即归零', reduced.shift, 0);

console.log(failed === 0 ? '\n全部通过' : `\n${failed} 项失败`);
ws.close();
chrome.kill();
process.exit(failed === 0 ? 0 : 1);
