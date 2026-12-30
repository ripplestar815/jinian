import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties, PointerEvent as ReactPointerEvent } from 'react';
import { formatMD, toISO } from '../lib/date';
import { momentPhotos } from '../lib/moments';
import { planMomentWall } from '../lib/moment-wall';
import type { MomentWallBlock, MomentWallTile } from '../lib/moment-wall';
import {
  PHOTO_LAYOUT_UPDATED_EVENT,
  nextPhotoOrder,
  photoLayoutMap,
  photoOffsetPixels,
  photoZIndex,
  sanitizePhotoLayouts,
} from '../lib/photo-layout';
import type { PhotoLayoutEntry } from '../lib/photo-layout';
import { loadPhotoLayouts, savePhotoLayouts } from '../lib/photo-layout-store';
import { useStickerLibrary } from '../hooks/useStickerLibrary';
import { MomentsIcon } from './Icons';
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
}

const norm = (text: string) => text.replace(/\s+/g, '').toLowerCase();
const PHOTO_LONG_PRESS_MS = 360;
const BLANK_LONG_PRESS_MS = 430;
const PRESS_CANCEL_PX = 8;
const WALL_EDGE_MARGIN = 5;
const DRAGGING_Z_INDEX = 95_000;

interface WallBox {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
}

interface PhotoPressSession {
  tileId: string;
  pointerId: number;
  pinEl: HTMLElement;
  tileEl: HTMLElement;
  wallEl: HTMLElement;
  startX: number;
  startY: number;
  lastX: number;
  lastY: number;
  timer: number;
  activated: boolean;
  moved: boolean;
  wallBox: WallBox | null;
  wallWidth: number;
  baseCenterX: number;
  baseCenterY: number;
  startOffsetX: number;
  startOffsetY: number;
  offsetX: number;
  offsetY: number;
  tileWidth: number;
  tileHeight: number;
}

interface BlankPressSession {
  pointerId: number;
  startX: number;
  startY: number;
  timer: number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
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

export function MomentsView({ moments, loading, wide = false, onOpen, onNew, onManageStickers }: Props) {
  const photoCount = moments.reduce((sum, moment) => sum + momentPhotos(moment).length, 0);
  const library = useStickerLibrary();
  const [query, setQuery] = useState('');
  const [decorating, setDecorating] = useState(false);
  const [photoLayout, setPhotoLayout] = useState<PhotoLayoutEntry[]>([]);
  const [wallWidth, setWallWidth] = useState(0);
  const [draggingTileId, setDraggingTileId] = useState<string | null>(null);
  const keyword = query.trim().toLowerCase();
  const filtering = keyword.length > 0;
  const pageRef = useRef<HTMLDivElement | null>(null);
  const wallRef = useRef<HTMLDivElement | null>(null);
  const photoLayoutRef = useRef<PhotoLayoutEntry[]>([]);
  const photoPressRef = useRef<PhotoPressSession | null>(null);
  const blankPressRef = useRef<BlankPressSession | null>(null);
  const suppressClickRef = useRef(false);
  const suppressClickTimerRef = useRef<number | undefined>(undefined);

  /** 匹配随感文字；纯日期片段（12月 / 12-08 / 2026-12-08）也能命中创建日期 */
  const matchMoment = (moment: Moment) => {
    if (moment.note.toLowerCase().includes(keyword)) return true;
    const iso = toISO(new Date(moment.createdAt));
    const key = norm(keyword);
    if (!key) return false;
    return [formatMD(iso), iso, iso.slice(5)].some((dateText) => norm(dateText).includes(key));
  };
  const filtered = useMemo(
    () => (filtering ? moments.filter(matchMoment) : moments),
    [moments, query, filtering],
  );
  const searchEmptyText = `没有找到包含「${query.trim()}」的随感`;
  const blocks = useMemo(() => planMomentWall(filtered, { wide }), [filtered, wide]);
  const layoutMap = useMemo(() => photoLayoutMap(photoLayout), [photoLayout]);
  const layoutKey = useMemo(
    () =>
      `${wide ? 'w' : 'n'}:${filtering ? query.trim() : ''}:${loading ? '1' : '0'}:${blocks
        .map((block) => `${block.id}[${block.tiles.map((tile) => tile.id).join(',')}]`)
        .join('|')}`,
    [blocks, filtering, loading, query, wide],
  );
  const activeCustomLayouts = useMemo(() => {
    if (photoLayout.length === 0) return 0;
    let count = 0;
    for (const block of blocks) {
      for (const tile of block.tiles) {
        if (layoutMap.has(tile.id)) count += 1;
      }
    }
    return count;
  }, [blocks, layoutMap, photoLayout.length]);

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
    const wall = wallRef.current;
    if (!wall) {
      setWallWidth(0);
      return;
    }
    const measure = () => {
      const next = Math.round(wall.getBoundingClientRect().width);
      setWallWidth((prev) => (prev === next ? prev : next));
    };
    measure();
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    observer?.observe(wall);
    window.addEventListener('resize', measure);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [loading, filtering, filtered.length, wide]);

