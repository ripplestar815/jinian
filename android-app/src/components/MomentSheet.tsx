import { useEffect, useRef, useState } from 'react';
import type { ChangeEvent } from 'react';
import { useDialogFocus } from '../hooks/useDialogFocus';
import { formatMD, formatYMD, toISO } from '../lib/date';
import { newId } from '../lib/id';
import { MAX_MOMENT_PHOTOS, momentPhotos } from '../lib/moments';
import { fileToPhoto } from '../lib/photo';
import { photoSaveName } from '../lib/photo-save';
import { CoverCropper } from './CoverCropper';
import type { CoverCropResult } from './CoverCropper';
import { MomentsIcon } from './Icons';
import { PhotoViewer } from './PhotoViewer';
import type { Moment } from '../types';

interface Props {
  initial: Moment | null;
  onClose: () => void;
  onSaved: (moment: Moment, isNew: boolean) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
}

export function MomentSheet({ initial, onClose, onSaved, onDelete }: Props) {
  /** 打开已有的随感先看预览，点「编辑」才进表单；新建直接进表单 */
  const [mode, setMode] = useState<'view' | 'edit'>(() => (initial ? 'view' : 'edit'));
  const [photos, setPhotos] = useState<string[]>(() => (initial ? momentPhotos(initial) : []));
  const [note, setNote] = useState(initial?.note ?? '');
  const [cover, setCover] = useState<string | null>(() => initial?.cover ?? null);
  /** 正在裁剪的封面源图（固定用第一张照片） */
  const [coverCropSrc, setCoverCropSrc] = useState<string | null>(null);
  const [processing, setProcessing] = useState(false);
  const [progressText, setProgressText] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  /** 点开某张照片全屏看（存的是它在 photos 里的下标） */
  const [zoom, setZoom] = useState<number | null>(null);
  const sheetRef = useRef<HTMLElement | null>(null);
  const photoButtonRef = useRef<HTMLButtonElement | null>(null);
  const editButtonRef = useRef<HTMLButtonElement | null>(null);
  const noteRef = useRef<HTMLTextAreaElement | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const coverChipRef = useRef<HTMLButtonElement | null>(null);
  const wasCroppingRef = useRef(false);
  const isCreate = !initial;
  const editing = mode === 'edit';

  // 裁剪浮层自带焦点循环（data-focus-trap="own"）；这里不要跟着它反复开关自动聚焦，
  // 否则裁剪确认/取消后会把焦点重新塞进「感受」输入框、在安卓上弹出软键盘
  useDialogFocus(sheetRef, editing ? (isCreate ? photoButtonRef : noteRef) : editButtonRef);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      // 裁剪浮层开着时 Esc 由 CoverCropper 自己处理，别连整个随感面板一起关掉
      if (coverCropSrc) return;
      // 先关大图，再关面板
      if (zoom !== null) {
        setZoom(null);
        return;
      }
      onClose();
    };
    document.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = prev;
    };
  }, [onClose, zoom, coverCropSrc]);

  // 裁剪层关闭后把焦点还回「裁剪封面」按钮，键盘/读屏不至于掉到页面底部
  useEffect(() => {
    const wasCropping = wasCroppingRef.current;
    wasCroppingRef.current = coverCropSrc !== null;
    if (wasCropping && coverCropSrc === null) coverChipRef.current?.focus();
  }, [coverCropSrc]);

  async function handleFiles(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.target.files ?? []);
    event.target.value = '';
    if (files.length === 0) return;
    const room = MAX_MOMENT_PHOTOS - photos.length;
    if (room <= 0) {
      setError(`一篇随感最多 ${MAX_MOMENT_PHOTOS} 张照片`);
      return;
    }
    const picked = files.slice(0, room);
    setProcessing(true);
    setError(files.length > room ? `一篇随感最多 ${MAX_MOMENT_PHOTOS} 张，多出来的没有加。` : null);
    try {
      const added: string[] = [];
      for (let i = 0; i < picked.length; i += 1) {
        setProgressText(`正在处理第 ${i + 1}/${picked.length} 张…`);
        added.push(await fileToPhoto(picked[i]));
        // 让出主线程，给 WebView 回收上一张的临时对象与纹理缓存
        await new Promise((r) => setTimeout(r, 30));
      }
      setPhotos((prev) => [...prev, ...added].slice(0, MAX_MOMENT_PHOTOS));
    } catch (e) {
      setError(e instanceof Error ? e.message : '照片处理失败，换一张试试');
    } finally {
      setProcessing(false);
      setProgressText('');
    }
  }

  function removePhoto(index: number) {
    setPhotos((prev) => prev.filter((_, i) => i !== index));
    if (index === 0) {
      setCover(null);
    }
    setError(null);
  }

  function startCoverCrop() {
    const photo = photos[0];
    if (!photo) {
      setError('先添加照片，再裁剪封面');
      return;
    }
    setCoverCropSrc(photo);
  }

  function handleCoverCropped(result: CoverCropResult) {
    setCover(result.dataUrl);
    setCoverCropSrc(null);
  }

  async function handleSave() {
    if (photos.length === 0) {
      setError('先选一张照片');
      photoButtonRef.current?.focus();
      return;
    }
    const now = Date.now();
    const moment: Moment = {
      id: initial?.id ?? newId(),
      photo: photos[0],
      photos,
      note: note.trim(),
      cover: cover && cover.length > 0 ? cover : null,
      createdAt: initial?.createdAt ?? now,
      deletedAt: initial?.deletedAt ?? null,
      updatedAt: now,
    };
    setSaving(true);
    setError(null);
    try {
      await onSaved(moment, isCreate);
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
    try {
      await onDelete(initial.id);
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : '删除失败，请重试');
      setSaving(false);
      setConfirmDelete(false);
    }
  }

  const dateText = initial ? formatMD(toISO(new Date(initial.createdAt))) : formatMD(toISO(new Date()));

  /** 预览的落款：记下这一刻的日期和时刻 */
  const writtenAt = (() => {
    if (!initial) return '';
    const d = new Date(initial.createdAt);
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    return `${formatYMD(toISO(d))} ${hh}:${mm}`;
  })();

  // 预览：照片、想说的话、落款；想改再点「编辑」进表单
  if (!editing && initial) {
    return (
      <>
        <div className="backdrop" onClick={onClose} />
        <section
          ref={sheetRef}
          className="sheet moment-view"
          role="dialog"
          aria-modal="true"
          aria-label="查看随感"
        >
          <div className="sheet-head">
            <span className="sheet-title">随感</span>
            <div className="sheet-head-actions">
              <button type="button" className="sheet-close" onClick={onClose} aria-label="关闭">
                ✕
              </button>
            </div>
          </div>

          <div className="sheet-body moment-view-body">
            <div className="moment-view-stage">
              <span className="moment-view-tape" aria-hidden="true" />
              <button
                type="button"
                className="moment-view-photo"
                onClick={() => setZoom(0)}
                aria-label="放大看这张照片"
              >
                {photos[0] ? (
                  <img src={photos[0]} alt="" />
                ) : (
                  <MomentsIcon className="moment-photo-fallback" />
                )}
              </button>
              {photos.length > 1 ? (
                <div className="moment-view-thumbs">
                  {photos.slice(1).map((photo, index) => (
                    <button
                      key={`${index}-${photo.slice(-16)}`}
                      type="button"
                      className="moment-view-thumb"
                      onClick={() => setZoom(index + 1)}
                      aria-label={`放大看第 ${index + 2} 张照片`}
                    >
                      <img src={photo} alt="" loading="lazy" decoding="async" />
                    </button>
                  ))}
                </div>
              ) : null}
            </div>

            {note.trim() ? (
              <p className="moment-view-note">{note}</p>
            ) : (
              <p className="moment-view-note is-empty">这一篇只留了照片。</p>
            )}

            <p className="moment-view-date">{writtenAt}</p>
          </div>

          <div className="save-bar moment-view-bar">
            <div className="preview">
              {photos.length} 张照片 · {dateText}
            </div>
            <button
              ref={editButtonRef}
              type="button"
              className="btn-primary"
              onClick={() => setMode('edit')}
            >
              编辑
            </button>
            <div className="sheet-actions">
              <button type="button" className="btn-danger" onClick={handleDelete} disabled={saving}>
                {confirmDelete ? '再次点击确认删除' : '删除这篇随感'}
              </button>
              {confirmDelete ? (
                <button type="button" className="btn-plain" onClick={() => setConfirmDelete(false)}>
                  取消
                </button>
              ) : null}
            </div>
          </div>
        </section>

        {zoom !== null && photos[zoom] ? (
          <PhotoViewer
            src={photos[zoom]}
            name={photoSaveName(initial.createdAt, zoom, photos[zoom])}
            onClose={() => setZoom(null)}
          />
        ) : null}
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
        aria-label={isCreate ? '新建随感' : '编辑随感'}
      >
        <div className="sheet-head">
          <span className="sheet-title">{isCreate ? '新建随感' : '编辑随感'}</span>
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
              <span className="sec-name">照片</span>
              <span className="sec-note">
                {photos.length > 0 ? `${photos.length}/${MAX_MOMENT_PHOTOS}` : dateText}
              </span>
            </h2>

            {photos.length > 0 ? (
              <div className="entry-photos moment-photos">
                {photos.map((photo, index) => (
                  <div className="entry-photo" key={`${index}-${photo.slice(-16)}`}>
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
                {photos.length < MAX_MOMENT_PHOTOS ? (
                  <button
                    ref={photoButtonRef}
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
            ) : (
              <button
                ref={photoButtonRef}
                type="button"
                className="photo-pick"
                disabled={processing}
                onClick={() => fileRef.current?.click()}
              >
                <MomentsIcon className="photo-pick-icon" />
                <span>{processing ? progressText || '正在处理照片…' : '从相册选择照片（可多选）'}</span>
              </button>
            )}

            <input
              ref={fileRef}
              type="file"
              accept="image/*"
              multiple
              hidden
              onChange={handleFiles}
            />

            {error ? (
              <p className="err" role="alert">
                {error}
              </p>
            ) : null}
            <p className="hint">
              一篇最多 {MAX_MOMENT_PHOTOS} 张；照片会压缩后保存在本机，不会上传。
            </p>
          </section>

          <section className="sheet-section">
            <h2 className="sec-head">
              <span className="sec-num">02</span>
              <span className="sec-name">封面</span>
              <span className="sec-note">{cover ? '已自定义裁剪' : '默认用第 1 张'}</span>
            </h2>

            {photos.length > 0 ? (
              <div className="moment-cover-row">
                <button
                  type="button"
                  className="cover-option moment-cover-current"
                  aria-label="裁剪封面"
                  onClick={startCoverCrop}
                >
                  <img src={cover && cover.length > 0 ? cover : photos[0]} alt="" />
                </button>
                <div className="moment-cover-side">
                  <div className="chips">
                    <button
                      ref={coverChipRef}
                      type="button"
                      className="chip"
                      onClick={startCoverCrop}
                    >
                      裁剪封面
                    </button>
                    {cover ? (
                      <button type="button" className="chip" onClick={() => setCover(null)}>
                        恢复默认
                      </button>
                    ) : null}
                  </div>
                  <p className="hint">
                    默认用第 1 张照片做封面，裁成方形后随感墙会用这一张。
                  </p>
                </div>
              </div>
            ) : (
              <p className="hint">先从上面添加照片，再裁剪封面。</p>
            )}
          </section>

          <section className="sheet-section">
            <h2 className="sec-head">
              <span className="sec-num">03</span>
              <span className="sec-name">感受</span>
            </h2>
            <div className="field">
              <label className="field-label" htmlFor="moment-note">
                想说的话（选填）
              </label>
              <textarea
                ref={noteRef}
                id="moment-note"
                className="textarea moment-note-input"
                value={note}
                placeholder="此刻的光、声音、心情…"
                onChange={(event) => setNote(event.target.value)}
              />
            </div>
          </section>
        </div>

        <div className="save-bar">
          <div className="preview">
            {dateText} · {photos.length > 0 ? `${photos.length} 张照片` : '还没有照片'}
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
                {confirmDelete ? '再次点击确认删除' : '删除这条随感'}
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
          name={photoSaveName(initial?.createdAt ?? Date.now(), zoom, photos[zoom])}
          onClose={() => setZoom(null)}
        />
      ) : null}

      {coverCropSrc ? (
        <CoverCropper
          src={coverCropSrc}
          onPick={handleCoverCropped}
          onCancel={() => setCoverCropSrc(null)}
        />
      ) : null}
    </>
  );
}