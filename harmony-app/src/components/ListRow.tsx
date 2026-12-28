import type { CSSProperties, MouseEvent } from 'react';
import { PRIORITY_LABEL, levelVar } from '../lib/priority';
import { NoteIcon } from './Icons';
import type { Priority } from '../lib/priority';

export interface RowDate {
  /** 大号数字，例如 12 */
  top: string;
  /** 小号说明，例如 12 月 */
  bottom: string;
}

interface RowProps {
  title: string;
  /** 读屏用的完整描述（含日期与等级）；不传时由行内文字拼出 */
  label?: string;
  meta?: string;
  /** 传入即渲染左侧色条与右侧等级列（当前紧急度） */
  priority?: Priority;
  /** 用户设的初始等级；与当前等级不同时在数字旁显示「↑」 */
  basePriority?: Priority;
  /** 右侧一列的纯文字（备忘用日期） */
  aside?: string;
  date?: RowDate;
  excerpt?: string;
  /** 有详细说明时在标题后挂一个小纸页图标 */
  hasDetails?: boolean;
  /** 已完成样式（划线、褪色） */
  completed?: boolean;
  /** 勾选框状态，默认跟随 completed；每天打卡模式会单独用它表示「今天已打卡」 */
  checked?: boolean;
  onToggleComplete?: () => void;
  /** 勾选后这一行不会消失（每天打卡在「全部」里会留下），焦点就别跳走 */
  keepFocusOnToggle?: boolean;
  /** 自定义勾选框的读屏文案 */
  toggleLabel?: (checked: boolean) => string;
  /** 从通知点进来时高亮这一行（黄底闪一下） */
  flash?: boolean;
  onClick: () => void;
}

export function ListRow({
  title,
  label,
  meta,
  priority,
  basePriority,
  aside,
  date,
  excerpt,
  hasDetails,
  completed,
  checked,
  onToggleComplete,
  keepFocusOnToggle,
  toggleLabel,
  flash,
  onClick,
}: RowProps) {
  const style = priority ? ({ '--lv': levelVar(priority) } as CSSProperties) : undefined;
  const hasCheck = Boolean(onToggleComplete);
  const isChecked = checked ?? completed ?? false;
  /** 当前等级高于初始等级 = 被系统自动提升 */
  const boosted = priority !== undefined && basePriority !== undefined && priority > basePriority;

  /** 键盘勾选后该行会消失，把焦点交给下一个勾选框，别让用户掉回页面顶部 */
  function handleToggle(event: MouseEvent<HTMLButtonElement>) {
    event.stopPropagation();
    if (!onToggleComplete) return;
    const button = event.currentTarget;
    let restoreFocus = false;
    try {
      restoreFocus = button.matches(':focus-visible');
    } catch {
      /* 极老的浏览器不认识 :focus-visible，退回不抢焦点 */
    }
    const checks = Array.from(document.querySelectorAll<HTMLElement>('.row-check'));
    const index = checks.indexOf(button);
    const next = checks[index + 1] ?? checks[index - 1] ?? null;
    onToggleComplete();
    if (!restoreFocus || keepFocusOnToggle) return;
    window.requestAnimationFrame(() => {
      if (next?.isConnected) next.focus();
      else document.querySelector<HTMLElement>('.nav-tab')?.focus();
    });
  }

  return (
    <div
      className={`row${date ? ' with-date' : ''}${priority ? ' leveled' : ''}${
        hasCheck ? ' has-check' : ''
      }${completed ? ' done' : ''}${flash ? ' row-flash' : ''}`}
      style={style}
    >
      {onToggleComplete ? (
        <button
          type="button"
          role="checkbox"
          aria-checked={isChecked}
          className="row-check"
          aria-label={
            toggleLabel
              ? toggleLabel(isChecked)
              : isChecked
                ? `取消完成「${title}」`
                : `标记「${title}」为已完成`
          }
          onClick={handleToggle}
        >
          <span className="row-check-box" aria-hidden="true">
            {isChecked ? '✓' : ''}
          </span>
        </button>
      ) : null}

      <button
        type="button"
        className={`row-open${date ? ' with-date' : ''}`}
        aria-label={label}
        onClick={onClick}
      >
        {date ? (
          <span className="row-date" aria-hidden="true">
            <span className="row-date-num">{date.top}</span>
            <span className="row-date-sub">{date.bottom}</span>
          </span>
        ) : null}
        <span className="row-main">
          <span className="row-title-row">
            <span className="row-title">{title}</span>
            {hasDetails ? (
              <span className="row-note" aria-hidden="true">
                <NoteIcon className="row-note-icon" />
              </span>
            ) : null}
          </span>
          {excerpt ? <span className="row-body-excerpt">{excerpt}</span> : null}
          {meta ? <span className="row-meta">{meta}</span> : null}
        </span>
        {aside ? <span className="row-aside">{aside}</span> : null}
        {priority ? (
          <span
            className="row-level"
            aria-label={
              boosted
                ? `紧急程度 ${priority} 级（初始 ${basePriority} 级，临近到期自动提升），${PRIORITY_LABEL[priority]}`
                : `紧急程度 ${priority} 级，${PRIORITY_LABEL[priority]}`
            }
          >
            <span className="row-level-num">
              {priority}
              {boosted ? (
                <span className="row-level-boost" aria-hidden="true">
                  ↑
                </span>
              ) : null}
            </span>
            <span className="row-level-label">{PRIORITY_LABEL[priority]}</span>
          </span>
        ) : null}
      </button>
    </div>
  );
}

/** 提醒状态拼在日期后面；整体完成只在倒计时里提醒，打卡每天提醒 */
export function withReminder(
  meta: string,
  reminder: { enabled: boolean; time: string },
  mode: 'once' | 'daily' = 'once',
): string {
  if (!reminder.enabled) return meta;
  const text = mode === 'daily' ? `每天提醒 · ${reminder.time}` : `倒计时提醒 · ${reminder.time}`;
  return meta ? `${meta} · ${text}` : text;
}