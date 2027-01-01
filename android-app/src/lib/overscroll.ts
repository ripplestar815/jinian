/** 越界缓冲的边界判定、阻尼曲线与统一滚动/回弹物理。 */

/** 越界缓冲的最大渐近拖出距离（px）。到顶 / 到底继续滑，柔和趋近这个上限而不硬顶 */
export const OVERSCROLL_MAX = 96;

/** 内容不足一屏（不可滚动）时向上推（底部越界）的最大位移（px）：安卓页头从屏幕顶部开始，避免顶进状态栏 */
export const OVERSCROLL_SHORT_BOTTOM_MAX = 24;

/** 回弹参考时长（ms），实际由物理弹簧自然收敛 */
export const OVERSCROLL_SETTLE_MS = 300;

/** 判定「已在边界」的容差（px）：滚动位置和边界差不到这么多就算贴边 */
export const EDGE_EPSILON = 1;

/** 纵向拖动多远才认定为「拖」而不是「点」（px） */
export const DRAG_THRESHOLD = 5;

/** 边界接管带宽度（px）：离顶 / 离底不超过这个距离时由统一坐标接管纵向拖动，保证滚到边后无缝接橡皮筋 */
export const EDGE_TAKEOVER_RANGE = 120;

/** 阻尼曲线的起始跟手斜率：起步约 0.85 倍跟手（旧曲线 0.42 太黏手），随后逐渐变柔趋近上限 */
export const OVERSCROLL_INITIAL_SLOPE = 0.85;

/** 回弹弹簧刚度（s⁻²）与阻尼系数（s⁻¹）：阻尼比约 0.84，圆润干脆、几乎无反向过冲 */
export const OVERSCROLL_SPRING_STIFFNESS = 260;
export const OVERSCROLL_SPRING_DAMPING = 27;

/** 松手惯性滑行的摩擦减速度（px/s²）与最大初速度（px/s）：贴近移动端原生列表滑动手感 */
export const FLING_FRICTION = 2200;
export const MAX_FLING_SPEED = 2600;

/** 回弹终止阈值：位移与速度都足够小就吸附归位 */
export const OVERSCROLL_SETTLE_POS_EPSILON = 0.4;
export const OVERSCROLL_SETTLE_VEL_EPSILON = 8;

export type Edge = 'top' | 'bottom';

export interface ScrollMetrics {
  /** 当前滚动位置 */
  scrollTop: number;
  /** 可视高度 */
  clientHeight: number;
  /** 内容总高度 */
  scrollHeight: number;
}

export interface SpringState {
  position: number;
  velocity: number;
}

/** 内容的最大合法滚动位置 */
export function maxScrollOf(m: ScrollMetrics): number {
  return Math.max(0, m.scrollHeight - m.clientHeight);
}

/** 内容是否已经到底（留 1px 容差，避免小数高度永远判不到底） */
export function atBottom(m: ScrollMetrics): boolean {
  return m.scrollTop + m.clientHeight >= m.scrollHeight - EDGE_EPSILON;
}

/** 内容是否已经到顶 */
export function atTop(m: ScrollMetrics): boolean {
  return m.scrollTop <= EDGE_EPSILON;
}

/** 内容是否根本不可滚动（比容器矮）：这种状态下往两边拖都算越界 */
export function notScrollable(m: ScrollMetrics): boolean {
  return m.scrollHeight <= m.clientHeight + EDGE_EPSILON;
}

/** 是否处于「边界接管带」内（离顶或离底 120px 内、或内容不足一屏），该区间内纵向拖动由统一物理接管 */
export function inEdgeTakeoverZone(m: ScrollMetrics): boolean {
  if (notScrollable(m)) return true;
  return m.scrollTop <= EDGE_TAKEOVER_RANGE || maxScrollOf(m) - m.scrollTop <= EDGE_TAKEOVER_RANGE;
}

/**
 * 拖动方向是否与越界方向一致（保留给单测与外部直接判定使用）。
 */
export function edgeFor(deltaY: number, m: ScrollMetrics): Edge | null {
  if (deltaY === 0) return null;
  if (notScrollable(m)) return deltaY > 0 ? 'top' : 'bottom';
  if (deltaY > 0 && atTop(m)) return 'top';
  if (deltaY < 0 && atBottom(m)) return 'bottom';
  return null;
}

