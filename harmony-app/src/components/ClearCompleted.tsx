import { useEffect, useState } from 'react';

interface Props {
  /** 这次会清掉几条 */
  count: number;
  /** 确认后真正执行；整批进回收站 */
  onConfirm: () => Promise<void> | void;
}

/**
 * 「已完成」列表右上角的批量清理。
 * 点一下只是把按钮变成「确认清空」（4 秒后自己还原），再点一下才真的清，
 * 避免误触把一整批已完成的记录扫掉。
 */
export function ClearCompleted({ count, onConfirm }: Props) {
  const [armed, setArmed] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!armed) return;
    const timer = window.setTimeout(() => setArmed(false), 4000);
    return () => window.clearTimeout(timer);
  }, [armed]);

  if (count <= 0) return null;

  const run = async () => {
    if (busy) return;
    if (!armed) {
      setArmed(true);
      return;
    }
    setArmed(false);
    setBusy(true);
    try {
      await onConfirm();
    } finally {
      setBusy(false);
    }
  };

  return (
    <button
      type="button"
      className="zone-action"
      data-confirm={armed ? 'yes' : undefined}
      disabled={busy}
      aria-label={armed ? `确认清空 ${count} 条已完成` : `清空 ${count} 条已完成`}
      onClick={() => void run()}
    >
      {busy ? '清空中…' : armed ? '确认清空' : '清空'}
    </button>
  );
}