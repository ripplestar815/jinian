import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { clampCropZoom, cropGeometry, renderCrop, renderSourceImage } from '../lib/bg-crop';
import type { CropInput } from '../lib/bg-crop';
import { registerBackCloser } from '../lib/back';
import { subscribeViewport } from '../lib/viewport';
import type { AnniversaryCoverCrop } from '../types';

export interface CoverCropResult {
  /** 裁剪后的 800×800 方形 JPEG data URL */
  dataUrl: string;
  /** 归一化裁剪参数，下次重新调整时恢复 */
  crop: AnniversaryCoverCrop;
  /** 新选原图时生成的完整压缩副本；重新裁剪已有原图时不重复生成 */
  source?: string;
}

interface Props {
  /** 要裁剪的图片（新选的 object URL，或已保存的封面原图） */
  src: string;
  /** 已有照片重新裁剪时，恢复上次的缩放与位置 */
  initialCrop?: AnniversaryCoverCrop | null;
  /** 确认时是否同时生成完整原图压缩副本（只有新选照片需要） */
  needSource?: boolean;
  /** 旧版照片封面没有保存原图，只能缩放/挪动当前方形画面 */
  legacy?: boolean;
  onPick: (result: CoverCropResult) => void;
  onCancel: () => void;
}

/** 封面输出边长：列表卡片、详情和桌面卡片都用这一张 */
const COVER_EDGE = 800;
/** 保留的完整原图长边：以后重新调整显示区域时还有足够像素可用 */
const SOURCE_EDGE = 2000;

/**
 * 给纪念日封面裁剪：方形取景框，拖动选位置、滑块缩放。
 * 几何计算和渲染复用背景裁剪那套（lib/bg-crop.ts），样式沿用 .bgcrop。
 * 偏移按取景框比例保存，换屏幕尺寸或重新打开时位置保持一致。
 */
