import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readViewportSize, subscribeViewport } from '../src/lib/viewport.ts';
import { WHACK_LEVELS } from '../src/lib/whack.ts';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');

type Listener = () => void;

function replaceGlobal(key: string, value: unknown): () => void {
  const previous = Object.getOwnPropertyDescriptor(globalThis, key);
  Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  return () => {
    if (previous) Object.defineProperty(globalThis, key, previous);
    else delete (globalThis as unknown as Record<string, unknown>)[key];
  };
}

function makeEventTarget() {
  const listeners = new Map<string, Set<Listener>>();
  return {
    listeners,
    addEventListener: (type: string, fn: Listener) => {
      const set = listeners.get(type) ?? new Set<Listener>();
      set.add(fn);
      listeners.set(type, set);
    },
    removeEventListener: (type: string, fn: Listener) => {
      listeners.get(type)?.delete(fn);
    },
  };
}

test('无 window/document 时视口工具安全回落', () => {
  assert.deepEqual(readViewportSize(), { width: 0, height: 0 });
  let called = false;
  const unsubscribe = subscribeViewport(() => {
    called = true;
  });
  assert.equal(typeof unsubscribe, 'function');
  unsubscribe();
  assert.equal(called, false);
});

test('readViewportSize 优先读文档视口尺寸并回落到窗口尺寸', () => {
  const restoreWindow = replaceGlobal('window', { innerWidth: 800, innerHeight: 600 });
  const doc = { documentElement: { clientWidth: 1024, clientHeight: 768 } };
  const restoreDocument = replaceGlobal('document', doc);
  try {
    assert.deepEqual(readViewportSize(), { width: 1024, height: 768 });
    doc.documentElement.clientWidth = 0;
    doc.documentElement.clientHeight = 0;
    assert.deepEqual(readViewportSize(), { width: 800, height: 600 });
  } finally {
    restoreDocument();
    restoreWindow();
  }
});

test('subscribeViewport 监听旋转与视口事件、rAF 合并通知并清理', () => {
  const win = makeEventTarget();
  const visual = makeEventTarget();
  const orientation = makeEventTarget();
  let rafSeq = 0;
  const rafs = new Map<number, Listener>();
  let timerSeq = 0;
  const timers = new Map<number, { fn: Listener; delay: number }>();
  const fakeWindow = {
    innerWidth: 800,
    innerHeight: 600,
    addEventListener: win.addEventListener,
    removeEventListener: win.removeEventListener,
    visualViewport: visual,
    screen: { orientation },
    requestAnimationFrame: (fn: Listener) => {
      const id = ++rafSeq;
      rafs.set(id, fn);
      return id;
    },
    cancelAnimationFrame: (id: number) => {
      rafs.delete(id);
    },
    setTimeout: (fn: Listener, delay: number) => {
      const id = ++timerSeq;
      timers.set(id, { fn, delay });
      return id;
    },
    clearTimeout: (id: number) => {
      timers.delete(id);
    },
  };
  const restore = replaceGlobal('window', fakeWindow);
  try {
    let calls = 0;
    const unsubscribe = subscribeViewport(() => {
      calls += 1;
    });
    assert.equal(win.listeners.get('resize')?.size, 1);
    assert.equal(win.listeners.get('orientationchange')?.size, 1);
    assert.equal(visual.listeners.get('resize')?.size, 1);
    assert.equal(orientation.listeners.get('change')?.size, 1);

    const fire = (target: ReturnType<typeof makeEventTarget>, type: string) => {
      [...(target.listeners.get(type) ?? [])].forEach((fn) => fn());
    };

    fire(win, 'resize');
    assert.equal(rafs.size, 1);
    assert.deepEqual([...timers.values()].map((timer) => timer.delay), [80, 240, 600]);

    [...rafs.values()][0]();
    assert.equal(calls, 1);
    [...timers.values()].forEach((timer) => timer.fn());
    assert.equal(calls, 4);

    // 再次触发先清旧定时器，避免连续旋转时重复堆积
    fire(orientation, 'change');
    assert.equal(rafs.size, 1);
    assert.equal(timers.size, 3);

    unsubscribe();
    assert.equal(win.listeners.get('resize')?.size, 0);
    assert.equal(win.listeners.get('orientationchange')?.size, 0);
    assert.equal(visual.listeners.get('resize')?.size, 0);
    assert.equal(orientation.listeners.get('change')?.size, 0);
    assert.equal(rafs.size, 0);
    assert.equal(timers.size, 0);
  } finally {
    restore();
  }
});

