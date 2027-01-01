import { ScheduleDetailBody } from './ScheduleDetailBody';
import { canQuickToggle, quickToggleLabel } from '../lib/schedule-quick';
import type { Schedule } from '../types';

interface Props {
  schedule: Schedule;
  today: string;
  reminderNative: boolean;
  onEdit: () => void;
  onQuickToggle?: (schedule: Schedule) => void;
  onQuickPostpone?: (schedule: Schedule) => void;
}

/** 平板右侧的日程只读预览；编辑仍然走原来的弹层 */
export function SchedulePane({
  schedule,
  today,
  reminderNative,
  onEdit,
  onQuickToggle,
  onQuickPostpone,
}: Props) {
  const showQuickToggle = Boolean(onQuickToggle && canQuickToggle(schedule, today));
  const showQuickBar = showQuickToggle || Boolean(onQuickPostpone);
  const quickSingle = (showQuickToggle ? 1 : 0) + (onQuickPostpone ? 1 : 0) === 1;

  return (
    <div className="pane-card pane-detail">
      <header className="pane-head">
        <div>
          <p className="kicker">日程详情</p>
          <p className="pane-sub">只读预览</p>
        </div>
        <button type="button" className="btn-primary pane-edit" onClick={onEdit}>
          编辑
        </button>
      </header>
      <div className="detail-view-body">
        <ScheduleDetailBody
          schedule={schedule}
          today={today}
          reminderNative={reminderNative}
        />
      </div>
      {showQuickBar ? (
        <div className="pane-quick-bar">
          <div className={`detail-quick-actions${quickSingle ? ' is-single' : ''}`}>
            {showQuickToggle ? (
              <button
                type="button"
                className="detail-quick-btn is-check"
                onClick={() => onQuickToggle?.(schedule)}
              >
                <span className="detail-quick-icon" aria-hidden="true">✓</span>
                {quickToggleLabel(schedule, today)}
              </button>
            ) : null}
            {onQuickPostpone ? (
              <button
                type="button"
                className="detail-quick-btn is-tomorrow"
                onClick={() => onQuickPostpone(schedule)}
              >
                <span className="detail-quick-icon" aria-hidden="true">→</span>
                推到明天
              </button>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}
