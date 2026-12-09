// 首启隐私同意记录（纯逻辑）：解析、版本比对、序列化
import {
  CONSENT_KEY,
  consentMatches,
  parseConsent,
  serializeConsent,
} from '../src/lib/consent.ts';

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

/* ---------- 解析 ---------- */

check('空字符串当作未同意', parseConsent(''), null);
check('null 当作未同意', parseConsent(null), null);
check('undefined 当作未同意', parseConsent(undefined), null);
check('损坏的 JSON 当作未同意', parseConsent('{not json'), null);
check('JSON 是数组也当作未同意', parseConsent('[1,2,3]'), null);
check('JSON 是数字也当作未同意', parseConsent('42'), null);
check('缺少 version 字段当作未同意', parseConsent('{"at":"2026-12-09T00:00:00.000Z"}'), null);
check('version 为空串当作未同意', parseConsent('{"version":"","at":""}'), null);
check('version 不是字符串当作未同意', parseConsent('{"version":1}'), null);

check(
  '正常记录能解析',
  parseConsent('{"version":"2026-12-09","at":"2026-12-09T12:00:00.000Z"}'),
  { version: '2026-12-09', at: '2026-12-09T12:00:00.000Z' },
);

check('at 缺失时回落为空串', parseConsent('{"version":"2026-12-09"}'), {
  version: '2026-12-09',
  at: '',
});

check('多余字段不影响解析', parseConsent('{"version":"2026-12-09","at":"x","extra":1}'), {
  version: '2026-12-09',
  at: 'x',
});

/* ---------- 版本比对 ---------- */

const RAW = '{"version":"2026-12-09","at":"2026-12-09T12:00:00.000Z"}';

check('版本一致 → 已同意', consentMatches(RAW, '2026-12-09'), true);
check('政策改版后重新提示', consentMatches(RAW, '2026-12-10'), false);
check('没有记录 → 未同意', consentMatches(null, '2026-12-09'), false);
check('记录损坏 → 未同意', consentMatches('{oops', '2026-12-09'), false);
check('版本号是精确匹配，不做前缀比较', consentMatches('{"version":"2026-1"}', '2026-12-09'), false);
check('版本号首尾空白不忽略', consentMatches('{"version":" 2026-12-09"}', '2026-12-09'), false);

/* ---------- 序列化 ---------- */

check(
  '序列化后再解析能还原',
  parseConsent(serializeConsent('2026-12-09', '2026-12-09T12:00:00.000Z')),
  { version: '2026-12-09', at: '2026-12-09T12:00:00.000Z' },
);

check(
  '序列化结果能被自身版本匹配',
  consentMatches(serializeConsent('2026-12-09', 'x'), '2026-12-09'),
  true,
);

/* ---------- 键名 ---------- */

check('存储键名稳定（改名会让所有人重新弹一次）', CONSENT_KEY, 'jinian.privacy.consent');

if (failed > 0) {
  throw new Error(`${failed} 项未通过`);
}
console.log('全部通过');