test('布局与弹层改用视口订阅（旋转/分屏分步稳定）', () => {
  const layout = read('../src/lib/layout.ts');
  assert.ok(layout.includes("import { readViewportSize, subscribeViewport } from './viewport.ts'"));
  assert.ok(layout.includes('layoutModeOf(readViewportSize().width)'));
  assert.ok(layout.includes('const { width, height } = readViewportSize();'));
  assert.ok(layout.includes('root.dataset.layout = next;'));
  assert.ok(layout.includes('root.dataset.bgView = bgView;'));
  assert.ok(layout.includes('subscribeViewport(apply)'));
  assert.ok(layout.includes('observer?.observe(document.documentElement)'));
  assert.ok(layout.includes('if (root) observer?.observe(root)'));
  assert.ok(!layout.includes("document.querySelector<HTMLElement>('.app')"));

  for (const file of [
    'BackgroundCropper.tsx',
    'CoverCropper.tsx',
    'CardBindPicker.tsx',
    'DatePicker.tsx',
    'TimePicker.tsx',
  ]) {
    const source = read(`../src/components/${file}`);
    assert.ok(
      source.includes("import { subscribeViewport } from '../lib/viewport';"),
      `${file} 应使用 subscribeViewport`,
    );
    assert.ok(
      !source.includes("addEventListener('resize'"),
      `${file} 不应继续手写 resize 监听`,
    );
    assert.ok(
      !source.includes("removeEventListener('resize'"),
      `${file} 不应继续手写 resize 移除`,
    );
  }
});

test('日程勾选防误触：停止冒泡、350ms 行操作保护与增大的热区', () => {
  const listRow = read('../src/components/ListRow.tsx');
  assert.ok(listRow.includes('event.stopPropagation();'));

  const schedule = read('../src/components/ScheduleView.tsx');
  assert.ok(schedule.includes('const ROW_ACTION_GUARD_MS = 350;'));
  assert.ok(schedule.includes('const lastToggleAtRef = useRef(0);'));
  assert.ok(schedule.includes('function runRowToggle(action: () => void)'));
  assert.ok(schedule.includes('function runRowOpen(action: () => void)'));
  assert.ok(schedule.includes('onToggleComplete={() => runRowToggle(() => onToggleOpen(s))}'));
  assert.ok(
    schedule.includes('onToggleComplete={canToggle ? () => runRowToggle(() => onToggleOpen(s)) : undefined}'),
  );
  assert.ok(
    schedule.includes('onToggleComplete={isDaily ? undefined : () => runRowToggle(() => onToggleCompleted(s))}'),
  );
  assert.ok(!schedule.includes('onClick={() => onOpen(s)}'));
  assert.ok(!schedule.includes('onToggleComplete={() => onToggleOpen(s)}'));
  assert.equal(schedule.match(/onClick=\{\(\) => runRowOpen\(\(\) => onOpen\(s\)\)\}/g)?.length, 3);

  const css = read('../src/styles.css');
  assert.ok(css.includes('scrollbar-width: none;'));
  assert.ok(css.includes('*::-webkit-scrollbar'));
  assert.ok(css.includes('overflow: clip;'));
  assert.ok(css.includes('grid-template-columns: 52px minmax(0, 1fr);'));
  assert.ok(css.includes('grid-template-columns: 48px minmax(0, 1fr);'));
  assert.ok(!css.includes('grid-template-columns: 44px minmax(0, 1fr);'));
  assert.ok(!css.includes('grid-template-columns: 40px minmax(0, 1fr);'));
  assert.ok(css.includes('touch-action: manipulation;'));
  assert.ok(css.includes('min-height: 44px;'));
});

test('同步鸿蒙非猫文案（乐谱提示与打地鼠说明）', () => {
  assert.deepEqual(
    WHACK_LEVELS.map((level) => level.note),
    [
      '停留 1.6 秒 · 最多 4 个 · 4 次机会',
      '停留 1.3 秒 · 最多 4 个 · 3 次机会',
      '停留 1.0 秒 · 最多 5 个 · 2 次机会',
    ],
  );

  const heatmap = read('../src/components/CompletionHeatmap.tsx');
  assert.ok(heatmap.includes("'打开音效，照着敲'"));
  assert.ok(heatmap.includes("'按方格数字敲（′ 为高音），敲完自动下一行'"));
  assert.ok(heatmap.includes("'打开音效，按数字敲对'"));
  assert.ok(heatmap.includes("'按方格数字敲对（′ 为高音）'"));

  const settings = read('../src/components/SettingsView.tsx');
  assert.ok(
    settings.includes('点音符试听，「换行」记下一行（最多 {RECORDER_MAX_LINES} 行），只存本机。'),
  );
  assert.ok(settings.includes('还没有乐谱：可「记一段」自建，或在概览敲对小乐谱解锁。'));
  assert.ok(settings.includes('点开查看乐谱，点曲目即可跳到概览演奏。'));
  assert.ok(settings.includes('{whackLevel.note}，越打越快。'));
  assert.ok(settings.includes('专注页方格偶尔会冒出番茄，点它直接开玩。'));
});

test('鸿蒙小猫相关改动未混入安卓通用组件', () => {
  const heatmap = read('../src/components/CompletionHeatmap.tsx');
  assert.ok(!heatmap.includes('cat-companion'));
  assert.ok(!heatmap.includes('melodyHint'));
  assert.ok(!heatmap.includes('catMelody'));

  const melody = read('../src/lib/melody.ts');
  assert.ok(!melody.includes('MelodyHintRequest'));
  assert.ok(!melody.includes('pickLockedMelody'));

  const app = read('../src/App.tsx');
  assert.ok(!app.includes('melodyHint'));
  assert.ok(!app.includes('relaxFromCat'));
});
