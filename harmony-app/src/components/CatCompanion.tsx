import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { CSSProperties, PointerEvent as ReactPointerEvent } from 'react';
import { registerBackCloser } from '../lib/back';
import type { LayoutMode } from '../lib/layout';
import { safeInsets } from '../lib/safe-area';
import {
  CAT_BORED_AFTER_MS,
  CAT_DAZE_AFTER_MS,
  CAT_DOUBLE_TAP_MS,
  CAT_GREETING_MS,
  CAT_LONG_PRESS_MS,
  CAT_PET_MS,
  CAT_PET_STREAK_MS,
  CAT_SLEEP_AFTER_MS,
  CAT_STATES,
  CAT_TIMER_IDLE_MS,
  catArmTimer,
  catAsk,
  catBored,
  catCloseQuestion,
  catDaze,
  catDragEnd,
  catDragStart,
  catDrop,
  catGreeting,
  catGreetingEnd,
  catLeftForXRatio,
  catPetEnd,
  catShy,
  catSleep,
  catTap,
  catTimerAbandon,
  catTopForYRatio,
  catXRatioForLeft,
  catYRatioForTop,
  clampCatLeft,
  clampCatTop,
  isCatFocusState,
  isNightHour,
  snapCatEdge,
  useCatCompanion,
} from '../lib/cat-companion';
import type { CatEdge, CatState } from '../lib/cat-companion';
import { playCatChirp, playCatMeow, playCatPickup, unlockCatAudio } from '../lib/cat-sound';
import { subscribeViewport } from '../lib/viewport';

interface Props {
  layout: LayoutMode;
  /** 深色主题下打盹自动盖小被子 blanket */
  nightMode?: boolean;
  /** 轻点两下：切到 timer 表情并跳到专注页 */
  onOpenFocus: () => void;
  /** 长按菜单「开始专注」：切页并直接开始一轮专注 */
  onStartFocus?: () => void;
  /** 长按菜单「放松一下」：随机去演奏已解锁乐谱或进入番茄打地鼠 */
  onRelax?: () => void;
  /** 给用户的轻提示，例如隐藏后如何重新开启 */
  onNotice?: (message: string) => void;
}

/** 按下后移动超过 7px 才判定为拖动，不是点按也不是长按 */
const DRAG_THRESHOLD = 7;
/** 拎起时指针落在小猫头顶后颈毛尖端的位置（相对挂件宽高） */
const DRAG_ANCHOR_X = 0.53;
const DRAG_ANCHOR_Y = 0.04;
/** 挂件离底部导航 / 屏幕安全区的间隙 */
const NAV_GAP = 8;
const EXPANDED_GAP = 18;
/** 底边停靠横向轨道左右各留的边距，避开屏幕边缘 */
const BOTTOM_SIDE_GAP = 8;
/** 菜单 min-width 134 的一半，用于判断菜单是否需要左右对齐以免出屏 */
const MENU_HALF_WIDTH = 67;
const CAT_ASSET_BASE = `${import.meta.env.BASE_URL}cat`;

/** 左右侧边停靠时优先使用同姿势的扒边贴纸；底部停靠继续用正面图 */
const CAT_SIDE_SPRITES: Partial<Record<CatState, string>> = {
  'peek-side': 'peek-side',
  bored: 'question-side',
  daze: 'daze-side',
  sleep: 'sleep-side',
  blanket: 'sleep-side',
  shy: 'pet-side',
  pet: 'pet-side',
  question: 'question-side',
  cheer: 'cheer-side',
};

const CAT_PRELOAD_FILES: readonly string[] = Array.from(
  new Set<string>([
    ...CAT_STATES,
    ...Object.values(CAT_SIDE_SPRITES).filter((value): value is string => typeof value === 'string'),
  ]),
);

interface CatMetrics {
  appWidth: number;
  appHeight: number;
  catW: number;
  catH: number;
  minTop: number;
  maxTop: number;
  leftX: number;
  rightX: number;
  /** 底边停靠基线在 app 坐标系中的 y：BottomNav 上沿或视口安全底边 */
  bottomEdge: number;
  bottomMinX: number;
  bottomMaxX: number;
}

interface PressState {
  pointerId: number;
  startX: number;
  startY: number;
  moved: boolean;
  dragging: boolean;
  canDrag: boolean;
}

