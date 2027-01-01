import { useRef, useState } from 'react';
import { ScheduleDetailBody } from './ScheduleDetailBody';
import { canQuickPostpone, canQuickToggle, quickToggleLabel } from '../lib/schedule-quick';
import type { Schedule } from '../types';

interface Props {
  schedule: Schedule;
  today: string;
  reminderNative: boolean;
  onEdit: () => void;
  onQuickToggle?: (schedule: Schedule) => void | Promise<void>;
  onQuickPostpone?: (schedule: Schedule) => void | Promise<void>;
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
  const [pending, setPending] = useState(false);
  const pendingRef = useRef(false);
  const showQuickToggle = Boolean(onQuickToggle && canQuickToggle(schedule, today));
  const showQuickPostpone = Boolean(onQuickPostpone && canQuickPostpone(schedule, today));
  const showQuickBar = showQuickToggle || showQuickPostpone;
  const quickSingle = (showQuickToggle ? 1 : 0) + (showQuickPostpone ? 1 : 0) === 1;

  async function runQuick(action: ((s: Schedule) => void | Promise<void>) | undefined) {
    if (!action || pendingRef.current) return;
    pendingRef.current = true;
    setPending(true);
    try {
      await action(schedule);
    } catch {
      /* 父级已处理失败提示；这里只负责恢复按钮 */
    } finally {
      pendingRef.current = false;
      setPending(false);
    }
  }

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
                disabled={pending}
                onClick={() => void runQuick(onQuickToggle)}
              >
                <span className="detail-quick-icon" aria-hidden="true">✓</span>
                {quickToggleLabel(schedule, today)}
              </button>
            ) : null}
            {showQuickPostpone ? (
              <button
                type="button"
                className="detail-quick-btn is-tomorrow"
                disabled={pending}
                onClick={() => void runQuick(onQuickPostpone)}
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
