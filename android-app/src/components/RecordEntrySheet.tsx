import { useEffect, useRef, useState } from 'react';
import type { ChangeEvent } from 'react';
import { useDialogFocus } from '../hooks/useDialogFocus';
import { formatMD, fromISO, isValidISODate } from '../lib/date';
import { newId } from '../lib/id';
import { fileToPhoto, RECORD_PHOTO_OPTIONS } from '../lib/photo';
import { photoSaveName } from '../lib/photo-save';
import { MAX_RECORD_PHOTOS } from '../lib/records';
import type { RecordEntry, RecordSection } from '../types';
import { MomentsIcon } from './Icons';
import { PhotoViewer } from './PhotoViewer';

interface Props {
  section: RecordSection;
  initial: RecordEntry | null;
  today: string;
  onClose: () => void;
  onSaved: (entry: RecordEntry) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
}

export function RecordEntrySheet({ section, initial, today, onClose, onSaved, onDelete }: Props) {
  const [date, setDate] = useState(initial?.date ?? today);
  const [valueText, setValueText] = useState(
    initial && initial.value !== null ? String(initial.value) : '',
  );
  const [text, setText] = useState(initial?.text ?? '');
  const [photos, setPhotos] = useState<string[]>(initial?.photos ?? []);
  const [processing, setProcessing] = useState(false);
  const [progressText, setProgressText] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  /** 点开某张照片全屏看（下标） */
  const [zoom, setZoom] = useState<number | null>(null);
  const sheetRef = useRef<HTMLElement | null>(null);
  const dateRef = useRef<HTMLInputElement | null>(null);
  const textRef = useRef<HTMLTextAreaElement | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const isCreate = !initial;

  useDialogFocus(sheetRef, dateRef);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      // 大图开着时，Esc 只关大图
      if (event.key === 'Escape' && zoom === null) onClose();
    };
    document.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = prev;
    };
  }, [onClose, zoom]);

  async function handleFiles(event: ChangeEvent<HTMLInputElement>) {
    const picked = Array.from(event.target.files ?? []);
    event.target.value = '';
    if (picked.length === 0) return;
    const room = MAX_RECORD_PHOTOS - photos.length;
    if (room <= 0) {
      setError(`一条记录最多 ${MAX_RECORD_PHOTOS} 张照片`);
      return;
    }
    const toAdd = picked.slice(0, room);
    setProcessing(true);
    setError(null);
    try {
      const added: string[] = [];
      for (let i = 0; i < toAdd.length; i += 1) {
        setProgressText(`正在处理第 ${i + 1}/${toAdd.length} 张…`);
        added.push(await fileToPhoto(toAdd[i], RECORD_PHOTO_OPTIONS));
        // 让出主线程，给 WebView 回收上一张的临时对象与纹理缓存
        await new Promise((r) => setTimeout(r, 30));
      }
      setPhotos((prev) => [...prev, ...added].slice(0, MAX_RECORD_PHOTOS));
      if (picked.length > room) setError(`一条记录最多 ${MAX_RECORD_PHOTOS} 张，多出来的没有加。`);
    } catch (e) {
      setError(e instanceof Error ? e.message : '照片处理失败，换一张试试');
    } finally {
      setProcessing(false);
      setProgressText('');
    }
  }

  function removePhoto(index: number) {
    setPhotos((prev) => prev.filter((_, i) => i !== index));
  }

  async function handleSave() {
    if (!isValidISODate(date)) {
      setError('选一个有效日期');
      dateRef.current?.focus();
      return;
    }
    const trimmed = valueText.trim();
    let value: number | null = null;
    if (trimmed !== '') {
      const parsed = Number(trimmed.replace(',', '.'));
      if (!Number.isFinite(parsed)) {
        setError('数值只能填数字，留空也可以');
        return;
      }
      value = parsed;
    }
    if (value === null && photos.length === 0 && text.trim() === '') {
      setError('记点什么都行：一个数值、一张照片，或一句话');
      textRef.current?.focus();
      return;
    }
    const now = Date.now();
    const entry: RecordEntry = {
      id: initial?.id ?? newId(),
      sectionId: section.id,
      date,
      value,
      text: text.trim(),
      photos,
      createdAt: initial?.createdAt ?? now,
      deletedAt: initial?.deletedAt ?? null,
      updatedAt: now,
    };
    setSaving(true);
    setError(null);
    try {
      await onSaved(entry);
    } catch (e) {
      setError(e instanceof Error ? e.message : '保存失败，请重试');
      setSaving(false);
    }
  }

  async function handleDelete() {
    if (!initial) return;
    if (!confirmDelete) {
      setConfirmDelete(true);
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await onDelete(initial.id);
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : '删除失败，请重试');
      setSaving(false);
      setConfirmDelete(false);
    }
  }

  const dateText = formatMD(isValidISODate(date) ? date : today);
  const unitHint = section.unit ? `单位 ${section.unit}` : '选填';

  return (
    <>
      <div className="backdrop" onClick={onClose} />
      <section
        ref={sheetRef}
        className="sheet"
        role="dialog"
        aria-modal="true"
        aria-label={isCreate ? '记一笔' : '编辑记录'}
      >
        <div className="sheet-head">
          <span className="sheet-title">{isCreate ? '记一笔' : '编辑记录'}</span>
          <div className="sheet-head-actions">
            <span className="sheet-head-note">{section.title}</span>
            <button type="button" className="sheet-close" onClick={onClose} aria-label="关闭">
              ✕
            </button>
          </div>
        </div>

        <div className="sheet-body">
          <section className="sheet-section">
            <h2 className="sec-head">
              <span className="sec-num">01</span>
              <span className="sec-name">日期与数值</span>
            </h2>
            <div className="field-row">
              <div className="field">
                <label className="field-label" htmlFor="record-date">
                  日期
                </label>
                <input
                  id="record-date"
                  ref={dateRef}
                  className="text-input"
                  type="date"
                  value={date}
                  onChange={(event) => setDate(event.target.value)}
                />
              </div>
              <div className="field">
                <label className="field-label" htmlFor="record-value">
                  数值（{unitHint}）
                </label>
                <input
                  id="record-value"
                  className="text-input"
                  type="number"
                  inputMode="decimal"
                  step="any"
                  value={valueText}
                  placeholder={section.unit || '选填'}
                  onChange={(event) => setValueText(event.target.value)}
                />
              </div>
            </div>
          </section>

          <section className="sheet-section">
            <h2 className="sec-head">
              <span className="sec-num">02</span>
              <span className="sec-name">照片</span>
              <span className="sec-note">
                {photos.length}/{MAX_RECORD_PHOTOS}
              </span>
            </h2>

            <div className="entry-photos">
              {photos.map((photo, index) => (
                <div className="entry-photo" key={index}>
                  <button
                    type="button"
                    className="entry-photo-open"
                    onClick={() => setZoom(index)}
                    aria-label={`放大看第 ${index + 1} 张照片`}
                  >
                    <img src={photo} alt={`照片 ${index + 1}`} />
                  </button>
                  <button
                    type="button"
                    className="entry-photo-remove"
                    onClick={() => removePhoto(index)}
                    aria-label={`移除第 ${index + 1} 张照片`}
                  >
                    ✕
                  </button>
                </div>
              ))}
              {photos.length < MAX_RECORD_PHOTOS ? (
                <button
                  type="button"
                  className="entry-photo-add"
                  disabled={processing}
                  onClick={() => fileRef.current?.click()}
                >
                  <MomentsIcon className="entry-photo-add-icon" />
                  <span>{processing ? progressText || '处理中…' : '加照片'}</span>
                </button>
              ) : null}
            </div>

            <input
              ref={fileRef}
              type="file"
              accept="image/*"
              multiple
              hidden
              onChange={handleFiles}
            />
            <p className="hint">照片会压缩后保存在本机，不会上传。</p>
          </section>

          <section className="sheet-section">
            <h2 className="sec-head">
              <span className="sec-num">03</span>
              <span className="sec-name">文字</span>
            </h2>
            <div className="field">
              <label className="field-label" htmlFor="record-text">
                今天的变化（选填）
              </label>
              <textarea
                ref={textRef}
                id="record-text"
                className="textarea record-text-input"
                value={text}
                placeholder="剪了多少、练了什么、感觉怎么样…"
                onChange={(event) => setText(event.target.value)}
              />
            </div>
          </section>

          {error ? (
            <p className="err" role="alert">
              {error}
            </p>
          ) : null}
        </div>

        <div className="save-bar">
          <div className="preview">
            {dateText} · {photos.length > 0 ? `${photos.length} 张照片` : '没有照片'}
          </div>
          <button
            type="button"
            className="btn-primary"
            disabled={saving || processing}
            onClick={handleSave}
          >
            {saving ? '保存中…' : '保存'}
          </button>
          {!isCreate ? (
            <div className="sheet-actions">
              <button type="button" className="btn-danger" onClick={handleDelete} disabled={saving}>
                {confirmDelete ? '再次点击确认删除' : '删除这条记录'}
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

      {zoom !== null && photos[zoom] ? (
        <PhotoViewer
          src={photos[zoom]}
          name={photoSaveName(fromISO(date).getTime(), zoom, photos[zoom])}
          onClose={() => setZoom(null)}
        />
      ) : null}
    </>
  );
}