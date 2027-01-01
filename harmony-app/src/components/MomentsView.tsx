import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties, PointerEvent as ReactPointerEvent } from 'react';
import { formatMD, toISO } from '../lib/date';
import { collectDayViewerPhotos, dayDividerLabel, localDayKey, planDayWalls } from '../lib/day-wall';
import { momentPhotos, matchMomentSearch } from '../lib/moments';
import type { MomentWallBlock, MomentWallTile } from '../lib/moment-wall';
import {
  MOMENT_WALL_MOVED_EVENT,
  PHOTO_LAYOUT_UPDATED_EVENT,
  nextPhotoOrder,
  photoLayoutMap,
  photoOffsetPixels,
  photoZIndex,
  sanitizePhotoLayouts,
} from '../lib/photo-layout';
import type { PhotoLayoutEntry } from '../lib/photo-layout';
import { loadPhotoLayouts, savePhotoLayouts } from '../lib/photo-layout-store';
import { photoSaveName } from '../lib/photo-save';
import {
  PHOTO_CARD_HOLD_MS,
  baseCenterFromRect,
  clampPhotoOffset,
  decidePhotoPress,
  edgeAutoScrollVelocity,
  photoTransformString,
} from '../lib/wall-gesture';
import { useStickerLibrary } from '../hooks/useStickerLibrary';
import { DayBoardExportSheet } from './DayBoardExportSheet';
import { DayMomentsEditSheet } from './DayMomentsEditSheet';
import { MomentsIcon } from './Icons';
import { PhotoViewer } from './PhotoViewer';
import { StickerDecor } from './StickerDecor';
import { ThemeToggle } from './ThemeToggle';
import type { Moment } from '../types';

interface Props {
  moments: Moment[];
  loading: boolean;
  /** 平板宽屏使用更宽的软木板与 4 列排布 */
  wide?: boolean;
  onOpen: (moment: Moment) => void;
  onNew: () => void;
  /** 从贴纸托盘跳到设置里的贴纸管理 */
  onManageStickers?: () => void;
  /** 「编辑」这一天的随感：纯存储增删（不自动关闭外层弹层），保存面板统一一次提交 */
  onSaveMoment?: (moment: Moment) => Promise<void>;
  onDeleteMoment?: (id: string) => Promise<void>;
  onMomentsEdited?: (result: { savedCount: number; deletedCount: number }) => void;
}

const BLANK_LONG_PRESS_MS = 430;
const PRESS_CANCEL_PX = 8;
const PHOTO_SETTLE_MS = 210;

interface PhotoPressSession {
  tileId: string;
  pointerId: number;
  pointerType: string;
  pinX: number;
  tilt: number;
  captureEl: HTMLElement;
  tileEl: HTMLElement;
  wallEl: HTMLElement;
  scroller: HTMLElement | null;
  downX: number;
  downY: number;
  startX: number;
  startY: number;
  lastX: number;
  lastY: number;
  startedAt: number;
  timer: number;
  autoScrollRaf: number;
  followRaf: number;
  settleTimer: number;
  activated: boolean;
  moved: boolean;
  ended: boolean;
  wallLeft: number;
  wallTop: number;
  wallWidth: number;
  wallHeight: number;
  startScrollLeft: number;
  startScrollTop: number;
  baseCenterX: number;
  baseCenterY: number;
  startOffsetX: number;
  startOffsetY: number;
  offsetX: number;
  offsetY: number;
  tileWidth: number;
  tileHeight: number;
  removeListeners: () => void;
}

interface BlankPressSession {
  pointerId: number;
  startX: number;
  startY: number;
  timer: number;
}

function flippedAlign(align: MomentWallBlock<Moment>['align']): MomentWallBlock<Moment>['align'] {
  if (align === 'left') return 'right';
  if (align === 'right') return 'left';
  return 'center';
}

function releasePointerCapture(element: Element, pointerId: number): void {
  try {
    if (element.hasPointerCapture(pointerId)) element.releasePointerCapture(pointerId);
  } catch {
    // 指针已经结束或捕获已失效时忽略
  }
}

