import { useMemo } from 'react';
import type { CSSProperties } from 'react';
import { PRIORITY_LABEL, bandNameOf, levelVar } from '../lib/priority';
import { buildScheduleDetail } from '../lib/schedule-detail';
import type { Schedule } from '../types';

interface Props {
  schedule: Schedule;
  today: string;
  reminderNative: boolean;
}

/**
 * 日程只读详情正文。弹层和平板右侧预览栏共用，保证两处口径一致。
 */
export function ScheduleDetailBody({ schedule, today, reminderNative }: Props) {
  const detail = useMemo(() => buildScheduleDetail(schedule, today), [schedule, today]);
  const progressPercent = detail.progress
    ? Math.min(100, Math.round((detail.progress.done / detail.progress.total) * 100))
    : 0;

  return (
    <>
      <div className="detail-hero">
        <h2 className="detail-title">{schedule.title}</h2>
        <p className="detail-status" data-tone={detail.status.tone}>
          <span className="detail-status-mark" aria-hidden="true" />
          <span className="detail-status-label">{detail.status.label}</span>
          <span className="detail-status-detail">{detail.status.detail}</span>
        </p>
      </div>

      <section className="detail-block">
        <h3 className="detail-head">详细说明</h3>
        {schedule.details.trim() ? (
          <p className="detail-text">{schedule.details}</p>
        ) : (
          <p className="detail-text is-empty">没有写详细说明。</p>
        )}
      </section>

      <section className="detail-block">
        <h3 className="detail-head">时间</h3>
        <dl className="detail-kv">
          <div className="detail-kv-row">
            <dt>开始</dt>
            <dd>{detail.startText}</dd>
          </div>
          {detail.endText ? (
            <div className="detail-kv-row">
              <dt>结束</dt>
              <dd>{detail.endText}</dd>
            </div>
          ) : null}
          <div className="detail-kv-row">
            <dt>持续</dt>
            <dd>{detail.durationText}</dd>
          </div>
        </dl>
      </section>

      <section className="detail-block">
        <h3 className="detail-head">完成</h3>
        <dl className="detail-kv">
          <div className="detail-kv-row">
            <dt>方式</dt>
            <dd>{detail.modeText}</dd>
          </div>
          {detail.progress ? (
            <div className="detail-kv-row">
              <dt>打卡</dt>
              <dd>
                已打卡 {detail.progress.done}/{detail.progress.total} 天
              </dd>
            </div>
          ) : null}
        </dl>
        {detail.progress ? (
          <div
            className="detail-progress"
            role="img"
            aria-label={`打卡进度 ${detail.progress.done}/${detail.progress.total} 天`}
          >
            <span className="detail-progress-track">
              <span className="detail-progress-fill" style={{ width: `${progressPercent}%` }} />
            </span>
            <span className="detail-progress-text">{progressPercent}%</span>
          </div>
        ) : null}
      </section>

      <section className="detail-block">
        <h3 className="detail-head">紧急程度</h3>
        <p
          className="lv-current"
          style={{ '--lv': levelVar(detail.urgency.current) } as CSSProperties}
        >
          <span className="lv-current-mark" aria-hidden="true" />
          <span>
            {detail.urgencyText} · {PRIORITY_LABEL[detail.urgency.current]} · 归入「
            {bandNameOf(detail.urgency.current)}」分区
          </span>
        </p>
      </section>

      <section className="detail-block">
        <h3 className="detail-head">提醒</h3>
        <dl className="detail-kv">
          <div className="detail-kv-row">
            <dt>状态</dt>
            <dd>{schedule.reminder.enabled ? '已开启' : '关闭'}</dd>
          </div>
          {schedule.reminder.enabled ? (
            <div className="detail-kv-row">
              <dt>时间</dt>
              <dd>{detail.reminderText}</dd>
            </div>
          ) : null}
          {detail.nextReminderText ? (
            <div className="detail-kv-row">
              <dt>下一次</dt>
              <dd>{detail.nextReminderText}</dd>
            </div>
          ) : null}
        </dl>
        {!reminderNative ? (
          <p className="hint">网页版没有系统通知，提醒只在手机 App 里生效。</p>
        ) : null}
        {schedule.reminder.enabled && !detail.nextReminderText ? (
          <p className="hint">
            {schedule.completedAt !== null
              ? '这条日程已完成，不会再提醒。'
              : detail.urgency.reason === 'overdue'
                ? '这条日程已过期，不会再提醒。'
                : '最近的提醒时间已经过去，不会再提醒。'}
          </p>
        ) : null}
      </section>

      <p className="detail-foot">{detail.footText}</p>
    </>
  );
}
