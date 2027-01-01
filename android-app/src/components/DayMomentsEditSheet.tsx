import { useEffect, useRef, useState } from 'react';
import type { ChangeEvent } from 'react';
import { createPortal } from 'react-dom';
import { registerBackCloser } from '../lib/back';
import {
  assignDayDraftCreatedAt,
  buildDayEditRows,
  createDayDraftRow,
  dayDraftHasChanges,
  planDayEditCommit,
  reconcileDraftRowsAfterPartialSave,
} from '../lib/day-edit';
import type { DraftMomentRow } from '../lib/day-edit';
import { dayDividerLabel } from '../lib/day-wall';
import { MAX_MOMENT_PHOTOS } from '../lib/moments';
import { fileToPhoto } from '../lib/photo';
import { photoSaveName } from '../lib/photo-save';
import { useDialogFocus } from '../hooks/useDialogFocus';
import { MomentsIcon } from './Icons';
import { PhotoViewer } from './PhotoViewer';
import type { Moment } from '../types';

interface Props {
  day: string;
  /** 当天完整所有随感（不经过搜索过滤），顺序与当天木板一致 */
  moments: readonly Moment[];
  onSave: (moment: Moment) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
  onClose: () => void;
  onDone?: (result: { savedCount: number; deletedCount: number }) => void;
}

