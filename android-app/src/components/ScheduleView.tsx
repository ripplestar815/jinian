import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import {
  WEEKDAY_CN,
  addDays,
  diffDays,
  formatFull,
  formatMD,
  formatRange,
  isActiveOn,
  toISO,
  weekdayIdx,
} from '../lib/date';
import { dailyDoneCount, dailyDoneDays, plannedDays } from '../lib/completion';
import { PRIORITY_LABEL } from '../lib/priority';
import { canQuickPostpone } from '../lib/schedule-quick';
import { urgencyOf } from '../lib/urgency';
import { BandGroups } from './Bands';
import { ClearCompleted } from './ClearCompleted';
import { ListRow, withReminder } from './ListRow';
import { OverviewToggle } from './OverviewToggle';
import { ThemeToggle } from './ThemeToggle';
import type { Schedule } from '../types';
import type { ScheduleTab } from './BottomNav';

interface Props {
  today: string;
  todayItems: Schedule[];
  upcoming: Schedule[];
  expired: Schedule[];
  completed: Schedule[];
  completedToday: number;
  tab: ScheduleTab;
  onTab: (tab: ScheduleTab) => void;
  onOpen: (schedule: Schedule) => void;
  onToggleOpen: (schedule: Schedule) => void;
  onToggleCompleted: (schedule: Schedule) => void;
  /** 列表左滑「明天」：把该日程开始日推到明天 */
  onPostponeTomorrow?: (schedule: Schedule) => void;
  /** 列表左滑「删除」：进回收站并可撤销 */
  onDeleteSchedule?: (schedule: Schedule) => void;
  onClearCompleted: (ids: readonly string[]) => Promise<void>;
  onNew: () => void;
  loading: boolean;
  /** 从通知点进来时要高亮的那条日程 */
  flashId?: string | null;
  /** 竖屏/手机：在页内展开概览 */
  overviewOpen?: boolean;
  showOverviewToggle?: boolean;
  onToggleOverview?: () => void;
  overviewContent?: ReactNode;
}

function dateBlock(startDate: string) {
  return {
    top: startDate.slice(8),
    bottom: `${Number(startDate.slice(5, 7))} 月`,
  };
}

/**
 * 勾选完成后行会立刻移出/移到已完成，列表重排。
 * 手指连点或稍微拖沓时，第二下很容易落在移上来的相邻行上；短暂忽略这类误触。
 */
const ROW_ACTION_GUARD_MS = 350;

function singleDayLabel(startDate: string, today: string): string {
  if (startDate === today) return '今天';
  if (startDate === addDays(today, 1)) return '明天';
  return WEEKDAY_CN[weekdayIdx(startDate)];
}

