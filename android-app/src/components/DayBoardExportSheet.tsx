import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useDialogFocus } from '../hooks/useDialogFocus';
import { registerBackCloser } from '../lib/back';
import { dayDividerLabel } from '../lib/day-wall';
import { prepareDayBoardExport } from '../lib/day-export-render';
import type { DayBoardExportSession } from '../lib/day-export-render';
import { saveOnePhoto } from '../lib/photo-save';
import { loadPlacedStickers } from '../lib/sticker-store';
import { isNativePlatform } from '../lib/platform/env';
import {
  abortNativeExportSession,
  appendNativeExportSession,
  canStageNativeExportSession,
  commitNativeExportSession,
  saveNativePhotos,
} from '../lib/platform/native';
import { shareImageSmart } from '../lib/share-image';
import type { PlacedSticker, StickerLibraryState } from '../lib/stickers';

interface Props {
  day: string;
  boardEl: HTMLElement;
  pageEl: HTMLElement;
  library: StickerLibraryState;
  onClose: () => void;
}

const WATERMARK_PREF_KEY = 'jinian.dayExport.includeWatermark';

function readInitialWatermarkPref(): boolean {
  try {
    const raw = window.localStorage.getItem(WATERMARK_PREF_KEY);
    if (raw === '0' || raw === 'false') return false;
  } catch {
    // 隐私模式读不到 localStorage 时用默认带水印
  }
  return true;
}

/**
 * 「分享这一天」照片墙导出预览弹层：
 * - 手绘纸张卡片、墨线描边、马克笔 chip、楷体/手写体；
 * - 固定带上这块木板上的贴纸（不提供去掉贴纸的选项），木板颜色始终跟随当前屏幕/系统主题；
 * - 2000px 超采样 PNG、最外轮廓四角圆润真透明；无水印为纯木板，带水印只留底部奶黄纸水印栏且交界为极细直线分隔；
 * - 预览按页懒渲染，只解码当前页图片；页签固定在预览滚动区外，长图顶部可完整拖到；
 * - 保存多张时原生会话逐页暂存临时文件，全部就绪后只弹一次系统确认框；保存/分享中返回键只拦截不关层。
 */
