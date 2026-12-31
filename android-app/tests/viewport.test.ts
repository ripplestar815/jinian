import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readViewportSize, subscribeViewport } from '../src/lib/viewport.ts';
import { WHACK_LEVELS } from '../src/lib/whack.ts';
import { CAT_FORMS } from '../src/lib/cat-companion.ts';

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
  // 1.8.1 随越界滚动重写改为 pan-y：纵向滚动仍交给统一物理，禁掉双击缩放
  const rowCheckBlock = css.match(/\.row-check\s*\{[^}]*\}/)?.[0] ?? '';
  assert.ok(rowCheckBlock.includes('touch-action: pan-y;'));
  assert.ok(rowCheckBlock.includes('min-height: 44px;'));
  assert.ok(rowCheckBlock.includes('width: 52px;'));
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
    settings.includes('点音符试听，「换行」分段（最多 {RECORDER_MAX_LINES} 行），仅存本机。'),
  );
  assert.ok(settings.includes('还没有乐谱，可「记一段」或去概览解锁。'));
  assert.ok(settings.includes('{whackLevel.note}，越打越快。'));
  // 1.8.1 设置页标签分组 + 安卓独有的字号设置仍在
  assert.ok(settings.includes('id="settings-panel-personal"'));
  assert.ok(settings.includes('id="settings-backup"'));
  assert.ok(read('../src/components/StickerSettings.tsx').includes('id="settings-stickers"'));
  assert.ok(settings.includes('aria-label="字体大小"'));
  assert.ok(settings.includes('useFontScale()'));
});

test('鸿蒙 1.8.1 小猫功能已接入安卓（图片形态仍用安卓自己的胖猫）', () => {
  const heatmap = read('../src/components/CompletionHeatmap.tsx');
  assert.ok(heatmap.includes('catMelodyStart'));
  assert.ok(heatmap.includes('catMelodyEnd'));
  assert.ok(heatmap.includes('melodyHint?: MelodyHintRequest | null;'));
  assert.ok(heatmap.includes('setHintStarted(true)'));
  // 带 melodyHint 首次挂载时不能被旧 hintSong 的 reset effect 把 hintRequested 冲掉
  assert.ok(heatmap.includes('if (hintSong !== null || melodyHint) return;'));
  assert.ok(heatmap.includes('clearMelodyHintRef.current?.();'));

  const melody = read('../src/lib/melody.ts');
  assert.ok(melody.includes('export interface MelodyHintRequest'));
  assert.ok(melody.includes('export function pickLockedMelody('));
  assert.ok(melody.includes('export function readUnlockedMelodies(): string[]'));

  const app = read('../src/App.tsx');
  assert.ok(app.includes('const relaxFromCat = useCallback('));
  assert.ok(app.includes("showToast('乐谱都解锁啦，先来一局番茄打地鼠吧')"));
  assert.ok(app.includes('function triggerCatCheer()'));
  assert.ok(app.includes('if (!plainCheer && !catCheerStart()) return;'));
  assert.ok(app.includes('catScheduleCheerEnd()'));
  assert.ok(app.includes('readUnlockedMelodies()'));
  assert.ok(app.includes('if (done && !schedule.completedAt) triggerCatCheer();'));
  assert.ok(app.includes('if (!has) triggerCatCheer();'));
  assert.ok(app.includes('onRelax={relaxFromCat}'));
  assert.ok(app.includes('melodyHint={melodyHint}'));
  assert.ok(app.includes('if (payload.openSettings) {'));

  const cat = read('../src/components/CatCompanion.tsx');
  assert.ok(cat.includes("import { subscribeViewport } from '../lib/viewport';"));
  assert.ok(cat.includes('subscribeViewport(update)'));
  assert.ok(cat.includes('function sameCatMetrics('));
  assert.ok(cat.includes("snapping ? ' is-snapping'"));
  assert.ok(cat.includes('}, 800);'));
  assert.ok(cat.includes('unsubscribeViewport();'));
  assert.ok(cat.includes('window.clearInterval(check);'));
  assert.ok(cat.includes('if (!cat.enabled || menuOpen || cat.state !== \'timer\') return;'));
  assert.ok(cat.includes('window.setTimeout(() => catTimerAbandon(), CAT_TIMER_IDLE_MS)'));
  assert.ok(cat.includes('function handleMenuRelax()'));
  assert.ok(cat.includes('放松一下'));
  // 安卓胖猫的形态层与贴图目录保持不变
  assert.ok(cat.includes("import type { CatEdge, CatForm } from '../lib/cat-companion';"));
  assert.ok(cat.includes('${CAT_ASSET_BASE}/${spriteState}.png'));
  assert.ok(!cat.includes('CAT_SIDE_SPRITES'));
  assert.ok(!cat.includes('data-side-pose'));
  // 不得引用鸿蒙瘦猫的贴图名（-side.png 等）
  for (const banned of ['-side.png', 'bored', 'daze', 'whack.png', 'melody.png']) {
    assert.ok(!cat.includes(banned), `CatCompanion.tsx 不应引用鸿蒙贴图 ${banned}`);
  }

  const lib = read('../src/lib/cat-companion.ts');
  assert.ok(lib.includes('export const CAT_TIMER_IDLE_MS = 10000;'));
  assert.ok(lib.includes('export function catMelodyStart(): void'));
  assert.ok(lib.includes('export function catCheerStart(): boolean'));
  assert.ok(lib.includes('export function catScheduleCheerEnd(): void'));
  assert.ok(lib.includes('export function restoreCatCompanion(input: unknown): void'));
  assert.ok(lib.includes("if (melodyRunning) return { state: 'melody', form: 'music' };"));
  // 形态表仍是安卓自己的 29 张胖猫贴图，melody 只是逻辑态、不占贴图
  assert.equal(CAT_FORMS.length, 29);
  assert.equal(new Set(CAT_FORMS).size, 29);
  assert.ok(!(CAT_FORMS as readonly string[]).includes('melody'));
  assert.ok(!(CAT_FORMS as readonly string[]).includes('bored'));
  assert.ok(!(CAT_FORMS as readonly string[]).includes('daze'));
});

