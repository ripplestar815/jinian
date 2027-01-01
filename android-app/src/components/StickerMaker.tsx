import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { ChangeEvent, PointerEvent as ReactPointerEvent } from 'react';
import { createPortal } from 'react-dom';
import { useDialogFocus } from '../hooks/useDialogFocus';
import { registerBackCloser } from '../lib/back';
import { fileToPhoto } from '../lib/photo';
import { newImageStickerId } from '../lib/sticker-store';
import type { CustomImageSticker } from '../lib/stickers';

interface Props {
  /** 传入已有照片贴纸时进入编辑模式，保存会更新原贴纸 */
  editing?: CustomImageSticker;
  /** 外部已选好照片文件时直接读入画布进入抠图（用于随感贴纸托盘一键做贴纸） */
  initialFile?: File | null;
  /** 非编辑模式下的保存按钮文案（如「保存并贴上」） */
  saveLabel?: string;
  onClose: () => void;
  onSaved: (sticker: CustomImageSticker) => Promise<void> | void;
}

type MakerTool = 'lasso' | 'wand' | 'erase' | 'pan';

interface Point {
  x: number;
  y: number;
}

interface CanvasSize {
  width: number;
  height: number;
}

interface Bounds {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

interface MaskSnapshot {
  width: number;
  height: number;
  alpha: Uint8ClampedArray;
}

interface PinchState {
  startDistance: number;
  startZoom: number;
  /** 捏合开始时双指中点下的画面归一化坐标，缩放后继续跟住手指 */
  focalU: number;
  focalV: number;
}

interface PanState {
  pointers: Map<number, Point>;
  mode: 'pan' | 'pinch';
  startPointer: Point;
  startLeft: number;
  startTop: number;
  pinch: PinchState | null;
}

const EDIT_MAX_EDGE = 840;
const DIE_CUT_RADIUS = 6;
const SAVE_MAX_EDGE = 512;
const MIN_ZOOM = 1;
const MAX_ZOOM = 4;
const UNDO_LIMIT = 12;

const TOOL_HINTS: Record<MakerTool, string> = {
  pan: '单指拖动画布，双指捏合缩放。要抠图时切到套索、魔棒或橡皮擦。',
  lasso: '沿轮廓画一圈并松手，圈内保留；要放大细节请切回「拖动画布」。',
  wand: '点背景去掉相近颜色，容差越大去掉得越多。',
  erase: '在预览上涂抹擦除边缘，擦多了可撤回。',
};

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('这张照片无法读取，换一张试试'));
    image.src = url;
  });
}

function smoothPath(points: readonly Point[], close: boolean): Path2D {
  const path = new Path2D();
  if (points.length === 0) return path;
  if (points.length === 1) {
    path.arc(points[0].x, points[0].y, 1.5, 0, Math.PI * 2);
    return path;
  }
  if (points.length === 2 && !close) {
    path.moveTo(points[0].x, points[0].y);
    path.lineTo(points[1].x, points[1].y);
    return path;
  }
  const mid = (a: Point, b: Point): Point => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
  if (close) {
    const first = mid(points[points.length - 1], points[0]);
    path.moveTo(first.x, first.y);
    for (let index = 0; index < points.length; index += 1) {
      const current = points[index];
      const next = points[(index + 1) % points.length];
      const end = mid(current, next);
      path.quadraticCurveTo(current.x, current.y, end.x, end.y);
    }
    path.closePath();
    return path;
  }
  path.moveTo(points[0].x, points[0].y);
  for (let index = 1; index < points.length - 1; index += 1) {
    const current = points[index];
    const next = points[index + 1];
    const end = mid(current, next);
    path.quadraticCurveTo(current.x, current.y, end.x, end.y);
  }
  const last = points[points.length - 1];
  path.lineTo(last.x, last.y);
  return path;
}

