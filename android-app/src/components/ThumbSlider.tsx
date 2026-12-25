import { useEffect, useRef, useState } from 'react';
import type { KeyboardEvent, PointerEvent } from 'react';
import { sliderProgress, sliderValueFromDrag, sliderValueFromKey } from '../lib/slider';

interface Props {
  value: number;
  min: number;
  max: number;
  step: number;
  /** 无障碍名称，如「虚化」「遮罩」 */
  ariaLabel: string;
  /** 读屏念出的带单位值，如「12px」「58%」 */
  valueText?: string;
  disabled?: boolean;
  onChange: (value: number) => void;
}

interface DragState {
  pointerId: number;
  startX: number;
  startValue: number;
  trackWidth: number;
  /** 超过触摸抖动阈值后才真正开始改值，避免轻点按钮时手抖改掉数值 */
  dragging: boolean;
}

/** 按下后水平移动超过这个距离（CSS px）才算拖动 */
const DRAG_SLOP = 4;
/** 拖动时通知父组件的最小间隔：背景虚化重绘较贵，滑块本身仍逐帧跟手 */
const EMIT_INTERVAL_MS = 50;

/**
 * 只有按住滑块按钮才能拖动的 range。
 *
 * 原生 input[type=range] 点轨道任意位置就会把值直接跳过去，手机上调节背景时
 * 很容易误触。这里轨道完全不吃指针事件，点轨道不会改变数值；按住按钮后
 * 左右拖动才生效，键盘（方向键 / PageUp / PageDown / Home / End）仍可调节。
 */
export function ThumbSlider({
  value,
  min,
  max,
  step,
  ariaLabel,
  valueText,
  disabled = false,
  onChange,
}: Props) {
  const innerRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<DragState | null>(null);
  const lastEmittedRef = useRef(value);
  const pendingRef = useRef<number | null>(null);
  const lastEmitAtRef = useRef(0);
  const emitTimerRef = useRef<number | null>(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const [pressed, setPressed] = useState(false);
  /** 拖动中先由组件自己记值，保证按钮始终跟着手指；父组件按节流节奏更新背景 */
  const [dragValue, setDragValue] = useState<number | null>(null);
  const shownValue = dragValue ?? value;
  const progress = sliderProgress(shownValue, min, max);

  function flushEmit() {
    if (emitTimerRef.current !== null) {
      window.clearTimeout(emitTimerRef.current);
      emitTimerRef.current = null;
    }
    const pending = pendingRef.current;
    pendingRef.current = null;
    if (pending === null || pending === lastEmittedRef.current) return;
    lastEmittedRef.current = pending;
    lastEmitAtRef.current = performance.now();
    onChangeRef.current(pending);
  }

  function scheduleEmit(next: number) {
    pendingRef.current = next;
    const elapsed = performance.now() - lastEmitAtRef.current;
    const wait = EMIT_INTERVAL_MS - elapsed;
    if (wait <= 0) {
      flushEmit();
    } else if (emitTimerRef.current === null) {
      emitTimerRef.current = window.setTimeout(flushEmit, wait);
    }
  }

  // 父组件重置数值（或从存储恢复）时同步，避免下一次拖动误判为重复值
  useEffect(() => {
    lastEmittedRef.current = value;
    setDragValue((current) => (current === value ? null : current));
  }, [value]);

  useEffect(() => {
    return () => {
      if (emitTimerRef.current !== null) window.clearTimeout(emitTimerRef.current);
    };
  }, []);

  function handlePointerDown(event: PointerEvent<HTMLDivElement>) {
    if (disabled || dragRef.current) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    const inner = innerRef.current;
    if (!inner) return;
    const width = inner.getBoundingClientRect().width;
    if (!(width > 0)) return;
    event.preventDefault();
    try {
      event.currentTarget.setPointerCapture?.(event.pointerId);
    } catch {
      /* 个别 WebView 不支持捕获时仍可在按钮上拖动 */
    }
    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startValue: value,
      trackWidth: width,
      dragging: false,
    };
    lastEmittedRef.current = value;
    pendingRef.current = null;
    lastEmitAtRef.current = 0;
    setDragValue(value);
    setPressed(true);
  }

  function handlePointerMove(event: PointerEvent<HTMLDivElement>) {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const deltaX = event.clientX - drag.startX;
    if (!drag.dragging) {
      if (Math.abs(deltaX) < DRAG_SLOP) return;
      drag.dragging = true;
    }
    event.preventDefault();
    const next = sliderValueFromDrag(
      drag.startValue,
      deltaX,
      drag.trackWidth,
      min,
      max,
      step,
    );
    if (next !== (pendingRef.current ?? lastEmittedRef.current)) {
      setDragValue(next);
      scheduleEmit(next);
    }
  }

  function endDrag(event: PointerEvent<HTMLDivElement>) {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    flushEmit();
    dragRef.current = null;
    setDragValue(null);
    setPressed(false);
    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
      event.currentTarget.releasePointerCapture?.(event.pointerId);
    }
  }

  function handleLostPointerCapture(event: PointerEvent<HTMLDivElement>) {
    if (dragRef.current?.pointerId === event.pointerId) {
      flushEmit();
      dragRef.current = null;
      setDragValue(null);
      setPressed(false);
    }
  }

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (disabled) return;
    const next = sliderValueFromKey(shownValue, event.key, min, max, step);
    if (next === null) return;
    event.preventDefault();
    if (next !== lastEmittedRef.current) {
      lastEmittedRef.current = next;
      setDragValue(next);
      onChange(next);
    }
  }

  return (
    <div className={`thumb-slider${disabled ? ' is-disabled' : ''}`}>
      <span className="thumb-slider-rail" aria-hidden="true" />
      <div ref={innerRef} className="thumb-slider-inner">
        <div
          className={`thumb-slider-thumb${pressed ? ' is-pressed' : ''}`}
          role="slider"
          tabIndex={disabled ? -1 : 0}
          aria-label={ariaLabel}
          aria-orientation="horizontal"
          aria-valuemin={min}
          aria-valuemax={max}
          aria-valuenow={shownValue}
          aria-valuetext={valueText}
          aria-disabled={disabled || undefined}
          style={{ left: `${progress * 100}%` }}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
          onLostPointerCapture={handleLostPointerCapture}
          onKeyDown={handleKeyDown}
        >
          <span className="thumb-slider-knob" aria-hidden="true" />
        </div>
      </div>
    </div>
  );
}
