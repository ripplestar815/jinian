// 用 CDP 驱动无头 Chrome：注入示例数据并截取关键界面
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const URL = process.argv[2] ?? 'http://localhost:5173/';
const OUT = process.argv[3] ?? join(process.cwd(), '.shots');
const WIDTH = Number(process.argv[4] ?? 390);
const SCHEME = process.argv[5] ?? 'light';
/** 像素密度：默认 2 倍；给应用市场截图用 3 倍（390×844 → 1170×2532） */
const SCALE = Number(process.argv[6] ?? 2);
/** 视口高度（CSS px）：华为素材规范要求竖屏 9:16，360×640 @3 正好 1080×1920 */
const HEIGHT = Number(process.argv[7] ?? 844);
const port = 9333;
const profile = mkdtempSync(join(tmpdir(), 'qdo-'));

const OUT_DIR = resolve(OUT);
mkdirSync(OUT_DIR, { recursive: true });

const chrome = spawn(
  CHROME,
  [
    '--headless=new',
    '--disable-gpu',
    '--hide-scrollbars',
    '--no-first-run',
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${profile}`,
    'about:blank',
  ],
  { stdio: 'ignore' },
);

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function getWsUrl() {
  for (let i = 0; i < 60; i++) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/list`);
      const list = await res.json();
      const page = list.find((target) => target.type === 'page');
      if (page?.webSocketDebuggerUrl) return page.webSocketDebuggerUrl;
    } catch {
      /* 还没起来 */
    }
    await sleep(200);
  }
  throw new Error('Chrome 调试端口未就绪');
}

const wsUrl = await getWsUrl();
const ws = new WebSocket(wsUrl);
await new Promise((resolve, reject) => {
  ws.addEventListener('open', resolve, { once: true });
  ws.addEventListener('error', reject, { once: true });
});

let seq = 0;
const pending = new Map();
const logs = [];

ws.addEventListener('message', (event) => {
  const message = JSON.parse(event.data);
  if (message.id && pending.has(message.id)) {
    const { resolve, reject } = pending.get(message.id);
    pending.delete(message.id);
    message.error ? reject(new Error(message.error.message)) : resolve(message.result);
  } else if (message.method === 'Runtime.consoleAPICalled') {
    logs.push(message.params.args.map((arg) => arg.value ?? arg.description).join(' '));
  } else if (message.method === 'Runtime.exceptionThrown') {
    logs.push(
      'EXCEPTION ' + (message.params.exceptionDetails.exception?.description || ''),
    );
  }
});

function send(method, params = {}) {
  const id = ++seq;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });
}

async function evaluate(expression) {
  const { result, exceptionDetails } = await send('Runtime.evaluate', {
    expression,
    awaitPromise: true,
    returnByValue: true,
  });
  if (exceptionDetails) {
    throw new Error(exceptionDetails.exception?.description ?? 'eval failed');
  }
  return result.value;
}

async function shot(name) {
  const { data } = await send('Page.captureScreenshot', { format: 'png', fromSurface: true });
  writeFileSync(join(OUT_DIR, `${name}.png`), Buffer.from(data, 'base64'));
  console.log('shot', name);
}

function svgPhoto(sky, hill, sun) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="480" height="360" viewBox="0 0 480 360">
    <rect width="480" height="360" fill="${sky}"/>
    <circle cx="360" cy="96" r="42" fill="${sun}"/>
    <path d="M0 290 110 170 190 258 280 140 400 280 480 210 480 360 0 360Z" fill="${hill}"/>
    <path d="M0 330 140 250 240 320 350 235 480 310 480 360 0 360Z" fill="#7cd06a" opacity=".55"/>
    <path d="M70 86q24-22 48 0" stroke="#b3382a" fill="none" stroke-width="4" stroke-linecap="round"/>
  </svg>`;
  return 'data:image/svg+xml;base64,' + Buffer.from(svg).toString('base64');
}

const photoA = svgPhoto('#ffe9cf', '#b9ecd2', '#ffd24d');
const photoB = svgPhoto('#c3dcff', '#dccdff', '#fffdf6');

const bgSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="1200" viewBox="0 0 800 1200">
  <rect width="800" height="1200" fill="#ffe9cf"/>
  <circle cx="610" cy="210" r="120" fill="#ffd24d"/>
  <path d="M0 900 220 560 400 820 560 500 800 900 800 1200 0 1200Z" fill="#b9ecd2"/>
  <path d="M0 1040 260 780 480 1010 640 820 800 980 800 1200 0 1200Z" fill="#7cd06a" opacity=".65"/>
</svg>`;

