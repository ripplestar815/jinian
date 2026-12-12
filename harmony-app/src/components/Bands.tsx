import type { ReactNode } from 'react';
import { BANDS, bandOf } from '../lib/priority';
import type { Priority } from '../lib/priority';

/**
 * 分组列表：按紧急 / 重要 / 普通 / 轻缓四档分区，档内保持传入顺序（已按等级降序排好）。
 * 组头只给分区名和条数，不带颜色方块与等级区间，页面里不出现「颜色 ↔ 等级」的色阶图例。
 * levelOf 用来传入「当前紧急度」（初始等级 + 临近到期自动提升），不传就按 item.priority。
 */
export function BandGroups<T extends { id: string; priority: Priority }>({
  items,
  renderRow,
  levelOf,
}: {
  items: ReadonlyArray<T>;
  renderRow: (item: T) => ReactNode;
  levelOf?: (item: T) => Priority;
}) {
  const level = levelOf ?? ((item: T) => item.priority);
  return (
    <>
      {BANDS.map((band) => {
        const group = items.filter((item) => bandOf(level(item)) === band.key);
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
