import { POLICY_LEAD, POLICY_META, POLICY_SECTIONS, POLICY_TITLE, STORE_CONTACT } from '../lib/privacy';

/**
 * 隐私政策全文的渲染体。
 * 首启提示（PrivacyGate）和「设置 → 关于 → 隐私政策」共用这一份，
 * 避免两处文案随着版本迭代慢慢走偏——审核驳回的根因之一就是口径不一致。
 *
 * 需要外层套 `.policy-box`（样式靠它做作用域）。
 */
export function PrivacyPolicyText() {
  return (
    <>
      <h3 className="policy-title">{POLICY_TITLE}</h3>
      <p className="policy-meta">{POLICY_META}</p>
      <p className="policy-lead">{POLICY_LEAD}</p>
      {POLICY_SECTIONS.map((section) => (
        <div key={section.heading}>
          <h4 className="policy-heading">{section.heading}</h4>
          {section.paragraphs.map((line) => (
            <p key={line} className="policy-line">
              {line}
            </p>
          ))}
        </div>
      ))}
      <p className="policy-meta">联系邮箱：{STORE_CONTACT}</p>
    </>
  );
}
