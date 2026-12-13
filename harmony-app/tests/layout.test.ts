import { EXPANDED_MIN_WIDTH, MEDIUM_MIN_WIDTH, layoutModeOf } from '../src/lib/layout.ts';

let failed = 0;

function check(name: string, actual: unknown, expected: unknown) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (!ok) {
    failed++;
    console.log(`✗ ${name}\n   期望 ${JSON.stringify(expected)}\n   实际 ${JSON.stringify(actual)}`);
  } else {
    console.log(`✓ ${name}`);
  }
}

check('手机宽度是 compact', layoutModeOf(360), 'compact');
check('临界 599 仍是 compact', layoutModeOf(MEDIUM_MIN_WIDTH - 1), 'compact');
check('600 进 medium', layoutModeOf(MEDIUM_MIN_WIDTH), 'medium');
check('平板竖屏 736 是 medium', layoutModeOf(736), 'medium');
check('临界 839 仍是 medium', layoutModeOf(EXPANDED_MIN_WIDTH - 1), 'medium');
check('840 进 expanded', layoutModeOf(EXPANDED_MIN_WIDTH), 'expanded');
check('主流平板横屏 1024 是 expanded', layoutModeOf(1024), 'expanded');
check('MatePad 横屏 1120 是 expanded', layoutModeOf(1120), 'expanded');
check('大屏 1600 是 expanded', layoutModeOf(1600), 'expanded');
check('非法宽度回落 compact', layoutModeOf(Number.NaN), 'compact');

console.log(failed === 0 ? '\n全部通过' : `\n${failed} 项失败`);
if (failed > 0) throw new Error(`${failed} 项未通过`);