/**
 * 橡皮筋阻尼曲线：f(d) = max·d / (d + max/k0)。
 * - 初始斜率 f'(0) = k0（0.85），起拉几乎咬住指尖，不黏手；
 * - 单调递增、奇对称、永远小于并渐近趋近 max，无硬截断台阶。
 */
export function damp(raw: number, max: number = OVERSCROLL_MAX): number {
  if (max <= 0) return 0;
  const distance = Math.abs(raw);
  if (distance <= 0) return 0;
  const scale = max / OVERSCROLL_INITIAL_SLOPE;
  const eased = (max * distance) / (distance + scale);
  return raw < 0 ? -eased : eased;
}

/** damp 在指定未阻尼距离处的导数（用于跨界瞬间换算速度，保证连续） */
export function dampSlope(raw: number, max: number = OVERSCROLL_MAX): number {
  if (max <= 0) return 0;
  const scale = max / OVERSCROLL_INITIAL_SLOPE;
  const d = Math.abs(raw) + scale;
  return (max * scale) / (d * d);
}

/** damp 的反函数：用于手势中途接管已有视觉偏移时无跳变还原内部未阻尼距离 */
export function rawDistance(offset: number, max: number = OVERSCROLL_MAX): number {
  if (max <= 0) return 0;
  const scale = max / OVERSCROLL_INITIAL_SLOPE;
  const mag = Math.min(Math.abs(offset), max * 0.999999);
  if (mag <= 0) return 0;
  const raw = (mag * scale) / (max - mag);
  return offset < 0 ? -raw : raw;
}

/** 单步半隐式欧拉弹簧积分（dt 为秒，建议调用方限制在 ≤ 32ms） */
export function springStep(
  position: number,
  velocity: number,
  dtSeconds: number,
  stiffness: number = OVERSCROLL_SPRING_STIFFNESS,
  damping: number = OVERSCROLL_SPRING_DAMPING,
): SpringState {
  const dt = Math.max(0, Math.min(dtSeconds, 0.05));
  if (dt === 0) return { position, velocity };
  const acceleration = -stiffness * position - damping * velocity;
  const nextVelocity = velocity + acceleration * dt;
  const nextPosition = position + nextVelocity * dt;
  return { position: nextPosition, velocity: nextVelocity };
}

/** 弹簧位置是否已收敛到可以归位的程度 */
export function springSettled(position: number, velocity: number): boolean {
  return Math.abs(position) < OVERSCROLL_SETTLE_POS_EPSILON && Math.abs(velocity) < OVERSCROLL_SETTLE_VEL_EPSILON;
}

/** 根据最近一段手指轨迹样本估算松手速度（px/s，屏幕坐标向下为正） */
export function estimateFingerVelocity(
  samples: ReadonlyArray<{ t: number; y: number }>,
  now: number,
  windowMs = 90,
): number {
  if (samples.length < 2) return 0;
  if (now - samples[samples.length - 1].t > windowMs) return 0;
  let first = samples[0];
  for (const s of samples) {
    if (s.t >= now - windowMs) {
      first = s;
      break;
    }
  }
  const last = samples[samples.length - 1];
  const span = last.t - first.t;
  if (span < 12) return 0;
  const v = ((last.y - first.y) / span) * 1000;
  return Math.max(-MAX_FLING_SPEED, Math.min(MAX_FLING_SPEED, v));
}

/** 限制滚动位置在合法范围内 */
export function clampScrollTop(scrollTop: number, m: ScrollMetrics): number {
  return Math.max(0, Math.min(maxScrollOf(m), scrollTop));
}

// ============================================================
// 统一纵向物理状态机：正常区间 1:1 滚动 + 越界视觉橡皮筋 + 松手惯性/回弹
// ============================================================

export type PhysicsMode = 'scroll' | 'band' | 'pushback';

export interface ScrollPhysicsState {
  /** scroll = 正常滚动滑行；band = 视觉橡皮筋弹簧回弹；pushback = 向内快推松手把拉出量顺滑推回并交接进正常滚动 */
  mode: PhysicsMode;
  /** 当前越界 / 回弹所属边 */
  edge: Edge;
  /** 虚拟滚动坐标（scrollTop 口径，scroll/pushback 模式下推进，允许短暂 <0 或 >maxScroll） */
  virtualPos: number;
  /** 虚拟滚动坐标速度（d(virtualPos)/dt，px/s） */
  virtualVel: number;
  /** 橡皮筋在屏幕上的视觉位移 translateY（px，正为内容下移；band 模式使用） */
  visualOffset: number;
  /** 视觉位移速度（d(visualOffset)/dt，px/s） */
  visualVel: number;
  /** 是否已完全静止（调用方可据此停掉 rAF） */
  settled: boolean;
}

