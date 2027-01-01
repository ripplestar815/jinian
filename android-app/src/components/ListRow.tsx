import { useCallback, useEffect, useRef, useState } from 'react';
import type { CSSProperties, MouseEvent, PointerEvent as ReactPointerEvent } from 'react';
import { PRIORITY_LABEL, levelVar } from '../lib/priority';
import {
  SWIPE_ACTION_WIDTH,
  SWIPE_TOGGLE_DISTANCE,
  clampSwipeOffset,
  decideSwipeLock,
  resolveSwipeRelease,
} from '../lib/swipe-row';
import type { SwipeLock } from '../lib/swipe-row';
import { NoteIcon } from './Icons';
import type { Priority } from '../lib/priority';

export interface RowDate {
  /** 大号数字，例如 12 */
  top: string;
  /** 小号说明，例如 12 月 */
  bottom: string;
}

export interface SwipeRowActions {
  /** 右滑完成 / 打卡 */
  onToggle?: () => void;
  /** 右滑露出的提示文字（如「完成」「打卡」「取消打卡」） */
  toggleHint?: string;
  /** 左滑操作区「明天」按钮；不传则不显示 */
  onTomorrow?: () => void;
  /** 左滑操作区「删除」按钮（进回收站 + 可撤销） */
  onDelete?: () => void;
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
  /** 右侧一列的纯文字（如日期） */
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
  /** 可选：启用右滑完成、左滑露出「明天 / 删除」手势（只在日程未完成行传入） */
  swipe?: SwipeRowActions;
}

/** 全列表同时只允许一行保持左滑展开；开新行或点别处时自动收起上一行 */
let closeCurrentSwipeRow: (() => void) | null = null;