/** 日程页：今天 + 待办（待办下方合并已完成，搜索栏共用） */
export function ScheduleView({
  today,
  todayItems,
  upcoming,
  expired,
  completed,
  completedToday,
  tab,
  onTab,
  onOpen,
  onToggleOpen,
  onToggleCompleted,
  onPostponeTomorrow,
  onDeleteSchedule,
  onClearCompleted,
  onNew,
  loading,
  flashId,
  overviewOpen = false,
  showOverviewToggle = false,
  onToggleOverview,
  overviewContent = null,
}: Props) {
  const [query, setQuery] = useState('');
  const lastToggleAtRef = useRef(0);
  const keyword = query.trim().toLowerCase();
  const filtering = keyword.length > 0;
  const matchSchedule = (s: Schedule) =>
    s.title.toLowerCase().includes(keyword) || s.details.toLowerCase().includes(keyword);
  const filteredUpcoming = filtering ? upcoming.filter(matchSchedule) : upcoming;
  const filteredExpired = filtering ? expired.filter(matchSchedule) : expired;
  const filteredCompleted = filtering ? completed.filter(matchSchedule) : completed;
  const openTotal = upcoming.length + expired.length;
  const hasAny = openTotal + completed.length > 0;
  const pendingMatches = filteredUpcoming.length + filteredExpired.length;
  const searchEmptyText = `没有找到包含「${query.trim()}」的日程`;
  const weekday = WEEKDAY_CN[weekdayIdx(today)];
  const month = String(Number(today.slice(5, 7)));
  const day = String(Number(today.slice(8)));
  const visibleCount = tab === 'today' ? todayItems.length : openTotal + completed.length;

  // 从通知进来：把高亮的那一行滚到屏幕中间。
  // 冷启动时 IndexedDB 列表可能晚于首帧，等 loading 结束、列表长度变化后再滚一次。
  useEffect(() => {
    if (!flashId || loading) return;
    const timer = window.setTimeout(() => {
      document
        .querySelector<HTMLElement>('.row-flash')
        ?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    }, 140);
    return () => window.clearTimeout(timer);
  }, [flashId, loading, tab, todayItems.length, upcoming.length, expired.length, completed.length]);

  function switchTab(next: ScheduleTab) {
    if (next === tab) return;
    setQuery('');
    onTab(next);
  }

  function runRowToggle(action: () => void) {
    const now = Date.now();
    if (now - lastToggleAtRef.current < ROW_ACTION_GUARD_MS) return;
    lastToggleAtRef.current = now;
    action();
  }

  function runRowOpen(action: () => void) {
    if (Date.now() - lastToggleAtRef.current < ROW_ACTION_GUARD_MS) return;
    action();
  }

  const renderTodayRow = (s: Schedule) => {
    const dayIndex = diffDays(s.startDate, today) + 1;
    const isDaily = s.completionMode === 'daily';
    const urgency = urgencyOf(s, today);
    const base = isDaily
      ? `第 ${dayIndex} 天 · ${dailyDoneCount(s)}/${plannedDays(s)} 天`
      : s.durationDays > 1
        ? `${formatRange(s.startDate, s.durationDays)} · 第 ${dayIndex} 天`
        : '';
    const meta = withReminder(base, s.reminder, s.completionMode);
    const hasDetails = s.details.trim().length > 0;
    const label = [
      s.title,
      meta || '今天',
      isDaily ? '每天打卡' : '',
      hasDetails ? '含详细说明' : '',
      urgency.current !== urgency.base
        ? `紧急程度 ${urgency.current} 级（初始 ${urgency.base} 级，临近到期自动提升），${PRIORITY_LABEL[urgency.current]}`
        : `紧急程度 ${urgency.current} 级，${PRIORITY_LABEL[urgency.current]}`,
    ]
      .filter(Boolean)
      .join('，');
    return (
      <ListRow
        key={s.id}
        title={s.title}
        label={label}
        meta={meta}
        priority={urgency.current}
        basePriority={urgency.base}
        hasDetails={hasDetails}
        completed={false}
        checked={false}
        flash={flashId === s.id}
        onToggleComplete={() => runRowToggle(() => onToggleOpen(s))}
        toggleLabel={isDaily ? () => `今天打卡「${s.title}」` : undefined}
        onClick={() => runRowOpen(() => onOpen(s))}
        swipe={{
          onToggle: () => runRowToggle(() => onToggleOpen(s)),
          toggleHint: isDaily ? '打卡' : '完成',
          onTomorrow:
            onPostponeTomorrow && canQuickPostpone(s, today)
              ? () => onPostponeTomorrow(s)
              : undefined,
          onDelete: onDeleteSchedule ? () => onDeleteSchedule(s) : undefined,
        }}
      />
    );
  };

  const renderOpenRow = (s: Schedule) => {
    const isDaily = s.completionMode === 'daily';
    const urgency = urgencyOf(s, today);
    const done = dailyDoneCount(s);
    const total = plannedDays(s);
    const base = isDaily
      ? `每天打卡 · ${done}/${total} 天`
      : s.durationDays > 1
        ? formatRange(s.startDate, s.durationDays)
        : `${singleDayLabel(s.startDate, today)} · 1 天`;
    const meta = isDaily ? base : withReminder(base, s.reminder, 'once');
    const hasDetails = s.details.trim().length > 0;
    const todayChecked = isDaily && dailyDoneDays(s).includes(today);
    const canToggle = !isDaily || isActiveOn(s.startDate, s.durationDays, today);
    const range = formatRange(s.startDate, s.durationDays);
    const label = [
      s.title,
      isDaily
        ? `${range}，每天打卡，已打卡 ${done}/${total} 天`
        : s.durationDays > 1
          ? base
          : `${formatFull(s.startDate)}，1 天`,
      !isDaily ? withReminder('', s.reminder) : '',
      hasDetails ? '含详细说明' : '',
      urgency.reason === 'overdue'
        ? `紧急程度 ${urgency.current} 级（已过期，按最低显示），${PRIORITY_LABEL[urgency.current]}`
        : urgency.current > urgency.base
          ? `紧急程度 ${urgency.current} 级（初始 ${urgency.base} 级，临近到期自动提升），${PRIORITY_LABEL[urgency.current]}`
          : `紧急程度 ${urgency.current} 级，${PRIORITY_LABEL[urgency.current]}`,
    ]
      .filter(Boolean)
      .join('，');
    return (
      <ListRow
        key={s.id}
        title={s.title}
        label={label}
        meta={meta}
        priority={urgency.current}
        basePriority={urgency.base}
        hasDetails={hasDetails}
        date={dateBlock(s.startDate)}
        completed={false}
        checked={todayChecked}
        flash={flashId === s.id}
        onToggleComplete={canToggle ? () => runRowToggle(() => onToggleOpen(s)) : undefined}
        keepFocusOnToggle={isDaily}
        toggleLabel={
          isDaily
            ? (checked) =>
                checked ? `取消今天的打卡「${s.title}」` : `今天打卡「${s.title}」`
            : undefined
        }
        onClick={() => runRowOpen(() => onOpen(s))}
        swipe={{
          onToggle: canToggle ? () => runRowToggle(() => onToggleOpen(s)) : undefined,
          toggleHint: isDaily ? (todayChecked ? '取消打卡' : '打卡') : '完成',
          onTomorrow:
            onPostponeTomorrow && canQuickPostpone(s, today)
              ? () => onPostponeTomorrow(s)
              : undefined,
          onDelete: onDeleteSchedule ? () => onDeleteSchedule(s) : undefined,
        }}
      />
    );
  };

  const renderCompletedRow = (s: Schedule) => {
    const isDaily = s.completionMode === 'daily';
    const done = dailyDoneCount(s);
    const total = plannedDays(s);
    const doneAt = s.completedAt ? formatMD(toISO(new Date(s.completedAt))) : '未知时间';
    const meta = isDaily ? `已结束 · ${done}/${total} 天` : `完成于 ${doneAt}`;
    const hasDetails = s.details.trim().length > 0;
    const label = isDaily
      ? [
          s.title,
          formatRange(s.startDate, s.durationDays),
          `已结束，打卡 ${done}/${total} 天`,
          hasDetails ? '含详细说明' : '',
          `紧急程度 ${s.priority} 级，${PRIORITY_LABEL[s.priority]}`,
        ]
          .filter(Boolean)
          .join('，')
      : [
          s.title,
          s.durationDays > 1
            ? formatRange(s.startDate, s.durationDays)
            : `${formatFull(s.startDate)}，1 天`,
          `已完成，完成于 ${doneAt}`,
          hasDetails ? '含详细说明' : '',
          `紧急程度 ${s.priority} 级，${PRIORITY_LABEL[s.priority]}`,
        ]
          .filter(Boolean)
          .join('，');
    return (
      <ListRow
        key={s.id}
        title={s.title}
        label={label}
        meta={meta}
        priority={s.priority}
        hasDetails={hasDetails}
        date={dateBlock(s.startDate)}
        completed={isDaily ? done >= total : true}
        checked={isDaily ? undefined : true}
        flash={flashId === s.id}
        onToggleComplete={isDaily ? undefined : () => runRowToggle(() => onToggleCompleted(s))}
        onClick={() => runRowOpen(() => onOpen(s))}
      />
    );
  };

  return (
    <>
      <header className="head">
        <div className="head-top">
          <span className="kicker">日程 · Schedule</span>
          <div className="head-tools">
            <span className="kicker num">
              {loading ? '——' : `${String(visibleCount).padStart(2, '0')} 条`}
            </span>
            <ThemeToggle />
          </div>
        </div>
        <h1 className="head-title">日程</h1>
        <div className="head-sub">
          <span>
            {month} 月 {day} 日 {weekday} · 待办 {openTotal} 条 · 已完成 {completed.length} 条
          </span>
          {showOverviewToggle ? (
            <OverviewToggle open={overviewOpen} onToggle={onToggleOverview ?? (() => {})} />
          ) : null}
        </div>
        <div className="head-rule" />
      </header>

      {overviewOpen ? (
        overviewContent
      ) : (
        <>
          <div className="tabs" role="tablist" aria-label="日程分类">
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'today'}
              className={`tab${tab === 'today' ? ' active' : ''}`}
              onClick={() => switchTab('today')}
            >
              今天
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'open'}
              className={`tab${tab === 'open' ? ' active' : ''}`}
              onClick={() => switchTab('open')}
            >
              待办
            </button>
          </div>

          {tab === 'today' ? (
            !loading && todayItems.length === 0 ? (
              <div className="empty">
                <p className="empty-text">
                  {completedToday > 0
                    ? `今天的日程都完成了（${completedToday} 条）`
                    : '今天没有安排'}
                </p>
                <button type="button" className="btn-ghost" onClick={onNew}>
                  新建日程
                </button>
              </div>
            ) : (
              <section className="zone">
                <div className="zone-head" data-jump="today-pending">
                  <span className="zone-name">今天有效</span>
                  <span className="zone-note">按紧急程度排序</span>
                </div>
                <BandGroups
                  items={todayItems}
                  levelOf={(s) => urgencyOf(s, today).current}
                  renderRow={renderTodayRow}
                />
              </section>
            )
          ) : (
            <>
              {hasAny ? (
                <div className="search-bar">
                  <input
                    type="search"
                    className="text-input search-input"
                    placeholder="搜索待办或已完成…"
                    aria-label="搜索待办和已完成"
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

              {filtering && pendingMatches === 0 && filteredCompleted.length === 0 ? (
                <div className="empty">
                  <p className="empty-text">{searchEmptyText}</p>
                  <button type="button" className="btn-ghost" onClick={() => setQuery('')}>
                    清空搜索
                  </button>
                </div>
              ) : !loading && !hasAny ? (
                <div className="empty">
                  <p className="empty-text">还没有日程</p>
                  <button type="button" className="btn-ghost" onClick={onNew}>
                    新建日程
                  </button>
                </div>
              ) : (
                <>
                  {!filtering || pendingMatches > 0 ? (
                    <section className="zone">
                      <div className="zone-head" data-jump="schedule-open">
                        <span className="zone-name">待办</span>
                        <span className="zone-note">按紧急程度排序</span>
                      </div>
                      {pendingMatches > 0 ? (
                        <>
                          <BandGroups
                            items={filteredUpcoming}
                            levelOf={(s) => urgencyOf(s, today).current}
                            renderRow={renderOpenRow}
                          />
                          {filteredExpired.length > 0 ? (
                            <section className="group">
                              <header className="group-head" data-band="expired">
                                <span className="group-name">已过期</span>
                                <span className="group-count">{filteredExpired.length} 条</span>
                              </header>
                              <div className="group-body">{filteredExpired.map(renderOpenRow)}</div>
                            </section>
                          ) : null}
                        </>
                      ) : !loading ? (
                        <div className="zone-blank">
                          <p className="empty-text">
                            {filtering ? searchEmptyText : '还没有待办日程'}
                          </p>
                          {!filtering ? (
                            <button type="button" className="btn-ghost" onClick={onNew}>
                              新建日程
                            </button>
                          ) : null}
                        </div>
                      ) : null}
                    </section>
                  ) : null}

                  {!filtering || filteredCompleted.length > 0 ? (
                    <section className="zone">
                      <div className="zone-head" data-jump="schedule-completed">
                        <span className="zone-name">已完成</span>
                        <div className="zone-head-tools">
                          <span className="zone-note">按完成时间排序</span>
                          {filteredCompleted.length > 0 ? (
                            <ClearCompleted
                              key={keyword}
                              items={filteredCompleted}
                              onConfirm={onClearCompleted}
                            />
                          ) : null}
                        </div>
                      </div>
                      {filteredCompleted.length > 0 ? (
                        <div className="list">{filteredCompleted.map(renderCompletedRow)}</div>
                      ) : !loading ? (
                        <div className="zone-blank">
                          <p className="empty-text">
                            {filtering ? searchEmptyText : '还没有已完成的日程'}
                          </p>
                        </div>
                      ) : null}
                    </section>
                  ) : null}
                </>
              )}
            </>
          )}
        </>
      )}
    </>
  );
}
