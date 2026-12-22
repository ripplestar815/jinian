import { useState } from 'react';
import { anniversaryStatus } from '../lib/anniversary';
import { coverSrcOf } from '../lib/anniversary-cover';
import { AnniversaryIcon } from './Icons';
import { ThemeToggle } from './ThemeToggle';
import type { Anniversary } from '../types';

interface Props {
  /** 已按展示次序排好的纪念日 */
  anniversaries: readonly Anniversary[];
  today: string;
  loading: boolean;
  onOpen: (anniversary: Anniversary) => void;
  onNew: () => void;
}

export function AnniversaryView({ anniversaries, today, loading, onOpen, onNew }: Props) {
  const [query, setQuery] = useState('');
  const keyword = query.trim().toLowerCase();
  const filtering = keyword.length > 0;
  const matches = (item: Anniversary) =>
    item.title.toLowerCase().includes(keyword) || item.note.toLowerCase().includes(keyword);
  const visible = filtering ? anniversaries.filter(matches) : anniversaries;
  const untilCount = anniversaries.filter((item) => item.mode === 'until').length;

  return (
    <>
      <header className="head">
        <div className="head-top">
          <span className="kicker">纪念 · Anniversary</span>
          <div className="head-tools">
            <span className="kicker num">
              {loading ? '——' : `${String(visible.length).padStart(2, '0')} 条`}
            </span>
            <ThemeToggle />
          </div>
        </div>
        <h1 className="head-title">纪念日</h1>
        <div className="head-sub">
          倒数 {untilCount} 条 · 纪念 {anniversaries.length - untilCount} 条
        </div>
        <div className="head-rule" />
      </header>

      {anniversaries.length > 0 ? (
        <div className="search-bar">
          <input
            type="search"
            className="text-input search-input"
            placeholder="搜索纪念日…"
            aria-label="搜索纪念日"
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

      {!loading && anniversaries.length === 0 ? (
        <div className="empty">
          <AnniversaryIcon className="moment-empty-icon" />
          <p className="empty-text">还没有纪念日，记下一个值得数的日子吧。</p>
          <button type="button" className="btn-ghost" onClick={onNew}>
            新建纪念日
          </button>
        </div>
      ) : filtering && visible.length === 0 ? (
        <div className="empty">
          <p className="empty-text">{`没有找到包含「${query.trim()}」的纪念日`}</p>
          <button type="button" className="btn-ghost" onClick={() => setQuery('')}>
            清空搜索
          </button>
        </div>
      ) : (
        <div className="moment-grid">
          {visible.map((item) => {
            const status = anniversaryStatus(item, today);
            const title = item.title.trim() || '未命名纪念日';
            return (
              <button
                key={item.id}
                type="button"
                className="moment-card anniversary-card"
                aria-label={`${title}，${status.headline}，${status.subline}${item.pinned ? '，已置顶' : ''}`}
                onClick={() => onOpen(item)}
              >
                <span className="moment-photo">
                  <img src={coverSrcOf(item)} alt="" loading="lazy" decoding="async" />
                  <span className="anniversary-days" aria-hidden="true">
                    {status.unit !== '今天' ? (
                      <span className="anniversary-days-num">{status.days}</span>
                    ) : null}
                    <span className="anniversary-days-unit">{status.unit === '今天' ? '就是今天' : status.unit}</span>
                  </span>
                  {item.pinned ? (
                    <span className="anniversary-pin" aria-hidden="true">
                      置顶
                    </span>
                  ) : null}
                </span>
                <span className="moment-note">{title}</span>
                <span className="moment-date">
                  {status.headline} · {status.subline}
                </span>
              </button>
            );
          })}
        </div>
      )}
    </>
  );
}
