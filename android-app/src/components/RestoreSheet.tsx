import { useRef } from 'react';
import { useDialogFocus } from '../hooks/useDialogFocus';
import type { ChunkAnalysis, RestorePreview } from '../lib/backup';
import { ChunkNotice } from './ChunkNotice';

interface Props {
  preview: RestorePreview;
  source: { deviceName: string; exportedAt: string };
  chunkAnalysis: ChunkAnalysis;
  busy: boolean;
  refreshBusy: boolean;
  needsRefreshRetry: boolean;
  error: string | null;
  onClose: () => void;
  onConfirm: () => void;
  onRetryRefresh: () => void;
}

function formatTime(iso: string): string {
  if (!iso) return '时间未知';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '时间未知';
  return `${date.getFullYear()} 年 ${date.getMonth() + 1} 月 ${date.getDate()} 日`;
}

export function RestoreSheet({
  preview,
  source,
  chunkAnalysis,
  busy,
  refreshBusy,
  needsRefreshRetry,
  error,
  onClose,
  onConfirm,
  onRetryRefresh,
}: Props) {
  const closeBlocked = busy || refreshBusy;
  const sheetRef = useRef<HTMLElement | null>(null);
  useDialogFocus(sheetRef);

  const hasLegacyMemos =
    preview.memos.inserted + preview.memos.updated + preview.memos.removed > 0;
  const rows: Array<{ name: string; stats: RestorePreview['schedules'] }> = [
    { name: '日程', stats: preview.schedules },
    ...(hasLegacyMemos ? [{ name: '旧版备忘', stats: preview.memos }] : []),
    { name: '随感', stats: preview.moments },
    { name: '记录分区', stats: preview.recordSections },
    { name: '记录', stats: preview.recordEntries },
    { name: '纪念日', stats: preview.anniversaries },
  ];

  return (
    <>
      <div className="backdrop" onClick={closeBlocked ? undefined : onClose} />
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
              按「最后修改时间」合并，本机较新的正常内容不会被旧备份覆盖；回收站里的内容不阻止备份恢复，
              备份里已删除的条目不会复活。本机没有的内容才会新增。
            </p>
            <p className="settings-hint">
              主题、背景图、专注记录、乐谱、打地鼠、小猫和提醒偏好也会按备份恢复。
            </p>

            <ChunkNotice analysis={chunkAnalysis} />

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
              ? '正在恢复…'
              : chunkAnalysis.complete === false
                ? '只恢复这一份'
                : '合并进本机'}
          </button>
        </div>
      </section>
    </>
  );
}