test('备份提醒原生链路：计划带 backup 标记，点通知打开设置页备份区域', () => {
  const native = read('../src/lib/platform/native.ts');
  assert.ok(native.includes('openSettings?: boolean;'));
  assert.ok(native.includes("if (data.openSettings === true) {"));
  assert.ok(native.includes("return { scheduleId: '', openSettings: true };"));

  const scheduler = readFileSync(
    new URL('../android/app/src/main/java/com/jinian/app/ReminderScheduler.java', import.meta.url),
    'utf8',
  );
  assert.match(scheduler, /static\s+final\s+String\s+EXTRA_BACKUP\s*=\s*"backup"\s*;/);
  assert.match(scheduler, /optBoolean\(\s*"backup"\s*,\s*false\s*\)\s*&&\s*!daily\s*&&\s*!anniversary/);
  assert.match(scheduler, /\(\s*backup\s*\?\s*"b:"\s*:\s*anniversary\s*\?\s*"a:"\s*:\s*"s:"\s*\)/);
  assert.match(scheduler, /putExtra\(\s*EXTRA_BACKUP\s*,\s*backup\s*\)/);

  const activity = readFileSync(
    new URL('../android/app/src/main/java/com/jinian/app/MainActivity.java', import.meta.url),
    'utf8',
  );
  assert.match(activity, /getBooleanExtra\(\s*ReminderScheduler\.EXTRA_BACKUP\s*,\s*false\s*\)/);
  assert.match(activity, /json\.put\(\s*"openSettings"\s*,\s*true\s*\)/);
  assert.match(activity, /removeExtra\(\s*ReminderScheduler\.EXTRA_BACKUP\s*\)/);

  const receiver = readFileSync(
    new URL('../android/app/src/main/java/com/jinian/app/ReminderReceiver.java', import.meta.url),
    'utf8',
  );
  assert.match(receiver, /getBooleanExtra\(\s*ReminderScheduler\.EXTRA_BACKUP\s*,\s*false\s*\)/);
  assert.match(receiver, /anniversary\s*,\s*hour\s*,\s*minute\s*,\s*backup\s*\)/);
});

test('安卓 1.8.1 适配：设置吸顶让出状态栏、短页越界保留 24px 上限与滚动排除', () => {
  const css = read('../src/styles.css');
  const tabsBlock = css.match(/\.settings-tabs\s*\{[^}]*\}/)?.[0] ?? '';
  assert.ok(tabsBlock.includes('top: var(--safe-top, 0px);'));
  assert.ok(css.includes('scroll-margin-top: calc(66px + var(--safe-top, 0px));'));

  const hook = read('../src/hooks/useOverscroll.ts');
  assert.ok(hook.includes('function bottomMaxOf(m: ScrollMetrics): number'));
  assert.ok(hook.includes('return notScrollable(m) ? OVERSCROLL_SHORT_BOTTOM_MAX : OVERSCROLL_MAX;'));
  assert.ok(hook.includes('function hasTouchActionNone(node: Element | null): boolean'));
  assert.ok(hook.includes('.sticker-maker-stage'));
  assert.ok(hook.includes('bottomMaxOf(m)'));

  const momentSheet = read('../src/components/MomentSheet.tsx');
  assert.ok(
    momentSheet.includes(
      'useDialogFocus(sheetRef, editing ? (isCreate ? photoButtonRef : undefined) : editButtonRef);',
    ),
  );

  const stickerMaker = read('../src/components/StickerMaker.tsx');
  assert.ok(stickerMaker.includes('function handlePointerCancel('));
  assert.ok(stickerMaker.includes('onPointerCancel={handlePointerCancel}'));

  const decor = read('../src/components/StickerDecor.tsx');
  assert.ok(decor.includes('finishGestureRef.current(true)'));
});
