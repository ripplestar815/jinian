import { useEffect } from 'react';
import type { ReactNode } from 'react';
import { dailyDoneCount, plannedDays } from '../lib/completion';
import { WEEKDAY_CN, diffDays, formatRange, weekdayIdx } from '../lib/date';
import { PRIORITY_LABEL } from '../lib/priority';
import { urgencyOf } from '../lib/urgency';
import { BandGroups } from './Bands';
import { ListRow, withReminder } from './ListRow';
import { OverviewToggle } from './OverviewToggle';
import { ThemeToggle } from './ThemeToggle';
import type { Schedule } from '../types';

interface Props {
  today: string;
  schedules: Schedule[];
  completedToday: number;
  onOpen: (schedule: Schedule) => void;
  onToggleDone: (schedule: Schedule) => void;
  onNew: () => void;
  loading: boolean;
  /** 从通知点进来时要高亮的那条日程 */
  flashId?: string | null;
  /** 竖屏/手机：在页内展开今日概览 */
  overviewOpen?: boolean;
  showOverviewToggle?: boolean;
  onToggleOverview?: () => void;
  overviewContent?: ReactNode;
}

export function TodayView({
  today,
  schedules,
  completedToday,
  onOpen,
  onToggleDone,
  onNew,
  loading,
  flashId,
  overviewOpen = false,
  showOverviewToggle = false,
  onToggleOverview,
  overviewContent = null,
}: Props) {
  const weekday = WEEKDAY_CN[weekdayIdx(today)];
  const month = String(Number(today.slice(5, 7)));
  const day = String(Number(today.slice(8)));

  // 从通知进来：把高亮的那一行滚到屏幕中间
  useEffect(() => {
    if (!flashId) return;
    const timer = window.setTimeout(() => {
      document
        .querySelector<HTMLElement>('.row-flash')
        ?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    }, 80);
    return () => window.clearTimeout(timer);
  }, [flashId]);

  return (
    <>
      <header className="head">
        <div className="head-top">
          <span className="kicker">今天 · Today</span>
          <div className="head-tools">
            <span className="kicker num">
              {loading ? '——' : `${String(schedules.length).padStart(2, '0')} 条`}
            </span>
            <ThemeToggle />
          </div>
        </div>
        <h1 className="head-title">
          {month} 月 {day} 日
        </h1>
        <div className="head-sub">
          <span>
            {weekday} · {today.slice(0, 4)}
          </span>
          {showOverviewToggle ? (
            <OverviewToggle open={overviewOpen} onToggle={onToggleOverview ?? (() => {})} />
          ) : null}
        </div>
        <div className="head-rule" />
      </header>

      {overviewOpen ? (
        overviewContent
      ) : !loading && schedules.length === 0 ? (
        <div className="empty">
          <p className="empty-text">
            {completedToday > 0 ? `今天的日程都完成了（${completedToday} 条）` : '今天没有安排'}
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
            items={schedules}
            levelOf={(s) => urgencyOf(s, today).current}
            renderRow={(s) => {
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
                  onToggleComplete={() => onToggleDone(s)}
                  toggleLabel={
                    isDaily
                      ? () => `今天打卡「${s.title}」`
                      : undefined
                  }
                  onClick={() => onOpen(s)}
                />
              );
            }}
          />
        </section>
      )}
    </>
  );
}