export function CoverCropper({
  src,
  initialCrop,
  needSource = false,
  legacy = false,
  onPick,
  onCancel,
}: Props) {
  const [image, setImage] = useState<HTMLImageElement | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [zoom, setZoom] = useState(() => clampCropZoom(initialCrop?.zoom ?? 1));
  /** 归一化偏移：x 相对取景框宽度、y 相对取景框高度 */
  const [offset, setOffset] = useState({ x: initialCrop?.x ?? 0, y: initialCrop?.y ?? 0 });
  const [size, setSize] = useState(0);
  const dialogRef = useRef<HTMLDivElement | null>(null);

  const initialCropRef = useRef(initialCrop);
  initialCropRef.current = initialCrop;
  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    baseX: number;
    baseY: number;
  } | null>(null);
  const maxOffsetRef = useRef({ x: 0, y: 0 });

  useEffect(() => {
    let alive = true;
    const img = new Image();
    img.onload = () => {
      if (!alive) return;
      const seed = initialCropRef.current;
      setImage(img);
      setZoom(clampCropZoom(seed?.zoom ?? 1));
      setOffset({ x: seed?.x ?? 0, y: seed?.y ?? 0 });
      setError(null);
    };
    img.onerror = () => {
      if (alive) setError('这张图片读不出来，换一张试试');
    };
    img.src = src;
    return () => {
      alive = false;
    };
  }, [src]);

  useLayoutEffect(() => {
    const measure = () => {
      const side = Math.round(Math.min(window.innerWidth * 0.86, window.innerHeight * 0.56, 420));
      setSize(Math.max(1, side));
    };
    measure();
    return subscribeViewport(measure);
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !saving) onCancel();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onCancel, saving]);

  useEffect(() => {
    // 浮层打开时把焦点移进来，别留在背后的编辑表单里
    dialogRef.current?.focus();
  }, []);

  // 裁剪层自己管 Tab 循环（不依赖背后面板，浏览器/外接键盘也能在层内切换控件）
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Tab') return;
      const dialog = dialogRef.current;
      if (!dialog) return;
      const items = Array.from(
        dialog.querySelectorAll<HTMLElement>(
          'button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      ).filter((el) => el.getClientRects().length > 0);
      if (items.length === 0) return;
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;
      if (event.shiftKey) {
        if (!dialog.contains(active) || active === first) {
          event.preventDefault();
          last.focus();
        }
      } else if (!dialog.contains(active) || active === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKeyDown, true);
    return () => document.removeEventListener('keydown', onKeyDown, true);
  }, []);

  useEffect(
    () =>
      registerBackCloser(() => {
        if (saving) return false;
        onCancel();
        return true;
      }),
    [onCancel, saving],
  );

  const geometry = useMemo(() => {
    if (!image || size <= 0) return null;
    return cropGeometry({
      imageWidth: image.naturalWidth || image.width,
      imageHeight: image.naturalHeight || image.height,
      frameWidth: size,
      frameHeight: size,
      zoom,
      offsetX: offset.x * size,
      offsetY: offset.y * size,
    });
  }, [image, size, zoom, offset.x, offset.y]);

  useEffect(() => {
    maxOffsetRef.current = {
      x: size > 0 ? (geometry?.maxOffsetX ?? 0) / size : 0,
      y: size > 0 ? (geometry?.maxOffsetY ?? 0) / size : 0,
    };
  }, [geometry, size]);

  function handlePointerDown(event: React.PointerEvent<HTMLDivElement>) {
    if (!image || saving) return;
    event.currentTarget.setPointerCapture?.(event.pointerId);
    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      baseX: size > 0 && geometry ? geometry.offsetX / size : offset.x,
      baseY: size > 0 && geometry ? geometry.offsetY / size : offset.y,
    };
  }

  function handlePointerMove(event: React.PointerEvent<HTMLDivElement>) {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId || !image || size <= 0) return;
    const limit = maxOffsetRef.current;
    const clamp = (value: number, max: number) => Math.min(max, Math.max(-max, value));
    setOffset({
      x: clamp(drag.baseX + (event.clientX - drag.startX) / size, limit.x),
      y: clamp(drag.baseY + (event.clientY - drag.startY) / size, limit.y),
    });
  }

  function handlePointerEnd(event: React.PointerEvent<HTMLDivElement>) {
    const drag = dragRef.current;
    if (drag && drag.pointerId === event.pointerId) dragRef.current = null;
  }

  function handleConfirm() {
    if (!image || size <= 0 || !geometry) return;
    setSaving(true);
    setError(null);
    const input: CropInput = {
      imageWidth: image.naturalWidth || image.width,
      imageHeight: image.naturalHeight || image.height,
      frameWidth: size,
      frameHeight: size,
      zoom,
      offsetX: geometry.offsetX,
      offsetY: geometry.offsetY,
    };
    try {
      const result: CoverCropResult = {
        dataUrl: renderCrop(image, input, COVER_EDGE, 0.82),
        crop: {
          zoom: Math.round(clampCropZoom(zoom) * 100) / 100,
          x: Math.round((geometry.offsetX / size) * 1000) / 1000,
          y: Math.round((geometry.offsetY / size) * 1000) / 1000,
        },
      };
      if (needSource) result.source = renderSourceImage(image, SOURCE_EDGE, 0.85);
      onPick(result);
    } catch (e) {
      setError(e instanceof Error ? e.message : '封面处理失败，换一张试试');
      setSaving(false);
    }
  }

  if (typeof document === 'undefined') return null;
  return createPortal(
    <div
      ref={dialogRef}
      tabIndex={-1}
      className="bgcrop"
      role="dialog"
      aria-modal="true"
      aria-label="裁剪封面"
      data-focus-trap="own"
      onPointerDown={(event) => {
        // 点到取景框、提示文字等非控件区域时，焦点别掉回背后的编辑面板
        const target = event.target as HTMLElement | null;
        if (
          target &&
          !target.closest('button, input, textarea, select, a[href], [tabindex]:not([tabindex="-1"])')
        ) {
          dialogRef.current?.focus({ preventScroll: true });
        }
      }}
    >
      <div className="bgcrop-head">
        <span className="bgcrop-title">裁剪封面</span>
        <button
          type="button"
          className="bgcrop-close"
          onClick={onCancel}
          disabled={saving}
          aria-label="取消"
        >
          ✕
        </button>
      </div>

      <div className="bgcrop-stage">
        <div
          className="bgcrop-frame"
          style={{ width: size || 1, height: size || 1 }}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerEnd}
          onPointerCancel={handlePointerEnd}
        >
          {image && geometry ? (
            <img
              src={src}
              alt=""
              draggable={false}
              style={{
                left: (size - geometry.drawWidth) / 2 + geometry.offsetX,
                top: (size - geometry.drawHeight) / 2 + geometry.offsetY,
                width: geometry.drawWidth,
                height: geometry.drawHeight,
              }}
            />
          ) : null}
          <span className="bgcrop-grid" aria-hidden="true" />
        </div>
      </div>

      <div className="bgcrop-controls">
        <label className="bgcrop-zoom">
          <span>
            缩放 <b>{zoom.toFixed(1)}×</b>
          </span>
          <input
            type="range"
            min={1}
            max={4}
            step={0.05}
            value={zoom}
            disabled={!image || saving}
            onChange={(event) => setZoom(Number(event.target.value))}
          />
        </label>
        <p className="bgcrop-hint">
          {legacy
            ? '这张封面是旧版保存的方形图，只能缩放或挪动当前画面；想重新选原图哪一块，请点「取消」返回编辑页再点「更换照片」。'
            : '拖动图片，选择卡片和列表里要显示的那一块；保存后也能回来重新调整。'}
        </p>
        {error ? (
          <p className="bgcrop-err" role="alert">
            {error}
          </p>
        ) : null}
        <div className="bgcrop-actions">
          <button type="button" className="bgcrop-cancel" onClick={onCancel} disabled={saving}>
            取消
          </button>
          <button
            type="button"
            className="bgcrop-ok"
            onClick={handleConfirm}
            disabled={!image || saving}
          >
            {saving ? '处理中…' : '用它做封面'}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