await send('Page.enable');
await send('Runtime.enable');
await send('Emulation.setDeviceMetricsOverride', {
  width: WIDTH,
  height: HEIGHT,
  deviceScaleFactor: SCALE,
  mobile: true,
});
await send('Emulation.setEmulatedMedia', {
  features: [{ name: 'prefers-color-scheme', value: SCHEME }],
});
await send('Page.navigate', { url: URL });
await sleep(1200);

const SEED = `(async () => {
  const open = () => new Promise((resolve, reject) => {
    const req = indexedDB.open('quick-do', 4);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('schedules')) db.createObjectStore('schedules', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('memos')) db.createObjectStore('memos', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('moments')) db.createObjectStore('moments', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('recordSections')) db.createObjectStore('recordSections', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('recordEntries')) db.createObjectStore('recordEntries', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta', { keyPath: 'key' });
    };
  });
  const db = await open();
  const put = (store, value) => new Promise((resolve, reject) => {
    const tx = db.transaction(store, 'readwrite');
    tx.objectStore(store).put(value);
    tx.oncomplete = () => resolve(true);
    tx.onerror = () => reject(tx.error);
  });
  const base = { reminder: { enabled: false, timing: 'start-day-9', time: '09:00', status: 'off' } };
  const now = Date.now();
  const iso = (offset) => {
    const d = new Date();
    d.setDate(d.getDate() + offset);
    return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-');
  };
  const rows = [
    ['s10', '提交实验报告', 0, 1, 10],
    ['s9', '交课程设计报告', 2, 1, 9],
    ['s8', '期末复习 · 数据结构', 14, 7, 8],
    ['s7', '复习英语（第三周）', 0, 21, 7],
    ['s6', '背单词', 0, 10, 6],
    ['s5', '整理房间', 7, 1, 5],
    ['s4', '换隐形眼镜', 3, 1, 4],
    ['s3', '借图书馆的书', 5, 1, 3],
    ['s2', '换手机壳', 0, 1, 2],
    ['s1', '洗车', 20, 1, 1],
    ['p1', '献血', -8, 1, 5],
  ];
  for (const [id, title, offset, durationDays, priority] of rows) {
    await put('schedules', {
      ...base, id, title, startDate: iso(offset), durationDays, priority,
      details: id === 's7' ? '每天一小时，先过一遍单词表。' : '',
      completionMode: 'once', completedAt: null, completedDays: [],
      createdAt: now - 1000, updatedAt: now,
    });
  }
  await put('schedules', {
    ...base, id: 'daily1', title: '每日跑步', startDate: iso(0), durationDays: 7, priority: 5,
    details: '', completionMode: 'daily', completedAt: null, completedDays: [iso(0)],
    createdAt: now - 2000, updatedAt: now,
  });
  await put('memos', { id: 'm1', title: '', body: '下周六记得带耳机\\n放在书包侧袋', completedAt: null, createdAt: now - 500, updatedAt: now });
  await put('memos', { id: 'm2', title: 'Vibe coding 提示词', body: '先跑通数据层，再谈视觉。', completedAt: null, createdAt: now - 400, updatedAt: now - 100 });
  await put('moments', { id: 'mo1', photo: '${photoA}', photos: ['${photoA}', '${photoB}'], note: '傍晚的风把云吹成了橘子色。', createdAt: now - 3000, updatedAt: now - 3000 });
  await put('moments', { id: 'mo2', photo: '${photoB}', note: '地铁口的桂花开了，整条路都是甜的。', createdAt: now - 6000, updatedAt: now - 6000 });
  await put('recordSections', { id: 'rs1', title: '头发长度', unit: 'cm', createdAt: now - 9000, updatedAt: now - 9000, deletedAt: null });
  await put('recordSections', { id: 'rs2', title: '健身成果', unit: 'kg', createdAt: now - 8000, updatedAt: now - 8000, deletedAt: null });
  const recordRows = [
    ['r1', 'rs1', -2, 41.2, '刘海已经到眉毛了。', ['${photoA}']],
    ['r2', 'rs1', -9, 40.8, '理发前最后一次量。', ['${photoB}']],
    ['r3', 'rs2', -1, 72.4, '深蹲 60kg × 5 组，腿有点抖。', ['${photoA}', '${photoB}']],
    ['r4', 'rs2', -6, 73.1, '', []],
  ];
  for (const [id, sectionId, offset, value, text, photos] of recordRows) {
    await put('recordEntries', {
      id, sectionId, date: iso(offset), value, text, photos,
      createdAt: now - 700 + offset, updatedAt: now - 700 + offset, deletedAt: null,
    });
  }
  return 'seeded';
})()`;

