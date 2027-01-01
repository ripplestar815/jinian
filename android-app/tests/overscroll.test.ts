// 越界缓冲的边界判定、阻尼曲线与回弹弹簧物理
import {
  DRAG_THRESHOLD,
  EDGE_EPSILON,
  EDGE_TAKEOVER_RANGE,
  OVERSCROLL_MAX,
  OVERSCROLL_SHORT_BOTTOM_MAX,
  OVERSCROLL_SETTLE_MS,
  atBottom,
  atTop,
  clampScrollTop,
  damp,
  dampSlope,
  estimateFingerVelocity,
  edgeFor,
  inEdgeTakeoverZone,
  maxScrollOf,
  notScrollable,
  rawDistance,
  releasePhysics,
  renderPhysics,
  renderVirtualPos,
  springSettled,
  springStep,
  stepPhysics,
  visualOffsetToVirtualPos,
} from '../src/lib/overscroll.ts';

let failed = 0;

function check(name: string, actual: unknown, expected: unknown) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (!ok) {
    failed += 1;
    console.log(`✗ ${name}`);
    console.log(`  实际: ${JSON.stringify(actual)}`);
    console.log(`  期望: ${JSON.stringify(expected)}`);
  } else {
    console.log(`✓ ${name}`);
  }
}

function near(name: string, actual: number, expected: number, tolerance = 1e-6) {
  const ok = Math.abs(actual - expected) <= tolerance;
  if (!ok) {
    failed += 1;
    console.log(`✗ ${name}`);
    console.log(`  实际: ${actual}`);
    console.log(`  期望: ${expected} ±${tolerance}`);
  } else {
    console.log(`✓ ${name}`);
  }
}

const m = (scrollTop: number, clientHeight: number, scrollHeight: number) => ({
  scrollTop,
  clientHeight,
  scrollHeight,
});

// ---------- 常量 ----------
check('最大越界距离是正数', OVERSCROLL_MAX > 0, true);
check('回弹时长是正数', OVERSCROLL_SETTLE_MS > 0, true);
check('拖动阈值小于最大越界距离', DRAG_THRESHOLD < OVERSCROLL_MAX, true);
check('边界容差是正数', EDGE_EPSILON > 0, true);

// ---------- 边界判定 ----------
check('scrollTop 为 0 算到顶', atTop(m(0, 600, 2000)), true);
check('scrollTop 为 1 以内算到顶（容差）', atTop(m(0.5, 600, 2000)), true);
check('scrollTop 明显大于 0 不算到顶', atTop(m(120, 600, 2000)), false);

check('滚到底算到底', atBottom(m(1400, 600, 2000)), true);
check('差 1px 以内算到底（容差）', atBottom(m(1399.5, 600, 2000)), true);
check('没滚到底不算到底', atBottom(m(1000, 600, 2000)), false);

check('内容比容器矮算不可滚动', notScrollable(m(0, 600, 400)), true);
check('内容与容器等高算不可滚动', notScrollable(m(0, 600, 600)), true);
check('内容比容器高不算不可滚动', notScrollable(m(0, 600, 2000)), false);

// ---------- 方向与边界匹配 ----------
check('顶部下拉 → 顶部越界', edgeFor(30, m(0, 600, 2000)), 'top');
check('顶部上推 → 不接管', edgeFor(-30, m(0, 600, 2000)), null);
check('底部上推 → 底部越界', edgeFor(-30, m(1400, 600, 2000)), 'bottom');
check('底部下拉 → 不接管', edgeFor(30, m(1400, 600, 2000)), null);
check('中间位置下拉 → 不接管', edgeFor(30, m(500, 600, 2000)), null);
check('中间位置上推 → 不接管', edgeFor(-30, m(500, 600, 2000)), null);
check('内容不足时下拉 → 顶部越界', edgeFor(30, m(0, 600, 400)), 'top');
check('内容不足时上推 → 底部越界', edgeFor(-30, m(0, 600, 400)), 'bottom');
check('位移为 0 → 不接管', edgeFor(0, m(0, 600, 2000)), null);
check('内容不足且位移为 0 → 不接管', edgeFor(0, m(0, 600, 400)), null);

