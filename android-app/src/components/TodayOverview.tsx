import { WEEKDAY_CN, weekdayIdx } from '../lib/date';
import type { HeatmapGrid } from '../lib/stats';
import { CompletionHeatmap } from './CompletionHeatmap';
import { QuoteBlock } from './QuoteBlock';

type JumpTarget = 'pending' | 'completed' | 'expired';

interface Props {
  today: string;
  pending: number;
  completedToday: number;
  expired: number;
  grid: HeatmapGrid;
  total: number;
  streak: number;
  onJump: (target: JumpTarget) => void;
  /** 嵌在竖屏/手机的列表页里时不做底部对齐，引语直接跟在卡片后面 */
  inline?: boolean;
}

/** 平板右侧没有选中日程时的默认内容：今日概览 + 最近 5 周完成方格 + 今日一句 */
export function TodayOverview({
  today,
  pending,
  completedToday,
  expired,
  grid,
  total,
  streak,
  onJump,
  inline = false,
}: Props) {
  const weekday = WEEKDAY_CN[weekdayIdx(today)];
  const month = String(Number(today.slice(5, 7)));
  const day = String(Number(today.slice(8)));

  return (
    <div className={`overview-wrap${inline ? ' overview-inline' : ''}`}>
      <div className="pane-card overview">
        <div className="ov-head">
          <p className="kicker">今日概览 · Today</p>
          <span className="ov-year">{today.slice(0, 4)}</span>
        </div>
        <h2 className="ov-date">
          {month} 月 {day} 日 <span className="ov-weekday">{weekday}</span>
        </h2>

        <div className="ov-stats">
          <button
            type="button"
            className="ov-stat"
            onClick={() => onJump('pending')}
            aria-label="查看今天待办"
          >
            <b>{pending}</b>
            <span>今天待办</span>
          </button>
          <button
            type="button"
            className="ov-stat"
            onClick={() => onJump('completed')}
            aria-label="查看今日完成"
          >
            <b>{completedToday}</b>
            <span>今日完成</span>
          </button>
          <button
            type="button"
            className="ov-stat"
            onClick={() => onJump('expired')}
            aria-label="查看已过期"
          >
            <b>{expired}</b>
            <span>已过期</span>
          </button>
        </div>

        <CompletionHeatmap grid={grid} total={total} streak={streak} />
      </div>

      <QuoteBlock />
    </div>
  );
}