console.log('seed:', await evaluate(SEED));
await send('Page.reload');
await sleep(1500);

const nav = (index) => `document.querySelectorAll('.nav-tab')[${index}].click()`;
const tab = (index) => `document.querySelectorAll('.tab')[${index}].click()`;

// ---- 今天 / 全部 / 每天打卡 ----
await shot('01-today');

// 通知点进来：__qdLaunch 应切到「今天」并高亮对应那一行
await evaluate(`window.__qdLaunch && window.__qdLaunch('{"scheduleId":"s10","date":""}')`);
await sleep(500);
console.log('通知跳转高亮:', await evaluate("!!document.querySelector('.row-flash')"));
await shot('01b-notification-jump');
await evaluate(nav(1));
await sleep(450);
await shot('02-all');
console.log(
  '每日打卡行:',
  await evaluate(
    "Array.from(document.querySelectorAll('.row')).find((r) => r.textContent.includes('每日跑步'))?.innerText.replace(/\\s+/g, ' ') ?? 'missing'",
  ),
);
await evaluate(
  "Array.from(document.querySelectorAll('.row')).find((r) => r.textContent.includes('每日跑步'))?.querySelector('.row-check')?.click()",
);
await sleep(450);
await evaluate(nav(0));
await sleep(350);
console.log('取消今日打卡后今天条数:', await evaluate("document.querySelectorAll('.row').length"));
await shot('02b-today-daily');
await evaluate(nav(1));
await sleep(350);
await evaluate(
  "Array.from(document.querySelectorAll('.row')).find((r) => r.textContent.includes('每日跑步'))?.querySelector('.row-check')?.click()",
);
await sleep(450);

// ---- 整体完成 → 已完成 → 撤销 ----
await evaluate("document.querySelector('.row-check').click()");
await sleep(450);
await evaluate(tab(1));
await sleep(450);
console.log('已完成条数:', await evaluate("document.querySelectorAll('.row').length"));
await shot('02c-completed');
await evaluate("document.querySelector('.toast button').click()");
await sleep(450);
await evaluate(tab(0));
await sleep(400);

// ---- 备忘 ----
await evaluate(nav(3));
await sleep(450);
await shot('03-memo');
console.log('备忘待办条数:', await evaluate("document.querySelectorAll('.row').length"));
await evaluate("document.querySelector('.row-check').click()");
await sleep(450);
await evaluate(tab(1));
await sleep(450);
await shot('03b-memo-completed');
await evaluate("document.querySelector('.toast button').click()");
await sleep(450);
await evaluate(tab(0));
await sleep(400);

// ---- 随感：相册墙 + 查看详情 ----
await evaluate(nav(2));
await sleep(500);
await shot('04-moments');
console.log('随感张数:', await evaluate("document.querySelectorAll('.moment-card').length"));
await evaluate("document.querySelector('.moment-card').click()");
await sleep(500);
await shot('04b-moment-detail');
console.log(
  '随感详情:',
  await evaluate(
    "JSON.stringify([document.querySelector('.moment-photos .entry-photo img')?.getAttribute('src')?.slice(0, 22), document.querySelector('#moment-note')?.value])",
  ),
);
await evaluate("document.querySelector('.sheet-close').click()");
await sleep(300);

// ---- 记录：分区卡片 → 时间线 → 新建一笔 → 删分区进回收站 → 恢复 ----
await evaluate(nav(4));
await sleep(550);
await shot('13-records');
console.log('记录分区:', await evaluate("document.querySelectorAll('.record-card').length"));

// 分区详情 → 系统返回 → 回到分区列表
await evaluate("document.querySelector('.record-card').click()");
await sleep(550);
const sectionTitle = await evaluate("document.querySelector('.head-title')?.innerText");
await evaluate('history.back()');
await sleep(550);
console.log('分区返回:', sectionTitle, '→', await evaluate("document.querySelector('.head-title')?.innerText"));