/** 把遮罩里的剪影往四周扩一圈暖白剪纸边，再叠上抠好的照片，得到透明底贴纸 */
function composeSticker(
  work: HTMLCanvasElement,
  mask: HTMLCanvasElement,
  radius: number,
): HTMLCanvasElement {
  const width = work.width;
  const height = work.height;

  const cut = document.createElement('canvas');
  cut.width = width;
  cut.height = height;
  const cutCtx = cut.getContext('2d');
  if (cutCtx) {
    cutCtx.drawImage(work, 0, 0);
    cutCtx.globalCompositeOperation = 'destination-in';
    cutCtx.drawImage(mask, 0, 0);
  }

  const silhouette = document.createElement('canvas');
  silhouette.width = width;
  silhouette.height = height;
  const silCtx = silhouette.getContext('2d');
  if (silCtx) {
    // 用实际裁剪后的像素生成剪影：重新编辑已透明的贴纸时，不会把透明区域也包成白块
    silCtx.drawImage(cut, 0, 0);
    silCtx.globalCompositeOperation = 'source-in';
    silCtx.fillStyle = '#fffdf6';
    silCtx.fillRect(0, 0, width, height);
  }

  const out = document.createElement('canvas');
  out.width = width;
  out.height = height;
  const ctx = out.getContext('2d');
  if (!ctx) return out;
  const steps = 20;
  for (let index = 0; index < steps; index += 1) {
    const angle = (index / steps) * Math.PI * 2;
    ctx.drawImage(silhouette, Math.cos(angle) * radius, Math.sin(angle) * radius);
  }
  ctx.drawImage(silhouette, 0, 0);
  ctx.drawImage(cut, 0, 0);
  return out;
}

function maskBounds(mask: HTMLCanvasElement, work?: HTMLCanvasElement): Bounds | null {
  const ctx = mask.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  const { width, height } = mask;
  const data = ctx.getImageData(0, 0, width, height).data;
  const workData =
    work && work.width === width && work.height === height
      ? work.getContext('2d', { willReadFrequently: true })?.getImageData(0, 0, width, height).data
      : null;
  let left = width;
  let top = height;
  let right = -1;
  let bottom = -1;
  for (let y = 0; y < height; y += 1) {
    const row = y * width * 4;
    for (let x = 0; x < width; x += 1) {
      if (data[row + x * 4 + 3] > 16 && (!workData || workData[row + x * 4 + 3] > 16)) {
        if (x < left) left = x;
        if (x > right) right = x;
        if (y < top) top = y;
        if (y > bottom) bottom = y;
      }
    }
  }
  if (right < 0 || bottom < 0) return null;
  return { left, top, right, bottom };
}

