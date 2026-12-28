import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { formatMD, formatYMD, isValidISODate, toISO } from '../lib/date';
import { safeInsets } from '../lib/safe-area';
import { subscribeViewport } from '../lib/viewport';

interface Props {
  /** 当前日期，格式 'YYYY-MM-DD' */
  value: string;
  onChange: (iso: string) => void;
  /** 触发按钮与弹层的名称，例如「开始日」 */
  label: string;
  invalid?: boolean;
  describedBy?: string;
  triggerRef?: { current: HTMLButtonElement | null };
}

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

function normalize(value: string): string {
  return isValidISODate(value) ? value : toISO(new Date());
}

function splitDate(iso: string): { year: number; month: number; day: number } {
  const [year, month, day] = iso.split('-').map(Number);
  return { year, month, day };
}

function daysInMonth(year: number, month: number): number {
  return new Date(year, month, 0).getDate();
}

/** 手绘风日期选择器：替代系统原生 input[type=date]，外观与时间选择器一致。 */
export function DatePicker({ value, onChange, label, invalid, describedBy, triggerRef }: Props) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const anchorRef = useRef<HTMLButtonElement | null>(null);
  const popRef = useRef<HTMLDivElement | null>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);

  const iso = normalize(value);
  const { year, month, day } = splitDate(iso);
  const thisYear = new Date().getFullYear();

  const years = useMemo(() => {
    const from = Math.min(thisYear, year) - 1;
    const to = Math.max(thisYear, year) + 5;
    return Array.from({ length: to - from + 1 }, (_, i) => from + i);
  }, [thisYear, year]);

  const days = useMemo(
    () => Array.from({ length: daysInMonth(year, month) }, (_, i) => i + 1),
    [year, month],
  );

  const setAnchor = (node: HTMLButtonElement | null) => {
    anchorRef.current = node;
    if (triggerRef) triggerRef.current = node;
  };

  // 与时间选择器同一套定位：Portal 到 body + fixed，避开 .sheet 的 transform 包含块
  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const trigger = anchorRef.current;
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
    const unsubscribe = subscribeViewport(place);
    window.addEventListener('scroll', place, true);
    return () => {
      unsubscribe();
      window.removeEventListener('scroll', place, true);
    };
  }, [open]);

  // 面板打开时把三列的选中项都滚进视口
  useEffect(() => {
    if (!open) return;
    popRef.current
      ?.querySelectorAll<HTMLElement>('[aria-selected="true"]')
      .forEach((cell) => cell.scrollIntoView({ block: 'nearest' }));
  }, [open]);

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

  // 系统返回键 / 侧滑：先收弹层，别把整个日程面板关掉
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

  // 选年 / 月 / 日都只更新值，弹层留给「确定」收起；换月时把超出的小月天数夹回去
  const pick = (nextYear: number, nextMonth: number, nextDay: number) => {
    const safeDay = Math.min(nextDay, daysInMonth(nextYear, nextMonth));
    onChange(`${nextYear}-${pad(nextMonth)}-${pad(safeDay)}`);
  };

  return (
    <div className="date-picker" ref={rootRef}>
      <button
        type="button"
        ref={setAnchor}
        className="chip picker-trigger"
        aria-label={`${label} ${iso}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-invalid={invalid}
        aria-describedby={describedBy}
        onClick={() => setOpen((prev) => !prev)}
      >
        {year === thisYear ? formatMD(iso) : formatYMD(iso)}
      </button>

      {open
        ? createPortal(
            <div
              className="time-pop date-pop"
              ref={popRef}
              role="dialog"
              aria-label={`选择${label}`}
              style={{
                left: pos?.left ?? 0,
                top: pos?.top ?? 0,
                visibility: pos ? 'visible' : 'hidden',
              }}
            >
              <div className="time-pop-head">选择{label}</div>

              <div className="time-cols date-cols">
                <div className="time-col" role="listbox" aria-label="年">
                  <span className="time-col-label">年</span>
                  {years.map((y) => (
                    <button
                      key={y}
                      type="button"
                      className="time-cell"
                      role="option"
                      aria-selected={y === year}
                      onClick={() => pick(y, month, day)}
                    >
                      {y}
                    </button>
                  ))}
                </div>
                <div className="time-col" role="listbox" aria-label="月">
                  <span className="time-col-label">月</span>
                  {Array.from({ length: 12 }, (_, i) => i + 1).map((m) => (
                    <button
                      key={m}
                      type="button"
                      className="time-cell"
                      role="option"
                      aria-selected={m === month}
                      onClick={() => pick(year, m, day)}
                    >
                      {pad(m)}
                    </button>
                  ))}
                </div>
                <div className="time-col" role="listbox" aria-label="日">
                  <span className="time-col-label">日</span>
                  {days.map((d) => (
                    <button
                      key={d}
                      type="button"
                      className="time-cell"
                      role="option"
                      aria-selected={d === day}
                      onClick={() => pick(year, month, d)}
                    >
                      {pad(d)}
                    </button>
                  ))}
                </div>
              </div>

              <p className="time-hint">先选年，再选月和日；选好点「确定」收起。</p>

              <div className="time-actions">
                <button type="button" className="chip time-confirm" onClick={() => setOpen(false)}>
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
