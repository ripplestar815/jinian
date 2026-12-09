import { useState } from 'react';
import { formatMD, toISO } from '../lib/date';
import { coverPhoto, momentPhotos } from '../lib/moments';
import { MomentsIcon } from './Icons';
import { ThemeToggle } from './ThemeToggle';
import type { Moment } from '../types';

interface Props {
  moments: Moment[];
  loading: boolean;
  onOpen: (moment: Moment) => void;
  onNew: () => void;
}

const norm = (text: string) => text.replace(/\s+/g, '').toLowerCase();

export function MomentsView({ moments, loading, onOpen, onNew }: Props) {
  const photoCount = moments.reduce((sum, moment) => sum + momentPhotos(moment).length, 0);
  const [query, setQuery] = useState('');
  const keyword = query.trim().toLowerCase();
  const filtering = keyword.length > 0;

  /** 匹配随感文字；纯日期片段（12月 / 12-08 / 2026-12-08）也能命中创建日期 */
  const matchMoment = (moment: Moment) => {
    if (moment.note.toLowerCase().includes(keyword)) return true;
    const iso = toISO(new Date(moment.createdAt));
    const key = norm(keyword);
    if (!key) return false;
    return [formatMD(iso), iso, iso.slice(5)].some((dateText) => norm(dateText).includes(key));
  };
  const filtered = filtering ? moments.filter(matchMoment) : moments;
  const searchEmptyText = `没有找到包含「${query.trim()}」的随感`;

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
        <div className="moment-grid">
          {filtered.map((moment) => {
            const date = formatMD(toISO(new Date(moment.createdAt)));
            const note = moment.note.trim();
            const photos = momentPhotos(moment);
            const cover = coverPhoto(moment);
            return (
              <button
                key={moment.id}
                type="button"
                className="moment-card"
                aria-label={`${note || '随感照片'}，${date}${photos.length > 1 ? `，${photos.length} 张` : ''}`}
                onClick={() => onOpen(moment)}
              >
                <span className="moment-tape" aria-hidden="true" />
                <span className="moment-photo">
                  {cover ? (
                    <img src={cover} alt="" loading="lazy" decoding="async" />
                  ) : (
                    <MomentsIcon className="moment-photo-fallback" />
                  )}
                </span>
                {photos.length > 1 ? (
                  <span className="moment-count" aria-hidden="true">
                    +{photos.length - 1}
                  </span>
                ) : null}
                <span className="moment-note">{note || '只留了几张照片'}</span>
                <span className="moment-date">{date}</span>
              </button>
            );
          })}
        </div>
      )}
    </>
  );
}