await evaluate(
  "Array.from(document.querySelectorAll('.record-card')).find((c) => c.textContent.includes('健身成果')).click()",
);
await sleep(650);
await shot('13b-record-timeline');
console.log(
  '时间线:',
  await evaluate(
    "JSON.stringify([document.querySelectorAll('.record-item').length, document.querySelector('.head-title')?.innerText, document.querySelector('.head-sub')?.innerText])",
  ),
);

// 新建一条记录：照片 + 数值 + 文字
await evaluate("document.querySelector('.record-new').click()");
await sleep(550);
const recDoc = await send('DOM.getDocument');
const { nodeId: recFile } = await send('DOM.querySelector', {
  nodeId: recDoc.root.nodeId,
  selector: '.sheet input[type=file]',
});
await send('DOM.setFileInputFiles', {
  nodeId: recFile,
  files: [join(process.cwd(), 'public', 'icon-192.png')],
});
await sleep(900);
await evaluate("document.querySelector('#record-value').focus()");
await send('Input.insertText', { text: '70.2' });
await sleep(200);
await evaluate("document.querySelector('#record-text').focus()");
await send('Input.insertText', { text: '今天加练了一组引体。' });
await sleep(300);
await shot('13c-record-sheet');
console.log(
  '表单照片数:',
  await evaluate("document.querySelectorAll('.entry-photo').length"),
);
await evaluate("document.querySelector('.sheet .btn-primary').click()");
await sleep(900);
console.log('新建记录后时间线:', await evaluate("document.querySelectorAll('.record-item').length"));

// 删分区：分区 + 3 条记录一起进回收站，再恢复
await evaluate("document.querySelector('.record-actions .btn-plain').click()");
await sleep(550);
await evaluate("document.querySelector('.btn-danger').click()");
await sleep(300);
await evaluate("document.querySelector('.btn-danger').click()");
await sleep(1100);
console.log('删分区后分区数:', await evaluate("document.querySelectorAll('.record-card').length"));

await evaluate(nav(5));
await sleep(600);
await evaluate(
  "Array.from(document.querySelectorAll('button')).find((b) => b.textContent.includes('回收站')).click()",
);
await sleep(750);
const trashRows = await evaluate("document.querySelectorAll('.trash-row').length");
await shot('13d-record-trash');
await evaluate(
  "Array.from(document.querySelectorAll('.trash-row')).find((r) => r.textContent.includes('记录分区')).querySelector('.trash-actions .chip').click()",
);
await sleep(1100);
console.log('回收站分区恢复:', trashRows, '条 →', await evaluate("document.querySelectorAll('.trash-row').length"), '条');
await evaluate("document.querySelector('.sheet-close').click()");
await sleep(550);
await evaluate(nav(4));
await sleep(550);
console.log('恢复后分区:', await evaluate("document.querySelectorAll('.record-card').length"));
await evaluate(
  "Array.from(document.querySelectorAll('.record-card')).find((c) => c.textContent.includes('健身成果')).click()",
);
await sleep(650);
console.log('恢复后时间线:', await evaluate("document.querySelectorAll('.record-item').length"));

// ---- 设置 ----
await evaluate(nav(5));
await sleep(450);
await shot('05-settings');
console.log(
  '设置数据:',
  await evaluate(
    "Array.from(document.querySelectorAll('.settings-value')).map((v) => v.textContent).join(' / ')",
  ),
);
// 自定义背景：真实的文件选择 → 压缩 → 应用到 .app，再调虚化
writeFileSync(join(OUT_DIR, 'bg.svg'), bgSvg);
const { root: settingsRoot } = await send('DOM.getDocument');
const { nodeId: bgInput } = await send('DOM.querySelector', {
  nodeId: settingsRoot.nodeId,
  selector: '.bg-file-input',
});
await send('DOM.setFileInputFiles', {
  nodeId: bgInput,
  files: [join(OUT_DIR, 'bg.svg')],
});
await sleep(1500);
console.log(
  '背景上传状态:',
  await evaluate(
    "JSON.stringify([document.querySelector('.bg-file-input')?.files?.length ?? 0, document.querySelector('.settings-block .err')?.innerText ?? '', document.querySelector('.bg-pick')?.innerText ?? ''])",
  ),
);
console.log(
  '自定义背景:',
  await evaluate(
    "JSON.stringify([document.documentElement.dataset.bg, !!document.querySelector('.bg-preview'), getComputedStyle(document.documentElement).getPropertyValue('--custom-bg-blur').trim()])",
  ),
);
await shot('05b-background');
await evaluate(`(() => {
  const el = document.querySelectorAll('.settings-slider input')[0];
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
  setter.call(el, '20');
  el.dispatchEvent(new Event('input', { bubbles: true }));
})()`);
await sleep(400);
console.log(
  '调虚化后:',
  await evaluate(
    "JSON.stringify([document.querySelectorAll('.settings-slider input')[0]?.value, getComputedStyle(document.documentElement).getPropertyValue('--custom-bg-blur').trim()])",
  ),
);
await shot('05c-background-blur');

