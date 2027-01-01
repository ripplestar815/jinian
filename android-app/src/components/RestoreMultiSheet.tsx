import { useRef } from 'react';
import { useDialogFocus } from '../hooks/useDialogFocus';
import { formatSize } from '../lib/backup';
import type { BackupFileSummary, ChunkAnalysis } from '../lib/backup';
import { ChunkNotice } from './ChunkNotice';

interface Props {
  files: File[];
  summaries: BackupFileSummary[];
  chunkAnalysis: ChunkAnalysis;
  busy: boolean;
  refreshBusy: boolean;
  needsRefreshRetry: boolean;
  progress: { done: number; total: number } | null;
  error: string | null;
  onClose: () => void;
  onConfirm: () => void;
  onRetryRefresh: () => void;
}

/** 分批备份：一次选中的多个文件逐个合并，不需要一次读进内存 */
export function RestoreMultiSheet({
  files,
  summaries,
  chunkAnalysis,
  busy,
  refreshBusy,
  needsRefreshRetry,
  progress,
  error,
  onClose,
  onConfirm,
  onRetryRefresh,
}: Props) {
  const sheetRef = useRef<HTMLElement | null>(null);
  useDialogFocus(sheetRef);
  const totalSize = files.reduce((sum, file) => sum + file.size, 0);
  const shown = files.slice(0, 8);
  const closeBlocked = busy || refreshBusy;
  const confirmLabel =
    chunkAnalysis.complete === false
      ? `只导入已选的 ${files.length} 个文件`
      : chunkAnalysis.complete === null
        ? `合并 ${files.length} 个文件`
        : `开始导入 ${files.length} 个文件`;

  return (
    <>
      <div className="backdrop" onClick={closeBlocked ? undefined : onClose} />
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
            <button
              type="button"
              className="sheet-close"
              disabled={closeBlocked}
              onClick={onClose}
              aria-label="关闭"
            >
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
              {shown.map((file, index) => {
                const summary = summaries[index];
                const tag = summary?.error
                  ? '无法读取'
                  : summary?.chunk
                    ? `${summary.chunk.year} 年第 ${summary.chunk.index}/${summary.chunk.count} 份`
                    : '旧版备份';
                return (
                  <li key={`${file.name}-${file.lastModified}-${index}`}>
                    <span className="restore-file-name">{file.name}</span>
                    <span className="settings-value">
                      {formatSize(file.size)} · {tag}
                    </span>
                  </li>
                );
              })}
              {files.length > shown.length ? (
                <li>
                  <span className="restore-file-name">还有 {files.length - shown.length} 个…</span>
                </li>
              ) : null}
            </ul>

            <ChunkNotice analysis={chunkAnalysis} />

            <p className="settings-hint">
              会按文件顺序逐个合并，每个文件单独写入；中途退出不会回滚已导入的部分，重新导入同一个文件也不会重复。
              分片齐全且没有缺失时才是完整数据；主题、背景图与专注/乐谱/打地鼠/小猫/提醒偏好会按备份恢复。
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

            {needsRefreshRetry ? (
              <div className="sheet-actions">
                <button
                  type="button"
                  className="btn-ghost"
                  disabled={closeBlocked}
                  onClick={onRetryRefresh}
                >
                  {refreshBusy ? '读取中…' : '重新读取列表'}
                </button>
              </div>
            ) : null}
          </section>
        </div>

        <div className="save-bar">
          <button
            type="button"
            className="btn-primary"
            disabled={closeBlocked}
            onClick={onConfirm}
          >
            {busy
              ? progress
                ? `导入中 ${progress.done}/${progress.total}…`
                : '正在导入…'
              : confirmLabel}
          </button>
        </div>
      </section>
    </>
  );
}
