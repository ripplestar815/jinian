import type { ReactNode } from 'react';
import { BANDS, bandOf } from '../lib/priority';
import type { Priority } from '../lib/priority';

/**
 * 分组列表：按紧急 / 重要 / 普通 / 轻缓四档分区，档内保持传入顺序（已按等级降序排好）。
 * 组头只给分区名和条数，不带颜色方块与等级区间，页面里不出现「颜色 ↔ 等级」的色阶图例。
 */
export function BandGroups<T extends { id: string; priority: Priority }>({
  items,
  renderRow,
}: {
  items: ReadonlyArray<T>;
  renderRow: (item: T) => ReactNode;
}) {
  return (
    <>
      {BANDS.map((band) => {
        const group = items.filter((item) => bandOf(item.priority) === band.key);
        if (group.length === 0) return null;
        return (
          <section className="group" key={band.key}>
            <header className="group-head" data-band={band.key}>
              <span className="group-name">{band.name}</span>
              <span className="group-count">{group.length} 条</span>
            </header>
            <div className="group-body">{group.map(renderRow)}</div>
          </section>
        );
      })}
    </>
  );
}