await send('Page.reload');
await sleep(1300);
console.log(
  '刷新后背景:',
  await evaluate(
    "JSON.stringify([document.documentElement.dataset.bg ?? 'default', getComputedStyle(document.documentElement).getPropertyValue('--custom-bg-blur').trim()])",
  ),
);
await shot('05d-background-reload');
await evaluate(nav(5));
await sleep(450);
await evaluate(
  "Array.from(document.querySelectorAll('.settings-block .btn-plain')).find((b) => b.textContent.includes('恢复默认'))?.click()",
);
await sleep(400);
console.log('恢复默认背景:', await evaluate("document.documentElement.dataset.bg ?? 'default'"));

await evaluate(
  "Array.from(document.querySelectorAll('.settings-chips .chip')).find((b) => b.textContent === '深色').click()",
);
await sleep(300);
console.log('设置深色:', await evaluate("document.documentElement.dataset.theme"));
await evaluate(
  "Array.from(document.querySelectorAll('.settings-chips .chip')).find((b) => b.textContent === '跟随系统').click()",
);
await sleep(300);

// ---- 新建日程：详细说明 + 完成方式 ----
await evaluate(nav(0));
await sleep(300);
await evaluate("document.querySelector('.nav-new').click()");
await sleep(450);
await send('Input.insertText', { text: '下周六英语六级' });
await sleep(300);
await evaluate("document.querySelector('#details-input').focus()");
await send('Input.insertText', { text: '带准考证和耳机' });
await sleep(300);
await evaluate("document.querySelector('#mode-daily').click()");
await sleep(250);
await evaluate("document.querySelector('#mode-daily').scrollIntoView({ block: 'center' })");
await sleep(250);
await shot('06-mode');
await evaluate("document.querySelector('#mode-once').click()");
await sleep(200);
await evaluate("document.querySelector('.sheet-body').scrollTop = 0");
await sleep(200);
await shot('06b-sheet');
await evaluate("document.querySelector('.sheet .btn-primary').click()");
await sleep(700);
await evaluate("document.querySelector('.toast button')?.click()");
await sleep(500);
await shot('06c-details');
console.log(
  '重新打开后的详细说明:',
  JSON.stringify(await evaluate("document.querySelector('#details-input')?.value")),
);
await evaluate("document.querySelector('.sheet-close').click()");
await sleep(300);

// ---- 提醒区：网页版只给说明（系统通知只有 App 里有） ----
await evaluate("document.querySelector('.nav-new').click()");
await sleep(450);
await evaluate("document.querySelectorAll('.sheet-section')[3]?.scrollIntoView({ block: 'center' })");
await sleep(250);
await shot('06d-reminder-web');
console.log(
  '提醒区（网页版）:',
  JSON.stringify(
    await evaluate(
      "document.querySelectorAll('.sheet-section')[3]?.innerText.replace(/\\s+/g, ' ')",
    ),
  ),
);
await evaluate("document.querySelector('.sheet-close').click()");
await sleep(300);
await evaluate(nav(1));
await sleep(400);
console.log(
  '列表里的说明图标:',
  await evaluate(
    "!!Array.from(document.querySelectorAll('.row-open')).find((r) => r.textContent.includes('英语六级'))?.querySelector('.row-note')",
  ),
);
await evaluate(nav(0));
await sleep(300);

