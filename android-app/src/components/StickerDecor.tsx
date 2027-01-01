import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type {
  ChangeEvent,
  KeyboardEvent as ReactKeyboardEvent,
  PointerEvent as ReactPointerEvent,
  RefObject,
} from 'react';
import { createPortal } from 'react-dom';
import { registerBackCloser } from '../lib/back';
import {
  MAX_PLACED_STICKERS,
  STICKER_UPDATED_EVENT,
  resolveSticker,
  sanitizePlacedStickers,
  stickerBaseSize,
} from '../lib/stickers';
import type {
  CustomImageSticker,
  PlacedSticker,
  StickerDef,
  StickerLibraryState,
} from '../lib/stickers';
import {
  loadPlacedStickers,
  newPlacedStickerId,
  savePlacedStickers,
  saveStickerLibrary,
  upsertCustomSticker,
} from '../lib/sticker-store';
import { MOMENT_WALL_MOVED_EVENT } from '../lib/photo-layout';
import {
  clampNumber,
  clampStickerCenter,
  innerBoardClampBox,
  normalizeStickerRotation,
  pinchMetrics,
  placementFromStickerCenter,
  previewFromDrag,
  previewFromPinch,
  readBoardBoxes,
  readWallBox,
  findMomentFallbackAnchor,
  estimateLegacyPageHeight,
  migratePageAnchoredStickers,
  resolveBoardBoxForPoint,
  stickerAnchorMomentId,
  stickerBoardInnerClampBox,
  stickerCenterFromPlacement,
  stickerTransformString,
} from '../lib/wall-gesture';
import type { Point, RectBox, StickerPose } from '../lib/wall-gesture';
import { StickerPreview, StickerView } from './StickerView';
import { StickerMaker } from './StickerMaker';

interface Props {
  pageRef: RefObject<HTMLDivElement | null>;
  library: StickerLibraryState;
  /** 布局变化时触发重新测量（块 / 瓦片 / 宽屏 / 筛选变化） */
  layoutKey: string;
  /** 随感列表加载中：此时木板 DOM 可能尚未渲染，绝不迁移旧 page 贴纸或写库 */
  loading?: boolean;
  filtering: boolean;
  /** 当前墙上可见随感 id：锚定到已删除 / 未显示随感的贴纸不回退到页面坐标 */
  visibleMomentIds: ReadonlySet<string>;
  decorating: boolean;
  onExitDecorating: () => void;
  onManageStickers: () => void;
}

type Box = RectBox;

interface MeasuredSticker {
  item: PlacedSticker;
  def: StickerDef;
  left: number;
  top: number;
  baseWidth: number;
  baseHeight: number;
}

interface PointerPoint {
  x: number;
  y: number;
}

interface GestureState {
  id: string;
  mode: 'drag' | 'pinch';
  pointers: Map<number, PointerPoint>;
  allPointerIds: Set<number>;
  captureEl: HTMLElement | null;
  el: HTMLElement;
  baseWidth: number;
  baseHeight: number;
  startPointer: PointerPoint;
  startCenter: Point;
  startMid: Point;
  startDistance: number;
  startAngle: number;
  startScale: number;
  startRotation: number;
  currentPose: StickerPose;
  /** 本次手势锁定的木板活动内框：整段拖动 / 捏合只在所在那块木板内活动，不进日期分隔区 */
  boardBox: RectBox;
  moved: boolean;
  ended: boolean;
  removeListeners: () => void;
}

function measureAnchors(page: HTMLElement): Map<string, Box> {
  const pageRect = page.getBoundingClientRect();
  const map = new Map<string, Box>();
  page.querySelectorAll<HTMLElement>('[data-sticker-anchor]').forEach((element) => {
    const name = element.dataset.stickerAnchor;
    if (!name) return;
    const rect = element.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    map.set(name, {
      left: rect.left - pageRect.left,
      top: rect.top - pageRect.top,
      width: rect.width,
      height: rect.height,
    });
  });
  return map;
}

function readPageBox(page: HTMLElement): Box {
  const rect = page.getBoundingClientRect();
  return { left: 0, top: 0, width: Math.max(1, rect.width), height: Math.max(1, rect.height) };
}

function releaseCapture(element: HTMLElement | null, pointerId: number): void {
  if (!element) return;
  try {
    if (element.hasPointerCapture(pointerId)) element.releasePointerCapture(pointerId);
  } catch {
    // 指针已释放或捕获已失效时忽略
  }
}

function measuredEqual(a: readonly MeasuredSticker[], b: readonly MeasuredSticker[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    const x = a[i];
    const y = b[i];
    if (
      x.item !== y.item ||
      x.def !== y.def ||
      x.left !== y.left ||
      x.top !== y.top ||
      x.baseWidth !== y.baseWidth ||
      x.baseHeight !== y.baseHeight
    ) {
      return false;
    }
  }
  return true;
}