export interface RenderedFrame {
  scrollTop: number;
  /** 应写到内容元素上的 translateY（px，0 表示不应保留 translate） */
  translate: number;
}

/** 拖动过程中把连续虚拟滚动位置映射成真实的 scrollTop 与视觉拉出位移（纯函数，边界处严格连续） */
export function renderVirtualPos(
  virtualPos: number,
  maxScroll: number,
  max: number = OVERSCROLL_MAX,
  bottomMax: number = max,
): RenderedFrame {
  if (virtualPos < 0) {
    return { scrollTop: 0, translate: damp(-virtualPos, max) };
  }
  if (virtualPos > maxScroll) {
    return { scrollTop: maxScroll, translate: -damp(virtualPos - maxScroll, bottomMax) };
  }
  return { scrollTop: virtualPos, translate: 0 };
}

/** 视觉位移 ↔ 虚拟滚动坐标的互相换算（二次按住回弹中续接用，按当前视觉位置无缝接手） */
export function visualOffsetToVirtualPos(
  visualOffset: number,
  maxScroll: number,
  max: number = OVERSCROLL_MAX,
  bottomMax: number = max,
): number {
  if (visualOffset > 0) return -rawDistance(visualOffset, max);
  if (visualOffset < 0) return maxScroll + rawDistance(-visualOffset, bottomMax);
  return 0;
}

/** 向内推回手势判定阈值（px/s）：低于它视为停手松放，高于它视为主动把列表推回去 */
export const INWARD_FLING_THRESHOLD = 180;

