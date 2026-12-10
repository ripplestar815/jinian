import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

interface Props {
  /** 当前时间，格式 'HH:mm'（与 draft.reminder.time 一致） */
  value: string;
  onChange: (time: string) => void;
}

const HOURS = Array.from({ length: 24 }, (_, i) => String(i).padStart(2, '0'));
const MINUTES = Array.from({ length: 60 }, (_, i) => String(i).padStart(2, '0'));
const QUICK = ['08:00', '09:00', '12:00', '18:00', '21:00'];

function splitTime(value: string): { hour: string; minute: string } {
  const match = /^(\d{2}):(\d{2})$/.exec(value);
  return match ? { hour: match[1], minute: match[2] } : { hour: '09', minute: '00' };
}

/**
 * 鸿蒙端是沉浸式窗口：弹层要避开状态栏和底部手势区，
 * 用一个不可见探针把 env(safe-area-inset-*) 读成像素值。
 */
function safeInsets(): { top: number; bottom: number } {
  const probe = document.createElement('div');
  probe.style.cssText =
    'position:fixed;left:0;top:0;width:0;height:0;visibility:hidden;pointer-events:none;' +
    'padding-top:env(safe-area-inset-top);padding-bottom:env(safe-area-inset-bottom);';
  document.body.appendChild(probe);
  const style = getComputedStyle(probe);
  const top = Number.parseFloat(style.paddingTop) || 0;
  const bottom = Number.parseFloat(style.paddingBottom) || 0;
  probe.remove();
  return { top, bottom };
}

/**
 * 手绘风时间选择器：替代系统原生 input[type=time]，
 * 触发按钮显示当前 HH:mm，展开纸面卡片选小时 / 分钟或常用时段。
 */
export function TimePicker({ value, onChange }: Props) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const popRef = useRef<HTMLDivElement | null>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const { hour, minute } = splitTime(value);

  /**
   * 面板用 Portal 挂到 document.body + fixed 定位：
   * .sheet 有 animation: sheet-up both（结束后保留 transform，成为 fixed 的包含块）
   * 且 overflow: hidden，直接放在抽屉里会被整体偏移甚至裁掉。
   * 挂到 body 后按触发按钮的视口 rect 定位，下方不够就向上展开。
   */
  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const trigger = triggerRef.current;
      const pop = popRef.current;
      if (!trigger || !pop) return;
      const rect = trigger.getBoundingClientRect();
      const width = pop.offsetWidth;
      const height = pop.offsetHeight;
      const gap = 8;
      const { top: safeTop, bottom: safeBottom } = safeInsets();
      const minTop = Math.max(8, safeTop + 8);
      const maxBottom = window.innerHeight - safeBottom - 8;
      const up = maxBottom - rect.bottom < height + gap + 8;
      const left = Math.min(Math.max(8, rect.left), window.innerWidth - width - 8);
      const wanted = up ? rect.top - height - gap : rect.bottom + gap;
      const top = Math.min(Math.max(wanted, minTop), Math.max(minTop, maxBottom - height));
      setPos({ left, top });
    };
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [open]);

  // 面板打开时把当前选中项滚进视口
  useEffect(() => {
    if (!open) return;
    const active = popRef.current?.querySelector<HTMLElement>('[aria-selected="true"]');
    active?.scrollIntoView({ block: 'nearest' });
  }, [open]);

  // 点面板外部 / Esc 关闭：弹层已 Portal 到 body，
  // 必须同时排除触发按钮容器（rootRef）与弹层自身（popRef），否则点面板内部会被误判
  useEffect(() => {
    if (!open) return;
    const onPointer = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      const inTrigger = rootRef.current?.contains(target) ?? false;
      const inPop = popRef.current?.contains(target) ?? false;
      if (!inTrigger && !inPop) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', onPointer, true);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onPointer, true);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  /**
   * 系统返回键 / 侧滑：弹层打开时先收弹层，别把整个日程面板关掉。
   * 临时接管 __qdBack，关闭后把原来的处理函数还回去（App 平时自己接管）。
   */
  useEffect(() => {
    if (!open) return;
    const previous = window.__qdBack;
    window.__qdBack = () => {
      setOpen(false);
      return 'handled';
    };
    return () => {
      if (previous) window.__qdBack = previous;
      else delete window.__qdBack;
    };
  }, [open]);

  const pick = (nextHour: string, nextMinute: string, close = true) => {
    onChange(`${nextHour}:${nextMinute}`);
    if (close) setOpen(false);
  };

  return (
    <div className="time-picker" ref={rootRef}>
      <button
        type="button"
        ref={triggerRef}
        className="chip time-trigger"
        aria-label={`提醒时间 ${value}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen((prev) => !prev)}
      >
        <span className="time-trigger-icon" aria-hidden="true">
          ⏱
        </span>
        {value}
      </button>

      {open
        ? createPortal(
            <div
              className="time-pop"
              ref={popRef}
              role="dialog"
              aria-label="选择提醒时间"
              style={{
                left: pos?.left ?? 0,
                top: pos?.top ?? 0,
                visibility: pos ? 'visible' : 'hidden',
              }}
            >
              <div className="time-pop-head">选择提醒时间</div>

              <div className="time-quick" role="group" aria-label="常用时段">
                {QUICK.map((time) => (
                  <button
                    key={time}
                    type="button"
                    className="chip"
                    aria-pressed={time === value}
                    onClick={() => pick(time.slice(0, 2), time.slice(3))}
                  >
                    {time}
                  </button>
                ))}
              </div>

              <div className="time-cols">
                <div className="time-col" role="listbox" aria-label="小时">
                  <span className="time-col-label">小时</span>
                  {HOURS.map((h) => (
                    <button
                      key={h}
                      type="button"
                      className="time-cell"
                      role="option"
                      aria-selected={h === hour}
                      onClick={() => pick(h, minute, false)}
                    >
                      {h}
                    </button>
                  ))}
                </div>
                <div className="time-col" role="listbox" aria-label="分钟">
                  <span className="time-col-label">分钟</span>
                  {MINUTES.map((m) => (
                    <button
                      key={m}
                      type="button"
                      className="time-cell"
                      role="option"
                      aria-selected={m === minute}
                      onClick={() => pick(hour, m)}
                    >
                      {m}
                    </button>
                  ))}
                </div>
              </div>

              <p className="time-hint">先点小时，再滑分钟；点「确定」随时收起。</p>

              <div className="time-actions">
                <button
                  type="button"
                  className="chip time-confirm"
                  onClick={() => setOpen(false)}
                >
                  确定
                </button>
              </div>
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}