export function StickerDecor({
  pageRef,
  library,
  layoutKey,
  loading = false,
  filtering,
  visibleMomentIds,
  decorating,
  onExitDecorating,
  onManageStickers,
}: Props) {
  const [placed, setPlaced] = useState<PlacedSticker[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [measured, setMeasured] = useState<MeasuredSticker[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [trayNote, setTrayNote] = useState<string | null>(null);

  const placedRef = useRef<PlacedSticker[]>([]);
  const measuredRef = useRef<MeasuredSticker[]>([]);
  /** 正在拖拽的贴纸预览位姿：只在活跃手势期间存在，供任何插入的 React 渲染对齐同一 transform */
  const activePoseRef = useRef<Map<string, StickerPose>>(new Map());
  const layerRef = useRef<HTMLDivElement | null>(null);
  const gestureRef = useRef<GestureState | null>(null);
  const gestureListenersRef = useRef<(() => void) | null>(null);
  const frameRef = useRef(0);
  const noteTimerRef = useRef<number | undefined>(undefined);
  const settleTimersRef = useRef<Map<string, number>>(new Map());
  const lastGestureEndRef = useRef(0);
  const decoratingRef = useRef(decorating);
  decoratingRef.current = decorating;

  const computeMeasuredList = useCallback(
    (items: readonly PlacedSticker[], override?: { id: string; pose: StickerPose }): MeasuredSticker[] => {
      const page = pageRef.current;
      if (!page) return [];
      const pageBox = readPageBox(page);
      const wallBox = readWallBox(page);
      const boards = readBoardBoxes(page);
      const anchors = measureAnchors(page);
      const next: MeasuredSticker[] = [];
      for (const item of items) {
        const def = resolveSticker(item.stickerId, library);
        if (!def) continue;
        const base = stickerBaseSize(def);
        if (override && override.id === item.id) {
          next.push({
            item,
            def,
            left: override.pose.left,
            top: override.pose.top,
            baseWidth: base.width,
            baseHeight: base.height,
          });
          continue;
        }
        const anchorMomentId = stickerAnchorMomentId(item.anchor);
        const allowPageFallback =
          !filtering && (anchorMomentId === null || visibleMomentIds.has(anchorMomentId));
        const fallbackAnchor =
          item.anchor.startsWith('block:') || item.anchor.startsWith('tile:')
            ? findMomentFallbackAnchor(anchors, anchorMomentId)
            : undefined;
        const center = stickerCenterFromPlacement(
          item,
          anchors,
          pageBox,
          base.width,
          base.height,
          allowPageFallback,
          wallBox,
          fallbackAnchor,
          boards,
        );
        if (!center) continue;
        next.push({
          item,
          def,
          left: center.x,
          top: center.y,
          baseWidth: base.width,
          baseHeight: base.height,
        });
      }
      return next;
    },
    [filtering, library, pageRef, visibleMomentIds],
  );

  /** 同步把 placed 与 measured 一起提交，彻底消除「先回到旧位置一帧再跳回」的闪帧 */
  const applyPlaced = useCallback(
    (next: PlacedSticker[], override?: { id: string; pose: StickerPose }) => {
      const clean = sanitizePlacedStickers(next);
      placedRef.current = clean;
      const nextMeasured = computeMeasuredList(clean, override);
      measuredRef.current = nextMeasured;
      setPlaced(clean);
      setMeasured(nextMeasured);
      void savePlacedStickers(clean, false).catch(() => {});
    },
    [computeMeasuredList],
  );

  const measureSync = useCallback(() => {
    frameRef.current = 0;
    const next = computeMeasuredList(placedRef.current);
    if (!measuredEqual(next, measuredRef.current)) {
      measuredRef.current = next;
      setMeasured(next);
    }
  }, [computeMeasuredList]);

  const scheduleMeasure = useCallback(() => {
    if (frameRef.current) return;
    frameRef.current = window.requestAnimationFrame(measureSync);
  }, [measureSync]);

  // 布局相关变更在浏览器绘制前同步测好，绝不把旧坐标画到屏幕上
  useLayoutEffect(() => {
    measureSync();
  }, [measureSync, layoutKey, placed, loaded, library]);

  // 拆成多块按天木板后：旧版 anchor==='page' 的贴纸若继续按新页面总高度比例算会纵向漂移。
  // 在「非加载中、非筛选的全量布局」且木板与真实内容锚点均已渲染时，按旧整墙净高估算迁移一次到最近 tile/block/board 锚点；
  // 条件不满足时直接返回且不写 migrated 标记、不写库，留给下一轮 layoutKey 重试。
  const pageAnchorMigratedRef = useRef(false);
  useLayoutEffect(() => {
    if (!loaded || loading || filtering || pageAnchorMigratedRef.current) return;
    const page = pageRef.current;
    if (!page) return;
    const items = placedRef.current;
    if (!items.some((item) => item.anchor === 'page')) {
      pageAnchorMigratedRef.current = true;
      return;
    }
    const boards = Array.from(page.querySelectorAll<HTMLElement>('.moment-wall'));
    if (boards.length === 0) return;
    const anchors = measureAnchors(page);
    let hasContentAnchor = false;
    for (const key of anchors.keys()) {
      if (key.startsWith('tile:') || key.startsWith('block:')) {
        hasContentAnchor = true;
        break;
      }
    }
    if (!hasContentAnchor) return; // 只有 header/search 锚点时不迁移
    const pageBox = readPageBox(page);
    const pageRect = page.getBoundingClientRect();
    const legacyHeight = estimateLegacyPageHeight(
      boards.map((b) => {
        const bcs = getComputedStyle(b);
        return {
          outerTopInPage: b.getBoundingClientRect().top - pageRect.top,
          clientHeight: b.clientHeight,
          paddingTop: Number.parseFloat(bcs.paddingTop) || 0,
          paddingBottom: Number.parseFloat(bcs.paddingBottom) || 0,
        };
      }),
      pageBox.height,
    );
    const { next, changed } = migratePageAnchoredStickers(items, anchors, {
      left: 0,
      top: 0,
      width: pageBox.width,
      height: legacyHeight,
    });
    pageAnchorMigratedRef.current = true;
    if (changed) applyPlaced(next);
  }, [loaded, loading, filtering, layoutKey, pageRef, applyPlaced]);

  useEffect(() => {
    let alive = true;
    const sync = () => {
      loadPlacedStickers()
        .then((list) => {
          if (!alive) return;
          placedRef.current = list;
          setPlaced(list);
          setLoaded(true);
        })
        .catch(() => {
          if (alive) setLoaded(true);
        });
    };
    sync();
    window.addEventListener(STICKER_UPDATED_EVENT, sync);
    return () => {
      alive = false;
      window.removeEventListener(STICKER_UPDATED_EVENT, sync);
    };
  }, []);

  useEffect(() => {
    const page = pageRef.current;
    if (!page) return;
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(scheduleMeasure) : null;
    observer?.observe(page);
    window.addEventListener('resize', scheduleMeasure);
    // 照片在墙上被拖动或复位时，贴在照片上的贴纸跟着走（事件已在 rAF 内发出，当帧同步测量做到零帧差）
    window.addEventListener(MOMENT_WALL_MOVED_EVENT, measureSync);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', scheduleMeasure);
      window.removeEventListener(MOMENT_WALL_MOVED_EVENT, measureSync);
    };
  }, [pageRef, measureSync, scheduleMeasure]);

  const clearSettleTimer = useCallback((id: string) => {
    const prev = settleTimersRef.current.get(id);
    if (prev) {
      window.clearTimeout(prev);
      settleTimersRef.current.delete(id);
    }
  }, []);

  const markSettling = useCallback(
    (id: string) => {
      clearSettleTimer(id);
      const node = layerRef.current?.querySelector<HTMLElement>(
        `[data-sticker-id="${CSS.escape(id)}"]`,
      );
      if (!node) return;
      node.classList.remove('is-dragging');
      node.classList.add('is-settling');
      const timer = window.setTimeout(() => {
        node.classList.remove('is-settling');
        settleTimersRef.current.delete(id);
      }, 190);
      settleTimersRef.current.set(id, timer);
    },
    [clearSettleTimer],
  );

  const detachGestureListeners = useCallback(() => {
    if (gestureListenersRef.current) {
      const remove = gestureListenersRef.current;
      gestureListenersRef.current = null;
      remove();
    }
  }, []);

  const restoreScrimTouchAction = useCallback(() => {
    const scrim = pageRef.current?.querySelector<HTMLElement>('.sticker-scrim');
    if (scrim) scrim.style.touchAction = '';
  }, [pageRef]);

  const computePoseForGesture = useCallback((gesture: GestureState): StickerPose | null => {
    const page = pageRef.current;
    if (!page) return null;
    const pageBox = readPageBox(page);
    // 锁死在本次手势所属的那一块木板内框：绝不跨入日期分隔条或相邻木板
    const clampBox = gesture.boardBox;
    if (gesture.mode === 'pinch' && gesture.pointers.size >= 2) {
      const points = Array.from(gesture.pointers.values());
      return previewFromPinch(
        {
          mid: gesture.startMid,
          distance: gesture.startDistance,
          angle: gesture.startAngle,
          center: gesture.startCenter,
          scale: gesture.startScale,
          rotation: gesture.startRotation,
        },
        points,
        gesture.baseWidth,
        gesture.baseHeight,
        pageBox,
        clampBox,
      );
    }
    const remaining = Array.from(gesture.pointers.values())[0] ?? gesture.startPointer;
    return previewFromDrag(
      {
        pointer: gesture.startPointer,
        center: gesture.startCenter,
        scale: gesture.startScale,
        rotation: gesture.startRotation,
      },
      remaining,
      gesture.baseWidth,
      gesture.baseHeight,
      pageBox,
      clampBox,
    );
  }, [pageRef]);

  /** 拖动中只写这一张贴纸节点的 transform，不触发任何 React 重渲染 */
  const writePoseToDom = useCallback((gesture: GestureState, pose: StickerPose) => {
    gesture.currentPose = pose;
    activePoseRef.current.set(gesture.id, pose);
    gesture.el.style.transform = stickerTransformString(pose.left, pose.top, pose.rotation, pose.scale);
  }, []);

  const rebaseDrag = useCallback((gesture: GestureState) => {
    const pointer = Array.from(gesture.pointers.values())[0] ?? gesture.startPointer;
    gesture.mode = 'drag';
    gesture.startPointer = { x: pointer.x, y: pointer.y };
    gesture.startCenter = { x: gesture.currentPose.left, y: gesture.currentPose.top };
    gesture.startScale = gesture.currentPose.scale;
    gesture.startRotation = gesture.currentPose.rotation;
  }, []);

  const rebasePinch = useCallback((gesture: GestureState) => {
    const metrics = pinchMetrics(Array.from(gesture.pointers.values()));
    if (!metrics) return;
    gesture.mode = 'pinch';
    gesture.startMid = metrics.mid;
    gesture.startDistance = metrics.distance;
    gesture.startAngle = metrics.angle;
    gesture.startCenter = { x: gesture.currentPose.left, y: gesture.currentPose.top };
    gesture.startScale = gesture.currentPose.scale;
    gesture.startRotation = gesture.currentPose.rotation;
  }, []);

  const addPointerToGesture = useCallback(
    (pointerId: number, x: number, y: number) => {
      const gesture = gestureRef.current;
      if (!gesture || gesture.ended || !decoratingRef.current) return;
      if (gesture.pointers.has(pointerId)) return;
      if (gesture.pointers.size >= 2) return; // 最多两根手指参与缩放旋转，多余手指忽略
      gesture.pointers.set(pointerId, { x, y });
      gesture.allPointerIds.add(pointerId);
      try {
        gesture.captureEl?.setPointerCapture(pointerId);
      } catch {
        // window 监听兜底
      }
      const scrim = pageRef.current?.querySelector<HTMLElement>('.sticker-scrim');
      if (scrim) scrim.style.touchAction = 'none';
      rebasePinch(gesture);
      gesture.moved = true;
      const pose = computePoseForGesture(gesture);
      if (pose) writePoseToDom(gesture, pose);
    },
    [computePoseForGesture, pageRef, rebasePinch, writePoseToDom],
  );

  const finishGesture = useCallback(
    (cancelled: boolean) => {
      const gesture = gestureRef.current;
      if (!gesture || gesture.ended) return;
      gesture.ended = true;
      detachGestureListeners();
      for (const id of gesture.allPointerIds) releaseCapture(gesture.captureEl, id);
      restoreScrimTouchAction();
      if (gestureRef.current === gesture) gestureRef.current = null;
      lastGestureEndRef.current = performance.now();
      gesture.el.classList.remove('is-dragging');
      activePoseRef.current.delete(gesture.id);

      const committedEntry = measuredRef.current.find((entry) => entry.item.id === gesture.id);
      const pose = gesture.currentPose;

      if (cancelled || !gesture.moved) {
        // 取消或原地轻点：回到已保存坐标；取消已移动的情况用平滑过渡滑回去
        if (committedEntry) {
          gesture.el.style.transform = stickerTransformString(
            committedEntry.left,
            committedEntry.top,
            committedEntry.item.rotation,
            committedEntry.item.scale,
          );
        }
        if (cancelled && gesture.moved) markSettling(gesture.id);
        return;
      }

      const page = pageRef.current;
      const base = placedRef.current.find((item) => item.id === gesture.id);
      if (!page || !base || !committedEntry) {
        if (committedEntry) {
          gesture.el.style.transform = stickerTransformString(
            committedEntry.left,
            committedEntry.top,
            committedEntry.item.rotation,
            committedEntry.item.scale,
          );
        }
        return;
      }

      const pageBox = readPageBox(page);
      const anchors = measureAnchors(page);
      const placedItem = placementFromStickerCenter(
        base,
        pose.left,
        pose.top,
        pose.scale,
        pose.rotation,
        anchors,
        pageBox,
      );
      const cleanNext = sanitizePlacedStickers(
        placedRef.current.map((item) => (item.id === placedItem.id ? placedItem : item)),
      );
      const savedItem = cleanNext.find((item) => item.id === gesture.id) ?? placedItem;
      // 用松手后的持久化数据反推一次精确中心（和后续 measureSync 完全同一公式），彻底消除松手微跳
      const committedCenter = stickerCenterFromPlacement(
        savedItem,
        anchors,
        pageBox,
        gesture.baseWidth,
        gesture.baseHeight,
        true,
        gesture.boardBox,
      );
      const exactPose: StickerPose = {
        left: committedCenter ? committedCenter.x : pose.left,
        top: committedCenter ? committedCenter.y : pose.top,
        scale: savedItem.scale,
        rotation: savedItem.rotation,
      };
      // 先把 DOM 写成最终精确字符串，再一次性提交 placed + measured；React 渲染结果与 DOM 一致，不会回跳
      gesture.el.style.transform = stickerTransformString(
        exactPose.left,
        exactPose.top,
        exactPose.rotation,
        exactPose.scale,
      );
      applyPlaced(cleanNext, { id: gesture.id, pose: exactPose });
    },
    [applyPlaced, detachGestureListeners, markSettling, pageRef, restoreScrimTouchAction],
  );

  useEffect(() => {
    if (!decorating) {
      if (gestureRef.current) finishGesture(true);
      setSelectedId(null);
      activePoseRef.current.clear();
    }
  }, [decorating, finishGesture]);

  // 装饰模式下点击贴纸之外的空白（非工具栏）：
  // 若正有手势在进行，把这一指加入手势支持「第二根手指落在画面任何位置都能双指缩放」；否则由 scrim 取消选中
  useEffect(() => {
    if (!decorating) return;
    const onWindowPointerDown = (event: PointerEvent) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest('.sticker-tray, button, input, select, textarea, a, label')) return;
      const gesture = gestureRef.current;
      if (gesture && !gesture.ended) {
        event.preventDefault();
        addPointerToGesture(event.pointerId, event.clientX, event.clientY);
      }
    };
    window.addEventListener('pointerdown', onWindowPointerDown);
    return () => window.removeEventListener('pointerdown', onWindowPointerDown);
  }, [addPointerToGesture, decorating]);

  // 卸载清理固定空依赖：由 ref 调用最新回调，避免贴纸库/筛选变化时误触发清理把进行中的手势取消
  const finishGestureRef = useRef(finishGesture);
  finishGestureRef.current = finishGesture;
  const detachGestureListenersRef = useRef(detachGestureListeners);
  detachGestureListenersRef.current = detachGestureListeners;
  useEffect(
    () => () => {
      window.clearTimeout(noteTimerRef.current);
      if (frameRef.current) window.cancelAnimationFrame(frameRef.current);
      if (gestureRef.current) finishGestureRef.current(true);
      detachGestureListenersRef.current();
      settleTimersRef.current.forEach((timer) => window.clearTimeout(timer));
      settleTimersRef.current.clear();
    },
    [],
  );

  const startGesture = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>, id: string) => {
      if (!decorating || (event.pointerType === 'mouse' && event.button !== 0)) return;
      event.stopPropagation();
      event.preventDefault();

      const existing = gestureRef.current;
      if (existing && !existing.ended) {
        if (existing.id === id) addPointerToGesture(event.pointerId, event.clientX, event.clientY);
        return;
      }

      const measuredItem = measuredRef.current.find((entry) => entry.item.id === id);
      if (!measuredItem) return;
      const el = event.currentTarget;
      clearSettleTimer(id);
      el.classList.remove('is-settling');
      el.classList.add('is-dragging');

      try {
        el.setPointerCapture(event.pointerId);
      } catch {
        // window 监听兜底
      }

      const point = { x: event.clientX, y: event.clientY };
      const initialPose: StickerPose = {
        left: measuredItem.left,
        top: measuredItem.top,
        scale: measuredItem.item.scale,
        rotation: measuredItem.item.rotation,
      };
      const pageEl = pageRef.current;
      const startBoards = pageEl ? readBoardBoxes(pageEl) : [];
      const startBoard = resolveBoardBoxForPoint(startBoards, initialPose.left, initialPose.top);
      const startBoardBox = startBoard
        ? innerBoardClampBox(startBoard)
        : pageEl
          ? readWallBox(pageEl)
          : { left: 0, top: 0, width: 360, height: 640 };
      const gesture: GestureState = {
        id,
        mode: 'drag',
        pointers: new Map([[event.pointerId, point]]),
        allPointerIds: new Set([event.pointerId]),
        captureEl: el,
        el,
        baseWidth: measuredItem.baseWidth,
        baseHeight: measuredItem.baseHeight,
        startPointer: point,
        startCenter: { x: initialPose.left, y: initialPose.top },
        startMid: point,
        startDistance: 0,
        startAngle: 0,
        startScale: initialPose.scale,
        startRotation: initialPose.rotation,
        currentPose: initialPose,
        boardBox: startBoardBox,
        moved: false,
        ended: false,
        removeListeners: () => {},
      };
      activePoseRef.current.set(id, initialPose);

      const onPointerMove = (ev: PointerEvent) => {
        const current = gestureRef.current;
        if (!current || current.ended || !current.pointers.has(ev.pointerId)) return;
        if (ev.cancelable) ev.preventDefault();
        current.pointers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
        const pose = computePoseForGesture(current);
        if (!pose) return;
        if (Math.hypot(pose.left - current.startCenter.x, pose.top - current.startCenter.y) > 1.5) {
          current.moved = true;
        }
        if (current.mode === 'pinch') current.moved = true;
        writePoseToDom(current, pose);
      };
      const onTouchMove = (ev: TouchEvent) => {
        const current = gestureRef.current;
        if (current && !current.ended && ev.cancelable) ev.preventDefault();
      };
      const onPointerUp = (ev: PointerEvent) => {
        const current = gestureRef.current;
        if (!current || current.ended || !current.pointers.has(ev.pointerId)) return;
        // 用松手瞬间的最新坐标再算一次位姿，杜绝最后一小段位移丢失造成松手位移跳
        current.pointers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
        const pose = computePoseForGesture(current);
        if (pose) writePoseToDom(current, pose);
        current.pointers.delete(ev.pointerId);
        if (current.pointers.size >= 1) {
          // 双指松开一根，剩下那根手指继续拖动：以当前位置做新基准，不跳变
          rebaseDrag(current);
          return;
        }
        finishGesture(false);
      };
      const onPointerCancel = (ev: PointerEvent) => {
        const current = gestureRef.current;
        if (!current || current.ended || !current.pointers.has(ev.pointerId)) return;
        finishGesture(true);
      };
      const onWindowBlur = () => {
        if (gestureRef.current === gesture && !gesture.ended) finishGesture(true);
      };

      gesture.removeListeners = () => {
        window.removeEventListener('pointermove', onPointerMove);
        window.removeEventListener('touchmove', onTouchMove);
        window.removeEventListener('pointerup', onPointerUp);
        window.removeEventListener('pointercancel', onPointerCancel);
        window.removeEventListener('blur', onWindowBlur);
      };
      window.addEventListener('pointermove', onPointerMove, { passive: false });
      window.addEventListener('touchmove', onTouchMove, { passive: false });
      window.addEventListener('pointerup', onPointerUp);
      window.addEventListener('pointercancel', onPointerCancel);
      window.addEventListener('blur', onWindowBlur);
      gestureListenersRef.current = () => gesture.removeListeners();
      gestureRef.current = gesture;

      const scrim = pageRef.current?.querySelector<HTMLElement>('.sticker-scrim');
      if (scrim) scrim.style.touchAction = 'none';
      setSelectedId(id);
    },
    [addPointerToGesture, clearSettleTimer, computePoseForGesture, decorating, finishGesture, pageRef, rebaseDrag, writePoseToDom],
  );

  const makePlacedAt = useCallback(
    (base: PlacedSticker, center: Point, scale: number, rotation: number, page: HTMLElement): PlacedSticker => {
      const pageBox = readPageBox(page);
      const anchors = measureAnchors(page);
      return placementFromStickerCenter(base, center.x, center.y, scale, rotation, anchors, pageBox);
    },
    [pageRef],
  );

  const showTrayNote = useCallback((message: string) => {
    setTrayNote(message);
    window.clearTimeout(noteTimerRef.current);
    noteTimerRef.current = window.setTimeout(() => setTrayNote(null), 3200);
  }, []);

  const addSticker = useCallback(
    (def: StickerDef) => {
      const page = pageRef.current;
      if (!page) return false;
      if (placedRef.current.length >= MAX_PLACED_STICKERS) {
        showTrayNote(`最多摆 ${MAX_PLACED_STICKERS} 张贴纸，先删掉一些吧`);
        return false;
      }
      const pageRect = page.getBoundingClientRect();
      const wallBox = readWallBox(page);
      const boards = readBoardBoxes(page);
      const scroller = page.closest('.main') as HTMLElement | null;
      const scrollerRect = scroller?.getBoundingClientRect();
      const visibleCenterX = scrollerRect
        ? scrollerRect.left + scrollerRect.width / 2
        : pageRect.left + pageRect.width / 2;
      const visibleCenterY = scrollerRect
        ? scrollerRect.top + Math.min(scrollerRect.height * 0.42, 300)
        : pageRect.top + Math.min(pageRect.height * 0.34, 260);
      const base = stickerBaseSize(def);
      const maxZ = placedRef.current.reduce((max, item) => Math.max(max, item.z), 0);
      const rotation = Math.round((Math.random() * 10 - 5) * 10) / 10;
      const rawCx = visibleCenterX - pageRect.left;
      const rawCy = visibleCenterY - pageRect.top;
      const boardClampBox = stickerBoardInnerClampBox(boards, rawCx, rawCy, wallBox);
      const start = clampStickerCenter(
        rawCx,
        rawCy,
        base.width,
        base.height,
        1,
        boardClampBox,
        rotation,
      );
      const baseItem: PlacedSticker = {
        id: newPlacedStickerId(),
        stickerId: def.id,
        anchor: 'page',
        rx: 0.5,
        ry: 0.5,
        fx: 0.5,
        fy: 0.5,
        scale: 1,
        rotation,
        z: maxZ + 1,
      };
      const placedItem = makePlacedAt(baseItem, start, 1, rotation, page);
      applyPlaced([...placedRef.current, placedItem]);
      setSelectedId(placedItem.id);
      setTrayNote(null);
      return true;
    },
    [applyPlaced, makePlacedAt, pageRef, showTrayNote],
  );

  const [trayMakerFile, setTrayMakerFile] = useState<File | null>(null);
  const [pendingPlaceId, setPendingPlaceId] = useState<string | null>(null);

  const handleTrayFileChange = useCallback((event: ChangeEvent<HTMLInputElement>) => {
    const input = event.target;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    setTrayNote(null);
    setTrayMakerFile(file);
  }, []);

  const handleMakeKeyDown = useCallback((event: ReactKeyboardEvent<HTMLLabelElement>) => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    event.preventDefault();
    event.currentTarget.querySelector<HTMLInputElement>('input[type="file"]')?.click();
  }, []);

  const closeTrayMaker = useCallback(() => {
    setTrayMakerFile(null);
  }, []);

  const handleTrayMakerSaved = useCallback(
    async (sticker: CustomImageSticker) => {
      // 先入库；若失败抛给工坊弹窗显示错误且不关窗，成功后再关窗并等新库数据到达
      await saveStickerLibrary(upsertCustomSticker(library, sticker));
      setTrayMakerFile(null);
      setPendingPlaceId(sticker.id);
    },
    [library],
  );

  // 等 useStickerLibrary 刷新到包含新贴纸的那次渲染后再贴出，避免旧闭包 resolveSticker 找不到新 id
  useEffect(() => {
    if (!pendingPlaceId) return;
    const def = library.custom.find((item) => item.id === pendingPlaceId);
    if (!def) return;
    setPendingPlaceId(null);
    if (addSticker(def)) {
      setTrayNote('新贴纸已贴到画面中央，可直接拖动或双指调整');
    }
  }, [pendingPlaceId, library, addSticker]);

  const updateSelected = useCallback(
    (patch: Partial<PlacedSticker>) => {
      if (!selectedId) return;
      const page = pageRef.current;
      const pageBox = page ? readPageBox(page) : null;
      const wallBox = page ? readWallBox(page) : null;
      const boards = page ? readBoardBoxes(page) : [];
      const anchors = page ? measureAnchors(page) : null;
      const current = measuredRef.current.find((entry) => entry.item.id === selectedId);
      const next = placedRef.current.map((item) => {
        if (item.id !== selectedId) return item;
        const scale = clampNumber(patch.scale ?? item.scale, 0.3, 3.5);
        const rotation = normalizeStickerRotation(patch.rotation ?? item.rotation);
        const candidate: PlacedSticker = { ...item, ...patch, scale, rotation };
        if (!pageBox || !wallBox || !anchors || !current) return candidate;
        const box = stickerBoardInnerClampBox(boards, current.left, current.top, wallBox);
        const center = clampStickerCenter(
          current.left,
          current.top,
          current.baseWidth,
          current.baseHeight,
          scale,
          box,
          rotation,
        );
        return placementFromStickerCenter(
          candidate,
          center.x,
          center.y,
          scale,
          rotation,
          anchors,
          pageBox,
        );
      });
      applyPlaced(next);
      markSettling(selectedId);
    },
    [applyPlaced, markSettling, pageRef, selectedId],
  );

  const deleteSelected = useCallback(() => {
    if (!selectedId) return;
    if (gestureRef.current?.id === selectedId) finishGesture(true);
    applyPlaced(placedRef.current.filter((item) => item.id !== selectedId));
    activePoseRef.current.delete(selectedId);
    setSelectedId(null);
  }, [applyPlaced, finishGesture, selectedId]);

  const selectedItem = selectedId
    ? placed.find((item) => item.id === selectedId) ?? null
    : null;
  const selectedDef = selectedItem ? resolveSticker(selectedItem.stickerId, library) : null;

  // 系统返回 / 侧滑：装饰态下先取消选中贴纸，没有选中再退出装饰模式；抠图工坊打开时交给工坊自己处理
  const selectedIdRef = useRef(selectedId);
  selectedIdRef.current = selectedId;
  const exitDecoratingRef = useRef(onExitDecorating);
  exitDecoratingRef.current = onExitDecorating;
  useEffect(() => {
    if (!decorating || trayMakerFile) return;
    return registerBackCloser(() => {
      if (selectedIdRef.current !== null) {
        setSelectedId(null);
        return false; // 消费本次返回但留在栈内，下一次返回再退出装饰模式
      }
      exitDecoratingRef.current();
      return true;
    });
  }, [decorating, trayMakerFile]);

  const trayList = useMemo(() => library.custom.slice().reverse(), [library]);

  return (
    <>
      {decorating ? (
        <div
          className="sticker-scrim"
          onPointerDown={(event) => {
            if (gestureRef.current && !gestureRef.current.ended) return;
            if (performance.now() - lastGestureEndRef.current < 220) return;
            setSelectedId(null);
          }}
        />
      ) : null}

      <div className={`sticker-layer${decorating ? ' is-decorating' : ''}`} ref={layerRef}>
        {measured.map((entry) => {
          const { item, def, baseWidth, baseHeight } = entry;
          const live = activePoseRef.current.get(item.id);
          const cx = live ? live.left : entry.left;
          const cy = live ? live.top : entry.top;
          const rotation = live ? live.rotation : item.rotation;
          const scale = live ? live.scale : item.scale;
          const isSelected = decorating && selectedId === item.id;
          return (
            <div
              key={item.id}
              className={`sticker-node${isSelected ? ' is-selected' : ''}`}
              data-sticker-id={item.id}
              style={{
                left: 0,
                top: 0,
                marginLeft: `${-baseWidth / 2}px`,
                marginTop: `${-baseHeight / 2}px`,
                width: `${baseWidth}px`,
                height: `${baseHeight}px`,
                zIndex: Math.max(1, Math.round(item.z)),
                transform: stickerTransformString(cx, cy, rotation, scale),
              }}
              onPointerDown={(event) => startGesture(event, item.id)}
            >
              <StickerView def={def} />
              {isSelected ? <span className="sticker-selection-ring" aria-hidden="true" /> : null}
            </div>
          );
        })}
      </div>

      {decorating && !trayMakerFile ? createPortal(
        <div className="sticker-tray" role="region" aria-label="贴纸装饰">
          {selectedItem && selectedDef ? (
            <div className="sticker-selected-bar">
              <span className="sticker-selected-name">{selectedDef.name}</span>
              <div className="sticker-selected-actions">
                <button
                  type="button"
                  className="sticker-tool-btn"
                  aria-label="缩小贴纸"
                  onClick={() => updateSelected({ scale: selectedItem.scale - 0.12 })}
                >
                  小
                </button>
                <button
                  type="button"
                  className="sticker-tool-btn"
                  aria-label="放大贴纸"
                  onClick={() => updateSelected({ scale: selectedItem.scale + 0.12 })}
                >
                  大
                </button>
                <button
                  type="button"
                  className="sticker-tool-btn"
                  aria-label="向左旋转贴纸"
                  onClick={() =>
                    updateSelected({ rotation: selectedItem.rotation - 12 })
                  }
                >
                  ↺
                </button>
                <button
                  type="button"
                  className="sticker-tool-btn"
                  aria-label="向右旋转贴纸"
                  onClick={() =>
                    updateSelected({ rotation: selectedItem.rotation + 12 })
                  }
                >
                  ↻
                </button>
                <button
                  type="button"
                  className="sticker-tool-btn is-danger"
                  aria-label="删除贴纸"
                  onClick={deleteSelected}
                >
                  删除
                </button>
              </div>
            </div>
          ) : null}

          <div className="sticker-tray-head">
            <div className="sticker-tray-title">
              <span>贴纸装饰</span>
              <span className="sticker-tray-count">{measured.length} 张</span>
            </div>
            <div className="sticker-tray-head-actions">
              <button type="button" className="chip chip-compact" onClick={onManageStickers}>
                管理贴纸
              </button>
              <button type="button" className="chip chip-compact" onClick={onExitDecorating}>
                完成
              </button>
            </div>
          </div>

          <div className="sticker-tray-grid" role="list" aria-label="选择贴纸">
            {trayList.length === 0 ? (
              <div className="sticker-tray-empty-card">
                <label
                  className="btn-primary sticker-tray-make-btn"
                  tabIndex={0}
                  onKeyDown={handleMakeKeyDown}
                >
                  ＋ 选张照片做贴纸
                  <input
                    type="file"
                    accept="image/*"
                    hidden
                    onChange={handleTrayFileChange}
                  />
                </label>
                <p className="sticker-tray-empty">
                  还没有照片贴纸：选一张照片在本机抠出人像或风景，做好后直接贴到画面中央，不用跳去设置。
                </p>
              </div>
            ) : (
              <>
                {trayList.map((def) => (
                  <button
                    key={def.id}
                    type="button"
                    className="sticker-tray-item"
                    aria-label={`添加贴纸：${def.name}`}
                    title={def.name}
                    onClick={() => addSticker(def)}
                  >
                    <StickerPreview def={def} maxWidth={78} maxHeight={54} />
                    <span className="sticker-tray-item-name">{def.name}</span>
                  </button>
                ))}
                <label
                  className="sticker-tray-item sticker-tray-add"
                  role="button"
                  tabIndex={0}
                  aria-label="选张照片做新贴纸"
                  title="选张照片做新贴纸"
                  onKeyDown={handleMakeKeyDown}
                >
                  <span className="sticker-tray-add-plus" aria-hidden="true">＋</span>
                  <span className="sticker-tray-item-name">做贴纸</span>
                  <input
                    type="file"
                    accept="image/*"
                    hidden
                    onChange={handleTrayFileChange}
                  />
                </label>
              </>
            )}
          </div>
          <p className="sticker-tray-hint">
            {trayNote ??
              (trayList.length === 0
                ? '长按画面空白处可随时唤出这里；也可以直接选照片做第一张自定义贴纸。'
                : '点一张贴到画面上，末尾「＋」可继续做新贴纸；拖动摆放，双指缩放旋转。')}
          </p>
        </div>,
        document.body,
      ) : null}

      {trayMakerFile ? (
        <StickerMaker
          initialFile={trayMakerFile}
          saveLabel="保存并贴上"
          onClose={closeTrayMaker}
          onSaved={handleTrayMakerSaved}
        />
      ) : null}
    </>
  );
}