export function StickerMaker({ editing, initialFile = null, saveLabel, onClose, onSaved }: Props) {
  const [source, setSource] = useState<string | null>(null);
  const [workSize, setWorkSize] = useState<CanvasSize | null>(null);
  const [tool, setTool] = useState<MakerTool>('pan');
  const [brush, setBrush] = useState(34);
  const [tolerance, setTolerance] = useState(46);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [zoom, setZoom] = useState(1);
  const [stageSize, setStageSize] = useState<CanvasSize | null>(null);
  const [historyCount, setHistoryCount] = useState(0);
  const [panning, setPanning] = useState(false);

  const sheetRef = useRef<HTMLElement | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const initialLoadedRef = useRef(false);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const previewRef = useRef<HTMLCanvasElement | null>(null);
  const workRef = useRef<HTMLCanvasElement | null>(null);
  const maskRef = useRef<HTMLCanvasElement | null>(null);
  const composedRef = useRef<HTMLCanvasElement | null>(null);
  const historyRef = useRef<MaskSnapshot[]>([]);
  const lassoRef = useRef<Point[]>([]);
  const drawingRef = useRef<null | 'lasso' | 'brush'>(null);
  const panRef = useRef<PanState | null>(null);
  const zoomRef = useRef(1);
  const pinchFocusRef = useRef<{ u: number; v: number; x: number; y: number } | null>(null);
  const lastPointRef = useRef<Point | null>(null);
  const frameRef = useRef(0);

  useDialogFocus(sheetRef);

  // 系统返回 / 侧滑：只关抠图工坊，不穿透关掉设置页 / 随感或退出装饰态；保存中消费返回但不关闭
  const onCloseBackRef = useRef(onClose);
  onCloseBackRef.current = onClose;
  const savingRef = useRef(saving);
  savingRef.current = saving;
  useEffect(
    () =>
      registerBackCloser(() => {
        if (savingRef.current) return false;
        onCloseBackRef.current();
      }),
    [],
  );

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !saving) onClose();
    };
    document.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = prev;
    };
  }, [onClose, saving]);

  useEffect(
    () => () => {
      window.cancelAnimationFrame(frameRef.current);
    },
    [],
  );

  useEffect(() => {
    if (!editing) return;
    let alive = true;
    setBusy(true);
    setError(null);
    setWorkSize(null);
    setStageSize(null);
    pinchFocusRef.current = null;
    updateMakerZoom(1);
    setPanning(false);
    panRef.current = null;
    composedRef.current = null;
    clearHistory();
    loadImage(editing.src)
      .then((image) => {
        if (!alive) return;
        const naturalWidth = image.naturalWidth || image.width || editing.width;
        const naturalHeight = image.naturalHeight || image.height || editing.height;
        const scale = Math.min(1, EDIT_MAX_EDGE / Math.max(naturalWidth, naturalHeight));
        const width = Math.max(1, Math.round(naturalWidth * scale));
        const height = Math.max(1, Math.round(naturalHeight * scale));
        const work = document.createElement('canvas');
        work.width = width;
        work.height = height;
        const workCtx = work.getContext('2d', { willReadFrequently: true });
        if (!workCtx) throw new Error('当前浏览器无法处理照片');
        workCtx.drawImage(image, 0, 0, width, height);
        const mask = document.createElement('canvas');
        mask.width = width;
        mask.height = height;
        const maskCtx = mask.getContext('2d', { willReadFrequently: true });
        if (!maskCtx) throw new Error('当前浏览器无法处理照片');
        maskCtx.fillStyle = '#ffffff';
        maskCtx.fillRect(0, 0, width, height);
        workRef.current = work;
        maskRef.current = mask;
        setName(editing.name);
        setTool('pan');
        setSource(editing.src);
        setWorkSize({ width, height });
      })
      .catch((e) => {
        if (alive) setError(e instanceof Error ? e.message : '读取贴纸失败，请重试');
      })
      .finally(() => {
        if (alive) setBusy(false);
      });
    return () => {
      alive = false;
    };
  }, [editing]);

  useEffect(() => {
    if (!initialFile || editing || initialLoadedRef.current) return;
    initialLoadedRef.current = true;
    void loadPhotoFile(initialFile);
  }, [initialFile, editing]);

  useLayoutEffect(() => {
    const stage = stageRef.current;
    if (!stage || !workSize) {
      setStageSize(null);
      return;
    }
    const measure = () => {
      const width = stage.clientWidth;
      const height = stage.clientHeight;
      if (width <= 0 || height <= 0) return;
      setStageSize((prev) =>
        prev && prev.width === width && prev.height === height ? prev : { width, height },
      );
    };
    measure();
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    observer?.observe(stage);
    window.addEventListener('resize', measure);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [workSize]);

  function updateMakerZoom(next: number) {
    zoomRef.current = next;
    setZoom(next);
  }

  const clearHistory = () => {
    historyRef.current = [];
    setHistoryCount(0);
  };

  const pushHistory = () => {
    const mask = maskRef.current;
    if (!mask) return;
    const ctx = mask.getContext('2d', { willReadFrequently: true });
    if (!ctx) return;
    const width = mask.width;
    const height = mask.height;
    const pixels = ctx.getImageData(0, 0, width, height).data;
    const alpha = new Uint8ClampedArray(width * height);
    for (let index = 0, offset = 3; index < alpha.length; index += 1, offset += 4) {
      alpha[index] = pixels[offset];
    }
    const history = historyRef.current;
    history.push({ width, height, alpha });
    if (history.length > UNDO_LIMIT) history.shift();
    setHistoryCount(history.length);
  };

  function undoLastStep() {
    const mask = maskRef.current;
    const snapshot = historyRef.current.pop();
    if (!mask || !snapshot || snapshot.width !== mask.width || snapshot.height !== mask.height) {
      setHistoryCount(historyRef.current.length);
      return;
    }
    const ctx = mask.getContext('2d', { willReadFrequently: true });
    if (!ctx) return;
    const image = ctx.createImageData(snapshot.width, snapshot.height);
    const data = image.data;
    for (let index = 0, offset = 0; index < snapshot.alpha.length; index += 1, offset += 4) {
      data[offset] = 255;
      data[offset + 1] = 255;
      data[offset + 2] = 255;
      data[offset + 3] = snapshot.alpha[index];
    }
    ctx.putImageData(image, 0, 0);
    setHistoryCount(historyRef.current.length);
    setError(null);
    refreshComposite();
  }

  async function handleFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    await loadPhotoFile(file);
  }

  async function loadPhotoFile(file: File) {
    setBusy(true);
    setError(null);
    setWorkSize(null);
    setStageSize(null);
    pinchFocusRef.current = null;
    updateMakerZoom(1);
    setPanning(false);
    panRef.current = null;
    composedRef.current = null;
    clearHistory();
    try {
      const dataUrl = await fileToPhoto(file, { maxEdge: EDIT_MAX_EDGE, quality: 0.92 });
      const image = await loadImage(dataUrl);
      const scale = Math.min(1, EDIT_MAX_EDGE / Math.max(image.naturalWidth || image.width, image.naturalHeight || image.height));
      const width = Math.max(1, Math.round((image.naturalWidth || image.width) * scale));
      const height = Math.max(1, Math.round((image.naturalHeight || image.height) * scale));
      const work = document.createElement('canvas');
      work.width = width;
      work.height = height;
      const workCtx = work.getContext('2d', { willReadFrequently: true });
      if (!workCtx) throw new Error('当前浏览器无法处理照片');
      workCtx.drawImage(image, 0, 0, width, height);
      const mask = document.createElement('canvas');
      mask.width = width;
      mask.height = height;
      const maskCtx = mask.getContext('2d', { willReadFrequently: true });
      if (!maskCtx) throw new Error('当前浏览器无法处理照片');
      maskCtx.fillStyle = '#ffffff';
      maskCtx.fillRect(0, 0, width, height);
      workRef.current = work;
      maskRef.current = mask;
      setTool('pan');
      setSource(dataUrl);
      setWorkSize({ width, height });
    } catch (e) {
      setError(e instanceof Error ? e.message : '读取照片失败，换一张试试');
    } finally {
      setBusy(false);
    }
  }

  function renderPreview(lasso?: readonly Point[]) {
    const preview = previewRef.current;
    const composed = composedRef.current;
    if (!preview || !composed) return;
    const ctx = preview.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, preview.width, preview.height);
    ctx.drawImage(composed, 0, 0);
    if (lasso && lasso.length > 1) {
      const cssScale = preview.clientWidth > 0 ? preview.clientWidth / preview.width : 1;
      const path = smoothPath(lasso, false);
      ctx.save();
      ctx.strokeStyle = 'rgba(43, 41, 39, 0.86)';
      ctx.lineWidth = 2.4 / cssScale;
      ctx.setLineDash([7 / cssScale, 5 / cssScale]);
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      ctx.stroke(path);
      ctx.fillStyle = 'rgba(255, 224, 122, 0.22)';
      ctx.fill(path);
      ctx.restore();
    }
  }

  function refreshComposite() {
    const work = workRef.current;
    const mask = maskRef.current;
    if (!work || !mask) return;
    composedRef.current = composeSticker(work, mask, DIE_CUT_RADIUS);
    renderPreview();
  }

  function scheduleBrushComposite() {
    if (frameRef.current) return;
    frameRef.current = window.requestAnimationFrame(() => {
      frameRef.current = 0;
      refreshComposite();
    });
  }

  useLayoutEffect(() => {
    if (!workSize) return;
    refreshComposite();
  }, [workSize]);

  const displaySize =
    workSize && stageSize
      ? (() => {
          const availableWidth = Math.max(64, stageSize.width - 20);
          const availableHeight = Math.max(64, stageSize.height - 20);
          const fit = Math.min(
            availableWidth / workSize.width,
            availableHeight / workSize.height,
          );
          const scale = fit * zoom;
          return {
            width: Math.max(1, Math.round(workSize.width * scale)),
            height: Math.max(1, Math.round(workSize.height * scale)),
          };
        })()
      : null;

  /** 把双指中点下的画面锚点滚回手指下方 */
  function syncPinchFocus() {
    const focus = pinchFocusRef.current;
    const stage = stageRef.current;
    const canvas = previewRef.current;
    if (!focus || !stage || !canvas) return;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const anchorX = rect.left + focus.u * rect.width;
    const anchorY = rect.top + focus.v * rect.height;
    stage.scrollLeft += anchorX - focus.x;
    stage.scrollTop += anchorY - focus.y;
  }

  /** 双指捏合时更新缩放，并在 DOM 更新后由 layout effect 跟住手指中点 */
  function zoomAroundPoint(nextZoom: number, u: number, v: number, clientX: number, clientY: number) {
    const target = Math.round(clamp(nextZoom, MIN_ZOOM, MAX_ZOOM) * 100) / 100;
    pinchFocusRef.current = { u, v, x: clientX, y: clientY };
    if (Math.abs(target - zoomRef.current) < 0.005) {
      // 缩放已到上下限时，双指平移仍要让画面跟手
      syncPinchFocus();
      return;
    }
    updateMakerZoom(target);
  }

  useLayoutEffect(() => {
    syncPinchFocus();
  }, [zoom]);

  function startPinch(pan: PanState) {
    const canvas = previewRef.current;
    if (!canvas) return;
    const points = Array.from(pan.pointers.values());
    if (points.length < 2) return;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const [first, second] = points;
    const mid = { x: (first.x + second.x) / 2, y: (first.y + second.y) / 2 };
    pan.mode = 'pinch';
    pan.pinch = {
      startDistance: Math.hypot(second.x - first.x, second.y - first.y) || 1,
      startZoom: zoomRef.current,
      focalU: (mid.x - rect.left) / rect.width,
      focalV: (mid.y - rect.top) / rect.height,
    };
  }

  function pointFromEvent(event: ReactPointerEvent<HTMLCanvasElement>): Point | null {
    const canvas = previewRef.current;
    if (!canvas || !workSize) return null;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    return {
      x: ((event.clientX - rect.left) / rect.width) * workSize.width,
      y: ((event.clientY - rect.top) / rect.height) * workSize.height,
    };
  }

  function runMagicWand(point: Point) {
    const work = workRef.current;
    const mask = maskRef.current;
    if (!work || !mask) return;
    const workCtx = work.getContext('2d', { willReadFrequently: true });
    const maskCtx = mask.getContext('2d', { willReadFrequently: true });
    if (!workCtx || !maskCtx) return;
    const width = work.width;
    const height = work.height;
    const sx = Math.min(width - 1, Math.max(0, Math.round(point.x)));
    const sy = Math.min(height - 1, Math.max(0, Math.round(point.y)));
    const image = workCtx.getImageData(0, 0, width, height).data;
    const maskImage = maskCtx.getImageData(0, 0, width, height);
    const data = maskImage.data;
    const seedIndex = (sy * width + sx) * 4;
    if (data[seedIndex + 3] <= 8) return;
    const seedR = image[seedIndex];
    const seedG = image[seedIndex + 1];
    const seedB = image[seedIndex + 2];
    const threshold = tolerance * tolerance;
    const visited = new Uint8Array(width * height);
    const queue = new Int32Array(width * height);
    let head = 0;
    let tail = 0;
    const start = sy * width + sx;
    queue[tail] = start;
    tail += 1;
    visited[start] = 1;

    while (head < tail) {
      const index = queue[head];
      head += 1;
      const x = index % width;
      const y = (index - x) / width;
      const offset = index * 4;
      data[offset + 3] = 0;

      const tryPush = (nx: number, ny: number) => {
        if (nx < 0 || ny < 0 || nx >= width || ny >= height) return;
        const next = ny * width + nx;
        if (visited[next]) return;
        const nextOffset = next * 4;
        if (data[nextOffset + 3] <= 8) return;
        const dr = image[nextOffset] - seedR;
        const dg = image[nextOffset + 1] - seedG;
        const db = image[nextOffset + 2] - seedB;
        if (dr * dr + dg * dg + db * db > threshold) return;
        visited[next] = 1;
        queue[tail] = next;
        tail += 1;
      };

      if (x > 0) tryPush(x - 1, y);
      if (x + 1 < width) tryPush(x + 1, y);
      if (y > 0) tryPush(x, y - 1);
      if (y + 1 < height) tryPush(x, y + 1);
    }

    pushHistory();
    maskCtx.putImageData(maskImage, 0, 0);
    refreshComposite();
  }

  function eraseBrush(from: Point, to: Point) {
    const mask = maskRef.current;
    if (!mask) return;
    const ctx = mask.getContext('2d');
    if (!ctx) return;
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.lineWidth = brush;
    ctx.globalCompositeOperation = 'destination-out';
    ctx.strokeStyle = '#000000';
    ctx.fillStyle = '#000000';
    ctx.beginPath();
    ctx.moveTo(from.x, from.y);
    ctx.lineTo(to.x, to.y);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(to.x, to.y, brush / 2, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  function handlePointerDown(event: ReactPointerEvent<HTMLCanvasElement>) {
    if (!workSize || busy) return;
    if (tool === 'pan') {
      const stage = stageRef.current;
      if (!stage) return;
      event.preventDefault();
      const existing = panRef.current;
      if (existing && existing.pointers.size >= 2) return;
      try {
        event.currentTarget.setPointerCapture(event.pointerId);
      } catch {
        // 不支持指针捕获时仍可依靠正常事件
      }
      const point = { x: event.clientX, y: event.clientY };
      if (!existing) {
        panRef.current = {
          pointers: new Map([[event.pointerId, point]]),
          mode: 'pan',
          startPointer: point,
          startLeft: stage.scrollLeft,
          startTop: stage.scrollTop,
          pinch: null,
        };
        setPanning(true);
        return;
      }
      existing.pointers.set(event.pointerId, point);
      if (existing.pointers.size >= 2) startPinch(existing);
      return;
    }
    const point = pointFromEvent(event);
    if (!point) return;
    event.preventDefault();
    if (tool === 'wand') {
      runMagicWand(point);
      return;
    }
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // 不支持指针捕获时仍可依靠正常事件
    }
    if (tool === 'lasso') {
      drawingRef.current = 'lasso';
      lassoRef.current = [point];
      renderPreview(lassoRef.current);
      return;
    }
    pushHistory();
    drawingRef.current = 'brush';
    lastPointRef.current = point;
    eraseBrush(point, point);
    scheduleBrushComposite();
  }

  function handlePointerMove(event: ReactPointerEvent<HTMLCanvasElement>) {
    const pan = panRef.current;
    if (pan && pan.pointers.has(event.pointerId)) {
      const stage = stageRef.current;
      if (!stage) return;
      event.preventDefault();
      pan.pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
      if (pan.mode === 'pinch' && pan.pinch && pan.pointers.size >= 2) {
        const [first, second] = Array.from(pan.pointers.values());
        const distance = Math.hypot(second.x - first.x, second.y - first.y) || 1;
        const nextZoom = pan.pinch.startZoom * (distance / pan.pinch.startDistance);
        const mid = { x: (first.x + second.x) / 2, y: (first.y + second.y) / 2 };
        zoomAroundPoint(nextZoom, pan.pinch.focalU, pan.pinch.focalV, mid.x, mid.y);
        return;
      }
      stage.scrollLeft = pan.startLeft - (event.clientX - pan.startPointer.x);
      stage.scrollTop = pan.startTop - (event.clientY - pan.startPointer.y);
      return;
    }
    const mode = drawingRef.current;
    if (!mode) return;
    const point = pointFromEvent(event);
    if (!point) return;
    event.preventDefault();
    if (mode === 'lasso') {
      const points = lassoRef.current;
      const last = points[points.length - 1];
      if (!last || Math.hypot(point.x - last.x, point.y - last.y) >= 2.5) {
        points.push(point);
        renderPreview(points);
      }
      return;
    }
    if (mode === 'brush') {
      const from = lastPointRef.current ?? point;
      eraseBrush(from, point);
      lastPointRef.current = point;
      scheduleBrushComposite();
    }
  }

  function handlePointerUp(event: ReactPointerEvent<HTMLCanvasElement>) {
    const pan = panRef.current;
    if (pan && pan.pointers.has(event.pointerId)) {
      pan.pointers.delete(event.pointerId);
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }
      const stage = stageRef.current;
      if (pan.pointers.size === 0) {
        panRef.current = null;
        setPanning(false);
        return;
      }
      if (pan.pointers.size === 1) {
        // 双指松开一根后，剩下的手指继续平移画布，不跳回原位
        pan.mode = 'pan';
        pan.pinch = null;
        pan.startPointer = Array.from(pan.pointers.values())[0];
        pan.startLeft = stage?.scrollLeft ?? 0;
        pan.startTop = stage?.scrollTop ?? 0;
        return;
      }
      startPinch(pan);
      return;
    }
    const mode = drawingRef.current;
    if (!mode) return;
    drawingRef.current = null;
    lastPointRef.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    if (mode === 'lasso') {
      const points = lassoRef.current;
      lassoRef.current = [];
      if (points.length >= 3) {
        const mask = maskRef.current;
        const ctx = mask?.getContext('2d');
        if (mask && ctx) {
          pushHistory();
          ctx.clearRect(0, 0, mask.width, mask.height);
          ctx.fillStyle = '#ffffff';
          ctx.fill(smoothPath(points, true));
          refreshComposite();
        } else {
          renderPreview();
        }
      } else {
        renderPreview();
      }
    } else {
      refreshComposite();
    }
  }

  function handlePointerCancel(event: ReactPointerEvent<HTMLCanvasElement>) {
    const pan = panRef.current;
    if (pan && pan.pointers.has(event.pointerId)) {
      pan.pointers.delete(event.pointerId);
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }
      if (pan.pointers.size === 0) {
        panRef.current = null;
        setPanning(false);
      } else if (pan.pointers.size === 1) {
        pan.mode = 'pan';
        pan.pinch = null;
        const stage = stageRef.current;
        pan.startPointer = Array.from(pan.pointers.values())[0];
        pan.startLeft = stage?.scrollLeft ?? 0;
        pan.startTop = stage?.scrollTop ?? 0;
      }
      return;
    }
    const mode = drawingRef.current;
    if (!mode) return;
    drawingRef.current = null;
    lastPointRef.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    // 系统取消（掌拒 / 手势抢占）：丢弃半截套索，不把未完成的选区写进蒙版
    if (mode === 'lasso') {
      lassoRef.current = [];
      renderPreview();
    } else {
      refreshComposite();
    }
  }

  function resetMask() {
    const mask = maskRef.current;
    if (!mask) return;
    const ctx = mask.getContext('2d');
    if (!ctx) return;
    pushHistory();
    ctx.globalCompositeOperation = 'source-over';
    ctx.clearRect(0, 0, mask.width, mask.height);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, mask.width, mask.height);
    refreshComposite();
    setError(null);
  }

  function pickAnother() {
    setSource(null);
    setWorkSize(null);
    setStageSize(null);
    pinchFocusRef.current = null;
    updateMakerZoom(1);
    setPanning(false);
    panRef.current = null;
    composedRef.current = null;
    workRef.current = null;
    maskRef.current = null;
    clearHistory();
    setError(null);
    setName('');
    fileRef.current?.click();
  }

  async function handleSave() {
    const composed = composedRef.current;
    const mask = maskRef.current;
    if (!composed || !mask || !workSize) return;
    const bounds = maskBounds(mask, workRef.current ?? undefined);
    if (!bounds) {
      setError('还没有留下内容：先用套索圈出人像 / 风景，或用魔棒去掉背景');
      return;
    }
    const margin = DIE_CUT_RADIUS + 3;
    const left = Math.max(0, bounds.left - margin);
    const top = Math.max(0, bounds.top - margin);
    const right = Math.min(workSize.width - 1, bounds.right + margin);
    const bottom = Math.min(workSize.height - 1, bounds.bottom + margin);
    const cropWidth = Math.max(1, right - left + 1);
    const cropHeight = Math.max(1, bottom - top + 1);
    const ratio = Math.min(1, SAVE_MAX_EDGE / Math.max(cropWidth, cropHeight));
    const outWidth = Math.max(1, Math.round(cropWidth * ratio));
    const outHeight = Math.max(1, Math.round(cropHeight * ratio));
    const output = document.createElement('canvas');
    output.width = outWidth;
    output.height = outHeight;
    const ctx = output.getContext('2d');
    if (!ctx) {
      setError('当前浏览器无法导出贴纸');
      return;
    }
    ctx.drawImage(composed, left, top, cropWidth, cropHeight, 0, 0, outWidth, outHeight);
    const src = output.toDataURL('image/png');
    const now = Date.now();
    const sticker: CustomImageSticker = {
      id: editing ? editing.id : newImageStickerId(),
      kind: 'image',
      name: name.trim().slice(0, 24) || '照片贴纸',
      src,
      width: outWidth,
      height: outHeight,
      createdAt: editing ? editing.createdAt : now,
      updatedAt: now,
    };
    setSaving(true);
    try {
      await onSaved(sticker);
    } catch (e) {
      setSaving(false);
      setError(e instanceof Error ? e.message : '保存贴纸失败，请重试');
    }
  }

  return createPortal(
    <>
      <div className="backdrop" onClick={saving ? undefined : onClose} />
      <section
        ref={sheetRef}
        className="sheet sticker-maker"
        role="dialog"
        aria-modal="true"
        aria-label={editing ? '编辑照片贴纸' : '制作照片贴纸'}
      >
        <div className="sheet-head">
          <span className="sheet-title">{editing ? '编辑照片贴纸' : '制作照片贴纸'}</span>
          <div className="sheet-head-actions">
            <button
              type="button"
              className="sheet-close"
              disabled={saving}
              onClick={onClose}
              aria-label="关闭"
            >
              ✕
            </button>
          </div>
        </div>

        <div className="sheet-body sticker-maker-body">
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            hidden
            onChange={handleFile}
          />

          {!source ? (
            <div className="sticker-maker-intro">
              <button
                type="button"
                className="photo-pick sticker-maker-pick"
                disabled={busy}
                onClick={() => fileRef.current?.click()}
              >
                <span className="sticker-maker-pick-icon" aria-hidden="true">✂</span>
                <span>{busy ? '正在读取照片…' : '从相册选一张照片'}</span>
              </button>
              <p className="settings-hint">
                把照片抠成透明贴纸：默认拖动画布、双指缩放，也可切套索或魔棒抠图，画错可撤回。仅本机处理，不上传。
              </p>
            </div>
          ) : (
            <>
              <div
                ref={stageRef}
                className={`sticker-maker-stage${panning ? ' is-panning' : ''}`}
                data-tool={tool}
              >
                {workSize ? (
                  <canvas
                    ref={previewRef}
                    className="sticker-maker-canvas"
                    width={workSize.width}
                    height={workSize.height}
                    style={{
                      width: displaySize ? `${displaySize.width}px` : '1px',
                      height: displaySize ? `${displaySize.height}px` : '1px',
                      visibility: displaySize ? 'visible' : 'hidden',
                    }}
                    aria-label="贴纸抠图预览"
                    onPointerDown={handlePointerDown}
                    onPointerMove={handlePointerMove}
                    onPointerUp={handlePointerUp}
                    onPointerCancel={handlePointerCancel}
                  />
                ) : (
                  <div className="sticker-maker-loading">{busy ? '正在读取照片…' : '准备中…'}</div>
                )}
              </div>

              <div className="sticker-maker-undo-row">
                <button
                  type="button"
                  className="chip sticker-maker-undo-btn"
                  disabled={historyCount === 0 || busy || saving}
                  onClick={undoLastStep}
                >
                  撤回上一步{historyCount > 0 ? `（${historyCount}）` : ''}
                </button>
              </div>

              <div className="sticker-maker-tools" role="group" aria-label="抠图工具">
                {(
                  [
                    ['pan', '拖动画布'],
                    ['lasso', '套索'],
                    ['wand', '魔棒去背景'],
                    ['erase', '橡皮擦'],
                  ] as Array<[MakerTool, string]>
                ).map(([value, label]) => (
                  <button
                    key={value}
                    type="button"
                    className="chip chip-compact"
                    aria-pressed={tool === value}
                    disabled={busy}
                    onClick={() => setTool(value)}
                  >
                    {label}
                  </button>
                ))}
              </div>

              {tool === 'wand' ? (
                <label className="sticker-maker-slider">
                  <span>颜色容差 {tolerance}</span>
                  <input
                    type="range"
                    min={8}
                    max={120}
                    step={2}
                    value={tolerance}
                    onChange={(event) => setTolerance(Number(event.target.value))}
                  />
                </label>
              ) : null}
              {tool === 'erase' ? (
                <label className="sticker-maker-slider">
                  <span>笔刷大小 {brush}px</span>
                  <input
                    type="range"
                    min={10}
                    max={90}
                    step={2}
                    value={brush}
                    onChange={(event) => setBrush(Number(event.target.value))}
                  />
                </label>
              ) : null}

              <p className="settings-hint sticker-maker-hint">{TOOL_HINTS[tool]}</p>

              <div className="sticker-maker-row">
                <button type="button" className="chip" disabled={busy} onClick={resetMask}>
                  重置选区
                </button>
                <button type="button" className="chip" disabled={busy} onClick={pickAnother}>
                  换一张照片
                </button>
              </div>

              <div className="field">
                <label className="field-label" htmlFor="sticker-maker-name">
                  贴纸名称
                </label>
                <input
                  id="sticker-maker-name"
                  type="text"
                  className="text-input"
                  maxLength={24}
                  placeholder="给贴纸起个名字（选填）"
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                />
              </div>
            </>
          )}

          {error ? (
            <p className="err" role="alert">
              {error}
            </p>
          ) : null}
        </div>

        <div className="save-bar">
          <div className="preview">
            {busy && !workSize ? '正在读取照片…' : readyLabel(workSize, Boolean(editing))}
          </div>
          <button
            type="button"
            className="btn-primary"
            disabled={!workSize || busy || saving}
            onClick={handleSave}
          >
            {saving ? '保存中…' : editing ? '保存修改' : (saveLabel ?? '保存到贴纸库')}
          </button>
        </div>
      </section>
    </>,
    document.body,
  );
}

function readyLabel(size: CanvasSize | null, editing = false): string {
  if (!size) return editing ? '正在读取贴纸…' : '选择照片后预览';
  return editing ? '透明底 PNG · 保存后会更新原贴纸' : '透明底 PNG · 自动加暖白贴纸边';
}