// ---- 无效日期 ----
await evaluate("document.querySelector('.nav-new').click()");
await sleep(400);
await evaluate("(() => { const input = document.querySelector('#raw-input'); input.focus(); input.select(); })()");
await send('Input.insertText', { text: '2 月 30 日查成绩' });
await sleep(400);
await shot('07-invalid-date');
await evaluate("document.querySelector('.sheet .btn-primary').click()");
await sleep(400);
console.log(
  '无效日期仍阻止保存:',
  await evaluate("!!document.querySelector('.sheet')"),
  await evaluate("(document.activeElement?.id || document.activeElement?.className || '')"),
);
await evaluate("document.querySelector('.sheet-close').click()");
await sleep(300);

// ---- 编辑面板 ----
await evaluate(nav(1));
await sleep(350);
await evaluate("document.querySelectorAll('.row-open')[0].click()");
await sleep(500);
await shot('08-edit');
await evaluate("document.querySelector('.sheet-close').click()");
await sleep(300);

// ---- 从界面新建随感（真实文件输入 + 压缩）----
await evaluate(nav(2));
await sleep(350);
await evaluate("document.querySelector('.nav-new').click()");
await sleep(400);
const { root } = await send('DOM.getDocument');
const { nodeId } = await send('DOM.querySelector', {
  nodeId: root.nodeId,
  selector: '.sheet input[type=file]',
});
await send('DOM.setFileInputFiles', {
  nodeId,
  files: [join(process.cwd(), 'public', 'icon-192.png')],
});
await sleep(900);
console.log('照片预览:', await evaluate("!!document.querySelector('.moment-photos .entry-photo img')"));
await evaluate("document.querySelector('#moment-note').focus()");
await send('Input.insertText', { text: '今天的光很好，记一下。' });
await sleep(250);
await evaluate("document.querySelector('.sheet .btn-primary').click()");
await sleep(800);
console.log(
  '新建随感后张数:',
  await evaluate("document.querySelectorAll('.moment-card').length"),
);
await shot('09-moment-created');

// ---- 从界面新建每天打卡 ----
await evaluate(nav(0));
await sleep(350);
await evaluate("document.querySelector('.nav-new').click()");
await sleep(400);
await evaluate("(() => { const input = document.querySelector('#raw-input'); input.focus(); input.select(); })()");
await send('Input.insertText', { text: '每日晨跑 7 天' });
await sleep(300);
await evaluate("document.querySelector('#mode-daily').click()");
await sleep(250);
await evaluate("document.querySelector('.sheet .btn-primary').click()");
await sleep(700);
console.log(
  '新建每天打卡:',
  await evaluate(
    "Array.from(document.querySelectorAll('.row-open')).find((r) => r.textContent.includes('每日晨跑'))?.innerText.replace(/\\s+/g, ' ') ?? 'missing'",
  ),
);

// ---- 系统返回键：先关面板，再退页面（对应鸿蒙 EntryAbility.onBackPressed → controller.backward()）----
await evaluate(nav(0));
await sleep(350);
await evaluate("document.querySelector('.nav-new').click()");
await sleep(400);
const sheetBeforeBack = await evaluate("!!document.querySelector('.sheet')");
await evaluate('history.back()');
await sleep(500);
const sheetAfterBack = await evaluate("!!document.querySelector('.sheet')");
console.log('返回关闭面板:', sheetBeforeBack, '→', sheetAfterBack);

await evaluate(nav(1));
await sleep(400);
const viewAfterTab = await evaluate("document.querySelector('.head-title')?.innerText");
await evaluate('history.back()');
await sleep(500);
const viewAfterBack = await evaluate("document.querySelector('.head-title')?.innerText");
console.log('返回上一页:', viewAfterTab, '→', viewAfterBack);

// ---- 回收站：删除 → 恢复 ----
await evaluate(nav(1));
await sleep(450);
const rowsBeforeTrash = await evaluate("document.querySelectorAll('.row').length");
await evaluate("document.querySelectorAll('.row-open')[0].click()");
await sleep(550);
await evaluate("document.querySelector('.btn-danger').click()");
await sleep(350);
await evaluate("document.querySelector('.btn-danger').click()");
await sleep(800);
const rowsAfterDelete = await evaluate("document.querySelectorAll('.row').length");

await evaluate(nav(5));
await sleep(500);
const trashLabel = await evaluate(
  "Array.from(document.querySelectorAll('button')).map((b) => b.textContent.trim()).find((t) => t.startsWith('回收站')) ?? 'missing'",
);
console.log('删除一条：行数', rowsBeforeTrash, '→', rowsAfterDelete, '｜设置页', trashLabel);

