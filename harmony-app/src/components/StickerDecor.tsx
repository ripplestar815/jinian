import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent, RefObject } from 'react';
import { createPortal } from 'react-dom';
import {
  BUILTIN_STICKERS,
  MAX_PLACED_STICKERS,
  STICKER_UPDATED_EVENT,
  resolveSticker,
  sanitizePlacedStickers,
  stickerBaseSize,
  stickerVisibleInPicker,
} from '../lib/stickers';
import type {
  PlacedSticker,
  StickerBuiltinPack,
  StickerDef,
  StickerLibraryState,
} from '../lib/stickers';
import {
  loadPlacedStickers,
  newPlacedStickerId,
  savePlacedStickers,
} from '../lib/sticker-store';
import { StickerPreview, StickerView } from './StickerView';

interface Props {
  pageRef: RefObject<HTMLDivElement | null>;
  library: StickerLibraryState;
  /** 布局变化时触发重新测量（块 / 瓦片 / 宽屏 / 筛选变化） */
  layoutKey: string;
  filtering: boolean;
  decorating: boolean;
  /** 是否有手动挪过位置的照片，用来显示「复位照片」 */
  hasCustomPhotoLayout?: boolean;
  onResetPhotoLayout?: () => void;
  onExitDecorating: () => void;
  onManageStickers: () => void;
}

interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

interface MeasuredSticker {
  item: PlacedSticker;
  def: StickerDef;
  left: number;
  top: number;
  baseWidth: number;
  baseHeight: number;
}

interface PreviewState {
  id: string;
  left: number;
  top: number;
  scale: number;
  rotation: number;
}

interface PointerPoint {
  x: number;
  y: number;
}

interface GestureState {
  id: string;
  mode: 'drag' | 'pinch';
  pointers: Map<number, PointerPoint>;
  startPointer: PointerPoint;
  startCenter: Point;
  startMid: Point;
  startDistance: number;
  startAngle: number;
  startScale: number;
  startRotation: number;
  moved: boolean;
}

interface Point {
  x: number;
  y: number;
}

type TrayTab = 'all' | 'custom' | StickerBuiltinPack;

const TRAY_TABS: Array<{ value: TrayTab; label: string }> = [
  { value: 'all', label: '全部' },
  { value: 'doodle', label: '手绘' },
  { value: 'custom', label: '我的' },
];

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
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

function anchorPriority(name: string): number {
  if (name.startsWith('tile:')) return 4;
  if (name.startsWith('block:')) return 3;
  if (name === 'search') return 2;
  if (name === 'header') return 1;
  return 0;
}

/** 找离落点最近的内容锚点：优先瓦片，其次块，再到搜索栏 / 页头 */
function pickAnchor(
  anchors: Map<string, Box>,
  cx: number,
  cy: number,
  pageBox: Box,
): { name: string; box: Box } {
  let best: { name: string; box: Box; distance: number; priority: number } | null = null;
  for (const [name, box] of anchors.entries()) {
    const dx = cx < box.left ? box.left - cx : cx > box.left + box.width ? cx - (box.left + box.width) : 0;
    const dy = cy < box.top ? box.top - cy : cy > box.top + box.height ? cy - (box.top + box.height) : 0;
    const distance = Math.hypot(dx, dy);
    const priority = anchorPriority(name);
    if (
      !best ||
      distance < best.distance - 0.75 ||
      (Math.abs(distance - best.distance) <= 0.75 && priority > best.priority)
    ) {
      best = { name, box, distance, priority };
    }
  }
  return best ? { name: best.name, box: best.box } : { name: 'page', box: pageBox };
}

function normalizeRotation(value: number): number {
  let next = value % 360;
  if (next > 180) next -= 360;
  if (next < -180) next += 360;
  return Math.round(next * 10) / 10;
}

