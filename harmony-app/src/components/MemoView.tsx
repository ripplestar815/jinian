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

      {tab === 'open' ? (
        !loading && openMemos.length === 0 ? (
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
            <div className="list">{openMemos.map(renderOpen)}</div>
          </section>
        )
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
              <ClearCompleted count={completedMemos.length} onConfirm={onClearCompleted} />
            </div>
          </div>
          <div className="list">{completedMemos.map(renderCompleted)}</div>
        </section>
      )}
    </>
  );
}