const STATE_LABELS: Record<CatState, string> = {
  'peek-side': '小猫贴在左右边上看你：按住拖动，轻点摸摸，连点两下进入专注，长按打开菜单',
  drag: '正拎着小猫换个位置，松手后会自动吸附左 / 右 / 底边',
  idle: '小猫趴在底边陪你：按住拖动，轻点摸摸，连点两下进入专注，长按打开菜单',
  bored: '小猫趴着无聊地发呆',
  daze: '小猫仰躺着放空，发起了呆',
  sleep: '小猫正在打盹，轻点叫醒',
  blanket: '小猫盖着小被子睡着了，轻点叫醒',
  stretch: '小猫伸了个懒腰，准备陪你',
  shy: '小猫被摸得害羞捂脸',
  tea: '小猫抱着热茶，陪你休息一下',
  eat: '小猫大口吃番茄补给能量',
  whack: '小猫正捧着掌机看你打番茄',
  victory: '小猫举旗欢呼，通关胜利',
  melody: '小猫正拿着话筒唱歌',
  pet: '小猫被摸得很开心',
  timer: '小猫举着计时牌，轻点两下进入专注',
  focus: '小猫正在陪你专注',
  read: '小猫在翻书做笔记，陪你专注',
  typing: '小猫敲着键盘记录专注',
  garden: '小猫在浇灌番茄盆栽，陪你专注',
  hero: '小猫披着披风向前冲，陪你专注',
  question: '小猫歪头看菜单',
  cheer: '小猫举爪喝茶，专注结束休息一下',
  flower: '小猫送你一朵小花，恭喜完成专注',
  party: '小猫在庆祝专注里程碑',
  flag: '小猫在为你摇旗加油',
};

function Heart({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d="M12 20.2c-1.2-1.1-6.9-5.3-7.9-8.9C3.1 8 5 5.2 8.2 5.2c1.8 0 3 1 3.8 2.2.8-1.2 2-2.2 3.8-2.2 3.2 0 5.1 2.8 4.1 6.1-1 3.6-6.7 7.8-7.9 8.9Z" />
    </svg>
  );
}

/** 把指针位置对齐到后颈毛锚点，并钳制在小猫不离开 .app 可见区域的范围内 */
function positionForPointer(
  clientX: number,
  clientY: number,
  appRect: DOMRect,
  catW: number,
  catH: number,
): { x: number; y: number } {
  const x = clientX - appRect.left - DRAG_ANCHOR_X * catW;
  const y = clientY - appRect.top - DRAG_ANCHOR_Y * catH;
  return {
    x: Math.min(Math.max(0, x), Math.max(0, appRect.width - catW)),
    y: Math.min(Math.max(0, y), Math.max(0, appRect.height - catH)),
  };
}

/** 沿 offsetParent 链累加静态布局坐标，避开 view-in 等父级 transform 对 rect 的干扰 */
function staticOffsetInApp(
  node: HTMLElement,
  app: HTMLElement,
): { left: number; top: number } | null {
  let left = 0;
  let top = 0;
  let current: HTMLElement | null = node;
  while (current && current !== app) {
    left += current.offsetLeft;
    top += current.offsetTop;
    current = current.offsetParent as HTMLElement | null;
  }
  return current === app ? { left, top } : null;
}

/** 量出给定停靠边的贴边坐标、底边轨道与纵向安全轨道 */
function measureMetrics(
  app: HTMLElement,
  root: HTMLElement,
  edge: CatEdge,
): CatMetrics | null {
  const appRect = app.getBoundingClientRect();
  const catW = root.offsetWidth;
  const catH = root.offsetHeight;
  if (appRect.width <= 0 || appRect.height <= 0 || catW <= 0 || catH <= 0) return null;
  const insets = safeInsets();

  const rail = app.querySelector<HTMLElement>(':scope > .nav-rail');
  const railRect = rail?.getBoundingClientRect();
  const railVisible = !!railRect && railRect.width > 0 && railRect.height > 0;
  const leftX = railVisible && railRect ? railRect.right - appRect.left : 0;
  const rightX = appRect.width - catW;
  // 底边横向轨道：左侧已含 NavRail 右缘，再各留 8px 避开屏幕边缘
  const bottomMinX = Math.min(rightX, leftX + BOTTOM_SIDE_GAP);
  const bottomMaxX = Math.max(bottomMinX, rightX - BOTTOM_SIDE_GAP);

  let minTop = insets.top + 10;
  const main = app.querySelector<HTMLElement>(':scope > .main');
  const toggle = main?.querySelector<HTMLElement>('.theme-toggle');
  if (edge !== 'bottom' && main && toggle) {
    const toggleRect = toggle.getBoundingClientRect();
    if (toggleRect.width > 0 && toggleRect.height > 0) {
      const staticPos = staticOffsetInApp(toggle, app);
      const toggleLeft = staticPos
        ? staticPos.left
        : toggleRect.left - appRect.left + main.scrollLeft;
      const toggleTop = staticPos
        ? staticPos.top
        : toggleRect.top - appRect.top + main.scrollTop;
      const dockLeft = edge === 'left' ? leftX : rightX;
      const overlaps =
        toggleLeft < dockLeft + catW && toggleLeft + toggleRect.width > dockLeft;
      if (overlaps) {
        minTop = Math.max(minTop, toggleTop + toggleRect.height + 8);
      }
    }
  }

  const nav = app.querySelector<HTMLElement>(':scope > .nav');
  const navRect = nav?.getBoundingClientRect();
  const bottomEdge =
    navRect && navRect.height > 0
      ? navRect.top - appRect.top
      : appRect.height - insets.bottom;
  let maxTop =
    navRect && navRect.height > 0
      ? navRect.top - appRect.top - catH - NAV_GAP
      : appRect.height - catH - insets.bottom - EXPANDED_GAP;
  maxTop = Math.max(minTop, maxTop);

  return {
    appWidth: appRect.width,
    appHeight: appRect.height,
    catW,
    catH,
    minTop,
    maxTop,
    leftX,
    rightX,
    bottomEdge,
    bottomMinX,
    bottomMaxX,
  };
}

