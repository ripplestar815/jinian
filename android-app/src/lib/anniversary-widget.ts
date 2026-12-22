import type { Anniversary } from '../types.ts';
import { autoCoverId } from './cover-presets.ts';

/**
 * 推给原生纪念日卡片的只读快照。
 *
 * 天数由原生按目标日期每天 00:05 自己重算，不打开应用也会翻新；
 * 这里只负责把条目、顺序、封面编号和隐藏开关交过去。
 */
export interface AnniversaryWidgetItem {
  id: string;
  title: string;
  date: string;
  mode: 'until' | 'since';
  yearly: boolean;
  pinned: boolean;
  coverKind: 'preset' | 'photo';
  coverId: string;
  /** 照片封面的内容指纹：图片地址里带上它，换封面或换绑后卡片才会重新加载图片 */
  coverVersion: string;
}

export interface AnniversaryWidgetSnapshot {
  version: 1;
  today: string;
  items: AnniversaryWidgetItem[];
  generatedAt: number;
}

/** 卡片标题长度上限，避免长标题把 2×2 撑坏 */
const WIDGET_TITLE_LIMIT = 40;

/** 短指纹：只含字母数字，能直接放进卡片图片地址 */
function shortHash(value: string): string {
  let hash = 0;
  for (let index = 0; index < value.length; index += 1) {
    hash = (hash * 31 + value.charCodeAt(index)) >>> 0;
    hash = (hash * 131 + value.length) >>> 0;
  }
  return hash.toString(36);
}

export function buildAnniversaryWidgetSnapshot(
  items: readonly Anniversary[],
  today: string,
  options: { now?: number } = {},
): AnniversaryWidgetSnapshot {
  return {
    version: 1,
    today,
    items: items.map((item) => {
      const title = item.title.trim() || '未命名纪念日';
      const cover = item.cover;
      if (cover?.kind === 'photo' && cover.value.length > 0) {
        return {
          id: item.id,
          title: title.slice(0, WIDGET_TITLE_LIMIT),
          date: item.date,
          mode: item.mode,
          yearly: item.mode === 'until' && item.yearly,
          pinned: item.pinned,
          coverKind: 'photo' as const,
          coverId: '',
          coverVersion: shortHash(cover.value),
        };
      }
      const coverId =
        cover?.kind === 'preset' && cover.value.length > 0
          ? cover.value
          : autoCoverId(item.title.trim() || item.id);
      return {
        id: item.id,
        title: title.slice(0, WIDGET_TITLE_LIMIT),
        date: item.date,
        mode: item.mode,
        yearly: item.mode === 'until' && item.yearly,
        pinned: item.pinned,
        coverKind: 'preset' as const,
        coverId,
        coverVersion: '',
      };
    }),
    generatedAt: options.now ?? Date.now(),
  };
}

/** 照片封面单独传（id -> dataURL），不塞进快照 JSON，避免卡片数据过大 */
export function collectAnniversaryCovers(items: readonly Anniversary[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const item of items) {
    if (item.cover?.kind === 'photo' && item.cover.value.length > 0) {
      out[item.id] = item.cover.value;
    }
  }
  return out;
}

/** 内容签名：快照或照片封面变了才重新推给原生 */
export function anniversaryWidgetSignature(
  snapshot: AnniversaryWidgetSnapshot,
  covers: Record<string, string>,
): string {
  const coverSig = Object.keys(covers)
    .sort()
    .map((id) => {
      const value = covers[id];
      return `${id}:${value.length}:${value.slice(-24)}`;
    })
    .join(',');
  return JSON.stringify({
    today: snapshot.today,
    items: snapshot.items,
    coverSig,
  });
}
