import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { safeInsets } from '../lib/safe-area';
import { subscribeViewport } from '../lib/viewport';

export interface BindOption {
  id: string;
  label: string;
}

interface Props {
  value: string;
  options: BindOption[];
  placeholder: string;
  ariaLabel: string;
  onChange: (id: string) => void;
}

/**
 * 手绘风卡片绑定选择器：替代系统原生 select，
 * 触发按钮显示当前绑定项，展开纸面列表选择后立即生效。
 */
export function CardBindPicker({ value, options, placeholder, ariaLabel, onChange }: Props) {
  const [open, setOpen] = useState(false);
  const listboxId = useId();
  const rootRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const popRef = useRef<HTMLDivElement | null>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const selected = options.find((option) => option.id === value) ?? null;

  /** 面板 Portal 到 body + fixed 定位，避开抽屉的 transform / overflow */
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
      setPos((prev) =>
        prev && prev.left === left && prev.top === top ? prev : { left, top },
      );
    };
    place();
    // 列表自己内部滚动时不用跟着重算位置，避免每帧都量布局
    const onScroll = (event: Event) => {
      const target = event.target as Node | null;
      if (target && popRef.current?.contains(target)) return;
      place();
    };
    const unsubscribe = subscribeViewport(place);
    window.addEventListener('scroll', onScroll, true);
    return () => {
      unsubscribe();
      window.removeEventListener('scroll', onScroll, true);
    };
  }, [open]);

  function closeAndFocusTrigger() {
    setOpen(false);
    triggerRef.current?.focus();
  }

  useEffect(() => {
    if (!open) return;
    const active =
      popRef.current?.querySelector<HTMLElement>('[aria-selected="true"]') ??
      popRef.current?.querySelector<HTMLElement>('.bind-cell');
    if (!active) return;
    active.scrollIntoView({ block: 'nearest' });
    // 打开后把焦点交给当前选项：键盘/读屏可以直接用方向键选，Tab 也不会跑到后面的设置页
    active.focus({ preventScroll: true });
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
      if (event.key === 'Escape') closeAndFocusTrigger();
    };
    document.addEventListener('pointerdown', onPointer, true);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onPointer, true);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const previous = window.__qdBack;
    window.__qdBack = () => {
      closeAndFocusTrigger();
      return 'handled';
    };
    return () => {
      if (previous) window.__qdBack = previous;
      else delete window.__qdBack;
    };
  }, [open]);

  function handleListKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    const list = popRef.current;
    if (!list) return;
    const items = Array.from(list.querySelectorAll<HTMLButtonElement>('.bind-cell'));
    if (items.length === 0) return;
    const index = items.indexOf(document.activeElement as HTMLButtonElement);
    let next = index;
    if (event.key === 'ArrowDown') next = index < 0 ? 0 : (index + 1) % items.length;
    else if (event.key === 'ArrowUp') next = index <= 0 ? items.length - 1 : index - 1;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = items.length - 1;
    else return;
    event.preventDefault();
    items[next]?.focus();
  }

  return (
    <div className="bind-picker" ref={rootRef}>
      <button
        type="button"
        ref={triggerRef}
        className="chip picker-trigger bind-trigger"
        aria-label={`${ariaLabel}：${selected?.label ?? placeholder}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listboxId : undefined}
        onKeyDown={(event) => {
          if (!open && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
            event.preventDefault();
            setOpen(true);
          }
        }}
        onClick={() => setOpen((prev) => !prev)}
      >
        <span className="bind-trigger-text">{selected?.label ?? placeholder}</span>
      </button>

      {open
        ? createPortal(
            <div
              className="time-pop bind-pop"
              ref={popRef}
              role="dialog"
              aria-label={ariaLabel}
              style={{
                left: pos?.left ?? 0,
                top: pos?.top ?? 0,
                visibility: pos ? 'visible' : 'hidden',
              }}
            >
              <div className="time-pop-head">{ariaLabel}</div>
              <div
                id={listboxId}
                className="bind-list"
                role="listbox"
                aria-label={ariaLabel}
                onKeyDown={handleListKeyDown}
              >
                {options.map((option) => (
                  <button
                    key={option.id}
                    type="button"
                    className="time-cell bind-cell"
                    role="option"
                    aria-selected={option.id === value}
                    onClick={() => {
                      setOpen(false);
                      if (option.id !== value) onChange(option.id);
                      triggerRef.current?.focus();
                    }}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}