/** 松手后初始化物理状态 */
export function releasePhysics(
  virtualPos: number,
  fingerVy: number,
  maxScroll: number,
  max: number = OVERSCROLL_MAX,
  bottomMax: number = max,
): ScrollPhysicsState {
  const vf = Math.max(-MAX_FLING_SPEED, Math.min(MAX_FLING_SPEED, -fingerVy));
  if (virtualPos < 0 || virtualPos > maxScroll) {
    const edge: Edge = virtualPos < 0 ? 'top' : 'bottom';
    const excess = virtualPos < 0 ? -virtualPos : virtualPos - maxScroll;
    const limit = virtualPos < 0 ? max : bottomMax;
    const u = virtualPos < 0 ? damp(excess, max) : -damp(excess, bottomMax);
    const inwardSpeed = virtualPos < 0 ? Math.max(0, -fingerVy) : Math.max(0, fingerVy);

    // 主动向内快推：用统一摩擦减速度把拉出量沿连续虚拟坐标推回 0，余速自然流入正常列表滑行
    if (inwardSpeed > INWARD_FLING_THRESHOLD) {
      return {
        mode: 'pushback',
        edge,
        virtualPos,
        virtualVel: vf,
        visualOffset: 0,
        visualVel: 0,
        settled: false,
      };
    }

    // 普通松手：直接在视觉位移上做阻尼弹簧积分，圆润干净收敛到边界
    const outwardFinger = edge === 'top' ? Math.max(0, fingerVy) : Math.max(0, -fingerVy);
    return {
      mode: 'band',
      edge,
      virtualPos: edge === 'top' ? 0 : maxScroll,
      virtualVel: 0,
      visualOffset: u,
      visualVel: outwardFinger * dampSlope(excess, limit) * 0.4,
      settled: false,
    };
  }
  return {
    mode: 'scroll',
    edge: vf >= 0 ? 'bottom' : 'top',
    virtualPos,
    virtualVel: vf,
    visualOffset: 0,
    visualVel: 0,
    settled: vf === 0,
  };
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function settleAtEdge(edge: Edge, maxScroll: number): ScrollPhysicsState {
  return {
    mode: 'scroll',
    edge,
    virtualPos: edge === 'top' ? 0 : maxScroll,
    virtualVel: 0,
    visualOffset: 0,
    visualVel: 0,
    settled: true,
  };
}

/** 推进一帧松手后的物理状态（正常段摩擦滑行、向内推回沿统一坐标交接、越界段视觉弹簧回弹） */
export function stepPhysics(
  state: ScrollPhysicsState,
  m: ScrollMetrics,
  dtSeconds: number,
  max: number = OVERSCROLL_MAX,
  bottomMax: number = max,
): ScrollPhysicsState {
  const dt = clamp(dtSeconds, 0, 0.05);
  if (dt === 0 || state.settled) return state;
  const maxScroll = maxScrollOf(m);

  if (state.mode === 'scroll') {
    const v = state.virtualVel;
    const dec = FLING_FRICTION * dt;
    const nv = Math.abs(v) <= dec ? 0 : v - Math.sign(v) * dec;
    const np = state.virtualPos + ((v + nv) / 2) * dt;

    if (np < 0 || np > maxScroll) {
      // 滑行冲过边界：把冲出量平滑转成橡皮筋视觉位移，并把剩余速度交给弹簧
      const atTopEdge = np < 0;
      const excess = atTopEdge ? -np : np - maxScroll;
      const limit = atTopEdge ? max : bottomMax;
      const u = atTopEdge ? damp(excess, max) : -damp(excess, bottomMax);
      const vu = -nv * dampSlope(excess, limit);
      return {
        mode: 'band',
        edge: atTopEdge ? 'top' : 'bottom',
        virtualPos: atTopEdge ? 0 : maxScroll,
        virtualVel: 0,
        visualOffset: u,
        visualVel: vu,
        settled: false,
      };
    }

    const done = nv === 0;
    return {
      mode: 'scroll',
      edge: state.edge,
      virtualPos: done ? clamp(np, 0, maxScroll) : np,
      virtualVel: nv,
      visualOffset: 0,
      visualVel: 0,
      settled: done,
    };
  }

  if (state.mode === 'pushback') {
    const v = state.virtualVel;
    const dec = FLING_FRICTION * dt;
    const nv = Math.abs(v) <= dec ? 0 : v - Math.sign(v) * dec;
    const np = state.virtualPos + ((v + nv) / 2) * dt;

    // 虚拟位置回到正常区间：无缝交接给正常列表摩擦滑行（scrollTop 与 translate 在边界严格连续）
    if (np >= 0 && np <= maxScroll) {
      return {
        mode: 'scroll',
        edge: state.edge,
        virtualPos: np,
        virtualVel: nv,
        visualOffset: 0,
        visualVel: 0,
        settled: nv === 0,
      };
    }

    // 推力耗尽但还没推回边界：以当前视觉位置零初速切入纯弹簧完成最后一段归位
    if (nv === 0) {
      const u = renderVirtualPos(np, maxScroll, max, bottomMax).translate;
      return {
        mode: 'band',
        edge: state.edge,
        virtualPos: state.edge === 'top' ? 0 : maxScroll,
        virtualVel: 0,
        visualOffset: u,
        visualVel: 0,
        settled: Math.abs(u) < 0.05,
      };
    }

    return {
      ...state,
      virtualPos: np,
      virtualVel: nv,
    };
  }

  // mode === 'band'：直接在视觉位移上做阻尼弹簧积分
  const next = springStep(state.visualOffset, state.visualVel, dt);
  const crossedZero =
    (state.edge === 'top' && next.position <= 0) || (state.edge === 'bottom' && next.position >= 0);
  if (crossedZero || springSettled(next.position, next.velocity)) {
    return settleAtEdge(state.edge, maxScroll);
  }

  return {
    ...state,
    virtualPos: state.edge === 'top' ? 0 : maxScroll,
    virtualVel: 0,
    visualOffset: next.position,
    visualVel: next.velocity,
    settled: false,
  };
}

/** 把物理状态渲染为要写到 DOM 的 scrollTop 和 translateY（纯函数，任何时候都不会跳变） */
export function renderPhysics(
  state: ScrollPhysicsState,
  m: ScrollMetrics,
  max: number = OVERSCROLL_MAX,
  bottomMax: number = max,
): RenderedFrame {
  const maxScroll = maxScrollOf(m);
  if (state.mode === 'band') {
    return {
      scrollTop: state.edge === 'top' ? 0 : maxScroll,
      translate: state.visualOffset,
    };
  }
  return renderVirtualPos(state.virtualPos, maxScroll, max, bottomMax);
}
