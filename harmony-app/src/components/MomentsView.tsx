import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import { formatMD, toISO } from '../lib/date';
import { momentPhotos } from '../lib/moments';
import { planMomentThreads, planMomentWall } from '../lib/moment-wall';
import type { MomentThreadLink, MomentThreadNode, MomentWallBlock, MomentWallTile } from '../lib/moment-wall';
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

interface ThreadAnchor {
  x: number;
  y: number;
  radius: number;
}

interface ThreadPath {
  d: string;
  color: MomentThreadLink['color'];
}

/** 从图钉边缘出发拉一条绷直的线，端点收在图钉下，线段只露在照片缝隙里 */
function threadPathOf(from: ThreadAnchor, to: ThreadAnchor): string {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const distance = Math.hypot(dx, dy) || 1;
  const ux = dx / distance;
  const uy = dy / distance;
  const startX = from.x + ux * (from.radius + 0.8);
  const startY = from.y + uy * (from.radius + 0.8);
  const endX = to.x - ux * (to.radius + 0.8);
  const endY = to.y - uy * (to.radius + 0.8);
  return `M ${startX.toFixed(1)} ${startY.toFixed(1)} L ${endX.toFixed(1)} ${endY.toFixed(1)}`;
}

function flippedAlign(align: MomentWallBlock<Moment>['align']): MomentWallBlock<Moment>['align'] {
  if (align === 'left') return 'right';
  if (align === 'right') return 'left';
  return 'center';
}

export function MomentsView({ moments, loading, wide = false, onOpen, onNew, onManageStickers }: Props) {
  const photoCount = moments.reduce((sum, moment) => sum + momentPhotos(moment).length, 0);
  const library = useStickerLibrary();
  const [query, setQuery] = useState('');
  const [decorating, setDecorating] = useState(false);
  const keyword = query.trim().toLowerCase();
  const filtering = keyword.length > 0;
  const pageRef = useRef<HTMLDivElement | null>(null);
  const wallRef = useRef<HTMLDivElement | null>(null);
  const threadSvgRef = useRef<SVGSVGElement | null>(null);
  const [threads, setThreads] = useState<{ width: number; height: number; paths: ThreadPath[] }>({
    width: 0,
    height: 0,
    paths: [],
  });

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
  const layoutKey = useMemo(
    () =>
      `${wide ? 'w' : 'n'}:${filtering ? query.trim() : ''}:${loading ? '1' : '0'}:${blocks
        .map((block) => `${block.id}[${block.tiles.map((tile) => tile.id).join(',')}]`)
        .join('|')}`,
    [blocks, filtering, loading, query, wide],
  );

  useLayoutEffect(() => {
    const wall = wallRef.current;
    const svg = threadSvgRef.current;
    if (!wall || !svg) {
      setThreads({ width: 0, height: 0, paths: [] });
      return;
    }
    let frame = 0;
    const measure = () => {
      frame = 0;
      const board = svg.getBoundingClientRect();
      if (board.width === 0 || board.height === 0) {
        setThreads({ width: 0, height: 0, paths: [] });
        return;
      }
      const anchors = new Map<string, ThreadAnchor>();
      const nodes: MomentThreadNode[] = [];
      wall.querySelectorAll<HTMLElement>('.moment-tile[data-tile-id]').forEach((tile) => {
        const id = tile.dataset.tileId;
        const pin = tile.querySelector<HTMLElement>('.moment-pin');
        if (!id || !pin) return;
        const tileRect = tile.getBoundingClientRect();
        nodes.push({
          id,
          left: tileRect.left - board.left,
          top: tileRect.top - board.top,
          width: tileRect.width,
          height: tileRect.height,
        });
        const rect = pin.getBoundingClientRect();
        anchors.set(id, {
          x: rect.left + rect.width / 2 - board.left,
          y: rect.top + rect.height / 2 - board.top,
          radius: Math.min(rect.width, rect.height) / 2,
        });
      });
      const links = planMomentThreads(nodes);
      const paths: ThreadPath[] = [];
      for (const link of links) {
        const from = anchors.get(link.from);
        const to = anchors.get(link.to);
        if (!from || !to) continue;
        paths.push({ d: threadPathOf(from, to), color: link.color });
      }
      setThreads({ width: Math.round(board.width), height: Math.round(board.height), paths });
    };
    const schedule = () => {
      if (frame) return;
      frame = window.requestAnimationFrame(measure);
    };
    measure();
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(schedule) : null;
    observer?.observe(wall);
    window.addEventListener('resize', schedule);
    return () => {
      if (frame) window.cancelAnimationFrame(frame);
      observer?.disconnect();
      window.removeEventListener('resize', schedule);
    };
  }, [blocks, wide]);

  const renderTile = (tile: MomentWallTile<Moment>) => {
    const { moment, kind, size, width, aspect, tilt, pin, pinX, drop, showCaption } = tile;
    const date = formatMD(toISO(new Date(moment.createdAt)));
    const note = moment.note.trim();
    const isNote = kind === 'note';
    return (
      <button
        key={tile.id}
        type="button"
        className="moment-tile"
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
          } as CSSProperties
        }
        aria-label={
          isNote
            ? `${note || '随感文字'}，${date}`
            : `${note || '随感照片'}，${date}`
        }
        onClick={() => onOpen(moment)}
      >
        <span className="moment-pin" aria-hidden="true" />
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
    <div className={`moments-page${decorating ? ' is-decorating' : ''}`} ref={pageRef}>
      <header className="head" data-sticker-anchor="header">
        <div className="head-top">
          <span className="kicker">随感 · Moments</span>
          <div className="head-tools">
            {!loading ? (
              <button
                type="button"
                className="chip chip-compact moments-decor-toggle"
                aria-pressed={decorating}
                onClick={() => setDecorating((on) => !on)}
              >
                {decorating ? '装饰中' : '装饰'}
              </button>
            ) : null}
            <span className="kicker num">
              {loading ? '——' : `${moments.length} 篇 · ${photoCount} 张`}
            </span>
            <ThemeToggle />
          </div>
        </div>
        <h1 className="head-title">随感</h1>
        <div className="head-sub">相册里的碎片，和当时想说的话</div>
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
          <svg
            ref={threadSvgRef}
            className="moment-threads"
            aria-hidden="true"
            focusable="false"
            viewBox={threads.width > 0 ? `0 0 ${threads.width} ${threads.height}` : undefined}
            preserveAspectRatio="none"
          >
            {threads.width > 0
              ? threads.paths.map((path, index) => (
                  <g
                    key={`${path.color}-${index}`}
                    className={`moment-thread moment-thread-${path.color}`}
                  >
                    <path className="moment-thread-shadow" d={path.d} />
                    <path className="moment-thread-base" d={path.d} />
                    <path className="moment-thread-fiber" d={path.d} />
                  </g>
                ))
              : null}
          </svg>
          {blocks.map(renderBlock)}
        </div>
      )}

      <StickerDecor
        pageRef={pageRef}
        library={library}
        layoutKey={layoutKey}
        filtering={filtering}
        decorating={decorating}
        onExitDecorating={() => setDecorating(false)}
        onManageStickers={() => onManageStickers?.()}
      />
    </div>
  );
}