  useEffect(
    () => () => {
      window.clearTimeout(suppressClickTimerRef.current);
      const photoPress = photoPressRef.current;
      if (photoPress) window.clearTimeout(photoPress.timer);
      const blankPress = blankPressRef.current;
      if (blankPress) window.clearTimeout(blankPress.timer);
      photoPressRef.current = null;
      blankPressRef.current = null;
    },
    [],
  );

  function cancelPhotoPress(session: PhotoPressSession, restorePosition: boolean) {
    window.clearTimeout(session.timer);
    if (photoPressRef.current === session) photoPressRef.current = null;
    releasePointerCapture(session.pinEl, session.pointerId);
    if (session.activated) {
      if (restorePosition) {
        const existing = photoLayoutRef.current.find((item) => item.id === session.tileId);
        const offset = photoOffsetPixels(existing, session.wallWidth || wallWidth || 1);
        session.tileEl.style.setProperty('--drag-x', `${offset.x}px`);
        session.tileEl.style.setProperty('--drag-y', `${offset.y}px`);
      }
      setDraggingTileId(null);
    }
  }

  function activatePhotoDrag(session: PhotoPressSession) {
    if (photoPressRef.current !== session || session.activated) return;
    const wallRect = session.wallEl.getBoundingClientRect();
    const tileRect = session.tileEl.getBoundingClientRect();
    if (wallRect.width <= 0 || wallRect.height <= 0 || tileRect.width <= 0 || tileRect.height <= 0) {
      cancelPhotoPress(session, false);
      return;
    }
    const wallWidthNow = Math.max(1, wallRect.width);
    const existing = photoLayoutRef.current.find((item) => item.id === session.tileId);
    const existingPx = photoOffsetPixels(existing, wallWidthNow);
    const currentCenterX = tileRect.left + tileRect.width / 2;
    const currentCenterY = tileRect.top + tileRect.height / 2;
    session.activated = true;
    session.wallWidth = wallWidthNow;
    session.wallBox = {
      left: wallRect.left,
      top: wallRect.top,
      right: wallRect.right,
      bottom: wallRect.bottom,
      width: wallRect.width,
      height: wallRect.height,
    };
    session.tileWidth = tileRect.width;
    session.tileHeight = tileRect.height;
    session.baseCenterX = currentCenterX - existingPx.x;
    session.baseCenterY = currentCenterY - existingPx.y;
    session.startOffsetX = existingPx.x;
    session.startOffsetY = existingPx.y;
    session.offsetX = existingPx.x;
    session.offsetY = existingPx.y;
    // 触发前的少量抖动不算拖动，从抬起瞬间的位置开始跟手
    session.startX = session.lastX;
    session.startY = session.lastY;
    session.tileEl.style.setProperty('--drag-x', `${existingPx.x}px`);
    session.tileEl.style.setProperty('--drag-y', `${existingPx.y}px`);
    setDraggingTileId(session.tileId);
  }

  function beginPhotoPress(event: ReactPointerEvent<HTMLSpanElement>, tileId: string) {
    if (decorating || event.button !== 0 || photoPressRef.current) return;
    const pinEl = event.currentTarget;
    const tileEl = pinEl.closest<HTMLElement>('.moment-tile');
    const wallEl = wallRef.current;
    if (!tileEl || !wallEl) return;
    try {
      pinEl.setPointerCapture(event.pointerId);
    } catch {
      // 不支持指针捕获时仍可依靠正常冒泡
    }
    const session: PhotoPressSession = {
      tileId,
      pointerId: event.pointerId,
      pinEl,
      tileEl,
      wallEl,
      startX: event.clientX,
      startY: event.clientY,
      lastX: event.clientX,
      lastY: event.clientY,
      timer: 0,
      activated: false,
      moved: false,
      wallBox: null,
      wallWidth: 0,
      baseCenterX: 0,
      baseCenterY: 0,
      startOffsetX: 0,
      startOffsetY: 0,
      offsetX: 0,
      offsetY: 0,
      tileWidth: 0,
      tileHeight: 0,
    };
    session.timer = window.setTimeout(() => activatePhotoDrag(session), PHOTO_LONG_PRESS_MS);
    photoPressRef.current = session;
  }

