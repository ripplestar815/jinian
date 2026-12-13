import { ScheduleDetailBody } from './ScheduleDetailBody';
import type { Schedule } from '../types';

interface Props {
  schedule: Schedule;
  today: string;
  reminderNative: boolean;
  onEdit: () => void;
}

/** 平板右侧的日程只读预览；编辑仍然走原来的弹层 */
export function SchedulePane({ schedule, today, reminderNative, onEdit }: Props) {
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
    </div>
  );
}