// ---------- 阻尼曲线 ----------
check('原始位移 0 → 0', damp(0), 0);
check('阻尼保持符号', damp(-40) < 0, true);
near('阻尼渐近但不超过最大值', Math.abs(damp(100000)), OVERSCROLL_MAX, 0.5);
check('阻尼不会越过最大值', Math.abs(damp(500)) <= OVERSCROLL_MAX, true);
check('阻尼单调递增', damp(20) < damp(60) && damp(60) < damp(120), true);
check('位移仍经过阻尼缓冲', damp(20) < 20 && damp(400) < 400 * 0.5, true);
check('max 为 0 时返回 0', damp(50, 0), 0);
check('起拉阶段跟手不黏手（10px 手指位移至少拉出 7.5px）', damp(10) >= 7.5, true);
check('中段仍保留明显拉出（30px 至少拉出 19px）', damp(30) >= 19, true);
check('阻尼奇对称', Math.abs(damp(-45) + damp(45)) < 1e-9, true);

// ---------- 反函数衔接（二次触摸无跳变的基础） ----------
for (const off of [-80, -35, -5, 5, 35, 80]) {
  near(`damp 与 rawDistance 互逆（offset=${off}）`, damp(rawDistance(off)), off, 1e-9);
}
check('超出上限附近的反解仍有限', Number.isFinite(rawDistance(OVERSCROLL_MAX)), true);

// ---------- 物理弹簧收敛与回弹质感 ----------
{
  // 60Hz 下模拟拉出 70px 后松手回弹
  let pos = 70;
  let vel = 0;
  let elapsedMs = 0;
  let peakOpposite = 0;
  let maxAbsDuring = 0;
  while (elapsedMs < 700) {
    const next = springStep(pos, vel, 1 / 60);
    pos = next.position;
    vel = next.velocity;
    elapsedMs += 1000 / 60;
    maxAbsDuring = Math.max(maxAbsDuring, Math.abs(pos));
    if (pos < 0) peakOpposite = Math.min(peakOpposite, pos);
    if (springSettled(pos, vel)) break;
  }
  check('弹簧在 500ms 内自然收敛归位', elapsedMs < 500 && springSettled(pos, vel), true);
  check('弹簧收敛后可吸附为精确 0', springSettled(0.1, 2), true);
  check('弹簧不发散（回弹过程幅度不超过初始拉出量）', maxAbsDuring <= 70.001, true);
  near('弹簧最大反向微过冲不超过拉出量的 4%（微 Q 弹而不乱晃）', peakOpposite / 70 > -0.04 ? 0 : -1, 0, 0.1);

  // 前 50ms 就应明显启动回弹，但单帧步伐温和（旧曲线前 80ms 几乎不动）
  let p2 = 70;
  let v2 = 0;
  for (let i = 0; i < 3; i++) {
    const n = springStep(p2, v2, 1 / 60);
    p2 = n.position;
    v2 = n.velocity;
  }
  check('松手后前 50ms 立即柔和启动回弹', p2 < 60 && p2 > 40, true);
}

// ---------- 松手速度估算 ----------
check('手指停住超过窗口再松手速度为 0', estimateFingerVelocity([
  { t: 0, y: 100 },
  { t: 40, y: 160 },
], 200), 0);
check('静止轨迹速度为 0', estimateFingerVelocity([
  { t: 100, y: 200 },
  { t: 130, y: 200 },
  { t: 160, y: 200 },
], 165), 0);
check('持续下拉速度方向向下（正值）', estimateFingerVelocity([
  { t: 100, y: 100 },
  { t: 150, y: 150 },
], 155) > 800, true);

// ---------- 滚动位置限幅 ----------
check('clampScrollTop 下限 0', clampScrollTop(-20, m(0, 600, 2000)), 0);
check('clampScrollTop 上限 scrollHeight-clientHeight', clampScrollTop(9999, m(0, 600, 2000)), 1400);
check('clampScrollTop 正常位置不变', clampScrollTop(300, m(0, 600, 2000)), 300);

// ---------- 边界接管带 ----------
check('最大滚动位置计算', maxScrollOf(m(0, 600, 2000)), 1400);
check('贴顶在接管带内', inEdgeTakeoverZone(m(0, 600, 2000)), true);
check('离顶 30px 在接管带内（修死顶）', inEdgeTakeoverZone(m(30, 600, 2000)), true);
check('接管带临界值 120px 内仍在带内', inEdgeTakeoverZone(m(EDGE_TAKEOVER_RANGE, 600, 2000)), true);
check('列表中段不在接管带（交还原生）', inEdgeTakeoverZone(m(500, 600, 2000)), false);
check('贴底在接管带内', inEdgeTakeoverZone(m(1400, 600, 2000)), true);
check('离底 80px 在接管带内', inEdgeTakeoverZone(m(1320, 600, 2000)), true);
check('内容不足一屏任何位置都在接管带内', inEdgeTakeoverZone(m(0, 600, 400)), true);

