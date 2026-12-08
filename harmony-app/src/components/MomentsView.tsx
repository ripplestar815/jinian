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

export function MomentsView({ moments, loading, onOpen, onNew }: Props) {
  const photoCount = moments.reduce((sum, moment) => sum + momentPhotos(moment).length, 0);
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

      {!loading && moments.length === 0 ? (
        <div className="empty">
          <MomentsIcon className="moment-empty-icon" />
          <p className="empty-text">还没有随感，挑一张照片记下此刻吧。</p>
          <button type="button" className="btn-ghost" onClick={onNew}>
            添加随感
          </button>
        </div>
      ) : (
        <div className="moment-grid">
          {moments.map((moment) => {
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