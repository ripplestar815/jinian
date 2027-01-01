import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { registerBackCloser } from '../lib/back';
import { cropGeometry, displayAspects, outputEdge, renderCrop } from '../lib/bg-crop';
import type { CropInput } from '../lib/bg-crop';
import { subscribeViewport } from '../lib/viewport';

export type CropTarget = 'wide' | 'tall';

interface Props {
  /** 刚选的图片（object URL） */
  src: string;
  /** 这次裁的是横屏还是竖屏背景 */
  target: CropTarget;
  /** 确认后交出的 data URL；写存储失败时要 throw，组件会压一档再试 */
  onPick: (dataUrl: string) => Promise<void>;
  onCancel: () => void;
}

/** 预览框最多占屏幕的比例 */
const MAX_FRAME_W_RATIO = 0.9;
const MAX_FRAME_H_RATIO = 0.56;
const MAX_FRAME_W = 560;

/**
 * 选完背景图后的裁剪界面：拖动选位置、滑块缩放，确认后按目标方向的屏幕
 * 物理像素把这一块渲染成 JPEG 存下来。横屏、竖屏各走一次，互不影响。
 */
export function BackgroundCropper({ src, target, onPick, onCancel }: Props) {
  const [image, setImage] = useState<HTMLImageElement | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [frame, setFrame] = useState({ width: 0, height: 0 });
  /** 背景实际铺满的区域（.app 容器），输出分辨率按它算，不受预览框大小影响 */
  const [appSize, setAppSize] = useState({ width: 0, height: 0 });

  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    baseX: number;
    baseY: number;
  } | null>(null);
  const maxOffsetRef = useRef({ x: 0, y: 0 });

  // 解码图片；换图时重置裁剪状态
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

  // 预览框按目标方向的宽高比塞进屏幕中间
  useLayoutEffect(() => {
    const measure = () => {
      const app = document.querySelector('.app');
      const rect = app?.getBoundingClientRect();
      const appWidth = rect && rect.width > 0 ? rect.width : window.innerWidth;
      const appHeight = rect && rect.height > 0 ? rect.height : window.innerHeight;
      if (rect && rect.width > 0 && rect.height > 0) {
        setAppSize({ width: rect.width, height: rect.height });
      } else {
        setAppSize({ width: window.innerWidth, height: window.innerHeight });
      }
      const aspect = displayAspects(appWidth, appHeight)[target];
      const availW = Math.min(window.innerWidth * MAX_FRAME_W_RATIO, MAX_FRAME_W);
      const availH = window.innerHeight * MAX_FRAME_H_RATIO;
      let width = availW;
      let height = width / aspect;
      if (height > availH) {
        height = availH;
        width = height * aspect;
      }
      setFrame({ width: Math.round(width), height: Math.round(height) });
    };
    measure();
    return subscribeViewport(measure);
  }, [target]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !saving) onCancel();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onCancel, saving]);

  // 系统返回 / 侧滑 = 取消裁剪（否则会被当成「回今天」把裁剪丢在半路）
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
    if (!image || !frame.width || !frame.height) return null;
    return cropGeometry({
      imageWidth: image.naturalWidth || image.width,
      imageHeight: image.naturalHeight || image.height,
      frameWidth: frame.width,
      frameHeight: frame.height,
      zoom,
      offsetX: offset.x,
      offsetY: offset.y,
    });
  }, [image, frame.width, frame.height, zoom, offset.x, offset.y]);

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

  async function handleConfirm() {
    if (!image || !frame.width || !frame.height) return;
    setSaving(true);
    setError(null);
    const input: CropInput = {
      imageWidth: image.naturalWidth || image.width,
      imageHeight: image.naturalHeight || image.height,
      frameWidth: frame.width,
      frameHeight: frame.height,
      zoom,
      offsetX: offset.x,
      offsetY: offset.y,
    };
    // 分辨率按背景实际区域算（一屏物理像素），预览框小也不影响清晰度
    const edge = outputEdge(
      Math.max(appSize.width, appSize.height) || frame.width,
      Math.min(appSize.width, appSize.height) || frame.height,
      window.devicePixelRatio,
    );
    try {
      let dataUrl = renderCrop(image, input, edge, 0.92);
      try {
        await onPick(dataUrl);
      } catch {
        // localStorage 配额大约 5MB，大图存不下就压一档再试一次
        dataUrl = renderCrop(image, input, Math.round(edge * 0.7), 0.82);
        await onPick(dataUrl);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : '背景图处理失败，换一张试试');
    } finally {
      setSaving(false);
    }
  }

  // 挂到 body 上：设置页的 .view 带 transform，会让 position: fixed 相对它定位，
  // 而且底部导航的层级会盖住弹层，用 portal 才能稳稳铺满整屏。
  if (typeof document === 'undefined') return null;
  return createPortal(
    <div className="bgcrop" role="dialog" aria-modal="true" aria-label="选择背景区域">
      <div className="bgcrop-head">
        <span className="bgcrop-title">{target === 'wide' ? '横屏背景' : '竖屏背景'}</span>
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
          style={{ width: frame.width || 1, height: frame.height || 1 }}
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
                left: (frame.width - geometry.drawWidth) / 2 + geometry.offsetX,
                top: (frame.height - geometry.drawHeight) / 2 + geometry.offsetY,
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
          {target === 'wide'
            ? '拖动图片，选择平板横屏时要显示的部分。'
            : '拖动图片，选择竖屏时要显示的部分。'}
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
            onClick={() => void handleConfirm()}
            disabled={!image || saving}
          >
            {saving ? '处理中…' : '用它做背景'}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
