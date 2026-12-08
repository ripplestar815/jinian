import { useRef } from 'react';
import { useDialogFocus } from '../hooks/useDialogFocus';
import type { RestorePreview } from '../lib/backup';

interface Props {
  preview: RestorePreview;
  source: { deviceName: string; exportedAt: string };
  busy: boolean;
  error: string | null;
  onClose: () => void;
  onConfirm: () => void;
}

function formatTime(iso: string): string {
  if (!iso) return '时间未知';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '时间未知';
  return `${date.getFullYear()} 年 ${date.getMonth() + 1} 月 ${date.getDate()} 日`;
}

export function RestoreSheet({ preview, source, busy, error, onClose, onConfirm }: Props) {
  const sheetRef = useRef<HTMLElement | null>(null);
  useDialogFocus(sheetRef);

  const rows: Array<{ name: string; stats: RestorePreview['schedules'] }> = [
    { name: '日程', stats: preview.schedules },
    { name: '备忘', stats: preview.memos },
    { name: '随感', stats: preview.moments },
    { name: '记录分区', stats: preview.recordSections },
    { name: '记录', stats: preview.recordEntries },
  ];

  return (
    <>
      <div className="backdrop" onClick={onClose} />
      <section
        ref={sheetRef}
        className="sheet"
        role="dialog"
        aria-modal="true"
        aria-label="从备份恢复"
      >
        <div className="sheet-head">
          <span className="sheet-title">从备份恢复</span>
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
              <span className="sec-name">这份备份</span>
            </h2>
            <p className="settings-hint">
              来自 {source.deviceName || '未知设备'} · {formatTime(source.exportedAt)}
            </p>

            <ul className="restore-stats">
              {rows.map((row) => (
                <li key={row.name}>
                  <span>{row.name}</span>
                  <span className="settings-value">
                    新增 {row.stats.inserted} · 更新 {row.stats.updated} · 删除 {row.stats.removed}
                  </span>
                </li>
              ))}
            </ul>

            <p className="settings-hint">
              按「最后修改时间」合并，不会覆盖比备份更新的本机内容；备份里已删除的条目不会复活。
              本机没有的内容才会新增。
            </p>

            {error ? (
              <p className="err" role="alert">
                {error}
              </p>
            ) : null}
          </section>
        </div>

        <div className="save-bar">
          <button type="button" className="btn-primary" disabled={busy} onClick={onConfirm}>
            {busy ? '正在恢复…' : '合并进本机'}
          </button>
        </div>
      </section>
    </>
  );
}