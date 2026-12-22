import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { cropGeometry, renderCrop } from '../lib/bg-crop';
import type { CropInput } from '../lib/bg-crop';
import { registerBackCloser } from '../lib/back';

interface Props {
  /** 刚选的照片（object URL） */
  src: string;
  /** 确认后交出方形 JPEG data URL */
  onPick: (dataUrl: string) => void;
  onCancel: () => void;
}

/** 封面输出边长：列表卡片、详情和桌面卡片都用这一张 */
const COVER_EDGE = 800;

/**
 * 给纪念日封面裁剪：方形取景框，拖动选位置、滑块缩放。
 * 几何计算和渲染复用背景裁剪那套（lib/bg-crop.ts），样式沿用 .bgcrop。
 */
export function CoverCropper({ src, onPick, onCancel }: Props) {
  const [image, setImage] = useState<HTMLImageElement | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [size, setSize] = useState(0);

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
      setImage(img);
      setZoom(1);
      setOffset({ x: 0, y: 0 });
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
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !saving) onCancel();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onCancel, saving]);

  useEffect(
    () =>
      registerBackCloser(() => {
        if (!saving) onCancel();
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
      offsetX: offset.x,
      offsetY: offset.y,
    });
  }, [image, size, zoom, offset.x, offset.y]);

  useEffect(() => {
    maxOffsetRef.current = { x: geometry?.maxOffsetX ?? 0, y: geometry?.maxOffsetY ?? 0 };
  }, [geometry]);

  function handlePointerDown(event: React.PointerEvent<HTMLDivElement>) {
    if (!image || saving) return;
    event.currentTarget.setPointerCapture?.(event.pointerId);
    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      baseX: geometry?.offsetX ?? 0,
      baseY: geometry?.offsetY ?? 0,
    };
  }

  function handlePointerMove(event: React.PointerEvent<HTMLDivElement>) {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId || !image) return;
    const limit = maxOffsetRef.current;
    const clamp = (value: number, max: number) => Math.min(max, Math.max(-max, value));
    setOffset({
      x: clamp(drag.baseX + (event.clientX - drag.startX), limit.x),
      y: clamp(drag.baseY + (event.clientY - drag.startY), limit.y),
    });
  }

  function handlePointerEnd(event: React.PointerEvent<HTMLDivElement>) {
    const drag = dragRef.current;
    if (drag && drag.pointerId === event.pointerId) dragRef.current = null;
  }

  function handleConfirm() {
    if (!image || size <= 0) return;
    setSaving(true);
    setError(null);
    const input: CropInput = {
      imageWidth: image.naturalWidth || image.width,
      imageHeight: image.naturalHeight || image.height,
      frameWidth: size,
      frameHeight: size,
      zoom,
      offsetX: offset.x,
      offsetY: offset.y,
    };
    try {
      onPick(renderCrop(image, input, COVER_EDGE, 0.82));
    } catch (e) {
      setError(e instanceof Error ? e.message : '封面处理失败，换一张试试');
      setSaving(false);
    }
  }

  if (typeof document === 'undefined') return null;
  return createPortal(
    <div className="bgcrop" role="dialog" aria-modal="true" aria-label="裁剪封面">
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
        <p className="bgcrop-hint">拖动图片，选择卡片和列表里要显示的那一块。</p>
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