  function movePhotoPress(event: ReactPointerEvent<HTMLSpanElement>) {
    const session = photoPressRef.current;
    if (!session || session.pointerId !== event.pointerId) return;
    session.lastX = event.clientX;
    session.lastY = event.clientY;
    if (!session.activated) {
      const moved = Math.hypot(event.clientX - session.startX, event.clientY - session.startY);
      if (moved > PRESS_CANCEL_PX) cancelPhotoPress(session, false);
      return;
    }
    event.preventDefault();
    const box = session.wallBox;
    if (!box) return;
    const dx = event.clientX - session.startX;
    const dy = event.clientY - session.startY;
    const rawCenterX = session.baseCenterX + session.startOffsetX + dx;
    const rawCenterY = session.baseCenterY + session.startOffsetY + dy;
    const halfW = session.tileWidth / 2;
    const halfH = session.tileHeight / 2;
    const minX = box.left + WALL_EDGE_MARGIN + halfW;
    const maxX = box.right - WALL_EDGE_MARGIN - halfW;
    const minY = box.top + WALL_EDGE_MARGIN + halfH;
    const maxY = box.bottom - WALL_EDGE_MARGIN - halfH;
    const centerX = minX <= maxX ? clamp(rawCenterX, minX, maxX) : (box.left + box.right) / 2;
    const centerY = minY <= maxY ? clamp(rawCenterY, minY, maxY) : (box.top + box.bottom) / 2;
    session.offsetX = centerX - session.baseCenterX;
    session.offsetY = centerY - session.baseCenterY;
    if (Math.hypot(session.offsetX - session.startOffsetX, session.offsetY - session.startOffsetY) > 0.5) {
      session.moved = true;
    }
    session.tileEl.style.setProperty('--drag-x', `${session.offsetX}px`);
    session.tileEl.style.setProperty('--drag-y', `${session.offsetY}px`);
  }

  function finishPhotoPress(event: ReactPointerEvent<HTMLSpanElement>, cancelled: boolean) {
    const session = photoPressRef.current;
    if (!session || session.pointerId !== event.pointerId) return;
    window.clearTimeout(session.timer);
    photoPressRef.current = null;
    releasePointerCapture(session.pinEl, session.pointerId);
    if (!session.activated) return;
    setDraggingTileId(null);
    if (cancelled) {
      const existing = photoLayoutRef.current.find((item) => item.id === session.tileId);
      const offset = photoOffsetPixels(existing, session.wallWidth || wallWidth || 1);
      session.tileEl.style.setProperty('--drag-x', `${offset.x}px`);
      session.tileEl.style.setProperty('--drag-y', `${offset.y}px`);
      return;
    }
    // 长按抬起过就算没有移动，也不要误触打开详情
    suppressClickRef.current = true;
    window.clearTimeout(suppressClickTimerRef.current);
    suppressClickTimerRef.current = window.setTimeout(() => {
      suppressClickRef.current = false;
    }, 260);
    if (!session.moved) {
      const existing = photoLayoutRef.current.find((item) => item.id === session.tileId);
      const offset = photoOffsetPixels(existing, session.wallWidth || wallWidth || 1);
      session.tileEl.style.setProperty('--drag-x', `${offset.x}px`);
      session.tileEl.style.setProperty('--drag-y', `${offset.y}px`);
      return;
    }
    event.preventDefault();

    const existing = photoLayoutRef.current.find((item) => item.id === session.tileId);
    const entry: PhotoLayoutEntry = {
      id: session.tileId,
      x: session.offsetX / session.wallWidth,
      y: session.offsetY / session.wallWidth,
      order: existing?.order ?? nextPhotoOrder(photoLayoutRef.current),
    };
    const nextEntries = sanitizePhotoLayouts(
      existing
        ? photoLayoutRef.current.map((item) => (item.id === entry.id ? entry : item))
        : [...photoLayoutRef.current, entry],
    );
    photoLayoutRef.current = nextEntries;
    setPhotoLayout(nextEntries);
    void savePhotoLayouts(nextEntries, false).catch(() => {
      // 写入失败时本次会话仍保留位置，下次加载回到上次成功保存的状态
    });
  }