function timeOfDayLabel(timestamp: number): string {
  const d = new Date(timestamp);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

/**
 * 「这一天 · 编辑随感」底部纸张抽屉：
 * - 一次编辑当天全部随感（含纯照片无文字的单图日，以及搜索过滤中未显示的批次），一次「保存这一天」提交；
 * - 每条保留原 id 与 createdAt，不合并不同批次；删除为标记待删（可撤销），保存时走软删除进回收站；
 * - 手绘风复用 .sheet / .sec-head / .entry-photos / .textarea / 手绘主副按钮体系。
 */
export function DayMomentsEditSheet({ day, moments, onSave, onDelete, onClose, onDone }: Props) {
  const [rows, setRows] = useState<DraftMomentRow[]>(() => buildDayEditRows(moments));
  const [processingKey, setProcessingKey] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [zoom, setZoom] = useState<{ rowKey: string; index: number } | null>(null);

  const sheetRef = useRef<HTMLElement | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const photoTargetKeyRef = useRef<string | null>(null);
  const noteInputRefs = useRef<Map<string, HTMLTextAreaElement>>(new Map());
  const rowCardRefs = useRef<Map<string, HTMLElement>>(new Map());

  const rowsRef = useRef(rows);
  rowsRef.current = rows;
  const savingRef = useRef(saving);
  savingRef.current = saving;
  const processingKeyRef = useRef(processingKey);
  processingKeyRef.current = processingKey;
  const confirmDiscardRef = useRef(confirmDiscard);
  confirmDiscardRef.current = confirmDiscard;
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;
  const mountedRef = useRef(true);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const onDoneRef = useRef(onDone);
  onDoneRef.current = onDone;

  useDialogFocus(sheetRef);

  const label = dayDividerLabel(day);
  const activeCount = rows.filter((r) => !r.markedDelete).length;
  const markedCount = rows.filter((r) => r.markedDelete && !r.isNew).length;

  function closeNow() {
    onCloseRef.current();
  }

  function requestClose() {
    if (savingRef.current) return;
    if (processingKeyRef.current) {
      setError('照片还在处理中，稍等一下再关闭');
      return;
    }
    if (zoomRef.current !== null) {
      setZoom(null);
      return;
    }
    if (dayDraftHasChanges(rowsRef.current)) {
      if (confirmDiscardRef.current) {
        // 确认放弃提示已显示时再次返回/取消：收起提示留在编辑页，只有显式点「放弃修改」才关
        setConfirmDiscard(false);
        return;
      }
      setConfirmDiscard(true);
      setError(null);
      return;
    }
    closeNow();
  }
  const requestCloseRef = useRef(requestClose);
  requestCloseRef.current = requestClose;

  useEffect(() => {
    mountedRef.current = true;
    const unregisterBack = registerBackCloser(() => {
      if (savingRef.current) return false;
      if (processingKeyRef.current) {
        setError('照片还在处理中，稍等一下再关闭');
        return false;
      }
      if (zoomRef.current !== null) {
        setZoom(null);
        return true;
      }
      if (dayDraftHasChanges(rowsRef.current)) {
        if (confirmDiscardRef.current) {
          // 连按两次返回不直接丢弃草稿：第二次收起确认提示，留在编辑页
          setConfirmDiscard(false);
          return false;
        }
        setConfirmDiscard(true);
        return false;
      }
      onCloseRef.current();
      return true;
    });
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      if (zoomRef.current !== null) {
        setZoom(null);
        return;
      }
      requestCloseRef.current();
    };
    document.addEventListener('keydown', onKey);
    return () => {
      mountedRef.current = false;
      unregisterBack();
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = prevOverflow;
    };
  }, []);

  function touchDrafts() {
    if (confirmDiscardRef.current) setConfirmDiscard(false);
    if (error) setError(null);
  }

  function updateNote(rowKey: string, note: string) {
    touchDrafts();
    setRows((prev) => prev.map((r) => (r.key === rowKey ? { ...r, note } : r)));
  }

  function removePhoto(rowKey: string, photoIndex: number) {
    if (savingRef.current) return;
    touchDrafts();
    setRows((prev) =>
      prev.map((r) =>
        r.key === rowKey ? { ...r, photos: r.photos.filter((_, i) => i !== photoIndex) } : r,
      ),
    );
  }

  function toggleMarkDelete(rowKey: string, marked: boolean) {
    if (savingRef.current) return;
    touchDrafts();
    setRows((prev) => prev.map((r) => (r.key === rowKey ? { ...r, markedDelete: marked } : r)));
  }

  function pickPhotosFor(rowKey: string) {
    if (savingRef.current || processingKey) return;
    photoTargetKeyRef.current = rowKey;
    fileRef.current?.click();
  }

  async function handleFiles(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.target.files ?? []);
    event.target.value = '';
    const targetKey = photoTargetKeyRef.current;
    photoTargetKeyRef.current = null;
    if (!targetKey || files.length === 0) return;
    const target = rowsRef.current.find((r) => r.key === targetKey);
    if (!target) return;
    const room = MAX_MOMENT_PHOTOS - target.photos.length;
    if (room <= 0) {
      setError(`一条随感最多 ${MAX_MOMENT_PHOTOS} 张照片`);
      return;
    }
    const picked = files.slice(0, room);
    setProcessingKey(targetKey);
    setError(null);
    const added: string[] = [];
    let failed = 0;
    for (const file of picked) {
      try {
        added.push(await fileToPhoto(file));
      } catch {
        failed += 1;
      }
    }
    if (!mountedRef.current) return;
    if (added.length > 0) {
      if (confirmDiscardRef.current) setConfirmDiscard(false);
      setRows((prev) =>
        prev.map((r) =>
          r.key === targetKey ? { ...r, photos: [...r.photos, ...added].slice(0, MAX_MOMENT_PHOTOS) } : r,
        ),
      );
    }
    setProcessingKey(null);
    if (failed > 0 || files.length > room) {
      const parts: string[] = [];
      if (failed > 0) parts.push(`${failed} 张照片处理失败，其它已加上`);
      if (files.length > room) parts.push(`一条最多 ${MAX_MOMENT_PHOTOS} 张，超出的没有加`);
      setError(parts.join('；'));
    } else {
      // 处理完成：清掉「照片还在处理中」的拦截提示/陈旧错误
      setError((prev) => (prev === '照片还在处理中，稍等一下再关闭' ? null : prev));
    }
  }

  function addBlankRow() {
    if (savingRef.current || processingKey) return;
    touchDrafts();
    const draft = createDayDraftRow(day);
    setRows((prev) => assignDayDraftCreatedAt([...prev, draft], day, Date.now()));
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => {
        const card = rowCardRefs.current.get(draft.key);
        card?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        noteInputRefs.current.get(draft.key)?.focus({ preventScroll: true });
      });
    });
  }

  async function handleSaveAll() {
    if (savingRef.current) return;
    if (processingKey) {
      setError('照片还在处理中，稍等一下再保存');
      return;
    }
    const plan = planDayEditCommit(rowsRef.current);
    if (plan.invalidRowIndex !== null) {
      const badRow = rowsRef.current[plan.invalidRowIndex];
      const humanIndex = rowsRef.current.slice(0, plan.invalidRowIndex + 1).filter((r) => !r.markedDelete).length;
      setError(
        `第 ${humanIndex} 条既没照片也没写文字：请补上内容，或点该条的「删除这条」`,
      );
      if (badRow) {
        rowCardRefs.current.get(badRow.key)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        noteInputRefs.current.get(badRow.key)?.focus({ preventScroll: true });
      }
      return;
    }
    if (plan.savedCount === 0 && plan.deletedCount === 0) {
      closeNow();
      return;
    }

    savingRef.current = true;
    setSaving(true);
    setError(null);
    try {
      const doneUpserts: Moment[] = [];
      try {
        for (const item of plan.upserts) {
          await onSave(item);
          doneUpserts.push(item);
        }
        for (const id of plan.deletes) {
          await onDelete(id);
        }
      } catch (err) {
        // 部分 upsert 已落库：同步成 isNew:false + 新 base，避免重试前标删除漏删已写入记录，也避免重复写已成功项
        if (doneUpserts.length > 0) {
          const reconciled = reconcileDraftRowsAfterPartialSave(rowsRef.current, doneUpserts);
          rowsRef.current = reconciled;
          if (mountedRef.current) setRows(reconciled);
        }
        throw err;
      }
      if (!mountedRef.current) return;
      const result = { savedCount: plan.savedCount, deletedCount: plan.deletedCount };
      onCloseRef.current();
      onDoneRef.current?.(result);
    } catch (err) {
      if (!mountedRef.current) return;
      setError(err instanceof Error ? `保存未完成：${err.message}（已写入的部分不会丢，可再点保存重试）` : '保存未完成，请重试');
      setSaving(false);
      savingRef.current = false;
    }
  }

  const zoomRow = zoom ? rows.find((r) => r.key === zoom.rowKey) : undefined;
  const zoomPhotos = zoomRow ? zoomRow.photos : [];
  const zoomIndex = zoom ? Math.min(zoomPhotos.length - 1, Math.max(0, zoom.index)) : 0;

  let visibleSeq = 0;
  return createPortal(
    <div
      className="day-moments-edit-portal"
      onPointerDown={(e) => e.stopPropagation()}
      onContextMenu={(e) => {
        e.stopPropagation();
        const target = e.target as HTMLElement | null;
        if (!target?.closest('input, textarea')) {
          e.preventDefault();
        }
      }}
    >
      <div
        className="backdrop"
        onClick={() => {
          if (!savingRef.current) requestClose();
        }}
      />
      <section
        ref={sheetRef}
        className="sheet day-moments-edit-sheet"
        role="dialog"
        aria-modal="true"
        aria-label={`编辑 ${label.dateText} 的所有随感`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sheet-head">
          <div className="day-moments-edit-head-text">
            <span className="sheet-title">{label.dateText} · 编辑随感</span>
            <span className="sheet-head-note">共 {activeCount} 条</span>
          </div>
          <div className="sheet-head-actions">
            <button
              type="button"
              className="sheet-close"
              onClick={() => {
                if (!savingRef.current) requestClose();
              }}
              disabled={saving}
              aria-label="关闭编辑这一天"
            >
              ✕
            </button>
          </div>
        </div>

        <div className="sheet-body day-moments-edit-body">
          <p className="hint day-moments-edit-hint">
            照片和文字分开呈现；这里只列出这一天自己的随感（不受搜索框过滤影响），点底部「保存这一天」一次生效。
          </p>

          <div className="day-edit-list">
            {rows.length === 0 ? (
              <p className="day-edit-empty">这一天暂时没有随感了，可以点下面「给这一天补一条随感」重新记下。</p>
            ) : null}
            {rows.map((row) => {
              if (!row.markedDelete) visibleSeq += 1;
              const seqLabel = row.isNew
                ? '新补一条'
                : `第 ${visibleSeq} 条 · ${timeOfDayLabel(row.createdAt)}`;
              const titleLabel = row.markedDelete
                ? row.isNew
                  ? '新补一条（待移除）'
                  : `待删除 · ${timeOfDayLabel(row.createdAt)}`
                : seqLabel;
              return (
                <section
                  key={row.key}
                  ref={(el) => {
                    if (el) rowCardRefs.current.set(row.key, el);
                    else rowCardRefs.current.delete(row.key);
                  }}
                  className={`day-edit-card${row.markedDelete ? ' is-marked-delete' : ''}`}
                  data-row-key={row.key}
                >
                  <div className="day-edit-card-head">
                    <span className="day-edit-card-title">{titleLabel}</span>
                    {row.markedDelete ? (
                      <button
                        type="button"
                        className="day-edit-undo-btn"
                        disabled={saving}
                        onClick={() => toggleMarkDelete(row.key, false)}
                      >
                        撤销删除
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="day-edit-del-btn"
                        disabled={saving}
                        onClick={() => toggleMarkDelete(row.key, true)}
                      >
                        删除这条
                      </button>
                    )}
                  </div>

                  {row.markedDelete ? (
                    <p className="day-edit-marked-tip">
                      {row.isNew
                        ? '这条还没保存过，点「保存这一天」时直接丢弃。'
                        : '这条已标记删除，点「保存这一天」后移入回收站（可在回收站恢复）。'}
                    </p>
                  ) : (
                    <>
                      <div className="day-edit-field-label">
                        <span>照片</span>
                        <span className="day-edit-field-count">
                          {row.photos.length}/{MAX_MOMENT_PHOTOS}
                        </span>
                      </div>
                      <div className="entry-photos day-edit-photos">
                        {row.photos.map((photo, index) => (
                          <div className="entry-photo" key={`${index}-${photo.slice(-16)}`}>
                            <button
                              type="button"
                              className="entry-photo-open"
                              onClick={() => setZoom({ rowKey: row.key, index })}
                              aria-label={`放大看这一条第 ${index + 1} 张照片`}
                            >
                              <img src={photo} alt="" loading="lazy" decoding="async" />
                            </button>
                            <button
                              type="button"
                              className="entry-photo-remove"
                              disabled={saving}
                              onClick={() => removePhoto(row.key, index)}
                              aria-label={`移除这一条第 ${index + 1} 张照片`}
                            >
                              ✕
                            </button>
                          </div>
                        ))}
                        {row.photos.length < MAX_MOMENT_PHOTOS ? (
                          <button
                            type="button"
                            className="entry-photo-add"
                            disabled={saving || processingKey !== null}
                            onClick={() => pickPhotosFor(row.key)}
                          >
                            <MomentsIcon className="entry-photo-add-icon" />
                            <span>{processingKey === row.key ? '处理中…' : '加照片'}</span>
                          </button>
                        ) : null}
                      </div>

                      <label className="day-edit-field-label" htmlFor={`day-edit-note-${row.key}`}>
                        <span>想说的话</span>
                        <span className="day-edit-field-count">
                          {row.note.trim() ? `${Array.from(row.note.trim()).length} 字` : '可留空'}
                        </span>
                      </label>
                      <textarea
                        ref={(el) => {
                          if (el) noteInputRefs.current.set(row.key, el);
                          else noteInputRefs.current.delete(row.key);
                        }}
                        id={`day-edit-note-${row.key}`}
                        className="textarea day-edit-textarea"
                        rows={3}
                        value={row.note}
                        disabled={saving}
                        placeholder="此刻的光、声音、心情…（可以只留照片不写话）"
                        onChange={(e) => updateNote(row.key, e.target.value)}
                      />
                    </>
                  )}
                </section>
              );
            })}
          </div>

          <button
            type="button"
            className="day-edit-add-row"
            disabled={saving || processingKey !== null}
            onClick={addBlankRow}
          >
            <span className="day-edit-add-plus" aria-hidden="true">+</span>
            给这一天补一条随感
          </button>

          {error ? (
            <p className="err" role="alert">
              {error}
            </p>
          ) : null}
        </div>

        <div className="save-bar day-moments-edit-bar">
          {confirmDiscard && !saving ? (
            <div className="day-edit-discard-box" role="status">
              <span className="day-edit-discard-text">有改动还没保存，要放弃修改直接关闭吗？</span>
              <div className="day-edit-discard-actions">
                <button
                  type="button"
                  className="day-edit-discard-keep"
                  onClick={() => setConfirmDiscard(false)}
                >
                  继续编辑
                </button>
                <button
                  type="button"
                  className="day-edit-discard-drop"
                  disabled={processingKey !== null}
                  onClick={() => {
                    if (processingKeyRef.current) {
                      setError('照片还在处理中，稍等一下再关闭');
                      return;
                    }
                    closeNow();
                  }}
                >
                  放弃修改
                </button>
              </div>
            </div>
          ) : null}
          <div className="preview">
            {label.dateText} · 保留 {activeCount} 条
            {markedCount > 0 ? ` · ${markedCount} 条删除进回收站` : ''}
          </div>
          <div className="day-moments-edit-actions">
            <button
              type="button"
              className="btn-ghost day-edit-cancel-btn"
              disabled={saving}
              onClick={() => {
                if (!savingRef.current) requestClose();
              }}
            >
              取消
            </button>
            <button
              type="button"
              className="btn-primary day-edit-save-btn"
              disabled={saving || processingKey !== null}
              onClick={() => void handleSaveAll()}
            >
              {saving ? '保存中…' : '保存这一天'}
            </button>
          </div>
        </div>

        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          multiple
          hidden
          onChange={(e) => void handleFiles(e)}
        />
      </section>

      {zoom && zoomRow && zoomPhotos.length > 0 ? (
        <PhotoViewer
          items={zoomPhotos.map((src, i) => ({
            src,
            name: photoSaveName(zoomRow.createdAt, i, src),
          }))}
          initialIndex={zoomIndex}
          onClose={() => setZoom(null)}
        />
      ) : null}
    </div>,
    document.body,
  );
}