export function StickerDecor({
  pageRef,
  library,
  layoutKey,
  filtering,
  decorating,
  hasCustomPhotoLayout = false,
  onResetPhotoLayout,
  onExitDecorating,
  onManageStickers,
}: Props) {
  const [placed, setPlaced] = useState<PlacedSticker[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [measured, setMeasured] = useState<MeasuredSticker[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [preview, setPreview] = useState<PreviewState | null>(null);
  const [tab, setTab] = useState<TrayTab>('all');
  const [trayNote, setTrayNote] = useState<string | null>(null);

  const placedRef = useRef<PlacedSticker[]>([]);
  const measuredRef = useRef<MeasuredSticker[]>([]);
  const previewRef = useRef<PreviewState | null>(null);
  const pageBoxRef = useRef<Box>({ left: 0, top: 0, width: 1, height: 1 });
  const gestureRef = useRef<GestureState | null>(null);
  const frameRef = useRef(0);
  const noteTimerRef = useRef<number | undefined>(undefined);

  const applyPlaced = useCallback((next: PlacedSticker[]) => {
    const clean = sanitizePlacedStickers(next);
    placedRef.current = clean;
    setPlaced(clean);
    void savePlacedStickers(clean, false).catch(() => {});
  }, []);

  const showTrayNote = useCallback((message: string) => {
    setTrayNote(message);
    window.clearTimeout(noteTimerRef.current);
    noteTimerRef.current = window.setTimeout(() => setTrayNote(null), 3200);
  }, []);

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

  useEffect(
    () => () => {
      window.clearTimeout(noteTimerRef.current);
      if (frameRef.current) {
        window.cancelAnimationFrame(frameRef.current);
        frameRef.current = 0;
      }
    },
    [],
  );

  useEffect(() => {
    if (!decorating) {
      setSelectedId(null);
      setPreview(null);
      previewRef.current = null;
      gestureRef.current = null;
    }
  }, [decorating]);

  const applyPreview = useCallback((next: PreviewState | null) => {
    previewRef.current = next;
    setPreview(next);
  }, []);

  const measure = useCallback(() => {
    frameRef.current = 0;
    const page = pageRef.current;
    if (!page) return;
    const pageRect = page.getBoundingClientRect();
    const pageBox: Box = {
      left: 0,
      top: 0,
      width: Math.max(1, pageRect.width),
      height: Math.max(1, pageRect.height),
    };
    pageBoxRef.current = pageBox;
    const anchors = measureAnchors(page);
    const next: MeasuredSticker[] = [];

    for (const item of placedRef.current) {
      const def = resolveSticker(item.stickerId, library);
      if (!def) continue;
      const base = stickerBaseSize(def);
      const halfW = (base.width * item.scale) / 2;
      const halfH = (base.height * item.scale) / 2;
      let cx = 0;
      let cy = 0;

      if (item.anchor === 'page') {
        cx = item.rx * pageBox.width;
        cy = item.ry * pageBox.height;
      } else {
        const anchor = anchors.get(item.anchor);
        if (!anchor) {
          if (filtering) continue;
          cx = item.fx * pageBox.width;
          cy = item.fy * pageBox.height;
        } else {
          cx = anchor.left + item.rx * anchor.width;
          cy = anchor.top + item.ry * anchor.height;
        }
      }

      cx = clamp(cx, Math.min(halfW, pageBox.width / 2), Math.max(pageBox.width - halfW, pageBox.width / 2));
      cy = clamp(cy, Math.min(halfH, pageBox.height / 2), Math.max(pageBox.height - halfH, pageBox.height / 2));
      next.push({
        item,
        def,
        left: cx,
        top: cy,
        baseWidth: base.width,
        baseHeight: base.height,
      });
    }

    measuredRef.current = next;
    setMeasured(next);
  }, [filtering, library, pageRef]);

  const scheduleMeasure = useCallback(() => {
    if (frameRef.current) return;
    frameRef.current = window.requestAnimationFrame(measure);
  }, [measure]);

  useLayoutEffect(() => {
    scheduleMeasure();
  }, [scheduleMeasure, layoutKey, placed, loaded, library]);

  useEffect(() => {
    const page = pageRef.current;
    if (!page) return;
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(scheduleMeasure) : null;
    observer?.observe(page);
    window.addEventListener('resize', scheduleMeasure);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', scheduleMeasure);
    };
  }, [pageRef, scheduleMeasure]);

  const makePlacedAt = useCallback(
    (
      base: PlacedSticker,
      center: Point,
      scale: number,
      rotation: number,
      page: HTMLElement,
    ): PlacedSticker => {
      const pageRect = page.getBoundingClientRect();
      const pageBox: Box = {
        left: 0,
        top: 0,
        width: Math.max(1, pageRect.width),
        height: Math.max(1, pageRect.height),
      };
      const anchors = measureAnchors(page);
      const picked = pickAnchor(anchors, center.x, center.y, pageBox);
      let rx: number;
      let ry: number;
      if (picked.name === 'page') {
        rx = center.x / pageBox.width;
        ry = center.y / pageBox.height;
      } else {
        rx = (center.x - picked.box.left) / Math.max(1, picked.box.width);
        ry = (center.y - picked.box.top) / Math.max(1, picked.box.height);
      }
      return {
        ...base,
        anchor: picked.name,
        rx: clamp(rx, -20, 20),
        ry: clamp(ry, -20, 20),
        fx: clamp(center.x / pageBox.width, 0, 1),
        fy: clamp(center.y / pageBox.height, 0, 1),
        scale: clamp(scale, 0.3, 3.5),
        rotation: normalizeRotation(rotation),
      };
    },
    [],
  );

  const clampPreviewCenter = useCallback((x: number, y: number, w: number, h: number): Point => {
    const pageBox = pageBoxRef.current;
    const halfW = w / 2;
    const halfH = h / 2;
    return {
      x: clamp(x, Math.min(halfW, pageBox.width / 2), Math.max(pageBox.width - halfW, pageBox.width / 2)),
      y: clamp(y, Math.min(halfH, pageBox.height / 2), Math.max(pageBox.height - halfH, pageBox.height / 2)),
    };
  }, []);

  const addSticker = useCallback(
    (def: StickerDef) => {
      const page = pageRef.current;
      if (!page) return;
      if (placedRef.current.length >= MAX_PLACED_STICKERS) {
        showTrayNote(`最多摆 ${MAX_PLACED_STICKERS} 张贴纸，先删掉一些吧`);
        return;
      }
      const pageRect = page.getBoundingClientRect();
      const scroller = page.closest('.main') as HTMLElement | null;
      const scrollerRect = scroller?.getBoundingClientRect();
      const visibleCenterX = scrollerRect
        ? scrollerRect.left + scrollerRect.width / 2
        : pageRect.left + pageRect.width / 2;
      const visibleCenterY = scrollerRect
        ? scrollerRect.top + Math.min(scrollerRect.height * 0.42, 300)
        : pageRect.top + Math.min(pageRect.height * 0.34, 260);
      const base = stickerBaseSize(def);
      const halfW = base.width / 2;
      const halfH = base.height / 2;
      const pageWidth = Math.max(1, pageRect.width);
      const pageHeight = Math.max(1, pageRect.height);
      const start = {
        x: clamp(
          visibleCenterX - pageRect.left,
          Math.min(halfW, pageWidth / 2),
          Math.max(pageWidth - halfW, pageWidth / 2),
        ),
        y: clamp(
          visibleCenterY - pageRect.top,
          Math.min(halfH, pageHeight / 2),
          Math.max(pageHeight - halfH, pageHeight / 2),
        ),
      };
      const maxZ = placedRef.current.reduce((max, item) => Math.max(max, item.z), 0);
      const rotation = Math.round((Math.random() * 10 - 5) * 10) / 10;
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
    },
    [applyPlaced, clampPreviewCenter, makePlacedAt, pageRef, showTrayNote],
  );

  const updateSelected = useCallback(
    (patch: Partial<PlacedSticker>) => {
      if (!selectedId) return;
      const next = placedRef.current.map((item) =>
        item.id === selectedId ? { ...item, ...patch } : item,
      );
      applyPlaced(next);
    },
    [applyPlaced, selectedId],
  );

  const deleteSelected = useCallback(() => {
    if (!selectedId) return;
    applyPlaced(placedRef.current.filter((item) => item.id !== selectedId));
    setSelectedId(null);
    applyPreview(null);
  }, [applyPreview, applyPlaced, selectedId]);

  const bringSelectedToFront = useCallback(() => {
    if (!selectedId) return;
    const maxZ = placedRef.current.reduce((max, item) => Math.max(max, item.z), 0);
    updateSelected({ z: maxZ + 1 });
  }, [selectedId, updateSelected]);

  const startGesture = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>, id: string) => {
      if (!decorating) return;
      const measuredItem = measuredRef.current.find((entry) => entry.item.id === id);
      if (!measuredItem) return;
      event.stopPropagation();
      event.preventDefault();
      event.currentTarget.setPointerCapture(event.pointerId);
      setSelectedId(id);
      const point = { x: event.clientX, y: event.clientY };
      const existing = gestureRef.current;
      if (!existing || existing.id !== id) {
        const pointers = new Map<number, PointerPoint>([[event.pointerId, point]]);
        gestureRef.current = {
          id,
          mode: 'drag',
          pointers,
          startPointer: point,
          startCenter: { x: measuredItem.left, y: measuredItem.top },
          startMid: point,
          startDistance: 0,
          startAngle: 0,
          startScale: measuredItem.item.scale,
          startRotation: measuredItem.item.rotation,
          moved: false,
        };
        return;
      }

      existing.pointers.set(event.pointerId, point);
      if (existing.pointers.size === 2) {
        const current =
          previewRef.current && previewRef.current.id === id
            ? previewRef.current
            : {
                id,
                left: measuredItem.left,
                top: measuredItem.top,
                scale: measuredItem.item.scale,
                rotation: measuredItem.item.rotation,
              };
        const points = Array.from(existing.pointers.values());
        const dx = points[1].x - points[0].x;
        const dy = points[1].y - points[0].y;
        existing.mode = 'pinch';
        existing.startCenter = { x: current.left, y: current.top };
        existing.startScale = current.scale;
        existing.startRotation = current.rotation;
        existing.startDistance = Math.hypot(dx, dy) || 1;
        existing.startAngle = Math.atan2(dy, dx);
        existing.startMid = { x: (points[0].x + points[1].x) / 2, y: (points[0].y + points[1].y) / 2 };
        existing.moved = true;
      }
    },
    [decorating],
  );

  const moveGesture = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      const gesture = gestureRef.current;
      if (!gesture || !gesture.pointers.has(event.pointerId)) return;
      const measuredItem = measuredRef.current.find((entry) => entry.item.id === gesture.id);
      if (!measuredItem) return;
      event.preventDefault();
      gesture.pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });

      if (gesture.mode === 'drag' || gesture.pointers.size < 2) {
        const dx = event.clientX - gesture.startPointer.x;
        const dy = event.clientY - gesture.startPointer.y;
        if (Math.abs(dx) > 2 || Math.abs(dy) > 2) gesture.moved = true;
        const center = clampPreviewCenter(
          gesture.startCenter.x + dx,
          gesture.startCenter.y + dy,
          measuredItem.baseWidth * gesture.startScale,
          measuredItem.baseHeight * gesture.startScale,
        );
        applyPreview({
          id: gesture.id,
          left: center.x,
          top: center.y,
          scale: gesture.startScale,
          rotation: gesture.startRotation,
        });
        return;
      }

      const points = Array.from(gesture.pointers.values());
      const dx = points[1].x - points[0].x;
      const dy = points[1].y - points[0].y;
      const distance = Math.hypot(dx, dy) || 1;
      const angle = Math.atan2(dy, dx);
      const mid = { x: (points[0].x + points[1].x) / 2, y: (points[0].y + points[1].y) / 2 };
      const scale = clamp(gesture.startScale * (distance / gesture.startDistance), 0.3, 3.5);
      const rotation = normalizeRotation(
        gesture.startRotation + ((angle - gesture.startAngle) * 180) / Math.PI,
      );
      const center = clampPreviewCenter(
        gesture.startCenter.x + (mid.x - gesture.startMid.x),
        gesture.startCenter.y + (mid.y - gesture.startMid.y),
        measuredItem.baseWidth * scale,
        measuredItem.baseHeight * scale,
      );
      gesture.moved = true;
      applyPreview({
        id: gesture.id,
        left: center.x,
        top: center.y,
        scale,
        rotation,
      });
    },
    [applyPreview, clampPreviewCenter],
  );

  const endGesture = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      const gesture = gestureRef.current;
      if (!gesture || !gesture.pointers.has(event.pointerId)) return;
      gesture.pointers.delete(event.pointerId);

      if (gesture.pointers.size >= 1) {
        // 双指松开一根后，剩下的手指继续拖动
        const remaining = Array.from(gesture.pointers.entries())[0];
        const live =
          previewRef.current && previewRef.current.id === gesture.id
            ? previewRef.current
            : null;
        const measuredItem = measuredRef.current.find((entry) => entry.item.id === gesture.id);
        gesture.mode = 'drag';
        gesture.startPointer = { x: remaining[1].x, y: remaining[1].y };
        gesture.startCenter = live
          ? { x: live.left, y: live.top }
          : measuredItem
            ? { x: measuredItem.left, y: measuredItem.top }
            : gesture.startCenter;
        gesture.startScale = live ? live.scale : measuredItem?.item.scale ?? gesture.startScale;
        gesture.startRotation = live ? live.rotation : measuredItem?.item.rotation ?? gesture.startRotation;
        return;
      }

      const finalPreview =
        previewRef.current && previewRef.current.id === gesture.id ? previewRef.current : null;
      gestureRef.current = null;
      const page = pageRef.current;
      if (gesture.moved && finalPreview && page) {
        const base = placedRef.current.find((item) => item.id === gesture.id);
        if (base) {
          const placedItem = makePlacedAt(
            base,
            { x: finalPreview.left, y: finalPreview.top },
            finalPreview.scale,
            finalPreview.rotation,
            page,
          );
          applyPlaced(placedRef.current.map((item) => (item.id === gesture.id ? placedItem : item)));
        }
      }
      applyPreview(null);
    },
    [applyPlaced, applyPreview, makePlacedAt, pageRef],
  );

  const visibleStickers = useMemo(
    () =>
      measured.map((entry) => {
        if (preview && preview.id === entry.item.id) {
          return {
            ...entry,
            left: preview.left,
            top: preview.top,
            item: {
              ...entry.item,
              scale: preview.scale,
              rotation: preview.rotation,
            },
          };
        }
        return entry;
      }),
    [measured, preview],
  );

  const selectedItem = selectedId
    ? placedRef.current.find((item) => item.id === selectedId) ?? null
    : null;
  const selectedDef = selectedItem ? resolveSticker(selectedItem.stickerId, library) : null;

  const trayList = useMemo(() => {
    const visibleBuiltins = BUILTIN_STICKERS.filter((def) => stickerVisibleInPicker(def, library));
    if (tab === 'custom') return library.custom.slice().reverse();
    if (tab === 'all') return [...library.custom.slice().reverse(), ...visibleBuiltins];
    return visibleBuiltins;
  }, [library, tab]);

  return (
    <>
      {decorating ? (
        <div
          className="sticker-scrim"
          onPointerDown={() => {
            setSelectedId(null);
            applyPreview(null);
            gestureRef.current = null;
          }}
        />
      ) : null}

      <div className={`sticker-layer${decorating ? ' is-decorating' : ''}`}>
        {visibleStickers.map((entry) => {
          const { item, def, left, top, baseWidth, baseHeight } = entry;
          const isSelected = decorating && selectedId === item.id;
          return (
            <div
              key={item.id}
              className={`sticker-node${isSelected ? ' is-selected' : ''}`}
              data-sticker-id={item.id}
              style={{
                left: `${left}px`,
                top: `${top}px`,
                width: `${baseWidth}px`,
                height: `${baseHeight}px`,
                zIndex: Math.max(1, Math.round(item.z)),
                transform: `translate(-50%, -50%) rotate(${item.rotation}deg) scale(${item.scale})`,
              }}
              onPointerDown={(event) => startGesture(event, item.id)}
              onPointerMove={moveGesture}
              onPointerUp={endGesture}
              onPointerCancel={endGesture}
            >
              <StickerView def={def} />
              {isSelected ? <span className="sticker-selection-ring" aria-hidden="true" /> : null}
            </div>
          );
        })}
      </div>

      {decorating ? createPortal(
        <div className="sticker-tray" role="region" aria-label="贴纸装饰">
          {selectedItem && selectedDef ? (
            <div className="sticker-selected-bar">
              <span className="sticker-selected-name">{selectedDef.name}</span>
              <div className="sticker-selected-actions">
                <button
                  type="button"
                  className="sticker-tool-btn"
                  aria-label="缩小贴纸"
                  onClick={() => updateSelected({ scale: clamp(selectedItem.scale - 0.12, 0.3, 3.5) })}
                >
                  小
                </button>
                <button
                  type="button"
                  className="sticker-tool-btn"
                  aria-label="放大贴纸"
                  onClick={() => updateSelected({ scale: clamp(selectedItem.scale + 0.12, 0.3, 3.5) })}
                >
                  大
                </button>
                <button
                  type="button"
                  className="sticker-tool-btn"
                  aria-label="向左旋转贴纸"
                  onClick={() =>
                    updateSelected({ rotation: normalizeRotation(selectedItem.rotation - 12) })
                  }
                >
                  ↺
                </button>
                <button
                  type="button"
                  className="sticker-tool-btn"
                  aria-label="向右旋转贴纸"
                  onClick={() =>
                    updateSelected({ rotation: normalizeRotation(selectedItem.rotation + 12) })
                  }
                >
                  ↻
                </button>
                <button
                  type="button"
                  className="sticker-tool-btn"
                  aria-label="置顶贴纸"
                  onClick={bringSelectedToFront}
                >
                  置顶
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
              <span className="sticker-tray-count">{placed.length} 张</span>
            </div>
            <div className="sticker-tray-head-actions">
              {hasCustomPhotoLayout && onResetPhotoLayout ? (
                <button
                  type="button"
                  className="chip chip-compact"
                  onClick={() => {
                    onResetPhotoLayout();
                    showTrayNote('照片已恢复默认排布');
                  }}
                >
                  复位照片
                </button>
              ) : null}
              <button type="button" className="chip chip-compact" onClick={onManageStickers}>
                管理贴纸
              </button>
              <button type="button" className="chip chip-compact" onClick={onExitDecorating}>
                完成
              </button>
            </div>
          </div>

          <div className="sticker-tray-tabs" role="tablist" aria-label="贴纸分类">
            {TRAY_TABS.map((item) => {
              const empty = item.value === 'custom' && library.custom.length === 0;
              return (
                <button
                  key={item.value}
                  type="button"
                  role="tab"
                  className="chip chip-compact"
                  aria-selected={tab === item.value}
                  aria-pressed={tab === item.value}
                  disabled={empty}
                  onClick={() => setTab(item.value)}
                >
                  {item.label}
                </button>
              );
            })}
          </div>

          <div className="sticker-tray-grid" role="list" aria-label="选择贴纸">
            {trayList.length === 0 ? (
              <p className="sticker-tray-empty">
                {tab === 'custom'
                  ? '还没有照片贴纸，去「管理贴纸」里选一张照片抠出人像或风景吧。'
                  : '手绘贴纸都在「管理贴纸」里藏起来了，可以重新打开显示。'}
              </p>
            ) : (
              trayList.map((def) => (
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
              ))
            )}
          </div>
          <p className="sticker-tray-hint">
            {trayNote ??
              '长按画面空白处可随时唤出这里；点一张贴到画面上，拖动摆放；双指可缩放旋转，点中贴纸可微调。'}
          </p>
        </div>,
        document.body,
      ) : null}
    </>
  );
}
