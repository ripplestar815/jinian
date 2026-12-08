import { useMemo } from 'react';
import { latestEntry, sectionSummary } from '../lib/records';
import type { RecordEntry, RecordSection } from '../types';
import { PlusIcon, RecordsIcon } from './Icons';
import { ThemeToggle } from './ThemeToggle';

interface Props {
  sections: RecordSection[];
  entries: RecordEntry[];
  loading: boolean;
  today: string;
  onOpenSection: (section: RecordSection) => void;
  onNewSection: () => void;
}

export function RecordsView({
  sections,
  entries,
  loading,
  today,
  onOpenSection,
  onNewSection,
}: Props) {
  const bySection = useMemo(() => {
    const map = new Map<string, RecordEntry[]>();
    for (const entry of entries) {
      const list = map.get(entry.sectionId);
      if (list) list.push(entry);
      else map.set(entry.sectionId, [entry]);
    }
    return map;
  }, [entries]);

  return (
    <>
      <header className="head">
        <div className="head-top">
          <span className="kicker">记录 · Records</span>
          <div className="head-tools">
            <span className="kicker num">
              {loading ? '——' : `${sections.length} 个分区`}
            </span>
            <ThemeToggle />
          </div>
        </div>
        <h1 className="head-title">记录</h1>
        <div className="head-sub">给头发、体重、健身建个分区，每天拍一张、记一句</div>
        <div className="head-rule" />
      </header>

      {!loading && sections.length === 0 ? (
        <div className="empty">
          <RecordsIcon className="record-empty-icon" />
          <p className="empty-text">
            还没有分区。先建一个「头发长度」或「健身成果」，之后每天的变化会按时间排成一条线。
          </p>
          <button type="button" className="btn-ghost" onClick={onNewSection}>
            新建分区
          </button>
        </div>
      ) : (
        <>
          <div className="record-grid">
            {sections.map((section) => {
              const list = bySection.get(section.id) ?? [];
              const cover = latestEntry(list)?.photos[0] ?? '';
              return (
                <button
                  key={section.id}
                  type="button"
                  className="record-card"
                  aria-label={`${section.title}，${list.length} 条记录`}
                  onClick={() => onOpenSection(section)}
                >
                  <span className="record-card-cover">
                    {cover ? (
                      <img src={cover} alt="" loading="lazy" decoding="async" />
                    ) : (
                      <RecordsIcon className="record-card-fallback" />
                    )}
                    {list.length > 0 ? (
                      <span className="record-card-count">{list.length} 条</span>
                    ) : null}
                  </span>
                  <span className="record-card-title">{section.title}</span>
                  <span className="record-card-meta">{sectionSummary(section, list, today)}</span>
                </button>
              );
            })}
          </div>

          <button type="button" className="record-add" onClick={onNewSection}>
            <PlusIcon className="record-add-icon" />
            新建分区
          </button>
        </>
      )}
    </>
  );
}