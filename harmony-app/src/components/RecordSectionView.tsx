import { useMemo, useState } from 'react';
import { formatMD, fromISO } from '../lib/date';
import { photoSaveName } from '../lib/photo-save';
import {
  MAX_RECORD_PHOTOS,
  dayLabel,
  formatDelta,
  formatValue,
  groupByMonth,
  latestEntry,
  valueDelta,
} from '../lib/records';
import type { RecordEntry, RecordSection } from '../types';
import { RecordsIcon } from './Icons';
import { PhotoViewer } from './PhotoViewer';
import { ThemeToggle } from './ThemeToggle';

interface Props {
  section: RecordSection;
  entries: RecordEntry[];
  loading: boolean;
  today: string;
  onBack: () => void;
  onNewEntry: () => void;
  onOpenEntry: (entry: RecordEntry) => void;
  onEditSection: () => void;
}

export function RecordSectionView({
  section,
  entries,
  loading,
  onBack,
  onNewEntry,
  onOpenEntry,
  onEditSection,
}: Props) {
  const [query, setQuery] = useState('');
  const keyword = query.trim().toLowerCase();
  const filtering = keyword.length > 0;
  /** 文字、带单位的数值、日期文本任一命中即可 */
  const filteredEntries = useMemo(() => {
    if (!filtering) return entries;
    return entries.filter(
      (entry) =>
        entry.text.toLowerCase().includes(keyword) ||
        formatValue(entry, section.unit).toLowerCase().includes(keyword) ||
        formatMD(entry.date).toLowerCase().includes(keyword),
    );
  }, [entries, filtering, keyword, section.unit]);
  const groups = useMemo(() => groupByMonth(filteredEntries), [filteredEntries]);
  const latest = useMemo(() => latestEntry(entries), [entries]);
  const delta = useMemo(() => valueDelta(entries), [entries]);
  /** 点开时间线里的照片全屏看 */
  const [zoom, setZoom] = useState<{ entry: RecordEntry; index: number } | null>(null);

  const latestText = latest
    ? [formatValue(latest, section.unit), formatMD(latest.date)].filter(Boolean).join(' · ')
    : '';
  const subText = latest
    ? `最近 ${latestText}${delta !== null ? ` · 较上次 ${formatDelta(delta, section.unit)}` : ''}`
    : '还没有记录，记下今天的变化吧';

  return (
    <>
      <header className="head">
        <div className="head-top">
          <button type="button" className="record-back" onClick={onBack}>
            <span aria-hidden="true">←</span> 记录
          </button>
          <div className="head-tools">
            <span className="kicker num">{loading ? '——' : `${entries.length} 条`}</span>
            <ThemeToggle />
          </div>
        </div>
        <h1 className="head-title">{section.title}</h1>
        <div className="head-sub">{subText}</div>
        <div className="record-actions">
          <button type="button" className="btn-primary record-new" onClick={onNewEntry}>
            记一笔
          </button>
          <button type="button" className="btn-plain" onClick={onEditSection}>
            编辑分区
          </button>
        </div>
        <div className="head-rule" />
      </header>

      {!loading && entries.length > 0 ? (
        <div className="search-bar">
          <input
            type="search"
            className="text-input search-input"
            placeholder="搜索记录文字或数值…"
            aria-label="搜索记录"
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

      {!loading && entries.length === 0 ? (
        <div className="empty">
          <RecordsIcon className="record-empty-icon" />
          <p className="empty-text">这个分区还是空的。拍张照片、量个数字，第一笔就从今天开始。</p>
          <button type="button" className="btn-ghost" onClick={onNewEntry}>
            记第一笔
          </button>
        </div>
      ) : filtering && filteredEntries.length === 0 ? (
        <div className="empty">
          <p className="empty-text">没有找到包含「{query.trim()}」的记录</p>
          <button type="button" className="btn-ghost" onClick={() => setQuery('')}>
            清空搜索
          </button>
        </div>
      ) : null}

      {groups.map((group) => (
        <section className="record-zone" key={group.key}>
          <div className="record-month-head">
            <span className="record-month-name">{group.label}</span>
            <span className="record-month-note">{group.items.length} 条</span>
          </div>
          <ol className="record-timeline">
            {group.items.map((entry) => {
              const { day, weekday } = dayLabel(entry.date);
              const valueText = formatValue(entry, section.unit);
              const photos = entry.photos.slice(0, MAX_RECORD_PHOTOS);
              const blank = !valueText && photos.length === 0 && !entry.text;
              return (
                <li className="record-item" key={entry.id}>
                  <div className="record-date">
                    <span className="record-day">{day}</span>
                    <span className="record-weekday">周{weekday}</span>
                  </div>
                  <div
                    className="record-entry"
                    role="button"
                    tabIndex={0}
                    aria-label={`${formatMD(entry.date)}的记录`}
                    onClick={() => onOpenEntry(entry)}
                    onKeyDown={(event) => {
                      if (event.key !== 'Enter' && event.key !== ' ') return;
                      event.preventDefault();
                      onOpenEntry(entry);
                    }}
                  >
                    {valueText ? <span className="record-value">{valueText}</span> : null}
                    {photos.length > 0 ? (
                      <span className={`record-photos${photos.length === 1 ? ' single' : ''}`}>
                        {photos.map((photo, index) => (
                          <button
                            type="button"
                            className="record-photo-tap"
                            key={index}
                            aria-label={`放大看第 ${index + 1} 张照片`}
                            onClick={(event) => {
                              // 点照片只看图，别顺手把整条记录打开
                              event.stopPropagation();
                              setZoom({ entry, index });
                            }}
                          >
                            <img src={photo} alt="" loading="lazy" decoding="async" />
                          </button>
                        ))}
                      </span>
                    ) : null}
                    {entry.text ? <span className="record-text">{entry.text}</span> : null}
                    {blank ? <span className="record-text">（空白记录，点开补一笔）</span> : null}
                  </div>
                </li>
              );
            })}
          </ol>
        </section>
      ))}

      {zoom ? (
        <PhotoViewer
          src={zoom.entry.photos[zoom.index] ?? ''}
          name={photoSaveName(fromISO(zoom.entry.date).getTime(), zoom.index, zoom.entry.photos[zoom.index] ?? '')}
          onClose={() => setZoom(null)}
        />
      ) : null}
    </>
  );
}