// ---------- 阻尼斜率与互逆 ----------
near('阻尼起始斜率等于初始跟手斜率', dampSlope(0), 0.85, 1e-9);
check('阻尼斜率随拉出距离递减', dampSlope(0) > dampSlope(40) && dampSlope(40) > dampSlope(120), true);
check('阻尼斜率恒为正', dampSlope(50) > 0 && dampSlope(-50) > 0, true);
{
  // 视觉位置 = -scrollTop + translate：跨 0 边界必须严格连续
  const maxScroll = maxScrollOf(m(0, 600, 2000));
  const f1 = renderVirtualPos(-0.001, maxScroll);
  const f2 = renderVirtualPos(0.001, maxScroll);
  near('virtualPos 跨过 0 瞬间视觉位置连续', (-f1.scrollTop + f1.translate) - (-f2.scrollTop + f2.translate), 0, 0.01);
  const b1 = renderVirtualPos(maxScroll - 0.001, maxScroll);
  const b2 = renderVirtualPos(maxScroll + 0.001, maxScroll);
  near('virtualPos 跨过 maxScroll 瞬间视觉位置连续', (-b1.scrollTop + b1.translate) - (-b2.scrollTop + b2.translate), 0, 0.01);

  for (const u of [-60, -25, 25, 60]) {
    const v = visualOffsetToVirtualPos(u, maxScroll);
    near(`视觉位移 ${u}px 反解后再渲染保持一致`, renderVirtualPos(v, maxScroll).translate, u, 1e-6);
  }
}

// ---------- 统一松手物理状态机 ----------
{
  const maxScroll = maxScrollOf(m(0, 600, 2000));

  // 1. 贴顶拉出后静止松手：直接在当前视觉位置起弹，回弹期间不拨动 scrollTop，500ms 内归位
  {
    let st = releasePhysics(-115, 0, maxScroll);
    const mObj = m(0, 600, 2000);
    const startFrame = renderPhysics(st, mObj);
    near('松手瞬间视觉位移与拉出量一致', startFrame.translate, damp(115), 1e-6);
    let elapsed = 0;
    let minScrollDuringBand = 0;
    let maxNegativeU = 0;
    let maxJump = 0;
    let prevVisual = -startFrame.scrollTop + startFrame.translate;
    while (elapsed < 700 && !st.settled) {
      st = stepPhysics(st, mObj, 1 / 60);
      const f = renderPhysics(st, mObj);
      if (st.mode === 'band') minScrollDuringBand = Math.min(minScrollDuringBand, f.scrollTop);
      if (st.edge === 'top' && st.mode === 'band') maxNegativeU = Math.min(maxNegativeU, f.translate);
      const vis = -f.scrollTop + f.translate;
      maxJump = Math.max(maxJump, Math.abs(vis - prevVisual));
      prevVisual = vis;
      elapsed += 1000 / 60;
    }
    check('拉出松手在 500ms 内收敛', elapsed < 500 && st.settled, true);
    check('回弹过程中 scrollTop 保持贴边 0', minScrollDuringBand, 0);
    check('零初速拉出回弹几乎无反向过冲（<0.5px）', maxNegativeU > -0.5, true);
    check('回弹过程单帧视觉位移连续无瞬跳（<12px/帧）', maxJump < 12, true);
    const endFrame = renderPhysics(st, mObj);
    check('收敛后精确吸附到 0 位移 0 滚动', endFrame.translate === 0 && endFrame.scrollTop === 0, true);
  }

  // 2. 顶部拉出后手指快速向内（向上）推并松手：先收回橡皮筋，再把剩余惯性交给正常列表滚动
  {
    let st = releasePhysics(-90, -1500, maxScroll);
    const mObj = m(0, 600, 2000);
    let prev = -renderPhysics(st, mObj).scrollTop + renderPhysics(st, mObj).translate;
    let maxJump = 0;
    let elapsed = 0;
    while (elapsed < 1500 && !st.settled) {
      st = stepPhysics(st, mObj, 1 / 60);
      const f = renderPhysics(st, mObj);
      const vis = -f.scrollTop + f.translate;
      maxJump = Math.max(maxJump, Math.abs(vis - prev));
      prev = vis;
      elapsed += 1000 / 60;
    }
    const end = renderPhysics(st, mObj);
    check('顶部拉出后向内快推松手能收敛', st.settled, true);
    check('剩余惯性交接进正常列表滚动（scrollTop 滑入正区间）', end.scrollTop > 50 && end.scrollTop < maxScroll, true);
    check('向内快推跨零交接过程无瞬跳', maxJump < 45, true);
    check('最终视觉 translate 归零', end.translate, 0);
  }

  // 3. 列表正常位置向外甩（fling）然后撞到顶部：正常滑行段无 translate，冲顶拉出橡皮筋后回弹归 0
  {
    let st = releasePhysics(150, 1900, maxScroll);
    const mObj = m(150, 600, 2000);
    let sawBand = false;
    let peakU = 0;
    let elapsed = 0;
    let minScrollDuringBand = 0;
    while (elapsed < 2000 && !st.settled) {
      st = stepPhysics(st, mObj, 1 / 60);
      const f = renderPhysics(st, mObj);
      if (st.mode === 'band') {
        sawBand = true;
        peakU = Math.max(peakU, f.translate);
        minScrollDuringBand = Math.min(minScrollDuringBand, f.scrollTop);
      }
      elapsed += 1000 / 60;
    }
    check('冲顶惯性触发橡皮筋拉伸', sawBand && peakU > 8, true);
    check('冲顶橡皮筋全程 scrollTop 锁在 0', minScrollDuringBand, 0);
    check('冲顶回弹最终停稳在顶部', st.settled && st.virtualPos === 0, true);
  }

  // 4. 列表中段纯惯性滑行（不碰边）：scrollTop 平滑增加且不产生 translate，1 秒内停稳
  {
    let st = releasePhysics(300, -1300, maxScroll);
    const mObj = m(300, 600, 2000);
    let elapsed = 0;
    let anyTranslate = false;
    while (elapsed < 1000 && !st.settled) {
      st = stepPhysics(st, mObj, 1 / 60);
      const f = renderPhysics(st, mObj);
      if (Math.abs(f.translate) > 0.001) anyTranslate = true;
      mObj.scrollTop = f.scrollTop;
      elapsed += 1000 / 60;
    }
    check('中段 fling 全程无越界 translate', anyTranslate, false);
    check('中段 fling 平滑滑行一段距离后停稳', st.settled && mObj.scrollTop > 550 && mObj.scrollTop < 1100, true);
  }
}