export function DayBoardExportSheet({ day, boardEl, pageEl, library, onClose }: Props) {
  const [includeWatermark, setIncludeWatermark] = useState<boolean>(readInitialWatermarkPref);
  const [loading, setLoading] = useState(true);
  const [pageCount, setPageCount] = useState(0);
  const [fileBaseName, setFileBaseName] = useState(() => `jinian-wall-${day.replace(/-/g, '')}`);
  const [pageIndex, setPageIndex] = useState(0);
  const [sessionTick, setSessionTick] = useState(0);
  const [currentDataUrl, setCurrentDataUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<'save' | 'share' | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  const cardRef = useRef<HTMLDivElement | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const busyRef = useRef<'save' | 'share' | null>(null);
  busyRef.current = busy;
  const renderVersionRef = useRef(0);
  const mountedRef = useRef(true);
  const pendingLibraryRefreshRef = useRef(false);
  const runRenderRef = useRef<() => Promise<void>>(async () => {});
  const sessionRef = useRef<DayBoardExportSession | null>(null);
  const cacheRef = useRef<Map<string, string>>(new Map());
  const previewWrapRef = useRef<HTMLDivElement | null>(null);

  const label = dayDividerLabel(day);

  useDialogFocus(cardRef);

  useEffect(() => {
    mountedRef.current = true;
    const unregister = registerBackCloser(() => {
      if (busyRef.current) {
        // 保存/分享中：吞掉本次返回但不关闭、不出栈（防止回调出栈后下次返回穿透退出 App）
        setMsg(busyRef.current === 'save' ? '正在保存到相册，请稍等…' : '正在打开分享，请稍等…');
        return false;
      }
      onCloseRef.current();
      return true;
    });
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      if (busyRef.current) {
        setMsg(busyRef.current === 'save' ? '正在保存到相册，请稍等…' : '正在打开分享，请稍等…');
        return;
      }
      onCloseRef.current();
    };
    document.addEventListener('keydown', onKey);
    return () => {
      unregister();
      document.removeEventListener('keydown', onKey);
    };
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      renderVersionRef.current += 1;
      sessionRef.current?.dispose();
      sessionRef.current = null;
      cacheRef.current.clear();
    };
  }, []);

  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, []);

  const runRender = useCallback(async () => {
    // 保存/分享进行中若贴纸库异步就绪触发 library 变化，绝不重建或销毁当前正在使用的 session，记标志待 busy 结束后补刷
    if (busyRef.current) {
      pendingLibraryRefreshRef.current = true;
      return;
    }
    pendingLibraryRefreshRef.current = false;
    const version = ++renderVersionRef.current;
    const prevSession = sessionRef.current;
    sessionRef.current = null;
    prevSession?.dispose();
    cacheRef.current.clear();
    setLoading(true);
    setError(null);
    setMsg(null);
    setCurrentDataUrl(null);
    try {
      const placed: PlacedSticker[] = await loadPlacedStickers().catch(() => []);
      const session = await prepareDayBoardExport({
        boardEl,
        pageEl,
        day,
        library,
        placedStickers: placed,
        includeWatermark,
        photoCountHint: boardEl.querySelectorAll('.moment-tile[data-kind="photo"]').length,
      });
      if (!mountedRef.current || version !== renderVersionRef.current) {
        session.dispose();
        return;
      }
      sessionRef.current = session;
      setPageCount(session.pageCount);
      setFileBaseName(session.fileBaseName);
      setPageIndex((prev) => Math.min(prev, session.pageCount - 1));
      setSessionTick((t) => t + 1);
    } catch (err) {
      if (!mountedRef.current || version !== renderVersionRef.current) return;
      setLoading(false);
      setError(err instanceof Error ? err.message : '图片生成失败，请重试');
    }
  }, [boardEl, pageEl, day, library, includeWatermark]);

  // 始终指向最新一次渲染的 runRender（闭包捕获最新 library），避免补刷时调到保存开始时捕获的旧贴纸库
  runRenderRef.current = runRender;

  useEffect(() => {
    void runRender();
  }, [runRender]);

  // 保存/分享结束后统一补刷保存期间因 busy 跳过的贴纸库更新（覆盖保存/分享所有 return/catch 分支）
  useEffect(() => {
    if (!busy && pendingLibraryRefreshRef.current) {
      pendingLibraryRefreshRef.current = false;
      void runRenderRef.current();
    }
  }, [busy]);

  const safePage = pageCount > 0 ? Math.min(pageIndex, pageCount - 1) : 0;

  // 预览只渲染当前页（最多在 ref 缓存里保留 2 页字符串，切页不重复解码）
  useEffect(() => {
    const session = sessionRef.current;
    if (!session || pageCount === 0) return;
    const targetIdx = Math.min(Math.max(0, pageIndex), session.pageCount - 1);
    const cacheKey = String(targetIdx);
    const hit = cacheRef.current.get(cacheKey);
    if (hit) {
      setCurrentDataUrl(hit);
      setLoading(false);
      setError(null);
      return;
    }
    const version = ++renderVersionRef.current;
    setLoading(true);
    setError(null);
    session
      .renderPage(targetIdx)
      .then((dataUrl) => {
        if (!mountedRef.current || version !== renderVersionRef.current) return;
        cacheRef.current.set(cacheKey, dataUrl);
        while (cacheRef.current.size > 2) {
          const firstKey = cacheRef.current.keys().next().value;
          if (typeof firstKey !== 'string') break;
          cacheRef.current.delete(firstKey);
        }
        setCurrentDataUrl(dataUrl);
        setLoading(false);
      })
      .catch((err: unknown) => {
        if (!mountedRef.current || version !== renderVersionRef.current) return;
        setLoading(false);
        setError(err instanceof Error ? err.message : '图片生成失败，请重试');
      });
    return () => {
      if (renderVersionRef.current === version) renderVersionRef.current += 1;
    };
  }, [sessionTick, pageIndex, pageCount]);

  // 切页或新图出来时预览滚动位置回到最顶部，保证长图顶部永远看得到
  useEffect(() => {
    if (previewWrapRef.current) previewWrapRef.current.scrollTop = 0;
  }, [safePage, currentDataUrl]);

  const toggleWatermark = (next: boolean) => {
    if (next === includeWatermark || busyRef.current) return;
    setIncludeWatermark(next);
    setPageIndex(0);
    setMsg(null);
    try {
      window.localStorage.setItem(WATERMARK_PREF_KEY, next ? '1' : '0');
    } catch {
      // 忽略持久化失败，本次弹层内仍然生效
    }
  };

  const pageFileName = (i: number) =>
    `${fileBaseName}${pageCount > 1 ? `-${i + 1}` : ''}.png`;

  async function handleSave() {
    const session = sessionRef.current;
    if (!session || !currentDataUrl || busyRef.current) return;
    const count = session.pageCount;
    const activeFileBase = session.fileBaseName;
    const nameForPage = (i: number) => `${activeFileBase}${count > 1 ? `-${i + 1}` : ''}.png`;

    busyRef.current = 'save';
    setBusy('save');
    setMsg(null);
    let stagedSessionId: string | null = null;
    try {
      if (count <= 1) {
        const { saved, canceled } = await saveOnePhoto(currentDataUrl, nameForPage(safePage));
        if (canceled) setMsg('已取消保存');
        else setMsg(saved > 0 ? (isNativePlatform() ? '已保存到相册' : '已下载图片') : '保存失败，请重试');
        return;
      }

      if (isNativePlatform() && canStageNativeExportSession()) {
        // 会话式保存：逐页渲染 → 逐页过桥落原生临时文件（前端字符串随即释放）→ 一次系统确认框保存全部
        stagedSessionId = `s${Date.now().toString(36)}${Math.floor(Math.random() * 1e4).toString(36)}`;
        const sid = stagedSessionId;
        for (let i = 0; i < count; i += 1) {
          if (!mountedRef.current) return;
          setMsg(`正在准备第 ${i + 1}/${count} 张…`);
          let pageUrl = i === safePage ? currentDataUrl : null;
          if (!pageUrl) pageUrl = await session.renderPage(i);
          await appendNativeExportSession(sid, [{ name: nameForPage(i), dataUrl: pageUrl }]);
          pageUrl = null;
        }
        setMsg('正在打开相册保存确认…');
        const { saved, canceled } = await commitNativeExportSession(sid);
        stagedSessionId = null; // commit 内部已清理全部临时文件
        if (canceled) setMsg('已取消保存');
        else setMsg(`已保存 ${saved} 张到相册`);
        return;
      }

      // 兜底（旧原生桥或网页端）：仍逐页取图，避免一次性全部分解码
      if (isNativePlatform()) {
        const items: Array<{ name: string; dataUrl: string }> = [];
        for (let i = 0; i < count; i += 1) {
          items.push({ name: nameForPage(i), dataUrl: i === safePage ? currentDataUrl : await session.renderPage(i) });
        }
        const { saved, canceled } = await saveNativePhotos(items);
        if (canceled) setMsg('已取消保存');
        else setMsg(`已保存 ${saved} 张到相册`);
      } else {
        for (let i = 0; i < count; i += 1) {
          const dataUrl = i === safePage ? currentDataUrl : await session.renderPage(i);
          await saveOnePhoto(dataUrl, nameForPage(i));
        }
        setMsg(`已下载 ${count} 张图片`);
      }
    } catch (err) {
      if (mountedRef.current) setMsg(err instanceof Error ? err.message : '保存失败，请重试');
    } finally {
      // 无论中途失败、组件卸载提前 return 还是正常 commit，都确保未提交会话的临时文件被原生 abort 清理
      if (stagedSessionId) {
        abortNativeExportSession(stagedSessionId);
        stagedSessionId = null;
      }
      busyRef.current = null;
      if (mountedRef.current) setBusy(null);
    }
  }

  async function handleShare() {
    if (!currentDataUrl || busyRef.current) return;
    busyRef.current = 'share';
    setBusy('share');
    setMsg(null);
    try {
      const res = await shareImageSmart(currentDataUrl, pageFileName(safePage));
      if (!mountedRef.current) return;
      if (res.shared) setMsg('已打开系统分享');
      else if (res.fellBackToSave) setMsg('当前环境不支持直接分享，已帮你保存图片');
      else setMsg('已取消分享');
    } catch (err) {
      if (!mountedRef.current) return;
      setMsg(err instanceof Error ? err.message : '分享失败，可先保存图片再分享');
    } finally {
      busyRef.current = null;
      if (mountedRef.current) setBusy(null);
    }
  }

  return createPortal(
    <div
      className="day-export-overlay"
      role="dialog"
      aria-modal="true"
      aria-label={`分享 ${label.dateText} 的照片墙`}
      onPointerDown={(e) => e.stopPropagation()}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
      }}
      onClick={() => {
        if (!busyRef.current) onCloseRef.current();
      }}
    >
      <div ref={cardRef} className="day-export-card" onClick={(e) => e.stopPropagation()}>
        <div className="day-export-head">
          <div className="day-export-head-text">
            <span className="day-export-kicker">照片墙小画框 · Share</span>
            <h2 className="day-export-title">分享这一天</h2>
            <p className="day-export-sub">
              {label.dateText}
            </p>
          </div>
          <button
            type="button"
            className="day-export-close"
            aria-label="关闭导出预览"
            disabled={busy !== null}
            onClick={() => {
              if (!busyRef.current) onCloseRef.current();
            }}
          >
            ✕
          </button>
        </div>

        <div className="day-export-options" role="group" aria-label="水印开关">
          <span className="day-export-opt-label">水印</span>
          <button
            type="button"
            className={`day-export-opt-chip${includeWatermark ? ' is-active' : ''}`}
            aria-pressed={includeWatermark}
            disabled={busy !== null}
            onClick={() => toggleWatermark(true)}
          >
            带水印
          </button>
          <button
            type="button"
            className={`day-export-opt-chip${!includeWatermark ? ' is-active' : ''}`}
            aria-pressed={!includeWatermark}
            disabled={busy !== null}
            onClick={() => toggleWatermark(false)}
          >
            无水印
          </button>
          {loading && currentDataUrl ? <span className="day-export-inline-tip">正在重画…</span> : null}
        </div>

        {pageCount > 1 && !error ? (
          <div className="day-export-pages" role="group" aria-label="切换导出页">
            {Array.from({ length: pageCount }, (_, i) => (
              <button
                key={i}
                type="button"
                className={`day-export-page-chip${i === safePage ? ' is-active' : ''}`}
                disabled={busy !== null}
                onClick={() => {
                  setPageIndex(i);
                  setMsg(null);
                }}
              >
                第 {i + 1} 张
              </button>
            ))}
          </div>
        ) : null}

        <div className="day-export-preview-wrap" ref={previewWrapRef}>
          {error ? (
            <div className="day-export-error">
              <p>{error}</p>
              <button type="button" className="btn-ghost" onClick={() => void runRender()}>
                再试一次
              </button>
            </div>
          ) : !currentDataUrl ? (
            <div className="day-export-loading">
              <div className="day-export-loading-frame" aria-hidden="true" />
              <p>正在把这一天连贴纸一起画进小画框…</p>
            </div>
          ) : (
            <div className="day-export-preview-paper">
              <img
                src={currentDataUrl}
                alt={`${label.dateText} 照片墙导出预览`}
                className="day-export-preview-img"
              />
            </div>
          )}
        </div>

        <p className="day-export-note">
          {includeWatermark
            ? '已带上木板贴纸 · 木板铺满画面，仅底部一条奶黄纸附图标、宣传语与二维码'
            : '已带上木板贴纸 · 纯软木板导出无外纸框，适合直接发朋友圈'}
          {pageCount > 1 ? ` · 已按木板缝隙分为 ${pageCount} 张` : ''}
        </p>
        {msg ? <p className="day-export-msg" role="status">{msg}</p> : null}

        <div className="day-export-actions">
          <button
            type="button"
            className="btn-ghost day-export-secondary"
            disabled={loading || !currentDataUrl || busy !== null}
            onClick={() => void handleShare()}
          >
            {busy === 'share' ? '正在打开…' : pageCount > 1 ? '分享当前这张' : '分享'}
          </button>
          <button
            type="button"
            className="btn-primary day-export-primary"
            disabled={loading || !currentDataUrl || busy !== null}
            onClick={() => void handleSave()}
          >
            {busy === 'save'
              ? '保存中…'
              : isNativePlatform()
                ? pageCount > 1
                  ? `保存全部 ${pageCount} 张`
                  : '保存到相册'
                : '下载图片'}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}