  function cancelBlankPress() {
    const session = blankPressRef.current;
    if (!session) return;
    window.clearTimeout(session.timer);
    blankPressRef.current = null;
  }

  function handlePagePointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    if (decorating || loading || event.button !== 0 || blankPressRef.current) return;
    const target = event.target as HTMLElement | null;
    if (!target) return;
    if (
      target.closest(
        'button, input, textarea, select, a, label, .moment-tile, .sticker-node, .sticker-scrim, .sticker-tray, .head, .search-bar',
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
      if (blankPressRef.current !== session) return;
      blankPressRef.current = null;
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

  function resetPhotoLayouts() {
    photoLayoutRef.current = [];
    setPhotoLayout([]);
    void savePhotoLayouts([], false).catch(() => {});
  }

  const renderTile = (tile: MomentWallTile<Moment>) => {
    const { moment, kind, size, width, aspect, tilt, pin, pinX, drop, showCaption } = tile;
    const date = formatMD(toISO(new Date(moment.createdAt)));
    const note = moment.note.trim();
    const isNote = kind === 'note';
    const saved = layoutMap.get(tile.id);
    const isDragging = draggingTileId === tile.id;
    const activeSession = isDragging && photoPressRef.current?.tileId === tile.id && photoPressRef.current.activated
      ? photoPressRef.current
      : null;
    const offset = activeSession
      ? { x: activeSession.offsetX, y: activeSession.offsetY }
      : photoOffsetPixels(saved, wallWidth);
    return (
      <button
        key={tile.id}
        type="button"
        className={`moment-tile${isDragging ? ' is-dragging' : ''}`}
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
            ...(isDragging ? { zIndex: DRAGGING_Z_INDEX } : saved ? { zIndex: photoZIndex(saved) } : {}),
          } as CSSProperties
        }
        aria-label={
          isNote
            ? `${note || '随感文字'}，${date}，长按图钉可移动`
            : `${note || '随感照片'}，${date}，长按图钉可移动`
        }
        onClick={(event) => {
          if (suppressClickRef.current) {
            event.preventDefault();
            suppressClickRef.current = false;
            return;
          }
          onOpen(moment);
        }}
      >
        <span
          className="moment-pin"
          aria-hidden="true"
          onPointerDown={(event) => beginPhotoPress(event, tile.id)}
          onPointerMove={movePhotoPress}
          onPointerUp={(event) => finishPhotoPress(event, false)}
          onPointerCancel={(event) => finishPhotoPress(event, true)}
          onContextMenu={(event) => event.preventDefault()}
          onLostPointerCapture={(event) => {
            const session = photoPressRef.current;
            if (session && session.pointerId === event.pointerId) {
              cancelPhotoPress(session, session.activated);
            }
          }}
        />
        {isNote ? (
          <span className="moment-note-card">
            <span className="moment-note-card-text">{note}</span>
            <span className="moment-note-card-date">{date}</span>
          </span>
        ) : (
          <>
            <span className="moment-tile-photo">
              {tile.photo ? (
                <img src={tile.photo} alt="" loading="lazy" decoding="async" />
              ) : (
                <MomentsIcon className="moment-photo-fallback" />
              )}
            </span>
            {showCaption ? (
              <span className="moment-tile-caption">
                {note ? <span className="moment-tile-note">{note}</span> : null}
                <span className="moment-tile-date">{date}</span>
              </span>
            ) : null}
          </>
        )}
      </button>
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
        <div className="moments-gesture-hint">长按图钉挪照片 · 长按空白处贴纸</div>
        <div className="head-rule" />
      </header>

      {!loading && moments.length > 0 ? (
        <div className="search-bar" data-sticker-anchor="search">
          <input
            type="search"
            className="text-input search-input"
            placeholder="搜索随感文字…"
            aria-label="搜索随感"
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
        <div
          ref={wallRef}
          className={`moment-wall${filtered.length <= 2 ? ' is-sparse' : ''}`}
          data-count={filtered.length}
        >
          {blocks.map(renderBlock)}
        </div>
      )}

      <StickerDecor
        pageRef={pageRef}
        library={library}
        layoutKey={layoutKey}
        filtering={filtering}
        decorating={decorating}
        hasCustomPhotoLayout={activeCustomLayouts > 0}
        onResetPhotoLayout={resetPhotoLayouts}
        onExitDecorating={() => setDecorating(false)}
        onManageStickers={() => onManageStickers?.()}
      />
    </div>
  );
}
