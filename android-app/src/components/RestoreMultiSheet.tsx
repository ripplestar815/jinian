import { useRef } from 'react';
import { useDialogFocus } from '../hooks/useDialogFocus';
import { formatSize } from '../lib/backup';

interface Props {
  files: File[];
  busy: boolean;
  progress: { done: number; total: number } | null;
  error: string | null;
  onClose: () => void;
  onConfirm: () => void;
}

/** 分批备份：一次选中的多个文件逐个合并，不需要一次读进内存 */
export function RestoreMultiSheet({ files, busy, progress, error, onClose, onConfirm }: Props) {
  const sheetRef = useRef<HTMLElement | null>(null);
  useDialogFocus(sheetRef);
  const totalSize = files.reduce((sum, file) => sum + file.size, 0);
  const shown = files.slice(0, 8);

  return (
    <>
      <div className="backdrop" onClick={busy ? undefined : onClose} />
      <section
        ref={sheetRef}
        className="sheet"
        role="dialog"
        aria-modal="true"
        aria-label="从多个备份文件恢复"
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
              <span className="sec-name">备份文件</span>
              <span className="sec-note">
                {files.length} 个 · 约 {formatSize(totalSize)}
              </span>
            </h2>

            <ul className="restore-files">
              {shown.map((file) => (
                <li key={`${file.name}-${file.lastModified}`}>
                  <span className="restore-file-name">{file.name}</span>
                  <span className="settings-value">{formatSize(file.size)}</span>
                </li>
              ))}
              {files.length > shown.length ? (
                <li>
                  <span className="restore-file-name">还有 {files.length - shown.length} 个…</span>
                </li>
              ) : null}
            </ul>

            <p className="settings-hint">
              会按文件顺序逐个合并，每个文件单独写入；中途退出不会回滚已导入的部分，重新导入同一个文件也不会重复。
              全部导完后就是完整数据（主题与背景不会自动覆盖本机）。
            </p>

            {progress ? (
              <p className="settings-hint">
                {progress.done >= progress.total
                  ? '正在刷新列表…'
                  : `正在导入第 ${progress.done + 1} / ${progress.total} 个文件…`}
              </p>
            ) : null}

            {error ? (
              <p className="err" role="alert">
                {error}
              </p>
            ) : null}
          </section>
        </div>

        <div className="save-bar">
          <button type="button" className="btn-primary" disabled={busy} onClick={onConfirm}>
            {busy
              ? progress
                ? `导入中 ${progress.done}/${progress.total}…`
                : '正在导入…'
              : `开始导入 ${files.length} 个文件`}
          </button>
        </div>
      </section>
    </>
  );
}