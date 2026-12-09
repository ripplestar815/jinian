import { formatFoot, formatMD, toISO } from './date.ts';
import { firstLine } from './sort.ts';
import type { Memo } from '../types.ts';

/**
 * 备忘详情页要展示的内容（纯函数，不碰 DOM）：
 * 点开一条备忘先看详情，再点「编辑」进表单，所以标题/正文拆分和状态文案都收在这里。
 */

export interface MemoStatus {
  /** 待办中 / 已完成 */
  label: string;
  /** 完成时间；待办中为空串 */
  detail: string;
  tone: 'open' | 'done';
}

export interface MemoDetail {
  /** 展示用标题：填了标题用标题，留空用正文首个非空行 */
  title: string;
  /** 标题来自正文首行时为 true，此时正文已去掉这一行，避免重复 */
  titleFromBody: boolean;
  body: string;
  status: MemoStatus;
  /** 创建于 12 月 9 日 18:39 · 最后修改 20:09 */
  footText: string;
}

/** 完成时间只要月日和时刻：12 月 7 日 21:05 */
function monthDayTime(timestamp: number): string {
  const d = new Date(timestamp);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${formatMD(toISO(d))} ${hh}:${mm}`;
}

/** 标题留空时把正文首行提出来当标题，剩下的才是正文 */
function splitBody(memo: Memo): { title: string; body: string; titleFromBody: boolean } {
  const title = memo.title.trim();
  if (title) return { title, body: memo.body.trim(), titleFromBody: false };

  const lines = memo.body.split('\n');
  const index = lines.findIndex((line) => line.trim().length > 0);
  if (index === -1) return { title: firstLine(memo.body), body: '', titleFromBody: true };

  return {
    title: lines[index].trim(),
    body: lines
      .slice(index + 1)
      .join('\n')
      .trim(),
    titleFromBody: true,
  };
}

export function buildMemoDetail(memo: Memo): MemoDetail {
  const parts = splitBody(memo);
  const completedAt = memo.completedAt;
  return {
    ...parts,
    status:
      completedAt === null
        ? { label: '待办中', detail: '', tone: 'open' }
        : { label: '已完成', detail: `完成于 ${monthDayTime(completedAt)}`, tone: 'done' },
    footText: formatFoot(memo.createdAt, memo.updatedAt),
  };
}
