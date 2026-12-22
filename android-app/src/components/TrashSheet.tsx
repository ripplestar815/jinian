import { useRef, useState } from 'react';
import { useDialogFocus } from '../hooks/useDialogFocus';
import { useTrash } from '../hooks/useTrash';
import { daysLeft, emptyTrash, purgeEntry, restoreEntry, TRASH_TTL_DAYS } from '../lib/trash';
import type { TrashEntry } from '../lib/trash';

interface Props {
  onClose: () => void;
  /** 恢复 / 彻底删除后让外层刷新列表与计数 */
  onChanged: () => void;
}

export function TrashSheet({ onClose, onChanged }: Props) {
  const sheetRef = useRef<HTMLElement | null>(null);
  useDialogFocus(sheetRef);
  const { items, loading, reload } = useTrash(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmEmpty, setConfirmEmpty] = useState(false);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await action();
      await reload();
      onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : '操作失败，请重试');
    } finally {
      setBusy(false);
    }
  }

  function handleEmpty() {
    void run(async () => {
      await emptyTrash();
      setConfirmEmpty(false);
    });
  }

  return (
    <>
      <div className="backdrop" onClick={onClose} />
      <section
        ref={sheetRef}
        className="sheet"
        role="dialog"
        aria-modal="true"
        aria-label="回收站"
      >
        <div className="sheet-head">
          <span className="sheet-title">回收站</span>
          <div className="sheet-head-actions">
            <button type="button" className="sheet-close" onClick={onClose} aria-label="关闭">
              ✕
            </button>
          </div>
        </div>

        <div className="sheet-body">
          <section className="sheet-section">
            <h2 className="sec-head">
              <span className="sec-num">01</span>
              <span className="sec-name">已删除</span>
            </h2>
            <p className="settings-hint">
              删掉的日程、纪念日、便签、随感、记录分区和记录会在这里保留 {TRASH_TTL_DAYS} 天，到期自动清掉。
              恢复分区会连同它下面的记录一起回来。
            </p>

            {loading ? <p className="settings-hint">读取中…</p> : null}
            {!loading && items.length === 0 ? (
              <p className="settings-hint">回收站是空的。</p>
            ) : null}

            {items.map((entry) => (
              <TrashRow key={`${entry.kind}-${entry.id}`} entry={entry} busy={busy} run={run} />
            ))}

            {error ? (
              <p className="err" role="alert">
                {error}
              </p>
            ) : null}
          </section>
        </div>

        <div className="save-bar">
          {items.length > 0 ? (
            confirmEmpty ? (
              <div className="sheet-actions">
                <button type="button" className="btn-danger" disabled={busy} onClick={handleEmpty}>
                  确认清空
                </button>
                <button type="button" className="btn-plain" onClick={() => setConfirmEmpty(false)}>
                  取消
                </button>
              </div>
            ) : (
              <button
                type="button"
                className="btn-ghost"
                disabled={busy}
                onClick={() => setConfirmEmpty(true)}
              >
                清空回收站
              </button>
            )
          ) : (
            <button type="button" className="btn-primary" onClick={onClose}>
              关闭
            </button>
          )}
        </div>
      </section>
    </>
  );
}

function TrashRow({
  entry,
  busy,
  run,
}: {
  entry: TrashEntry;
  busy: boolean;
  run: (action: () => Promise<void>) => void;
}) {
  return (
    <div className="trash-row">
      <div className="trash-main">
        <p className="trash-title">{entry.title}</p>
        <p className="trash-sub">
          {entry.subtitle} · 剩 {daysLeft(entry)} 天
        </p>
      </div>
      <div className="trash-actions">
        <button
          type="button"
          className="chip"
          disabled={busy}
          onClick={() => run(() => restoreEntry(entry))}
        >
          恢复
        </button>
        <button
          type="button"
          className="btn-plain"
          disabled={busy}
          onClick={() => run(() => purgeEntry(entry))}
        >
          彻底删除
        </button>
      </div>
    </div>
  );
}