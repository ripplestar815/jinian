import { useEffect, useMemo, useRef, useState } from 'react';
import { useDialogFocus } from '../hooks/useDialogFocus';
import { newId } from '../lib/id';
import { buildMemoDetail } from '../lib/memo-detail';
import type { Memo } from '../types';

interface Draft {
  id: string | null;
  title: string;
  body: string;
}

const DRAFTS = new Map<string, Draft>();

export interface MemoSwitchPayload {
  title: string;
  body: string;
}

interface Props {
  initial: Memo | null;
  /** 「改为日程」时带过来的内容，只在新建时使用 */
  prefill?: MemoSwitchPayload;
  onClose: () => void;
  onSaved: (memo: Memo, isNew: boolean) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
  onSwitchKind: (payload: MemoSwitchPayload) => void;
}

export function MemoSheet({ initial, prefill, onClose, onSaved, onDelete, onSwitchKind }: Props) {
  const key = initial ? initial.id : 'create';
  const [draft, setDraft] = useState<Draft>(() => {
    if (prefill !== undefined) return { id: null, title: prefill.title, body: prefill.body };
    return (
      DRAFTS.get(key) ?? {
        id: initial?.id ?? null,
        title: initial?.title ?? '',
        body: initial?.body ?? '',
      }
    );
  });
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [showError, setShowError] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const sheetRef = useRef<HTMLElement | null>(null);
  const titleRef = useRef<HTMLInputElement | null>(null);
  const bodyRef = useRef<HTMLTextAreaElement | null>(null);
  const editButtonRef = useRef<HTMLButtonElement | null>(null);
  const isCreate = !initial;
  /** 点开已有的备忘先看详情，点「编辑」才进表单（和随感预览、日程详情一致） */
  const [mode, setMode] = useState<'view' | 'edit'>(() => (initial ? 'view' : 'edit'));
  const viewing = !isCreate && mode === 'view';
  const detail = useMemo(
    () => (viewing && initial ? buildMemoDetail(initial) : null),
    [viewing, initial],
  );

  useEffect(() => {
    // 只看详情不往草稿缓存里写，免得把打开时的快照留成后续「编辑」的旧值
    if (!viewing) DRAFTS.set(key, draft);
  }, [key, draft, viewing]);

  useDialogFocus(sheetRef, viewing ? editButtonRef : isCreate ? bodyRef : titleRef);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = prev;
    };
  }, [onClose]);

  const bodyValid = draft.body.trim().length > 0;

  async function handleSave() {
    if (!bodyValid) {
      setShowError(true);
      bodyRef.current?.focus();
      bodyRef.current?.scrollIntoView({ block: 'center', behavior: 'auto' });
      return;
    }
    const now = Date.now();
    const memo: Memo = {
      id: draft.id ?? newId(),
      title: draft.title.trim(),
      body: draft.body,
      completedAt: initial?.completedAt ?? null,
      createdAt: initial?.createdAt ?? now,
      deletedAt: initial?.deletedAt ?? null,
      updatedAt: now,
    };
    setSaving(true);
    setSaveError(null);
    try {
      await onSaved(memo, isCreate);
      DRAFTS.delete(key);
    } catch (e) {
      setSaveError(e instanceof Error ? e.message : '保存失败，请重试');
      setSaving(false);
    }
  }

  async function handleDelete() {
    if (!draft.id) return;
    if (!confirmDelete) {
      setConfirmDelete(true);
      return;
    }
    setSaving(true);
    try {
      await onDelete(draft.id);
      DRAFTS.delete(key);
      onClose();
    } catch (e) {
      setSaveError(e instanceof Error ? e.message : '删除失败，请重试');
      setSaving(false);
      setConfirmDelete(false);
    }
  }

  // 详情：只读。要改再点「编辑」进编辑表单，避免点开一条备忘就被塞进输入态
  if (viewing && initial && detail) {
    return (
      <>
        <div className="backdrop" onClick={onClose} />
        <section
          ref={sheetRef}
          className="sheet memo-view"
          role="dialog"
          aria-modal="true"
          aria-label="查看备忘"
        >
          <div className="sheet-head">
            <span className="sheet-title">备忘详情</span>
            <div className="sheet-head-actions">
              <button type="button" className="sheet-close" onClick={onClose} aria-label="关闭">
                ✕
              </button>
            </div>
          </div>

          <div className="sheet-body detail-view-body">
            <div className="detail-hero">
              <h2 className="detail-title">{detail.title}</h2>
              <p className="detail-status" data-tone={detail.status.tone}>
                <span className="detail-status-mark" aria-hidden="true" />
                <span className="detail-status-label">{detail.status.label}</span>
                {detail.status.detail ? (
                  <span className="detail-status-detail">{detail.status.detail}</span>
                ) : null}
              </p>
            </div>

            <section className="detail-block">
              <h3 className="detail-head">正文</h3>
              {detail.body ? (
                <p className="detail-text">{detail.body}</p>
              ) : (
                <p className="detail-text is-empty">
                  {detail.titleFromBody ? '这条备忘只有一行。' : '这条备忘没有写正文。'}
                </p>
              )}
            </section>

            <p className="detail-foot">{detail.footText}</p>
          </div>

          <div className="save-bar detail-view-bar">
            <button
              ref={editButtonRef}
              type="button"
              className="btn-primary"
              onClick={() => setMode('edit')}
            >
              编辑
            </button>
            {saveError ? <p className="err">{saveError}</p> : null}
            <div className="sheet-actions">
              <button type="button" className="btn-danger" onClick={handleDelete} disabled={saving}>
                {confirmDelete ? '再次点击确认删除' : '删除这条备忘'}
              </button>
              {confirmDelete ? (
                <button type="button" className="btn-plain" onClick={() => setConfirmDelete(false)}>
                  取消
                </button>
              ) : null}
            </div>
          </div>
        </section>
      </>
    );
  }

  return (
    <>
      <div className="backdrop" onClick={onClose} />
      <section
        ref={sheetRef}
        className="sheet"
        role="dialog"
        aria-modal="true"
        aria-label={isCreate ? '新建备忘' : '编辑备忘'}
      >
        <div className="sheet-head">
          <span className="sheet-title">{isCreate ? '新建备忘' : '编辑备忘'}</span>
          <div className="sheet-head-actions">
            {isCreate ? (
              <button
                type="button"
                className="btn-plain"
                onClick={() => onSwitchKind({ title: draft.title, body: draft.body })}
              >
                改为日程
              </button>
            ) : null}
            <button type="button" className="sheet-close" onClick={onClose} aria-label="关闭">
              ✕
            </button>
          </div>
        </div>

        <div className="sheet-body">
        <section className="sheet-section">
          <h2 className="sec-head">
            <span className="sec-num">01</span>
            <span className="sec-name">内容</span>
          </h2>

          <div className="field">
            <label className="field-label" htmlFor="memo-title">
              标题（选填）
            </label>
            <input
              id="memo-title"
              ref={titleRef}
              className="text-input"
              value={draft.title}
              placeholder="留空则用正文首行"
              autoComplete="off"
              onChange={(e) => setDraft((d) => ({ ...d, title: e.target.value }))}
            />
          </div>

          <div className="field">
            <label className="field-label" htmlFor="memo-body">
              正文
            </label>
            <textarea
              id="memo-body"
              ref={bodyRef}
              className="textarea"
              value={draft.body}
              placeholder={'下周六记得带耳机\n放在书包侧袋'}
              aria-invalid={showError && !bodyValid}
              aria-describedby={showError && !bodyValid ? 'memo-body-error' : undefined}
              onChange={(e) => setDraft((d) => ({ ...d, body: e.target.value }))}
              onBlur={() => setShowError(true)}
            />
            {showError && !bodyValid ? (
              <p className="err" id="memo-body-error" role="alert">
                正文不能为空
              </p>
            ) : null}
            <p className="hint">备忘里的日期只是正文，不会变成日程。</p>
          </div>
        </section>
        </div>

        <div className="save-bar">
          <button type="button" className="btn-primary" disabled={saving} onClick={handleSave}>
            {saving ? '保存中…' : '保存'}
          </button>
          {saveError ? <p className="err">{saveError}</p> : null}
          {!isCreate ? (
            <div className="sheet-actions">
              <button type="button" className="btn-danger" onClick={handleDelete} disabled={saving}>
                {confirmDelete ? '再次点击确认删除' : '删除这条备忘'}
              </button>
              {confirmDelete ? (
                <button type="button" className="btn-plain" onClick={() => setConfirmDelete(false)}>
                  取消
                </button>
              ) : null}
            </div>
          ) : null}
        </div>
      </section>
    </>
  );
}
