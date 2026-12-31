import { useEffect, useRef, useState } from 'react';
import { POLICY_LEAD, POLICY_META, POLICY_TITLE } from '../lib/privacy';
import { PrivacyPolicyText } from './PrivacyPolicyText';

interface PrivacyGateProps {
  /** 用户点了「同意并继续」；返回 false 表示同意状态没写进本机 */
  onAgree: () => boolean;
  /** 用户点了「不同意并退出」；返回 false 表示当前环境没法主动退出 */
  onExit: () => boolean;
}

/** 首启摘要里露出的三条要点，与 POLICY_SECTIONS 一致，只是更短 */
const SUMMARY_POINTS = [
  '无需注册、无需登录，不收集手机号、邮箱、姓名等任何身份信息。',
  '不连接服务器、不含第三方 SDK；日程、纪念日、照片和记录只保存在这台手机上。',
  '声明的权限只用于本地运行、提醒、保存到相册和添加桌面卡片（详见政策第三节）；同意本政策后会申请一次通知授权，可随时关闭。',
];

/**
 * 首次启动的隐私政策提示。
 *
 * 合规要点（华为《审核指南》7.5）：
 * - 必须「显著」提示，所以是整屏而不是一个小链接；
 * - 政策全文要能离线读完，所以复用 PrivacyPolicyText 的本地文本；
 * - 必须由用户主动选择，不能预先勾选、不能点一下屏幕就过；
 * - 「不同意」要能真的退出，且不写同意记录，下次启动继续提示。
 *
 * 这个组件不读取任何用户数据（不进 App、不碰 IndexedDB），
 * 背景交给原来的纸张底色。
 */
export function PrivacyGate({ onAgree, onExit }: PrivacyGateProps) {
  const [showFull, setShowFull] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [exitHint, setExitHint] = useState(false);
  const fullRef = useRef<HTMLDivElement | null>(null);

  /**
   * 系统返回 / 侧滑：全文页先退回摘要页，摘要页才真的退出。
   * 这里临时接管 __qdBack，App 挂载后会由 App 自己接管。
   */
  useEffect(() => {
    const handler = (): string => {
      if (showFull) {
        setShowFull(false);
        return 'handled';
      }
      return 'exit';
    };
    window.__qdBack = handler;
    return () => {
      delete window.__qdBack;
    };
  }, [showFull]);

  // 切到全文时滚回顶部，避免刚从摘要页滚下来的位置残留
  useEffect(() => {
    if (showFull) fullRef.current?.scrollTo?.({ top: 0 });
  }, [showFull]);

  function handleAgree() {
    setError(null);
    if (!onAgree()) {
      setError('无法保存同意状态，请检查本机存储空间后重试。');
    }
  }

  function handleExit() {
    if (!onExit()) {
      setExitHint(true);
    }
  }

  if (showFull) {
    return (
      <main className="privacy-gate privacy-gate--full">
        <div className="privacy-gate-head">
          <button
            type="button"
            className="btn-ghost"
            onClick={() => setShowFull(false)}
          >
            返回
          </button>
          <span className="privacy-gate-step">隐私政策全文</span>
        </div>
        <div className="privacy-gate-scroll" ref={fullRef}>
          <div className="policy-box privacy-gate-policy">
            <PrivacyPolicyText />
          </div>
          <p className="privacy-gate-foot">读完可直接返回上一步，再选择是否继续使用。</p>
        </div>
      </main>
    );
  }

  return (
    <main className="privacy-gate">
      <div className="privacy-gate-body">
        <h1 className="privacy-gate-title">{POLICY_TITLE}</h1>
        <p className="privacy-gate-meta">{POLICY_META}</p>
        <p className="privacy-gate-lead">{POLICY_LEAD}</p>

        <ul className="privacy-gate-points">
          {SUMMARY_POINTS.map((point) => (
            <li key={point}>{point}</li>
          ))}
        </ul>

        <button
          type="button"
          className="btn-ghost privacy-gate-read"
          onClick={() => setShowFull(true)}
        >
          查看完整隐私政策
        </button>

        <p className="privacy-gate-hint">
          点击「同意并继续」表示你已阅读并同意上述隐私政策。
        </p>

        {error ? (
          <p className="privacy-gate-error" role="alert">
            {error}
          </p>
        ) : null}
        {exitHint ? (
          <p className="privacy-gate-error" role="status">
            已停止使用记念。请你手动关闭本页面（或按系统返回键退出）。
          </p>
        ) : null}
      </div>

      <div className="privacy-gate-actions">
        <button type="button" className="btn-primary" onClick={handleAgree}>
          同意并继续
        </button>
        <button type="button" className="btn-plain privacy-gate-exit" onClick={handleExit}>
          不同意并退出
        </button>
      </div>
    </main>
  );
}