export function MomentsView({
  moments,
  loading,
  wide = false,
  onOpen,
  onNew,
  onManageStickers,
  onSaveMoment,
  onDeleteMoment,
  onMomentsEdited,
}: Props) {
  const photoCount = moments.reduce((sum, moment) => sum + momentPhotos(moment).length, 0);
  const library = useStickerLibrary();
  const [query, setQuery] = useState('');
  const [decorating, setDecorating] = useState(false);
  const [wallViewer, setWallViewer] = useState<{
    items: Array<{ src: string; name: string }>;
    index: number;
  } | null>(null);
  const [exportBoard, setExportBoard] = useState<{ day: string; boardEl: HTMLElement } | null>(null);
  const [editDay, setEditDay] = useState<string | null>(null);
  /** 弹层（导出 / 大图 / 编辑这一天）打开期间，禁止外层木板长按贴纸或拖卡响应穿透冒泡 */
  const overlayOpenRef = useRef(false);
  overlayOpenRef.current = Boolean(exportBoard || wallViewer || editDay);
  /** 手指落下时命中的点击分区；卡片 setPointerCapture 后 click 会派到外层，靠它判断分区 */
  const pressedZoneRef = useRef<'photo' | 'caption' | 'note'>('photo');
  const [photoLayout, setPhotoLayout] = useState<PhotoLayoutEntry[]>([]);
  const [wallWidth, setWallWidth] = useState(0);
  const filtering = query.trim().length > 0;
  const pageRef = useRef<HTMLDivElement | null>(null);
  const wallRef = useRef<HTMLDivElement | null>(null);
  const photoLayoutRef = useRef<PhotoLayoutEntry[]>([]);
  const photoPressRef = useRef<PhotoPressSession | null>(null);
  const blankPressRef = useRef<BlankPressSession | null>(null);
  const suppressClickUntilRef = useRef(0);
  /** 拖动或松手回落期间 DOM 上的权威偏移，避免其他 React 重渲染把位置写回旧值 */
  const activeVisualRef = useRef<{ tileId: string; x: number; y: number } | null>(null);
  const photoCleanupsRef = useRef<Map<PhotoPressSession, () => void>>(new Map());

  const filtered = useMemo(
    () => (filtering ? moments.filter((moment) => matchMomentSearch(moment, query)) : moments),
    [moments, query, filtering],
  );
  const searchEmptyText = `没有找到与「${query.trim()}」匹配的随感`;
  const visibleMomentIds = useMemo(() => new Set(filtered.map((moment) => moment.id)), [filtered]);
  const dayWalls = useMemo(() => planDayWalls(filtered, { wide }), [filtered, wide]);
  const allBlocks = useMemo(() => dayWalls.flatMap((item) => item.blocks), [dayWalls]);
  /** 「编辑这一天」始终取当天完整所有随感（不经过搜索关键词过滤），顺序与当天木板一致 */
  const editDayMoments = useMemo(
    () => (editDay ? moments.filter((m) => localDayKey(m.createdAt) === editDay) : []),
    [moments, editDay],
  );
  const canEditDay = Boolean(onSaveMoment && onDeleteMoment);
  const layoutMap = useMemo(() => photoLayoutMap(photoLayout), [photoLayout]);
  const layoutKey = useMemo(
    () =>
      `${wide ? 'w' : 'n'}:${filtering ? query.trim() : ''}:${loading ? '1' : '0'}:${dayWalls
        .map((d) => `${d.day}(${d.blocks.map((block) => `${block.id}[${block.tiles.map((tile) => tile.id).join(',')}]`).join('|')})`)
        .join(';')}`,
    [dayWalls, filtering, loading, query, wide],
  );
  useEffect(() => {
    let alive = true;
    const sync = () => {
      loadPhotoLayouts()
        .then((list) => {
          if (!alive) return;
          photoLayoutRef.current = list;
          setPhotoLayout(list);
        })
        .catch(() => {
          // 读取失败时保持默认排布
        });
    };
    sync();
    window.addEventListener(PHOTO_LAYOUT_UPDATED_EVENT, sync);
    return () => {
      alive = false;
      window.removeEventListener(PHOTO_LAYOUT_UPDATED_EVENT, sync);
    };
  }, []);

  useLayoutEffect(() => {
    const wrap = wallRef.current;
    if (!wrap) {
      setWallWidth(0);
      return;
    }
    const measure = () => {
      const firstBoard = wrap.querySelector<HTMLElement>('.moment-wall');
      const next = firstBoard ? firstBoard.getBoundingClientRect().width : 0;
      setWallWidth((prev) => (prev === next ? prev : next));
    };
    measure();
    const boards = Array.from(wrap.querySelectorAll<HTMLElement>('.moment-wall'));
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    boards.forEach((b) => observer?.observe(b));
    window.addEventListener('resize', measure);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [loading, filtering, filtered.length, wide, dayWalls.length]);

  /** 版面变化 / 首次加载后，把已保存的手动摆位重新钳制在「它自己所在的那块当天木板」内 */
  useLayoutEffect(() => {
    if (loading) return;
    if (photoPressRef.current || activeVisualRef.current || photoCleanupsRef.current.size > 0) return;
    const wrap = wallRef.current;
    if (!wrap) return;
    const entries = photoLayoutRef.current;
    if (entries.length === 0) return;
    const boards = Array.from(wrap.querySelectorAll<HTMLElement>('.moment-wall'));
    if (boards.length === 0) return;
    const nextEntries = entries.map((entry) => ({ ...entry }));
    let changed = false;
    const allTiles: HTMLElement[] = [];
    for (const board of boards) {
      const wallRect = board.getBoundingClientRect();
      if (wallRect.width <= 0 || wallRect.height <= 0) continue;
      const tiles = Array.from(board.querySelectorAll<HTMLElement>('.moment-tile[data-tile-id]'));
      allTiles.push(...tiles);
      // 读取几何前关掉过渡，避免拿到动画中途的位置导致反复修正
      tiles.forEach((el) => el.classList.add('is-clamping-photo'));
    }
    void wrap.getBoundingClientRect();
    for (const board of boards) {
      const wallRect = board.getBoundingClientRect();
      if (wallRect.width <= 0 || wallRect.height <= 0) continue;
      const tiles = Array.from(board.querySelectorAll<HTMLElement>('.moment-tile[data-tile-id]'));
      for (const el of tiles) {
        const id = el.dataset.tileId;
        if (!id) continue;
        const index = nextEntries.findIndex((entry) => entry.id === id);
        if (index < 0) continue;
        const entry = nextEntries[index];
        const tileRect = el.getBoundingClientRect();
        const tileWidth = el.offsetWidth || tileRect.width;
        const tileHeight = el.offsetHeight || tileRect.height;
        if (tileWidth <= 0 || tileHeight <= 0) continue;
        const tilt = parseFloat(el.style.getPropertyValue('--tilt')) || 0;
        const pinX = parseFloat(el.style.getPropertyValue('--pin-x')) || 50;
        const wallWidthNow = wallRect.width;
        const current = photoOffsetPixels(entry, wallWidthNow);
        const baseCenter = baseCenterFromRect({
          rectLeft: tileRect.left,
          rectTop: tileRect.top,
          rectWidth: tileRect.width,
          rectHeight: tileRect.height,
          wallLeft: wallRect.left,
          wallTop: wallRect.top,
          offsetX: current.x,
          offsetY: current.y,
          width: tileWidth,
          height: tileHeight,
          pinXPct: pinX,
          tiltDeg: tilt,
        });
        const clamped = clampPhotoOffset({
          offsetX: current.x,
          offsetY: current.y,
          baseCenterX: baseCenter.x,
          baseCenterY: baseCenter.y,
          tileWidth,
          tileHeight,
          wallWidth: wallWidthNow,
          wallHeight: wallRect.height,
          tiltDeg: tilt,
          pinXPct: pinX,
          scale: 1,
        });
        if (Math.hypot(clamped.x - current.x, clamped.y - current.y) <= 0.5) continue;
        nextEntries[index] = {
          ...entry,
          x: clamped.x / wallWidthNow,
          y: clamped.y / wallWidthNow,
        };
        changed = true;
        el.style.transform = photoTransformString(clamped.x, clamped.y, tilt);
        el.style.setProperty('--drag-x', `${clamped.x}px`);
        el.style.setProperty('--drag-y', `${clamped.y}px`);
      }
    }
    window.requestAnimationFrame(() => {
      allTiles.forEach((el) => el.classList.remove('is-clamping-photo'));
    });
    if (!changed) return;
    const clean = sanitizePhotoLayouts(nextEntries);
    photoLayoutRef.current = clean;
    setPhotoLayout(clean);
    void savePhotoLayouts(clean, false).catch(() => {});
    window.requestAnimationFrame(notifyWallMoved);
  }, [layoutKey, photoLayout, wallWidth, loading]);

  useEffect(
    () => () => {
      const cleanups = Array.from(photoCleanupsRef.current.values());
      cleanups.forEach((cleanup) => cleanup());
      photoCleanupsRef.current.clear();
      photoPressRef.current = null;
      const blankPress = blankPressRef.current;
      if (blankPress) window.clearTimeout(blankPress.timer);
      blankPressRef.current = null;
    },
    [],
  );

  // 打开导出 / 大图 / 编辑这一天时：取消未完成的空白长按和卡片按压，并退出贴纸装饰模式（收起贴纸托盘）
  useEffect(() => {
    if (!exportBoard && !wallViewer && !editDay) return;
    cancelBlankPress();
    const press = photoPressRef.current;
    if (press && !press.ended) finishPhotoPress(press, true);
    if (decorating) setDecorating(false);
  }, [exportBoard, wallViewer, editDay, decorating]);

  function writePhotoOffset(session: PhotoPressSession, x: number, y: number) {
    activeVisualRef.current = { tileId: session.tileId, x, y };
    session.tileEl.style.transform = photoTransformString(x, y, session.tilt);
    session.tileEl.style.setProperty('--drag-x', `${x}px`);
    session.tileEl.style.setProperty('--drag-y', `${y}px`);
  }

  function notifyWallMoved() {
    window.dispatchEvent(new Event(MOMENT_WALL_MOVED_EVENT));
  }

  /** 位置过渡动画期间每帧广播，让贴在照片上的贴纸跟照片一起平滑移动 */
  function notifyWallMovedDuringSettle() {
    const startedAt = performance.now();
    const step = () => {
      notifyWallMoved();
      if (performance.now() - startedAt < PHOTO_SETTLE_MS) {
        window.requestAnimationFrame(step);
      }
    };
    window.requestAnimationFrame(step);
  }

  function scheduleStickerFollow(session: PhotoPressSession) {
    if (session.followRaf || session.ended) return;
    session.followRaf = window.requestAnimationFrame(() => {
      session.followRaf = 0;
      notifyWallMoved();
    });
  }

  function flushPhotoPosition(session: PhotoPressSession) {
    const scroller = session.scroller;
    const scrollLeft = scroller ? scroller.scrollLeft : window.scrollX;
    const scrollTop = scroller ? scroller.scrollTop : window.scrollY;
    const rawX =
      session.startOffsetX + (session.lastX - session.startX) + (scrollLeft - session.startScrollLeft);
    const rawY =
      session.startOffsetY + (session.lastY - session.startY) + (scrollTop - session.startScrollTop);
    const next = clampPhotoOffset({
      offsetX: rawX,
      offsetY: rawY,
      baseCenterX: session.baseCenterX,
      baseCenterY: session.baseCenterY,
      tileWidth: session.tileWidth,
      tileHeight: session.tileHeight,
      wallWidth: session.wallWidth,
      wallHeight: session.wallHeight,
      tiltDeg: session.tilt,
      pinXPct: session.pinX,
      scale: 1.035,
    });
    session.offsetX = next.x;
    session.offsetY = next.y;
    if (Math.hypot(next.x - session.startOffsetX, next.y - session.startOffsetY) > 0.5) {
      session.moved = true;
    }
    writePhotoOffset(session, next.x, next.y);
    scheduleStickerFollow(session);
  }

  function startAutoScrollLoop(session: PhotoPressSession) {
    const tick = () => {
      session.autoScrollRaf = 0;
      if (session.ended || !session.activated || photoPressRef.current !== session) return;
      const scroller = session.scroller;
      const box = scroller
        ? scroller.getBoundingClientRect()
        : { top: 0, bottom: window.innerHeight };
      const velocity = edgeAutoScrollVelocity(session.lastY, box.top, box.bottom);
      if (Math.abs(velocity) >= 0.25) {
        if (scroller) {
          const before = scroller.scrollTop;
          const maxScroll = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
          const target = Math.min(maxScroll, Math.max(0, before + velocity));
          if (target !== before) {
            scroller.scrollTop = target;
            flushPhotoPosition(session);
          }
        }
      }
      session.autoScrollRaf = window.requestAnimationFrame(tick);
    };
    session.autoScrollRaf = window.requestAnimationFrame(tick);
  }

  function disposePhotoSession(session: PhotoPressSession) {
    window.clearTimeout(session.timer);
    window.clearTimeout(session.settleTimer);
    if (session.autoScrollRaf) window.cancelAnimationFrame(session.autoScrollRaf);
    if (session.followRaf) window.cancelAnimationFrame(session.followRaf);
    session.autoScrollRaf = 0;
    session.followRaf = 0;
    session.timer = 0;
    session.settleTimer = 0;
    session.removeListeners();
    releasePointerCapture(session.captureEl, session.pointerId);
    session.tileEl.classList.remove('is-dragging', 'is-dropping-photo', 'is-settling-photo');
    session.tileEl.style.touchAction = '';
    if (photoPressRef.current === session) photoPressRef.current = null;
    photoCleanupsRef.current.delete(session);
  }

  function activatePhotoDrag(session: PhotoPressSession) {
    if (photoPressRef.current !== session || session.activated || session.ended) return;
    const wallRect = session.wallEl.getBoundingClientRect();
    const tileRect = session.tileEl.getBoundingClientRect();
    const tileWidth = session.tileEl.offsetWidth || tileRect.width;
    const tileHeight = session.tileEl.offsetHeight || tileRect.height;
    if (wallRect.width <= 0 || wallRect.height <= 0 || tileWidth <= 0 || tileHeight <= 0) {
      disposePhotoSession(session);
      session.ended = true;
      return;
    }
    const wallWidthNow = wallRect.width;
    const existing = photoLayoutRef.current.find((item) => item.id === session.tileId);
    const existingPx = photoOffsetPixels(existing, wallWidthNow);
    const previousVisual = activeVisualRef.current;
    const visualStart =
      previousVisual && previousVisual.tileId === session.tileId
        ? { x: previousVisual.x, y: previousVisual.y }
        : existingPx;
    const baseCenter = baseCenterFromRect({
      rectLeft: tileRect.left,
      rectTop: tileRect.top,
      rectWidth: tileRect.width,
      rectHeight: tileRect.height,
      wallLeft: wallRect.left,
      wallTop: wallRect.top,
      offsetX: visualStart.x,
      offsetY: visualStart.y,
      width: tileWidth,
      height: tileHeight,
      pinXPct: session.pinX,
      tiltDeg: session.tilt,
    });

    window.clearTimeout(session.timer);
    session.timer = 0;
    session.activated = true;
    session.wallLeft = wallRect.left;
    session.wallTop = wallRect.top;
    session.wallWidth = wallWidthNow;
    session.wallHeight = wallRect.height;
    session.tileWidth = tileWidth;
    session.tileHeight = tileHeight;
    session.startScrollLeft = session.scroller ? session.scroller.scrollLeft : window.scrollX;
    session.startScrollTop = session.scroller ? session.scroller.scrollTop : window.scrollY;
    session.baseCenterX = baseCenter.x;
    session.baseCenterY = baseCenter.y;
    session.startOffsetX = visualStart.x;
    session.startOffsetY = visualStart.y;
    session.offsetX = visualStart.x;
    session.offsetY = visualStart.y;
    // startX/startY 保持按下瞬间的坐标：从激活那一像素起位移 1:1 跟手，既不吃掉首段移动也不产生跳变
    suppressClickUntilRef.current = performance.now() + 600;

    session.tileEl.style.touchAction = 'none';
    // 同步加类，下一行写的 transform 立刻就是无 transition 直出，首段拖动绝不橡皮筋滞后
    session.tileEl.classList.remove('is-dropping-photo', 'is-settling-photo');
    session.tileEl.classList.add('is-dragging');
    writePhotoOffset(session, visualStart.x, visualStart.y);
    notifyWallMoved();
    startAutoScrollLoop(session);
  }

  function finishPhotoPress(session: PhotoPressSession, cancelled: boolean, endX?: number, endY?: number) {
    if (session.ended) return;
    if (!session.activated) {
      session.ended = true;
      disposePhotoSession(session);
      return;
    }
    if (!cancelled && Number.isFinite(endX) && Number.isFinite(endY)) {
      session.lastX = endX as number;
      session.lastY = endY as number;
      flushPhotoPosition(session);
    }
    session.ended = true;
    suppressClickUntilRef.current = performance.now() + 400;

    const tileEl = session.tileEl;
    const restoreX = session.startOffsetX;
    const restoreY = session.startOffsetY;
    const finalX = session.offsetX;
    const finalY = session.offsetY;
    const wallWidthNow = session.wallWidth;

    if (cancelled || !session.moved) {
      disposePhotoSession(session);
      tileEl.classList.add('is-settling-photo');
      writePhotoOffset(session, restoreX, restoreY);
      const settleCleanup = () => {
        window.clearTimeout(timerId);
        tileEl.classList.remove('is-settling-photo');
        if (activeVisualRef.current?.tileId === session.tileId) activeVisualRef.current = null;
        photoCleanupsRef.current.delete(session);
        notifyWallMoved();
      };
      const timerId = window.setTimeout(settleCleanup, PHOTO_SETTLE_MS);
      photoCleanupsRef.current.set(session, settleCleanup);
      notifyWallMovedDuringSettle();
      return;
    }

    // 正常落点：先在同一帧把最终 transform 与存档状态一起对齐，再让 scale 平滑落回 1
    const existing = photoLayoutRef.current.find((item) => item.id === session.tileId);
    const entry: PhotoLayoutEntry = {
      id: session.tileId,
      x: finalX / wallWidthNow,
      y: finalY / wallWidthNow,
      order: existing?.order ?? nextPhotoOrder(photoLayoutRef.current),
    };
    const nextEntries = sanitizePhotoLayouts(
      existing
        ? photoLayoutRef.current.map((item) => (item.id === entry.id ? entry : item))
        : [...photoLayoutRef.current, entry],
    );
    photoLayoutRef.current = nextEntries;

    disposePhotoSession(session);
    tileEl.classList.add('is-dropping-photo');
    writePhotoOffset(session, finalX, finalY);

    const settleCleanup = () => {
      window.clearTimeout(timerId);
      tileEl.classList.remove('is-dropping-photo');
      if (activeVisualRef.current?.tileId === session.tileId) activeVisualRef.current = null;
      photoCleanupsRef.current.delete(session);
      notifyWallMoved();
    };
    const timerId = window.setTimeout(settleCleanup, PHOTO_SETTLE_MS);
    photoCleanupsRef.current.set(session, settleCleanup);

    setWallWidth((prev) => (prev === wallWidthNow ? prev : wallWidthNow));
    setPhotoLayout(nextEntries);
    void savePhotoLayouts(nextEntries, false).catch(() => {
      // 写入失败时本次会话仍保留位置，下次加载回到上次成功保存的状态
    });
    window.requestAnimationFrame(notifyWallMoved);
  }

  function beginPhotoPress(
    event: ReactPointerEvent<HTMLElement>,
    tileId: string,
    pinX: number,
    tilt: number,
  ) {
    if (decorating || overlayOpenRef.current || (event.pointerType === 'mouse' && event.button !== 0) || photoPressRef.current) return;
    const tileEl = event.currentTarget.closest<HTMLElement>('.moment-tile') ?? (event.currentTarget as HTMLElement);
    const wallEl = tileEl ? tileEl.closest<HTMLElement>('.moment-wall') : null;
    if (!tileEl || !wallEl) return;
    event.stopPropagation();
    cancelBlankPress();
    suppressClickUntilRef.current = 0;

    const scroller = (pageRef.current?.closest('.main') as HTMLElement | null) ?? null;
    try {
      tileEl.setPointerCapture(event.pointerId);
    } catch {
      // 有 window 级监听兜底，不支持捕获时也能完整跟手
    }

    const session: PhotoPressSession = {
      tileId,
      pointerId: event.pointerId,
      pointerType: event.pointerType,
      pinX,
      tilt,
      captureEl: tileEl,
      tileEl,
      wallEl,
      scroller,
      downX: event.clientX,
      downY: event.clientY,
      startX: event.clientX,
      startY: event.clientY,
      lastX: event.clientX,
      lastY: event.clientY,
      startedAt: performance.now(),
      timer: 0,
      autoScrollRaf: 0,
      followRaf: 0,
      settleTimer: 0,
      activated: false,
      moved: false,
      ended: false,
      wallLeft: 0,
      wallTop: 0,
      wallWidth: 1,
      wallHeight: 1,
      startScrollLeft: 0,
      startScrollTop: 0,
      baseCenterX: 0,
      baseCenterY: 0,
      startOffsetX: 0,
      startOffsetY: 0,
      offsetX: 0,
      offsetY: 0,
      tileWidth: 0,
      tileHeight: 0,
      removeListeners: () => {},
    };

    const onPointerMove = (ev: PointerEvent) => {
      if (session.ended || ev.pointerId !== session.pointerId) return;
      session.lastX = ev.clientX;
      session.lastY = ev.clientY;
      if (!session.activated) {
        const decision = decidePhotoPress({
          elapsedMs: performance.now() - session.startedAt,
          distancePx: Math.hypot(ev.clientX - session.downX, ev.clientY - session.downY),
          pointerType: session.pointerType,
        });
        if (decision === 'cancel') {
          suppressClickUntilRef.current = performance.now() + 350;
          session.ended = true;
          disposePhotoSession(session);
          return;
        }
        if (decision === 'activate') activatePhotoDrag(session);
      }
      if (session.activated) {
        if (ev.cancelable) ev.preventDefault();
        flushPhotoPosition(session);
      }
    };
    const onTouchMove = (ev: TouchEvent) => {
      // 长按激活后阻止浏览器把后续滑动判成页面滚动（避免 pointercancel 把拖动打断）
      if (!session.ended && session.activated && ev.cancelable) ev.preventDefault();
    };
    const onPointerUp = (ev: PointerEvent) => {
      if (session.ended || ev.pointerId !== session.pointerId) return;
      finishPhotoPress(session, false, ev.clientX, ev.clientY);
    };
    const onPointerCancel = (ev: PointerEvent) => {
      if (session.ended || ev.pointerId !== session.pointerId) return;
      finishPhotoPress(session, true);
    };
    const onWindowBlur = () => {
      if (!session.ended) finishPhotoPress(session, true);
    };
    const onDragStart = (ev: DragEvent) => ev.preventDefault();

    session.removeListeners = () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('touchmove', onTouchMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerCancel);
      window.removeEventListener('blur', onWindowBlur);
      tileEl.removeEventListener('dragstart', onDragStart);
    };
    window.addEventListener('pointermove', onPointerMove, { passive: false });
    window.addEventListener('touchmove', onTouchMove, { passive: false });
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerCancel);
    window.addEventListener('blur', onWindowBlur);
    tileEl.addEventListener('dragstart', onDragStart);

    // 触屏需要长按计时器；鼠标/触控笔直接按位移阈值即拖
    if (event.pointerType === 'touch') {
      session.timer = window.setTimeout(() => {
        if (session.ended || session.activated || photoPressRef.current !== session) return;
        activatePhotoDrag(session);
      }, PHOTO_CARD_HOLD_MS);
    }
    const cleanup = () => {
      session.ended = true;
      disposePhotoSession(session);
      photoCleanupsRef.current.delete(session);
    };
    photoCleanupsRef.current.set(session, cleanup);
    photoPressRef.current = session;
  }

  function cancelBlankPress() {
    const session = blankPressRef.current;
    if (!session) return;
    window.clearTimeout(session.timer);
    blankPressRef.current = null;
  }

  function handlePagePointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    if (decorating || loading || overlayOpenRef.current || event.button !== 0 || blankPressRef.current) return;
    const target = event.target as HTMLElement | null;
    // React Portal 事件会沿组件树冒泡到 .moments-page：非 DOM 子节点的浮层一律不启动空白长按
    if (!target || !pageRef.current?.contains(target)) return;
    if (
      target.closest(
        'button, input, textarea, select, a, label, .moment-tile, .moment-day-divider, .sticker-node, .sticker-scrim, .sticker-tray, .head, .search-bar, [role="dialog"], .sheet, .backdrop, .day-export-overlay, .photo-viewer',
      )
    ) {
      return;
    }
    const session: BlankPressSession = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      timer: 0,
    };
    session.timer = window.setTimeout(() => {
      const current = blankPressRef.current;
      blankPressRef.current = null;
      if (current !== session || overlayOpenRef.current) return;
      setDecorating(true);
    }, BLANK_LONG_PRESS_MS);
    blankPressRef.current = session;
  }

  function handlePagePointerMove(event: ReactPointerEvent<HTMLDivElement>) {
    const session = blankPressRef.current;
    if (!session || session.pointerId !== event.pointerId) return;
    if (Math.hypot(event.clientX - session.startX, event.clientY - session.startY) > PRESS_CANCEL_PX) {
      cancelBlankPress();
    }
  }

  function handlePagePointerEnd(event: ReactPointerEvent<HTMLDivElement>) {
    const session = blankPressRef.current;
    if (!session || session.pointerId !== event.pointerId) return;
    cancelBlankPress();
  }

  /** 点照片主体：打开同一块天木板上的全部照片（同一天跨批次导入可连看，不串其它天、跳过纯文字纸片） */
  const openTilePhoto = (moment: Moment, tile: MomentWallTile<Moment>) => {
    const dayPlan = dayWalls.find((w) => w.day === localDayKey(moment.createdAt));
    const { photos, index } = collectDayViewerPhotos(dayPlan?.blocks, tile.id);
    if (photos.length > 0) {
      setWallViewer({
        items: photos.map((p) => ({ src: p.src, name: photoSaveName(p.createdAt, p.photoIndex, p.src) })),
        index,
      });
      return;
    }
    const srcs = momentPhotos(moment);
    if (srcs.length === 0) {
      onOpen(moment);
      return;
    }
    const idx = Math.min(srcs.length - 1, Math.max(0, tile.photoIndex));
    setWallViewer({
      items: srcs.map((src, i) => ({ src, name: photoSaveName(moment.createdAt, i, src) })),
      index: idx,
    });
  };

  const renderTile = (tile: MomentWallTile<Moment>) => {
    const { moment, kind, size, width, aspect, tilt, pin, pinX, drop, showCaption } = tile;
    const date = formatMD(toISO(new Date(moment.createdAt)));
    const note = moment.note.trim();
    const isNote = kind === 'note';
    const saved = layoutMap.get(tile.id);
    const visual = activeVisualRef.current?.tileId === tile.id ? activeVisualRef.current : null;
    const offset = visual ? { x: visual.x, y: visual.y } : photoOffsetPixels(saved, wallWidth);
    const label = `${note || (isNote ? '随感文字' : '随感照片')}，${date}，长按卡片移动`;
    const clickGuarded = () => performance.now() < suppressClickUntilRef.current;
    const openZone = (zone: 'photo' | 'caption' | 'note') => {
      if (clickGuarded()) return;
      if (zone === 'photo') openTilePhoto(moment, tile);
      else onOpen(moment);
    };
    return (
      <div
        key={tile.id}
        className="moment-tile"
        role="group"
        data-tile-id={tile.id}
        data-moment-id={tile.momentId}
        data-kind={kind}
        data-size={size}
        data-aspect={aspect}
        data-pin={pin}
        data-sticker-anchor={`tile:${tile.id}`}
        style={
          {
            '--w': `${width}%`,
            '--tilt': `${tilt}deg`,
            '--pin-x': `${pinX}%`,
            '--drop': `${drop}px`,
            '--drag-x': `${offset.x}px`,
            '--drag-y': `${offset.y}px`,
            '--tile-z': saved ? String(photoZIndex(saved)) : undefined,
            transform: photoTransformString(offset.x, offset.y, tilt),
          } as CSSProperties
        }
        aria-label={label}
        onPointerDown={(event) => {
          const zoneEl = (event.target as HTMLElement | null)?.closest<HTMLElement>('[data-moment-zone]');
          const z = zoneEl?.dataset.momentZone;
          pressedZoneRef.current = z === 'caption' || z === 'note' || z === 'photo' ? z : isNote ? 'note' : 'photo';
          beginPhotoPress(event, tile.id, pinX, tilt);
        }}
        onContextMenu={(event) => {
          if (photoPressRef.current?.tileId === tile.id) event.preventDefault();
        }}
        onClick={(event) => {
          if (clickGuarded()) {
            event.preventDefault();
            event.stopPropagation();
            return;
          }
          openZone(pressedZoneRef.current);
        }}
      >
        <span className="moment-pin" aria-hidden="true">
          <span className="moment-pin-dot" />
        </span>
        {isNote ? (
          <button
            type="button"
            className="moment-tile-zone is-note"
            data-moment-zone="note"
            aria-label={`查看随感详情：${note || date}`}
            onClick={(event) => {
              event.stopPropagation();
              openZone('note');
            }}
          >
            <span className="moment-note-card">
              <span className="moment-note-card-text">{note}</span>
              <span className="moment-note-card-date">{date}</span>
            </span>
          </button>
        ) : (
          <>
            <button
              type="button"
              className="moment-tile-zone is-photo"
              data-moment-zone="photo"
              aria-label={`看大图：第 ${tile.photoIndex + 1} 张照片，${date}`}
              onClick={(event) => {
                event.stopPropagation();
                openZone('photo');
              }}
            >
              <span className="moment-tile-photo">
                {tile.photo ? (
                  <img src={tile.photo} alt="" draggable={false} loading="lazy" decoding="async" />
                ) : (
                  <MomentsIcon className="moment-photo-fallback" />
                )}
              </span>
            </button>
            {showCaption ? (
              <button
                type="button"
                className="moment-tile-zone is-caption"
                data-moment-zone="caption"
                aria-label={`打开随感详情，${note ? note : date}`}
                onClick={(event) => {
                  event.stopPropagation();
                  openZone('caption');
                }}
              >
                <span className="moment-tile-caption">
                  {note ? <span className="moment-tile-note">{note}</span> : null}
                  <span className="moment-tile-date">{date}</span>
                </span>
              </button>
            ) : null}
          </>
        )}
      </div>
    );
  };

  const renderBlock = (block: MomentWallBlock<Moment>) => {
    if (block.kind === 'hero') {
      const [hero, ...side] = block.tiles;
      if (!hero) return null;
      const sideColumnCount = Math.max(1, block.sideColumns);
      const columns = Array.from({ length: sideColumnCount }, (_, columnIndex) =>
        side.filter((_, tileIndex) => tileIndex % sideColumnCount === columnIndex),
      );
      return (
        <div
          key={block.id}
          className="moment-block moment-block-hero"
          data-align={block.align}
          data-sticker-anchor={`block:${block.id}`}
          style={{ marginTop: `${block.marginTop}px`, gap: `${block.gap}px` }}
        >
          {renderTile(hero)}
          {columns.map((column, columnIndex) =>
            column.length > 0 ? (
              <div
                key={columnIndex}
                className="moment-hero-side"
                style={{
                  width: `${column[0].width}%`,
                  gap: `${block.sideGap}px`,
                }}
              >
                {column.map(renderTile)}
              </div>
            ) : null,
          )}
        </div>
      );
    }

    if (block.kind === 'cluster') {
      return (
        <div
          key={block.id}
          className="moment-block moment-block-cluster"
          data-align={block.align}
          data-sticker-anchor={`block:${block.id}`}
          style={{ marginTop: `${block.marginTop}px` }}
        >
          {block.rows.map((row, rowIndex) => (
            <div
              key={`${block.id}-r${rowIndex}`}
              className="moment-cluster-row"
              data-align={rowIndex % 2 === 1 ? flippedAlign(block.align) : block.align}
              style={{
                gap: `${block.gap}px`,
                marginTop: rowIndex === 0 ? 0 : `${block.rowGap}px`,
              }}
            >
              {row.map(renderTile)}
            </div>
          ))}
        </div>
      );
    }

    return (
      <div
        key={block.id}
        className={`moment-block moment-block-row${block.kind === 'note' ? ' moment-block-note' : ''}`}
        data-align={block.align}
        data-sticker-anchor={`block:${block.id}`}
        style={{ marginTop: `${block.marginTop}px`, gap: `${block.gap}px` }}
      >
        {block.tiles.map(renderTile)}
      </div>
    );
  };

  return (
    <div
      className={`moments-page${decorating ? ' is-decorating' : ''}`}
      ref={pageRef}
      onPointerDown={handlePagePointerDown}
      onPointerMove={handlePagePointerMove}
      onPointerUp={handlePagePointerEnd}
      onPointerCancel={handlePagePointerEnd}
      onContextMenu={(event) => {
        const target = event.target as HTMLElement | null;
        if (target && !target.closest('input, textarea')) event.preventDefault();
      }}
    >
      <header className="head" data-sticker-anchor="header">
        <div className="head-top">
          <span className="kicker">随感 · Moments</span>
          <div className="head-tools">
            <span className="kicker num">
              {loading ? '——' : `${moments.length} 篇 · ${photoCount} 张`}
            </span>
            <ThemeToggle />
          </div>
        </div>
        <h1 className="head-title">随感</h1>
        <div className="head-sub">相册里的碎片，和当时想说的话</div>
        <div className="moments-gesture-hint">长按照片挪动 · 长按空白处贴纸</div>
        <div className="head-rule" />
      </header>

      {!loading && moments.length > 0 ? (
        <div className="search-bar" data-sticker-anchor="search">
          <input
            type="search"
            className="text-input search-input"
            placeholder="搜文字或日期，如 12-27"
            aria-label="搜索随感文字或日期"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          {query ? (
            <button
              type="button"
              className="search-clear"
              aria-label="清空搜索"
              onClick={() => setQuery('')}
            >
              ✕
            </button>
          ) : null}
        </div>
      ) : null}

      {!loading && moments.length === 0 ? (
        <div className="empty">
          <MomentsIcon className="moment-empty-icon" />
          <p className="empty-text">还没有随感，挑一张照片或写句话记下此刻吧。</p>
          <button type="button" className="btn-ghost" onClick={onNew}>
            添加随感
          </button>
        </div>
      ) : filtering && filtered.length === 0 ? (
        <div className="empty">
          <p className="empty-text">{searchEmptyText}</p>
          <button type="button" className="btn-ghost" onClick={() => setQuery('')}>
            清空搜索
          </button>
        </div>
      ) : (
        <div ref={wallRef} className="moment-walls">
          {dayWalls.map(({ day, moments: dayMoments, blocks: dayBlocks }) => {
            const label = dayDividerLabel(day);
            const sparse = dayMoments.length <= 2;
            const boardAnchor = `board:${day}`;
            return (
              <section key={day} className="moment-day" data-day={day}>
                <div className="moment-day-divider">
                  <div className="moment-day-tape">
                    <span className="moment-day-tape-rib" aria-hidden="true" />
                    <span className="moment-day-date">{label.dateText}</span>
                  </div>
                  <span className="moment-day-pencil" aria-hidden="true" />
                  <div className="moment-day-actions">
                    {canEditDay ? (
                      <button
                        type="button"
                        className="moment-day-edit"
                        aria-label={`编辑 ${label.dateText} 的所有随感`}
                        onClick={(event) => {
                          event.stopPropagation();
                          cancelBlankPress();
                          setDecorating(false);
                          setEditDay(day);
                        }}
                      >
                        编辑
                      </button>
                    ) : null}
                    <button
                      type="button"
                      className="moment-day-export"
                      aria-label={`导出 ${label.dateText} 的照片墙`}
                      onClick={(event) => {
                        event.stopPropagation();
                        cancelBlankPress();
                        setDecorating(false);
                        const sectionEl = event.currentTarget.closest<HTMLElement>('.moment-day');
                        const boardEl = sectionEl?.querySelector<HTMLElement>('.moment-wall');
                        if (boardEl) setExportBoard({ day, boardEl });
                      }}
                    >
                      导出
                    </button>
                  </div>
                </div>
                <div
                  className={`moment-wall moment-wall-day${sparse ? ' is-sparse' : ''}`}
                  data-count={dayMoments.length}
                  data-board-day={day}
                  data-sticker-anchor={boardAnchor}
                >
                  {dayBlocks.map(renderBlock)}
                </div>
              </section>
            );
          })}
          {allBlocks.length === 0 ? <div className="moment-wall is-sparse" data-count={0} /> : null}
        </div>
      )}

      <StickerDecor
        pageRef={pageRef}
        library={library}
        layoutKey={layoutKey}
        loading={loading}
        filtering={filtering}
        visibleMomentIds={visibleMomentIds}
        decorating={decorating}
        onExitDecorating={() => setDecorating(false)}
        onManageStickers={() => onManageStickers?.()}
      />
      {wallViewer ? (
        <PhotoViewer
          items={wallViewer.items}
          initialIndex={wallViewer.index}
          onClose={() => setWallViewer(null)}
        />
      ) : null}
      {exportBoard && pageRef.current ? (
        <DayBoardExportSheet
          day={exportBoard.day}
          boardEl={exportBoard.boardEl}
          pageEl={pageRef.current}
          library={library}
          onClose={() => setExportBoard(null)}
        />
      ) : null}
      {editDay && onSaveMoment && onDeleteMoment ? (
        <DayMomentsEditSheet
          key={editDay}
          day={editDay}
          moments={editDayMoments}
          onSave={onSaveMoment}
          onDelete={onDeleteMoment}
          onClose={() => setEditDay(null)}
          onDone={(result) => onMomentsEdited?.(result)}
        />
      ) : null}
    </div>
  );
}