// ---- 安卓短页底部越界上限：不可滚动容器向上推时收窄到 24px，其余仍用 96px ----
{
  const frameBottom = renderVirtualPos(500, 0, OVERSCROLL_MAX, OVERSCROLL_SHORT_BOTTOM_MAX);
  const frameTop = renderVirtualPos(-500, 0, OVERSCROLL_MAX, OVERSCROLL_SHORT_BOTTOM_MAX);
  check(
    '短页底部越界上限 24px',
    Math.abs(frameBottom.translate) > 20 && Math.abs(frameBottom.translate) < OVERSCROLL_SHORT_BOTTOM_MAX,
    true,
  );
  check('短页顶部越界仍用常规上限', Math.abs(frameTop.translate) > 60, true);
  const mShort = { scrollTop: 0, clientHeight: 800, scrollHeight: 500 };
  let cur = releasePhysics(500, 0, 0, OVERSCROLL_MAX, OVERSCROLL_SHORT_BOTTOM_MAX);
  let peak = 0;
  for (let i = 0; i < 120 && !cur.settled; i += 1) {
    const f = renderPhysics(cur, mShort, OVERSCROLL_MAX, OVERSCROLL_SHORT_BOTTOM_MAX);
    peak = Math.min(peak, f.translate);
    cur = stepPhysics(cur, mShort, 1 / 60, OVERSCROLL_MAX, OVERSCROLL_SHORT_BOTTOM_MAX);
  }
  check('短页松手回弹不越过 24px 上限', peak >= -OVERSCROLL_SHORT_BOTTOM_MAX - 1, true);
  check('短页松手回弹最终归位', cur.settled && cur.visualOffset === 0, true);
  check('常规容器仍按 96px 阻尼', Math.abs(releasePhysics(500, 0, 0).visualOffset) > 60, true);
}

console.log(failed === 0 ? '\n全部通过' : `\n${failed} 项失败`);
if (failed > 0) process.exit(1);