function sameCatMetrics(prev: CatMetrics, next: CatMetrics): boolean {
  return (
    prev.appWidth === next.appWidth &&
    prev.appHeight === next.appHeight &&
    prev.catW === next.catW &&
    prev.catH === next.catH &&
    prev.minTop === next.minTop &&
    prev.maxTop === next.maxTop &&
    prev.leftX === next.leftX &&
    prev.rightX === next.rightX &&
    prev.bottomEdge === next.bottomEdge &&
    prev.bottomMinX === next.bottomMinX &&
    prev.bottomMaxX === next.bottomMaxX
  );
}

/** bottom 停靠根盒顶边：底边严格贴住 BottomNav / 安全底边，不压入导航 */
function bottomDockTop(m: CatMetrics): number {
  return Math.max(0, m.bottomEdge - m.catH);
}

/** 挂在 App 里的专注陪伴小猫：贴边浮层，不联网、只读本机状态 */
export function CatCompanion({
  layout,
  nightMode = false,
  onOpenFocus,
  onStartFocus,
  onRelax,
  onNotice,
}: Props) {
  const cat = useCatCompanion();
  const [menuOpen, setMenuOpen] = useState(false);
  const [metrics, setMetrics] = useState<CatMetrics | null>(null);
  const [ready, setReady] = useState(false);
  const [dragPos, setDragPos] = useState<{ x: number; y: number } | null>(null);
  const [snapping, setSnapping] = useState(false);

  const rootRef = useRef<HTMLDivElement | null>(null);
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const lastTapAtRef = useRef(0);
  const greetedRef = useRef(false);
  const pressRef = useRef<PressState | null>(null);
  const longPressTimerRef = useRef<number | undefined>(undefined);
  const longPressFiredRef = useRef(false);
  const menuOpenRef = useRef(false);
  const wasMenuOpenRef = useRef(false);
  const openedMenuByKeyboardRef = useRef(false);
  const restoreFocusRef = useRef(false);
  const lastMetricsRef = useRef<CatMetrics | null>(null);
  const pointerCleanupRef = useRef<(() => void) | null>(null);
  const moveHandlerRef = useRef<(event: PointerEvent) => void>(() => {});
  const finishHandlerRef = useRef<(event: PointerEvent, cancelled: boolean) => void>(() => {});
  const snapTimerRef = useRef<number | null>(null);
  const expanded = layout === 'expanded';

  menuOpenRef.current = menuOpen;

  function clearLongPressTimer() {
    if (longPressTimerRef.current !== undefined) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = undefined;
    }
  }

  const clearWindowPointerListeners = useCallback(() => {
    pointerCleanupRef.current?.();
    pointerCleanupRef.current = null;
  }, []);

  // 组件卸载时收掉窗口级拖动监听与长按计时，避免孤儿回调
  useEffect(() => {
    return () => {
      clearWindowPointerListeners();
      clearLongPressTimer();
      if (snapTimerRef.current !== null) {
        window.clearTimeout(snapTimerRef.current);
        snapTimerRef.current = null;
      }
      pressRef.current = null;
      longPressFiredRef.current = false;
    };
  }, [clearWindowPointerListeners]);

  // 首轮定位完成后才开启 transform 过渡，避免冷启动时从 (0,0) 飞到停靠点
  useEffect(() => {
    if (!metrics || ready) return;
    const raf = window.requestAnimationFrame(() => setReady(true));
    return () => window.cancelAnimationFrame(raf);
  }, [metrics, ready]);

  // 测量 .app 与挂件尺寸，算出左/右/底三边的停靠坐标与安全轨道；
  // 用 --cat-x / --cat-y 绝对定位，拖动时直接改这两个变量
  useLayoutEffect(() => {
    if (!cat.enabled) return;
    const root = rootRef.current;
    const app = root?.closest<HTMLElement>('.app');
    if (!root || !app) return;

    const flashSnap = () => {
      setSnapping(true);
      if (snapTimerRef.current !== null) window.clearTimeout(snapTimerRef.current);
      snapTimerRef.current = window.setTimeout(() => {
        snapTimerRef.current = null;
        setSnapping(false);
      }, 320);
    };

    const update = () => {
      const next = measureMetrics(app, root, cat.edge);
      // 旋转过渡帧偶尔会量到 0 尺寸，保留上一次有效坐标，等延迟复测 / 兜底轮询接上
      if (!next) return;
      const prev = lastMetricsRef.current;
      if (prev && sameCatMetrics(prev, next)) return;
      if (
        prev &&
        (prev.appWidth !== next.appWidth || prev.appHeight !== next.appHeight)
      ) {
        // 横竖屏切换直接跳到新停靠点，不要从旧坐标滑过屏幕
        flashSnap();
      }
      lastMetricsRef.current = next;
      setMetrics(next);
    };

    update();
    const nav = app.querySelector<HTMLElement>(':scope > .nav');
    const rail = app.querySelector<HTMLElement>(':scope > .nav-rail');
    const main = app.querySelector<HTMLElement>(':scope > .main');
    const observer =
      typeof ResizeObserver !== 'undefined' ? new ResizeObserver(update) : null;
    observer?.observe(app);
    observer?.observe(root);
    if (nav) observer?.observe(nav);
    if (rail) observer?.observe(rail);
    if (main) observer?.observe(main);
    // 沉浸专注会隐藏 BottomNav，原生也会稍后注入 --android-safe-*：
    // 跟随根节点标记 / 样式变化（安全区变量更新）重新量一次位置
    const htmlObserver =
      typeof MutationObserver !== 'undefined' ? new MutationObserver(update) : null;
    htmlObserver?.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-focus-immersive', 'data-layout', 'style'],
    });
    const mainObserver =
      typeof MutationObserver !== 'undefined' && main
        ? new MutationObserver(update)
        : null;
    if (main) mainObserver?.observe(main, { childList: true, subtree: true });
    const unsubscribeViewport = subscribeViewport(update);
    // 最后一道兜底：极少数旋转 / 分屏没有派发视口事件或过渡期量不到尺寸时，低速对账
    const check = window.setInterval(() => {
      if (document.visibilityState === 'hidden') return;
      update();
    }, 800);
    return () => {
      unsubscribeViewport();
      window.clearInterval(check);
      observer?.disconnect();
      htmlObserver?.disconnect();
      mainObserver?.disconnect();
    };
  }, [cat.enabled, layout, cat.edge]);

  // 预先解码全部表情，切状态时不闪白
  useEffect(() => {
    if (!cat.enabled) return;
    for (const file of CAT_PRELOAD_FILES) {
      const img = new Image();
      img.src = `${CAT_ASSET_BASE}/${file}.png`;
    }
  }, [cat.enabled]);

  // 刚打开 / 重新显示时伸个懒腰打招呼，2.2 秒后回到停靠待机
  useEffect(() => {
    if (!cat.enabled) {
      greetedRef.current = false;
      return;
    }
    if (greetedRef.current) return;
    greetedRef.current = true;
    catGreeting();
  }, [cat.enabled]);

  useEffect(() => {
    if (cat.state !== 'stretch') return;
    const timer = window.setTimeout(() => catGreetingEnd(), CAT_GREETING_MS);
    return () => window.clearTimeout(timer);
  }, [cat.state, cat.sequence]);

  // 闲置后依次无聊、仰躺放空，60 秒打盹（夜间或深色主题盖小被子）；拖动 / 互动 / 菜单 / 专注等状态不参与
  useEffect(() => {
    if (!cat.enabled || menuOpen) return;
    let delay: number;
    let advance: () => void;
    if (cat.state === 'peek-side' || cat.state === 'idle') {
      delay = CAT_BORED_AFTER_MS;
      advance = catBored;
    } else if (cat.state === 'bored') {
      delay = Math.max(0, CAT_DAZE_AFTER_MS - CAT_BORED_AFTER_MS);
      advance = catDaze;
    } else if (cat.state === 'daze') {
      delay = Math.max(0, CAT_SLEEP_AFTER_MS - CAT_DAZE_AFTER_MS);
      advance = () => catSleep(nightMode || isNightHour(new Date().getHours()));
    } else {
      return;
    }
    const timer = window.setTimeout(advance, delay);
    return () => window.clearTimeout(timer);
  }, [cat.enabled, cat.state, cat.sequence, menuOpen, nightMode]);

  // 计时牌只提示一会儿；不开始专注就自动收回
  useEffect(() => {
    if (!cat.enabled || menuOpen || cat.state !== 'timer') return;
    const timer = window.setTimeout(() => catTimerAbandon(), CAT_TIMER_IDLE_MS);
    return () => window.clearTimeout(timer);
  }, [cat.enabled, cat.state, cat.sequence, menuOpen]);

  // 摸头表情播完自动回落（专注中会回 focus / flag）
  useEffect(() => {
    if (cat.state !== 'pet' && cat.state !== 'shy') return;
    const timer = window.setTimeout(() => catPetEnd(), CAT_PET_MS);
    return () => window.clearTimeout(timer);
  }, [cat.state, cat.sequence]);

  const closeMenu = useCallback((restoreState = true) => {
    restoreFocusRef.current = true;
    setMenuOpen(false);
    if (restoreState) catCloseQuestion();
  }, []);

  // 菜单打开时：点外面 / 按返回 / Escape 都收起
  useEffect(() => {
    if (!menuOpen) return;
    const onOutsidePointer = (event: PointerEvent) => {
      if (rootRef.current?.contains(event.target as Node)) return;
      restoreFocusRef.current = false;
      setMenuOpen(false);
      catCloseQuestion();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        restoreFocusRef.current = true;
        setMenuOpen(false);
        catCloseQuestion();
      }
    };
    document.addEventListener('pointerdown', onOutsidePointer, true);
    document.addEventListener('keydown', onKeyDown);
    const unregisterBack = registerBackCloser(() => {
      restoreFocusRef.current = true;
      setMenuOpen(false);
      catCloseQuestion();
    });
    return () => {
      document.removeEventListener('pointerdown', onOutsidePointer, true);
      document.removeEventListener('keydown', onKeyDown);
      unregisterBack();
    };
  }, [menuOpen]);

  // 键盘打开菜单时把焦点移进菜单；关闭后仅在需要时把焦点还给小猫按钮
  useEffect(() => {
    const wasOpen = wasMenuOpenRef.current;
    wasMenuOpenRef.current = menuOpen;
    if (menuOpen) {
      if (openedMenuByKeyboardRef.current) {
        const first = menuRef.current?.querySelector<HTMLButtonElement>(
          '.cat-menu-item:not(:disabled)',
        );
        first?.focus({ preventScroll: true });
      }
      openedMenuByKeyboardRef.current = false;
    } else if (wasOpen) {
      if (restoreFocusRef.current) buttonRef.current?.focus({ preventScroll: true });
      restoreFocusRef.current = false;
    }
  }, [menuOpen]);

  // 挂件被隐藏时，确保菜单不悬空、拖动监听不残留
  useEffect(() => {
    if (!cat.enabled) {
      restoreFocusRef.current = false;
      setMenuOpen(false);
      clearWindowPointerListeners();
      clearLongPressTimer();
      pressRef.current = null;
      longPressFiredRef.current = false;
      lastTapAtRef.current = 0;
      setDragPos(null);
    }
  }, [cat.enabled, clearWindowPointerListeners]);

  useEffect(() => {
    if (menuOpen && cat.state !== 'question') {
      restoreFocusRef.current = false;
      setMenuOpen(false);
    }
  }, [menuOpen, cat.state]);

  function openMenu(byKeyboard = false) {
    lastTapAtRef.current = 0;
    openedMenuByKeyboardRef.current = byKeyboard;
    restoreFocusRef.current = byKeyboard;
    catAsk();
    setMenuOpen(true);
  }

  function activateTap(fromKeyboard = false) {
    if (!cat.enabled) return;
    if (menuOpenRef.current) {
      closeMenu(true);
      return;
    }
    if (fromKeyboard) {
      lastTapAtRef.current = 0;
      playCatChirp();
      catTap();
      return;
    }
    const now = Date.now();
    const last = lastTapAtRef.current;
    if (last > 0 && now - last <= CAT_DOUBLE_TAP_MS) {
      lastTapAtRef.current = 0;
      playCatMeow(); // 双击进专注（timer）→ focus.wav（水声/气泡音）
      if (isCatFocusState(cat.state)) {
        onOpenFocus();
        return;
      }
      catArmTimer();
      onOpenFocus();
      return;
    }
    const repeated = last > 0 && now - last <= CAT_PET_STREAK_MS;
    lastTapAtRef.current = now;
    playCatChirp(); // 轻点第 1 下摸头（pet）→ pet.wav（啾/亲亲声）
    if (repeated) catShy();
    else catTap();
  }

  function handlePointerDown(event: ReactPointerEvent<HTMLButtonElement>) {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    if (pressRef.current) return;
    unlockCatAudio();
    const canDrag = !menuOpenRef.current;
    pressRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      moved: false,
      dragging: false,
      canDrag,
    };
    longPressFiredRef.current = false;
    clearLongPressTimer();
    if (canDrag) {
      longPressTimerRef.current = window.setTimeout(() => {
        longPressTimerRef.current = undefined;
        const press = pressRef.current;
        if (!press || press.dragging || press.moved) return;
        longPressFiredRef.current = true;
        press.moved = true;
        openMenu();
      }, CAT_LONG_PRESS_MS);
    }
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      /* 个别 WebView / 无头浏览器不支持 pointer capture，靠下方 window 监听兜底 */
    }
    // 不依赖 pointer capture：在 window 捕获阶段监听后续移动与松开，
    // 即使指针跑出按钮（target 变成 .main 等）也照常完成拖动与吸附
    clearWindowPointerListeners();
    const onMove = (native: PointerEvent) => moveHandlerRef.current(native);
    const onUp = (native: PointerEvent) => finishHandlerRef.current(native, false);
    const onCancel = (native: PointerEvent) => finishHandlerRef.current(native, true);
    window.addEventListener('pointermove', onMove, true);
    window.addEventListener('pointerup', onUp, true);
    window.addEventListener('pointercancel', onCancel, true);
    pointerCleanupRef.current = () => {
      window.removeEventListener('pointermove', onMove, true);
      window.removeEventListener('pointerup', onUp, true);
      window.removeEventListener('pointercancel', onCancel, true);
    };
  }

  function handlePointerMove(event: PointerEvent) {
    const press = pressRef.current;
    if (!press || press.pointerId !== event.pointerId) return;
    if (!press.dragging) {
      if (longPressFiredRef.current) return;
      const dx = event.clientX - press.startX;
      const dy = event.clientY - press.startY;
      if (Math.hypot(dx, dy) <= DRAG_THRESHOLD) return;
      press.moved = true;
      if (!press.canDrag) return;
      clearLongPressTimer();
      press.dragging = true;
      lastTapAtRef.current = 0;
      catDragStart();
      playCatPickup(); // 拖动拎起（drag）→ pickup.wav（裁剪后的单声喵）
    }
    const root = rootRef.current;
    const app = root?.closest<HTMLElement>('.app');
    if (!root || !app) return;
    const appRect = app.getBoundingClientRect();
    const catW = root.offsetWidth || metrics?.catW || 0;
    const catH = root.offsetHeight || metrics?.catH || 0;
    if (catW <= 0 || catH <= 0) return;
    setDragPos(positionForPointer(event.clientX, event.clientY, appRect, catW, catH));
  }

  function finishPointer(event: PointerEvent, cancelled: boolean) {
    const press = pressRef.current;
    if (!press || press.pointerId !== event.pointerId) return;
    pressRef.current = null;
    clearLongPressTimer();
    clearWindowPointerListeners();
    try {
      buttonRef.current?.releasePointerCapture(press.pointerId);
    } catch {
      /* 未捕获或已经释放 */
    }
    const fired = longPressFiredRef.current;
    longPressFiredRef.current = false;
    if (press.dragging) {
      const root = rootRef.current;
      const app = root?.closest<HTMLElement>('.app');
      const current = lastMetricsRef.current ?? metrics;
      setDragPos(null);
      lastTapAtRef.current = 0;
      if (!cancelled && root && app && current) {
        const appRect = app.getBoundingClientRect();
        const catW = root.offsetWidth || current.catW;
        const catH = root.offsetHeight || current.catH;
        const finalPos = positionForPointer(
          event.clientX,
          event.clientY,
          appRect,
          catW,
          catH,
        );
        const probe = measureMetrics(app, root, 'right') ?? current;
        const edge = snapCatEdge({
          centerX: finalPos.x + catW / 2,
          centerY: finalPos.y + catH / 2,
          appWidth: probe.appWidth || appRect.width,
          appHeight: probe.appHeight || appRect.height,
          bottomLimit: probe.bottomEdge,
        });
        // 按落点的新 edge 重新测量安全轨道，并同步给首帧渲染
        const target = measureMetrics(app, root, edge) ?? probe;
        let ratio: number;
        if (edge === 'bottom') {
          const left = clampCatLeft(finalPos.x, target.bottomMinX, target.bottomMaxX);
          ratio = catXRatioForLeft(left, target.bottomMinX, target.bottomMaxX);
        } else {
          const top = clampCatTop(finalPos.y, target.minTop, target.maxTop);
          ratio = catYRatioForTop(top, target.minTop, target.maxTop);
        }
        lastMetricsRef.current = target;
        setMetrics(target);
        catDrop(edge, ratio);
      } else {
        catDragEnd();
      }
      return;
    }
    if (cancelled || fired || press.moved) return;
    activateTap();
  }

  function handleMenuStart() {
    playCatMeow(); // 菜单开始专注 → focus.wav
    restoreFocusRef.current = false;
    setMenuOpen(false);
    catCloseQuestion();
    catArmTimer();
    if (onStartFocus) onStartFocus();
    else onOpenFocus();
  }

  function handleMenuRelax() {
    restoreFocusRef.current = false;
    setMenuOpen(false);
    catCloseQuestion();
    if (onRelax) onRelax();
    else onOpenFocus();
  }

  function handleMenuToggleSound() {
    const next = !cat.catSoundEnabled;
    cat.setSoundEnabled(next);
    if (next) {
      unlockCatAudio();
      playCatChirp(); // 开启音效反馈 → pet.wav
    }
  }

  function handleMenuHide() {
    restoreFocusRef.current = false;
    setMenuOpen(false);
    cat.setEnabled(false);
    onNotice?.('小猫挂件已隐藏，可在「设置 → 小猫专注挂件」重新开启');
  }

  // 窗口监听通过 ref 转发到当次渲染的最新处理函数，避免拖动中状态更新造成闭包过期
  moveHandlerRef.current = handlePointerMove;
  finishHandlerRef.current = finishPointer;

  if (!cat.enabled) return null;

  const dragging = cat.state === 'drag' && dragPos !== null;
  const dockedX =
    cat.edge === 'left'
      ? metrics?.leftX ?? 0
      : cat.edge === 'right'
        ? metrics?.rightX ?? 0
        : metrics
          ? catLeftForXRatio(cat.xRatio, metrics.bottomMinX, metrics.bottomMaxX)
          : 0;
  const dockedY =
    cat.edge === 'bottom'
      ? metrics
        ? bottomDockTop(metrics)
        : 0
      : catTopForYRatio(cat.yRatio, metrics?.minTop ?? 0, metrics?.maxTop ?? 0);
  const x = dragging && dragPos ? dragPos.x : dockedX;
  const y = dragging && dragPos ? dragPos.y : dockedY;
  const style = {
    '--cat-x': `${Math.round(x)}px`,
    '--cat-y': `${Math.round(y)}px`,
  } as CSSProperties;

  // bottom 停靠时用 idle 图而不是侧边探头图；侧边停靠优先用扒边贴纸，其它状态照旧
  const sideDock = cat.edge !== 'bottom';
  const spriteState: CatState =
    cat.state === 'peek-side' && !sideDock ? 'idle' : cat.state;
  const sideSprite = sideDock ? CAT_SIDE_SPRITES[cat.state] : undefined;
  const spriteFile: string = sideSprite ?? spriteState;
  const sidePose = sideSprite !== undefined;

  // 按上下可用空间决定菜单展开方向：上方放得下优先 above，
  // 极矮窗口或靠近顶部时选更宽裕的一侧；无 metrics 时默认 above
  const rootH = metrics?.catH ?? 78;
  const rootW = metrics?.catW ?? 78;
  // 含菜单与挂件之间 4px 的间距，避免极端高度下贴边被裁（4 项时桌上 192 / 矮窗 176）
  const menuEstimate = (metrics?.appHeight ?? 0) <= 440 ? 176 : 192;
  const aboveSpace = y;
  const belowSpace = metrics ? metrics.appHeight - (y + rootH) : 0;
  const menuPlacement = !metrics
    ? 'above'
    : aboveSpace >= menuEstimate
      ? 'above'
      : belowSpace > aboveSpace
        ? 'below'
        : aboveSpace >= belowSpace
          ? 'above'
          : 'below';

  // 菜单水平对齐：左右边固定向内对齐，底边按安全横向轨道避免越过 NavRail / 屏幕边缘
  const centerX = x + rootW / 2;
  const menuLeftBound =
    cat.edge === 'bottom' && metrics ? Math.max(0, metrics.leftX + BOTTOM_SIDE_GAP) : 0;
  const menuRightBound =
    cat.edge === 'bottom' && metrics
      ? metrics.appWidth - BOTTOM_SIDE_GAP
      : metrics?.appWidth ?? 0;
  const menuAlign: 'left' | 'right' | 'center' = !metrics
    ? 'right'
    : cat.edge === 'left'
      ? 'left'
      : cat.edge === 'right'
        ? 'right'
        : centerX - MENU_HALF_WIDTH < menuLeftBound
          ? 'left'
          : centerX + MENU_HALF_WIDTH > menuRightBound
            ? 'right'
            : 'center';

  return (
    <div
      ref={rootRef}
      className={`cat-companion${menuOpen ? ' is-menu-open' : ''}${dragging ? ' is-dragging' : ''}${ready ? ' is-ready' : ''}${snapping ? ' is-snapping' : ''}`}
      data-edge={cat.edge}
      data-state={spriteState}
      data-side-pose={sidePose ? 'true' : undefined}
      data-menu-align={menuAlign}
      data-menu-placement={menuPlacement}
      data-expanded={expanded ? 'true' : undefined}
      style={style}
    >
      {menuOpen ? (
        <div
          ref={menuRef}
          className="cat-companion-menu"
          role="menu"
          aria-label="小猫专注陪伴菜单"
          onKeyDown={(event) => {
            const items = Array.from(
              menuRef.current?.querySelectorAll<HTMLButtonElement>(
                '.cat-menu-item:not(:disabled)',
              ) ?? [],
            );
            if (items.length === 0) return;
            const index = items.indexOf(document.activeElement as HTMLButtonElement);
            if (event.key === 'ArrowDown') {
              event.preventDefault();
              items[index < 0 ? 0 : (index + 1) % items.length]?.focus();
            } else if (event.key === 'ArrowUp') {
              event.preventDefault();
              items[
                index < 0 ? items.length - 1 : (index - 1 + items.length) % items.length
              ]?.focus();
            } else if (event.key === 'Home') {
              event.preventDefault();
              items[0]?.focus();
            } else if (event.key === 'End') {
              event.preventDefault();
              items[items.length - 1]?.focus();
            } else if (event.key === 'Tab') {
              const onFirst = event.target === items[0];
              const onLast = event.target === items[items.length - 1];
              if ((event.shiftKey && onFirst) || (!event.shiftKey && onLast)) {
                restoreFocusRef.current = false;
                setMenuOpen(false);
                catCloseQuestion();
              }
            }
          }}
        >
          <button
            type="button"
            className="cat-menu-item"
            role="menuitem"
            onClick={handleMenuStart}
          >
            开始专注
          </button>
          <button
            type="button"
            className="cat-menu-item"
            role="menuitem"
            onClick={handleMenuRelax}
          >
            放松一下
          </button>
          <button
            type="button"
            className="cat-menu-item"
            role="menuitemcheckbox"
            aria-checked={cat.catSoundEnabled}
            aria-label={cat.catSoundEnabled ? '关闭小猫互动音效' : '开启小猫互动音效'}
            onClick={handleMenuToggleSound}
          >
            {cat.catSoundEnabled ? '音效：开' : '音效：关'}
          </button>
          <button
            type="button"
            className="cat-menu-item"
            role="menuitem"
            onClick={handleMenuHide}
          >
            暂时隐藏
          </button>
        </div>
      ) : null}

      <button
        ref={buttonRef}
        type="button"
        className="cat-companion-button"
        aria-label={STATE_LABELS[spriteState]}
        aria-haspopup="menu"
        aria-expanded={menuOpen}
        title="按住拖动 · 轻点摸摸 · 连点两下进专注 · 长按菜单"
        onPointerDown={handlePointerDown}
        onClick={(event) => {
          if (event.detail === 0) {
            unlockCatAudio();
            activateTap(true);
          }
        }}
        onKeyDown={(event) => {
          if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
            event.preventDefault();
            unlockCatAudio();
            openMenu(true);
          }
        }}
        onContextMenu={(event) => event.preventDefault()}
        onDragStart={(event) => event.preventDefault()}
      >
        <img
          key={`${spriteFile}-${cat.sequence}`}
          className="cat-companion-sprite"
          src={`${CAT_ASSET_BASE}/${spriteFile}.png`}
          alt=""
          draggable={false}
        />
        {cat.state === 'pet' || cat.state === 'shy' ? (
          <span className="cat-companion-hearts" key={`hearts-${cat.sequence}`} aria-hidden="true">
            <Heart className="cat-heart cat-heart-1" />
            <Heart className="cat-heart cat-heart-2" />
            <Heart className="cat-heart cat-heart-3" />
          </span>
        ) : null}
      </button>
    </div>
  );
}