await evaluate(
  "Array.from(document.querySelectorAll('button')).find((b) => b.textContent.includes('回收站')).click()",
);
await sleep(700);
const trashItems = await evaluate("document.querySelectorAll('.trash-row').length");
await shot('11-trash');
await evaluate("document.querySelector('.trash-actions .chip').click()");
await sleep(900);
const trashAfterRestore = await evaluate("document.querySelectorAll('.trash-row').length");
await evaluate("document.querySelector('.sheet-close').click()");
await sleep(500);
await evaluate(nav(1));
await sleep(500);
const rowsRestored = await evaluate("document.querySelectorAll('.row').length");
console.log('回收站：', trashItems, '条 → 恢复后', trashAfterRestore, '条｜列表行数', rowsRestored);

// ---- 从备份恢复（重复导入幂等）----
const backupPath = join(OUT_DIR, 'import-backup.json');
const importedSchedule = {
  id: 'imp-1',
  title: '从备份导入的日程',
  startDate: new Date().toISOString().slice(0, 10),
  durationDays: 1,
  priority: 6,
  details: '',
  reminder: { enabled: false, timing: 'start-day-9', time: '09:00', status: 'off' },
  completionMode: 'once',
  completedAt: null,
  completedDays: [],
  createdAt: Date.now(),
  updatedAt: Date.now(),
  deletedAt: null,
};
writeFileSync(
  backupPath,
  JSON.stringify({
    app: 'quick-do',
    version: 3,
    exportedAt: new Date().toISOString(),
    deviceId: 'test-device',
    deviceName: '测试机',
    schedules: [importedSchedule],
    memos: [],
    moments: [],
    recordSections: [
      {
        id: 'imp-rs1',
        title: '从备份导入的分区',
        unit: 'cm',
        createdAt: Date.now(),
        updatedAt: Date.now(),
        deletedAt: null,
      },
    ],
    recordEntries: [
      {
        id: 'imp-re1',
        sectionId: 'imp-rs1',
        date: new Date().toISOString().slice(0, 10),
        value: 30,
        text: '导入的一条记录',
        photos: [],
        createdAt: Date.now(),
        updatedAt: Date.now(),
        deletedAt: null,
      },
    ],
  }),
);

async function importBackup() {
  await evaluate(nav(5));
  await sleep(450);
  const doc = await send('DOM.getDocument');
  const { nodeId } = await send('DOM.querySelector', {
    nodeId: doc.root.nodeId,
    selector: 'input[type=file][accept*="json"]',
  });
  await send('DOM.setFileInputFiles', { nodeId, files: [backupPath] });
  await sleep(1200);
  const preview = await evaluate(
    "document.querySelector('.restore-stats')?.innerText.replace(/\\s+/g, ' ') ?? 'missing'",
  );
  await evaluate("document.querySelector('.sheet .btn-primary').click()");
  await sleep(1500);
  await evaluate(nav(1));
  await sleep(500);
  const rows = await evaluate("document.querySelectorAll('.row').length");
  await evaluate(nav(4));
  await sleep(500);
  const cards = await evaluate("document.querySelectorAll('.record-card').length");
  return { preview, rows, cards };
}

const firstImport = await importBackup();
const secondImport = await importBackup();
console.log('导入预览:', firstImport.preview);
console.log('导入后行数:', firstImport.rows, '｜再导一次:', secondImport.rows);
console.log('导入后分区:', firstImport.cards, '｜再导一次:', secondImport.cards);
await shot('12b-after-import-records');
await evaluate(nav(1));
await sleep(500);
await shot('12-after-import');

// ---- 分批备份：一次多选导入多份 + 按年份导出多份 ----
const chunkDir = join(OUT_DIR, 'chunks');
mkdirSync(chunkDir, { recursive: true });

