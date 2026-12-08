import { useState } from 'react';
import { formatMD, toISO } from '../lib/date';
import { memoDisplayTitle, memoExcerpt } from '../lib/sort';
import { ClearCompleted } from './ClearCompleted';
import { ListRow } from './ListRow';
import { ThemeToggle } from './ThemeToggle';
import type { Memo } from '../types';

interface Props {
  openMemos: Memo[];
  completedMemos: Memo[];
  tab: 'open' | 'completed';
  onTab: (tab: 'open' | 'completed') => void;
  onOpen: (memo: Memo) => void;
  onToggleDone: (memo: Memo, done: boolean) => void;
  /** 一次清空所有已完成的备忘（整批进回收站） */
  onClearCompleted: () => Promise<void> | void;
  onNew: () => void;
  loading: boolean;
}

function dateOf(memo: Memo): string {
  return formatMD(toISO(new Date(memo.updatedAt)));
}

export function MemoView({
  openMemos,
  completedMemos,
  tab,
  onTab,
  onOpen,
  onToggleDone,
  onClearCompleted,
  onNew,
  loading,
}: Props) {
  const visibleCount = tab === 'open' ? openMemos.length : completedMemos.length;

  const [query, setQuery] = useState('');
  const keyword = query.trim().toLowerCase();
  const filtering = keyword.length > 0;
  const matchMemo = (m: Memo) =>
    m.title.toLowerCase().includes(keyword) || m.body.toLowerCase().includes(keyword);
  const filteredOpen = filtering ? openMemos.filter(matchMemo) : openMemos;
  const filteredCompleted = filtering ? completedMemos.filter(matchMemo) : completedMemos;
  const hasAny = openMemos.length + completedMemos.length > 0;
  const searchEmptyText = `没有找到包含「${query.trim()}」的备忘`;

  const renderOpen = (memo: Memo) => (
    <ListRow
      key={memo.id}
      title={memoDisplayTitle(memo)}
      excerpt={memoExcerpt(memo)}
      aside={dateOf(memo)}
      completed={false}
      onToggleComplete={() => onToggleDone(memo, true)}
      onClick={() => onOpen(memo)}
    />
  );

  const renderCompleted = (memo: Memo) => {
    const doneAt = memo.completedAt
      ? formatMD(toISO(new Date(memo.completedAt)))
      : '未知时间';
    return (
      <ListRow
        key={memo.id}
        title={memoDisplayTitle(memo)}
        excerpt={memoExcerpt(memo)}
        aside={doneAt}
        completed
        onToggleComplete={() => onToggleDone(memo, false)}
        onClick={() => onOpen(memo)}
      />
    );
  };

  return (
    <>
      <header className="head">
        <div className="head-top">
          <span className="kicker">备忘 · Memo</span>
          <div className="head-tools">
            <span className="kicker num">
              {loading ? '——' : `${String(visibleCount).padStart(2, '0')} 条`}
            </span>
            <ThemeToggle />
          </div>
        </div>
        <h1 className="head-title">备忘</h1>
        <div className="head-sub">
          待办 {openMemos.length} 条 · 已完成 {completedMemos.length} 条
        </div>
        <div className="head-rule" />
      </header>

      <div className="tabs" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'open'}
          className={`tab${tab === 'open' ? ' active' : ''}`}
          onClick={() => onTab('open')}
        >
          待办
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'completed'}
          className={`tab${tab === 'completed' ? ' active' : ''}`}
          onClick={() => onTab('completed')}
        >
          已完成
        </button>
      </div>

      {hasAny ? (
        <div className="search-bar">
          <input
            type="search"
            className="text-input search-input"
            placeholder="搜索备忘内容…"
            aria-label="搜索备忘"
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

      {tab === 'open' ? (
        filtering && filteredOpen.length === 0 ? (
          <div className="empty">
            <p className="empty-text">{searchEmptyText}</p>
            <button type="button" className="btn-ghost" onClick={() => setQuery('')}>
              清空搜索
            </button>
          </div>
        ) : !loading && openMemos.length === 0 ? (
          <div className="empty">
            <p className="empty-text">
              {completedMemos.length > 0 ? '待办都完成了' : '还没有备忘'}
            </p>
            <button type="button" className="btn-ghost" onClick={onNew}>
              新建备忘
            </button>
          </div>
        ) : (
          <section className="zone">
            <div className="zone-head">
              <span className="zone-name">待办备忘</span>
              <span className="zone-note">按最近修改排序</span>
            </div>
            <div className="list">{filteredOpen.map(renderOpen)}</div>
          </section>
        )
      ) : filtering && filteredCompleted.length === 0 ? (
        <div className="empty">
          <p className="empty-text">{searchEmptyText}</p>
          <button type="button" className="btn-ghost" onClick={() => setQuery('')}>
            清空搜索
          </button>
        </div>
      ) : !loading && completedMemos.length === 0 ? (
        <div className="empty">
          <p className="empty-text">还没有已完成的备忘</p>
        </div>
      ) : (
        <section className="zone">
          <div className="zone-head">
            <span className="zone-name">已完成</span>
            <div className="zone-head-tools">
              <span className="zone-note">按完成时间排序</span>
              <ClearCompleted count={filteredCompleted.length} onConfirm={onClearCompleted} />
            </div>
          </div>
          <div className="list">{filteredCompleted.map(renderCompleted)}</div>
        </section>
      )}
    </>
  );
}