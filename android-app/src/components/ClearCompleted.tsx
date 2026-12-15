import { useEffect, useState } from 'react';

interface Props {
  items: readonly { id: string }[];
  onConfirm: (ids: readonly string[]) => Promise<void>;
}

/**
 * 「已完成」列表右上角的批量清理。
 * 点一下只是把按钮变成「确认清空」（4 秒后自己还原），再点一下才真的清，
 * 避免误触把一整批已完成的记录扫掉。
 */
export function ClearCompleted({ items, onConfirm }: Props) {
  const [selection, setSelection] = useState<string[] | null>(null);
  const count = items.length;
  // 即使条数相同，列表里的记录变了也要重新确认。
  const armed = selection !== null && selection.length === count &&
    selection.every((id, index) => id === items[index].id);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!selection) return;
    if (!armed) {
      setSelection(null);
      return;
    }
    const timer = window.setTimeout(() => setSelection(null), 4000);
    return () => window.clearTimeout(timer);
  }, [armed, selection]);

  if (count <= 0) return null;

  const run = async () => {
    if (busy) return;
    if (!armed) {
      setSelection(items.map((item) => item.id));
      return;
    }
    setSelection(null);
    setBusy(true);
    try {
      await onConfirm(selection);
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
      {busy ? '清空中…' : armed ? `确认清空 ${count} 条` : `清空 ${count} 条`}
    </button>
  );
}
