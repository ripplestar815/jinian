import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import { formatMD, toISO } from '../lib/date';
import { coverPhoto, momentPhotos } from '../lib/moments';
import { planMomentThreads, planMomentWall } from '../lib/moment-wall';
import type { MomentThreadLink, MomentWallTile } from '../lib/moment-wall';
import { MomentsIcon } from './Icons';
import { ThemeToggle } from './ThemeToggle';
import type { Moment } from '../types';

interface Props {
  moments: Moment[];
  loading: boolean;
  /** 平板宽屏使用更宽的软木板与 4 列排布 */
  wide?: boolean;
  onOpen: (moment: Moment) => void;
  onNew: () => void;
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

/** 从图钉边缘出发画一条微微弯曲的棉线，避免线头压到图钉上 */
function threadPathOf(from: ThreadAnchor, to: ThreadAnchor, link: MomentThreadLink): string {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const distance = Math.hypot(dx, dy) || 1;
  const normalX = -dy / distance;
  const normalY = dx / distance;
  const midX = (from.x + to.x) / 2;
  const midY = (from.y + to.y) / 2;
  const offset = link.bend * Math.min(30, 8 + distance * 0.14);
  const controlX = midX + normalX * offset;
  const controlY = midY + normalY * offset;

  const rim = (center: ThreadAnchor, targetX: number, targetY: number) => {
    const vx = targetX - center.x;
    const vy = targetY - center.y;
    const length = Math.hypot(vx, vy) || 1;
    const reach = center.radius + 0.8;
    return {
      x: center.x + (vx / length) * reach,
      y: center.y + (vy / length) * reach,
    };
  };

  const start = rim(from, controlX, controlY);
  const end = rim(to, controlX, controlY);
  return `M ${start.x.toFixed(1)} ${start.y.toFixed(1)} Q ${controlX.toFixed(1)} ${controlY.toFixed(1)} ${end.x.toFixed(1)} ${end.y.toFixed(1)}`;
}

export function MomentsView({ moments, loading, wide = false, onOpen, onNew }: Props) {
  const photoCount = moments.reduce((sum, moment) => sum + momentPhotos(moment).length, 0);
  const [query, setQuery] = useState('');
  const keyword = query.trim().toLowerCase();
  const filtering = keyword.length > 0;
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
  const threadLinks = useMemo(() => planMomentThreads(blocks), [blocks]);
  const sparse = filtered.length <= 2;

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
      wall.querySelectorAll<HTMLElement>('.moment-tile').forEach((tile) => {
        const id = tile.dataset.momentId;
        const pin = tile.querySelector<HTMLElement>('.moment-pin');
        if (!id || !pin) return;
        const rect = pin.getBoundingClientRect();
        anchors.set(id, {
          x: rect.left + rect.width / 2 - board.left,
          y: rect.top + rect.height / 2 - board.top,
          radius: Math.min(rect.width, rect.height) / 2,
        });
      });
      const paths: ThreadPath[] = [];
      for (const link of threadLinks) {
        const from = anchors.get(link.from);
        const to = anchors.get(link.to);
        if (!from || !to) continue;
        paths.push({ d: threadPathOf(from, to, link), color: link.color });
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
  }, [threadLinks, blocks, wide]);

  const renderTile = (tile: MomentWallTile<Moment>) => {
    const { moment, size, width, aspect, tilt, pin, pinX, drop, showCaption } = tile;
    const date = formatMD(toISO(new Date(moment.createdAt)));
    const note = moment.note.trim();
    const photos = momentPhotos(moment);
    const cover = coverPhoto(moment);
    return (
      <button
        key={moment.id}
        type="button"
        className="moment-tile"
        data-moment-id={moment.id}
        data-size={size}
        data-aspect={aspect}
        data-pin={pin}
        style={
          {
            '--w': `${width}%`,
            '--tilt': `${tilt}deg`,
            '--pin-x': `${pinX}%`,
            '--drop': `${drop}px`,
          } as CSSProperties
        }
        aria-label={`${note || '随感照片'}，${date}${photos.length > 1 ? `，共 ${photos.length} 张` : ''}`}
        onClick={() => onOpen(moment)}
      >
        <span className="moment-pin" aria-hidden="true" />
        <span className="moment-tile-photo">
          {cover ? (
            <img src={cover} alt="" loading="lazy" decoding="async" />
          ) : (
            <MomentsIcon className="moment-photo-fallback" />
          )}
        </span>
        {photos.length > 1 ? (
          <span className="moment-tile-count" aria-hidden="true">
            +{photos.length - 1}
          </span>
        ) : null}
        {showCaption ? (
          <span className="moment-tile-caption">
            {note ? <span className="moment-tile-note">{note}</span> : null}
            <span className="moment-tile-date">{date}</span>
          </span>
        ) : null}
      </button>
    );
  };

  return (
    <>
      <header className="head">
        <div className="head-top">
          <span className="kicker">随感 · Moments</span>
          <div className="head-tools">
            <span className="kicker num">
              {loading ? '——' : `${String(photoCount).padStart(2, '0')} 张`}
            </span>
            <ThemeToggle />
          </div>
        </div>
        <h1 className="head-title">随感</h1>
        <div className="head-sub">相册里的碎片，和当时想说的话</div>
        <div className="head-rule" />
      </header>

      {!loading && moments.length > 0 ? (
        <div className="search-bar">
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
          <p className="empty-text">还没有随感，挑一张照片记下此刻吧。</p>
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
          className={`moment-wall${sparse ? ' is-sparse' : ''}`}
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
                  <path
                    key={`${path.color}-${index}`}
                    className={`moment-thread moment-thread-${path.color}`}
                    d={path.d}
                  />
                ))
              : null}
          </svg>
          {blocks.map((block, blockIndex) => {
            if (block.kind === 'hero') {
              const [hero, ...side] = block.tiles;
              if (!hero) return null;
              const sideColumnCount = Math.max(1, block.sideColumns);
              const columns = Array.from({ length: sideColumnCount }, (_, columnIndex) =>
                side.filter((_, tileIndex) => tileIndex % sideColumnCount === columnIndex),
              );
              return (
                <div
                  key={`hero-${hero.moment.id}-${blockIndex}`}
                  className="moment-block moment-block-hero"
                  data-align={block.align}
                  style={{ marginTop: `${block.marginTop}px`, gap: `${block.gap}px` }}
                >
                  {renderTile(hero)}
                  {columns.map((column, columnIndex) => (
                    <div
                      key={columnIndex}
                      className="moment-hero-side"
                      style={{
                        width: `${side[0].width}%`,
                        gap: `${block.sideGap}px`,
                      }}
                    >
                      {column.map(renderTile)}
                    </div>
                  ))}
                </div>
              );
            }
            return (
              <div
                key={`row-${block.tiles[0]?.moment.id ?? blockIndex}-${blockIndex}`}
                className="moment-block moment-block-row"
                data-align={block.align}
                style={{ marginTop: `${block.marginTop}px`, gap: `${block.gap}px` }}
              >
                {block.tiles.map(renderTile)}
              </div>
            );
          })}
        </div>
      )}
    </>
  );
}