const SWIPE_TOMORROW_BTN_W = 84;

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
  swipe,
}: RowProps) {
  const style = priority ? ({ '--lv': levelVar(priority) } as CSSProperties) : undefined;
  const hasCheck = Boolean(onToggleComplete);
  const isChecked = checked ?? completed ?? false;
  /** 当前等级高于初始等级 = 被系统自动提升 */
  const boosted = priority !== undefined && basePriority !== undefined && priority > basePriority;

  const actionWidth = swipe?.onTomorrow
    ? swipe.onDelete
      ? SWIPE_ACTION_WIDTH
      : SWIPE_TOMORROW_BTN_W
    : swipe?.onDelete
      ? SWIPE_TOMORROW_BTN_W
      : 0;
  const canSwipe = Boolean(swipe && (swipe.onToggle || actionWidth > 0));

  const wrapRef = useRef<HTMLDivElement | null>(null);
  const fgRef = useRef<HTMLDivElement | null>(null);
  const [openOffset, setOpenOffset] = useState(0);
  const openOffsetRef = useRef(0);
  const suppressClickUntilRef = useRef(0);
  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    baseOffset: number;
    offset: number;
    lock: SwipeLock;
    lastX: number;
    lastT: number;
    vx: number;
  } | null>(null);
  const actionWidthRef = useRef(actionWidth);
  actionWidthRef.current = actionWidth;
  const canToggleRef = useRef(Boolean(swipe?.onToggle));
  canToggleRef.current = Boolean(swipe?.onToggle);

  const writeOffset = useCallback((value: number) => {
    openOffsetRef.current = value;
    if (fgRef.current) {
      fgRef.current.style.transform = `translate3d(${value.toFixed(1)}px, 0, 0)`;
    }
  }, []);

  const closeSelf = useCallback(() => {
    if (openOffsetRef.current !== 0) writeOffset(0);
    openOffsetRef.current = 0;
    setOpenOffset(0);
  }, [writeOffset]);

  const closeSelfRef = useRef(closeSelf);
  closeSelfRef.current = closeSelf;

  // 展开后点行外任意处或滚动列表自动收起
  useEffect(() => {
    if (openOffset === 0) return;
    const onDocPointerDown = (ev: PointerEvent) => {
      const el = wrapRef.current;
      if (el && !el.contains(ev.target as Node)) closeSelf();
    };
    const onScroll = () => closeSelf();
    document.addEventListener('pointerdown', onDocPointerDown, true);
    window.addEventListener('scroll', onScroll, { capture: true, passive: true });
    return () => {
      document.removeEventListener('pointerdown', onDocPointerDown, true);
      window.removeEventListener('scroll', onScroll, { capture: true });
    };
  }, [openOffset, closeSelf]);

  // 卸载时清理模块级「当前展开行」引用
  useEffect(
    () => () => {
      if (closeCurrentSwipeRow === closeSelfRef.current) closeCurrentSwipeRow = null;
    },
    [],
  );

  function handleSwipePointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    const target = event.target as HTMLElement | null;
    if (target?.closest('.swipe-under-right')) return;
    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      baseOffset: openOffsetRef.current,
      offset: openOffsetRef.current,
      lock: 'none',
      lastX: event.clientX,
      lastT: performance.now(),
      vx: 0,
    };
  }

  function handleSwipePointerMove(event: ReactPointerEvent<HTMLDivElement>) {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const dx = event.clientX - drag.startX;
    const dy = event.clientY - drag.startY;

    if (drag.lock === 'none') {
      const decision = decideSwipeLock(dx, dy);
      if (decision === 'vertical') {
        // 纵向先动：彻底交还给原生纵向滚动与越界回弹
        dragRef.current = null;
        return;
      }
      if (decision !== 'horizontal') return;
      drag.lock = 'horizontal';
      // 关掉别的已展开行
      if (closeCurrentSwipeRow && closeCurrentSwipeRow !== closeSelfRef.current) {
        closeCurrentSwipeRow();
      }
      suppressClickUntilRef.current = performance.now() + 320;
      wrapRef.current?.classList.add('is-dragging');
      try {
        wrapRef.current?.setPointerCapture(event.pointerId);
      } catch {
        /* 不支持捕获时照常跟手 */
      }
    }

    const width = actionWidthRef.current;
    let next = clampSwipeOffset(dx, drag.baseOffset, width);
    if (!canToggleRef.current && next > 0) next = 0;

    const now = performance.now();
    const dt = Math.max(1, now - drag.lastT);
    drag.vx = drag.vx * 0.5 + ((event.clientX - drag.lastX) / dt) * 0.5;
    drag.lastX = event.clientX;
    drag.lastT = now;
    drag.offset = next;
    writeOffset(next);
    wrapRef.current?.classList.toggle('is-armed', next >= SWIPE_TOGGLE_DISTANCE);
  }

  function finishSwipe(event: ReactPointerEvent<HTMLDivElement>, cancelled: boolean) {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    dragRef.current = null;
    const wrap = wrapRef.current;
    wrap?.classList.remove('is-dragging', 'is-armed');
    if (drag.lock !== 'horizontal') return;

    suppressClickUntilRef.current = performance.now() + 320;
    const width = actionWidthRef.current;
    const result = cancelled
      ? { targetOffset: openOffsetRef.current !== 0 ? drag.baseOffset : 0, triggerToggle: false, keepOpen: false }
      : resolveSwipeRelease(drag.offset, drag.vx, width);
    let target = result.targetOffset;
    if (!canToggleRef.current && target > 0) target = 0;
    writeOffset(target);
    openOffsetRef.current = target;
    setOpenOffset(target);

    if (target !== 0) {
      closeCurrentSwipeRow = closeSelfRef.current;
    } else if (closeCurrentSwipeRow === closeSelfRef.current) {
      closeCurrentSwipeRow = null;
    }
    if (result.triggerToggle && swipe?.onToggle) {
      swipe.onToggle();
    }
  }

  function handleSwipeClickCapture(event: React.MouseEvent<HTMLDivElement>) {
    // 左滑刚露出的「明天 / 删除」按钮：点击不能被滑动后的防误触抑制窗口吞掉
    if (event.target instanceof Element && event.target.closest('.swipe-act')) return;
    if (performance.now() < suppressClickUntilRef.current) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    if (
      openOffsetRef.current !== 0 &&
      fgRef.current &&
      (fgRef.current.contains(event.target as Node) || event.target === fgRef.current)
    ) {
      // 展开态点行本体：只收起操作区，不打开详情也不误触勾选
      event.preventDefault();
      event.stopPropagation();
      closeSelf();
      if (closeCurrentSwipeRow === closeSelfRef.current) closeCurrentSwipeRow = null;
    }
  }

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

  const rowNode = (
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

  if (!canSwipe) return rowNode;

  return (
    <div
      ref={wrapRef}
      className="swipe-row"
      onPointerDown={handleSwipePointerDown}
      onPointerMove={handleSwipePointerMove}
      onPointerUp={(e) => finishSwipe(e, false)}
      onPointerCancel={(e) => finishSwipe(e, true)}
      onClickCapture={handleSwipeClickCapture}
    >
      {swipe?.onToggle ? (
        <div className="swipe-under swipe-under-left" aria-hidden="true">
          <span className="swipe-under-pill">✓ {swipe.toggleHint ?? '完成'}</span>
        </div>
      ) : null}
      {actionWidth > 0 ? (
        <div className="swipe-under swipe-under-right" style={{ width: actionWidth }}>
          {swipe?.onTomorrow ? (
            <button
              type="button"
              className="swipe-act is-tomorrow"
              tabIndex={openOffset !== 0 ? 0 : -1}
              onClick={(e) => {
                e.stopPropagation();
                closeSelf();
                if (closeCurrentSwipeRow === closeSelfRef.current) closeCurrentSwipeRow = null;
                swipe.onTomorrow?.();
              }}
            >
              明天
            </button>
          ) : null}
          {swipe?.onDelete ? (
            <button
              type="button"
              className="swipe-act is-delete"
              tabIndex={openOffset !== 0 ? 0 : -1}
              onClick={(e) => {
                e.stopPropagation();
                closeSelf();
                if (closeCurrentSwipeRow === closeSelfRef.current) closeCurrentSwipeRow = null;
                swipe.onDelete?.();
              }}
            >
              删除
            </button>
          ) : null}
        </div>
      ) : null}
      <div ref={fgRef} className="swipe-foreground">
        {rowNode}
      </div>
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