/** 造一份"按年份切好的备份分片"：每条分片自带全部分区，只有第一份带设置 */
const chunkStamp = Date.now();
function writeChunk(year, index, count, rowId) {
  const path = join(chunkDir, `jinian-backup-${year}${count > 1 ? `-${index}` : ''}.json`);
  const stamp = chunkStamp;
  writeFileSync(
    path,
    JSON.stringify({
      app: 'quick-do',
      version: 3,
      exportedAt: new Date().toISOString(),
      deviceId: 'chunk-device',
      deviceName: '分片测试机',
      chunk: { year, index, count },
      schedules: [
        {
          id: `chunk-s-${year}`,
          title: `${year} 年的分片日程`,
          startDate: `${year}-06-01`,
          durationDays: 1,
          priority: 7,
          details: '',
          reminder: { enabled: false, timing: 'start-day-9', time: '09:00', status: 'off' },
          completionMode: 'once',
          completedAt: null,
          completedDays: [],
          createdAt: stamp,
          updatedAt: stamp,
          deletedAt: null,
        },
      ],
      memos: [],
      moments: [],
      recordSections: [
        {
          id: 'chunk-rs',
          title: '分片分区',
          unit: 'cm',
          createdAt: stamp,
          updatedAt: stamp,
          deletedAt: null,
        },
      ],
      recordEntries: [
        {
          id: `${rowId}-${year}`,
          sectionId: 'chunk-rs',
          date: `${year}-07-15`,
          value: Number(year) - 1990,
          text: `${year} 年的一条记录`,
          photos: [],
          createdAt: stamp,
          updatedAt: stamp,
          deletedAt: null,
        },
      ],
      settings: index === 1 ? { theme: 'dark' } : undefined,
    }),
  );
  return path;
}

const chunkA = writeChunk('2023', 1, 1, 'chunk-e');
const chunkB = writeChunk('2024', 1, 1, 'chunk-e');

const settingsCounts = () =>
  evaluate(
    "Array.from(document.querySelectorAll('.settings-row')).map((row) => row.innerText.replace(/\\s+/g, ' ')).filter((text) => /日程|记录/.test(text)).join(' | ')",
  );

async function importChunks() {
  await evaluate(nav(5));
  await sleep(450);
  const before = await settingsCounts();
  const doc = await send('DOM.getDocument');
  const { nodeId } = await send('DOM.querySelector', {
    nodeId: doc.root.nodeId,
    selector: 'input[type=file][accept*="json"]',
  });
  await send('DOM.setFileInputFiles', { nodeId, files: [chunkA, chunkB] });
  await sleep(900);
  const files = await evaluate(
    "Array.from(document.querySelectorAll('.restore-file-name')).map((el) => el.innerText).join(', ') || 'missing'",
  );
  const button = await evaluate("document.querySelector('.sheet .btn-primary')?.innerText ?? 'missing'");
  await shot('12c-chunk-import-sheet');
  await evaluate("document.querySelector('.sheet .btn-primary').click()");
  await sleep(2500);
  const toast = await evaluate("document.querySelector('.toast')?.innerText.replace(/\\s+/g, ' ') ?? ''");
  const after = await settingsCounts();
  return { before, files, button, after, toast };
}

const chunkImport = await importChunks();
console.log('分片导入文件:', chunkImport.files);
console.log('分片导入按钮:', chunkImport.button);
console.log('分片导入前:', chunkImport.before);
console.log('分片导入后:', chunkImport.after);
console.log('分片导入提示:', chunkImport.toast);
const chunkImportAgain = await importChunks();
console.log('分片重复导入后:', chunkImportAgain.after);
await shot('12d-after-chunk-import');

// 导出：数据跨 2023/2024/2026，按年份应导出多份，提示里会带份数
await evaluate(nav(5));
await sleep(450);
await evaluate(
  "Array.from(document.querySelectorAll('.settings-block .btn-ghost')).find((el) => el.innerText.includes('导出备份'))?.click()",
);
await sleep(1800);
const exportToast = await evaluate(
  "document.querySelector('.toast')?.innerText.replace(/\\s+/g, ' ') ?? ''",
);
console.log('分片导出提示:', exportToast);

// ---- 深浅色开关 / reduced motion ----
const themeBefore = await evaluate(
  "document.documentElement.dataset.theme + ' / ' + getComputedStyle(document.body).backgroundColor",
);
await evaluate("document.querySelector('.theme-toggle').click()");
await sleep(400);
const themeAfter = await evaluate(
  "document.documentElement.dataset.theme + ' / ' + getComputedStyle(document.body).backgroundColor",
);
console.log('主题开关：', themeBefore, '→', themeAfter);
await shot('10-theme');

console.log('console:', logs.length ? logs.join(' | ') : '(none)');
ws.close();
chrome.kill();