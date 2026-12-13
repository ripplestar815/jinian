import { useState } from 'react';
import { formatFull, formatMD } from '../lib/date';
import { levelOf } from '../lib/stats';
import type { HeatmapGrid } from '../lib/stats';

interface Props {
  grid: HeatmapGrid;
  total: number;
  streak: number;
}

const WEEKDAYS = ['一', '二', '三', '四', '五', '六', '日'];

/** 最近 5 周的完成方格阵：7 列（周一到周日）× 5 行；点一格看当天数量 */
export function CompletionHeatmap({ grid, total, streak }: Props) {
  const [picked, setPicked] = useState<{ date: string; count: number } | null>(null);

  return (
    <div className="heatmap">
      <div className="heatmap-head">
        <span className="heatmap-title">最近 5 周</span>
        <span className="heatmap-total">完成 {total} 条</span>
      </div>

      <div className="heatmap-weekdays" aria-hidden="true">
        {WEEKDAYS.map((label) => (
          <span key={label}>{label}</span>
        ))}
      </div>

      <div className="heatmap-grid">
        {Array.from({ length: 7 }, (_, day) =>
          grid.columns.map((column) => {
            const cell = column[day];
            const level = levelOf(cell.count);
            const selected = picked?.date === cell.date;
            return (
              <button
                key={cell.date}
                type="button"
                className={`heatmap-cell lv-${level}${cell.future ? ' is-future' : ''}${
                  selected ? ' is-picked' : ''
                }`}
                disabled={cell.future}
                aria-label={`${formatFull(cell.date)}，完成 ${cell.count} 条`}
                title={`${formatFull(cell.date)} · 完成 ${cell.count} 条`}
                onClick={() =>
                  setPicked((current) =>
                    current?.date === cell.date ? null : { date: cell.date, count: cell.count },
                  )
                }
              />
            );
          }),
        )}
      </div>

      <div className="heatmap-foot">
        <span>
          {picked
            ? `${formatMD(picked.date)} · 完成 ${picked.count} 条`
            : `${formatMD(grid.start)} – ${formatMD(grid.end)}`}
        </span>
        <span>连续 {streak} 天</span>
      </div>

      <div className="heatmap-legend" aria-hidden="true">
        <span>少</span>
        {[0, 1, 2, 3, 4].map((level) => (
          <i key={level} className={`heatmap-cell lv-${level}`} />
        ))}
        <span>多</span>
      </div>
    </div>
  );
}
