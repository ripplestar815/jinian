/**
 * 背景调节滑块的纯计算：只拖按钮时按水平位移换算数值，键盘按键按步长增减。
 * 所有入口都先夹到 [min, max] 再按 step 对齐，避免出现 57.999999 这类浮点尾巴。
 */

export function clampSliderValue(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return Math.min(min, max);
  const lo = Math.min(min, max);
  const hi = Math.max(min, max);
  return Math.min(hi, Math.max(lo, value));
}

export function sliderStepPrecision(step: number): number {
  if (!Number.isFinite(step) || step <= 0) return 0;
  const text = String(step).toLowerCase();
  const expIndex = text.indexOf('e-');
  if (expIndex >= 0) {
    const base = text.slice(0, expIndex);
    const fraction = base.includes('.') ? base.split('.')[1].length : 0;
    const exponent = Number(text.slice(expIndex + 2));
    if (Number.isFinite(exponent)) return Math.min(10, fraction + exponent);
    return 0;
  }
  const dot = text.indexOf('.');
  return dot >= 0 ? Math.min(10, text.length - dot - 1) : 0;
}

export function snapSliderValue(value: number, min: number, max: number, step: number): number {
  const lo = Math.min(min, max);
  const hi = Math.max(min, max);
  if (!Number.isFinite(value)) return lo;
  const rawStep = Number.isFinite(step) && step > 0 ? step : 1;
  const clamped = Math.min(hi, Math.max(lo, value));
  const snapped = lo + Math.round((clamped - lo) / rawStep) * rawStep;
  const bounded = Math.min(hi, Math.max(lo, snapped));
  const digits = Math.max(sliderStepPrecision(rawStep), sliderStepPrecision(lo));
  return Number(bounded.toFixed(digits));
}

/** 拖动距离换算：trackWidth 是滑块按钮中心能走的总跨度 */
export function sliderValueFromDrag(
  startValue: number,
  deltaX: number,
  trackWidth: number,
  min: number,
  max: number,
  step: number,
): number {
  if (!Number.isFinite(trackWidth) || trackWidth <= 0) {
    return snapSliderValue(startValue, min, max, step);
  }
  const span = Math.max(0, max - min);
  const raw = startValue + (deltaX / trackWidth) * span;
  return snapSliderValue(raw, min, max, step);
}

/** 键盘操作；不认识的键返回 null，交给浏览器处理 */
export function sliderValueFromKey(
  value: number,
  key: string,
  min: number,
  max: number,
  step: number,
): number | null {
  const rawStep = Number.isFinite(step) && step > 0 ? step : 1;
  switch (key) {
    case 'ArrowRight':
    case 'ArrowUp':
      return sliderValueFromKeyStep(value, rawStep, min, max, rawStep);
    case 'ArrowLeft':
    case 'ArrowDown':
      return sliderValueFromKeyStep(value, -rawStep, min, max, rawStep);
    case 'PageUp':
      return sliderValueFromKeyStep(value, rawStep * 10, min, max, rawStep);
    case 'PageDown':
      return sliderValueFromKeyStep(value, -rawStep * 10, min, max, rawStep);
    case 'Home':
      return snapSliderValue(Math.min(min, max), min, max, rawStep);
    case 'End':
      return snapSliderValue(Math.max(min, max), min, max, rawStep);
    default:
      return null;
  }
}

function sliderValueFromKeyStep(
  value: number,
  delta: number,
  min: number,
  max: number,
  step: number,
): number {
  // 先对齐当前值再加减，避免本身不在步长点上时按下方向键原地不动
  const base = snapSliderValue(value, min, max, step);
  return snapSliderValue(base + delta, min, max, step);
}

export function sliderProgress(value: number, min: number, max: number): number {
  const lo = Math.min(min, max);
  const hi = Math.max(min, max);
  if (hi === lo) return 0;
  const clamped = Number.isFinite(value) ? Math.min(hi, Math.max(lo, value)) : lo;
  return (clamped - lo) / (hi - lo);
}
