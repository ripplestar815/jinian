// 越界缓冲的边界判定和阻尼
import {
  DRAG_THRESHOLD,
  EDGE_EPSILON,
  OVERSCROLL_MAX,
  OVERSCROLL_SETTLE_MS,
  OVERSCROLL_SHORT_BOTTOM_MAX,
  atBottom,
  atTop,
  damp,
  edgeFor,
  notScrollable,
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
check('短页面底部越界上限小于常规上限', OVERSCROLL_SHORT_BOTTOM_MAX > 0 && OVERSCROLL_SHORT_BOTTOM_MAX < OVERSCROLL_MAX, true);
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
// 顶部继续下拉：越界
check('顶部下拉 → 顶部越界', edgeFor(30, m(0, 600, 2000)), 'top');
// 顶部继续上推：正常滚动方向，不越界
check('顶部上推 → 不接管', edgeFor(-30, m(0, 600, 2000)), null);
// 底部继续上推：越界
check('底部上推 → 底部越界', edgeFor(-30, m(1400, 600, 2000)), 'bottom');
// 底部继续下拉：不越界
check('底部下拉 → 不接管', edgeFor(30, m(1400, 600, 2000)), null);
// 中间位置：两个方向都不接管
check('中间位置下拉 → 不接管', edgeFor(30, m(500, 600, 2000)), null);
check('中间位置上推 → 不接管', edgeFor(-30, m(500, 600, 2000)), null);
// 不可滚动时两个方向都算越界
check('内容不足时下拉 → 顶部越界', edgeFor(30, m(0, 600, 400)), 'top');
check('内容不足时上推 → 底部越界', edgeFor(-30, m(0, 600, 400)), 'bottom');
// 位移为 0 不接管
check('位移为 0 → 不接管', edgeFor(0, m(0, 600, 2000)), null);
check('内容不足且位移为 0 → 不接管', edgeFor(0, m(0, 600, 400)), null);

// ---------- 阻尼 ----------
check('原始位移 0 → 0', damp(0), 0);
check('阻尼保持符号', damp(-40) < 0, true);
near('阻尼渐近但不超过最大值', Math.abs(damp(100000)), OVERSCROLL_MAX, 0.5);
check('阻尼不会越过最大值', Math.abs(damp(500)) <= OVERSCROLL_MAX, true);
check('阻尼单调递增', damp(20) < damp(60) && damp(60) < damp(120), true);
// 阻尼后一定小于原始位移（不然没有「发涩」的手感）
check('小位移也被压缩', damp(20) < 20, true);
check('大位移被明显压缩', damp(400) < 400 * 0.5, true);
// max 非法时不炸
check('max 为 0 时返回 0', damp(50, 0), 0);

console.log(failed === 0 ? '\n全部通过' : `\n${failed} 项失败`);
if (failed > 0) process.exit(1);
