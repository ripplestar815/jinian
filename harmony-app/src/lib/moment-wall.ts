/**
 * 随感照片墙的排布计算（纯函数，不碰 DOM）：
 * - 手机：软木板内按「大图 + 右侧两张小图」与「三张小图一行」紧凑拼贴；
 * - 平板：木板更宽，大图块配 2 列共 4 张小图，普通行放 4 张小图。
 * 照片顺序保持从新到旧（从上到下、从左到右按行阅读）。
 * 尺寸、比例、倾斜、图钉颜色与位置都由随感 id 决定，刷新 / 搜索后不重新洗牌。
 */

export type MomentWallSize = 'small' | 'hero';
export type MomentWallAspect = 'square' | 'portrait' | 'landscape';
export type MomentWallPin = 'red' | 'yellow' | 'green' | 'blue';
export type MomentWallAlign = 'left' | 'center' | 'right';

export interface MomentWallTile<T extends { id: string }> {
  moment: T;
  size: MomentWallSize;
  /** 占所在行的宽度百分比（大图块右侧小图按侧栏列宽计算） */
  width: number;
  aspect: MomentWallAspect;
  /** 左右倾斜角度（度），带正负 */
  tilt: number;
  pin: MomentWallPin;
  /** 图钉横向位置（百分比），略偏左或偏右 */
  pinX: number;
  /** 相对所在块顶部的下沉距离（px） */
  drop: number;
  /** 只有大图显示文字与日期 */
  showCaption: boolean;
}

export interface MomentWallBlock<T extends { id: string }> {
  kind: 'hero' | 'row';
  align: MomentWallAlign;
  /** 主图与侧栏 / 行内照片之间的横向间距（px） */
  gap: number;
  /** 主图右侧小图之间的纵向间距（px）；普通行不用 */
  sideGap: number;
  /** 主图右侧并排的侧栏列数：手机 1 列，平板 2 列；普通行为 0 */
  sideColumns: number;
  /** 本块与上一块的垂直间距（px）；第一块为 0 */
  marginTop: number;
  /** 主图块：第 1 张是大图，其余是侧栏小图（按列轮流分配）；普通行：小图 */
  tiles: MomentWallTile<T>[];
}

export interface MomentWallOptions {
  /** 平板宽屏布局：更宽的木板与更多列 */
  wide?: boolean;
}

export type MomentThreadColor = 'red' | 'blue';

export interface MomentThreadLink {
  from: string;
  to: string;
  color: MomentThreadColor;
  /** -1..1，控制线往哪边弯以及弯多少 */
  bend: number;
}

function hashString(text: string): number {
  let hash = 2166136261;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  hash ^= hash >>> 16;
  hash = Math.imul(hash, 2246822507);
  hash ^= hash >>> 13;
  hash = Math.imul(hash, 3266489909);
  hash ^= hash >>> 16;
  return hash >>> 0;
}

function randOf(id: string, salt: string, mod: number): number {
  return hashString(`${id}:${salt}`) % mod;
}

const PINS: MomentWallPin[] = ['red', 'yellow', 'green', 'blue'];
const ALIGNS: MomentWallAlign[] = ['left', 'center', 'right'];

function tiltOf(id: string, hero: boolean): number {
  const hash = hashString(`${id}:tilt`);
  const sign = hash & 1 ? 1 : -1;
  const unit = ((hash >>> 8) % 100) / 100;
  // 大图少倾斜保证文字好读，小图左右倾斜更明显
  const magnitude = hero ? 0.6 + unit * 1.0 : 1.0 + unit * 1.6;
  return Math.round(sign * magnitude * 100) / 100;
}

function smallAspectOf(id: string): MomentWallAspect {
  const roll = randOf(id, 'aspect', 100);
  if (roll < 62) return 'square';
  if (roll < 84) return 'portrait';
  return 'landscape';
}

function baseTile<T extends { id: string }>(
  moment: T,
  size: MomentWallSize,
  width: number,
  aspect: MomentWallAspect,
): MomentWallTile<T> {
  const id = moment.id;
  const hero = size === 'hero';
  return {
    moment,
    size,
    width,
    aspect,
    tilt: tiltOf(id, hero),
    pin: PINS[randOf(id, 'pin', PINS.length)],
    pinX: hero ? 42 + randOf(id, 'pinx', 17) : 36 + randOf(id, 'pinx', 29),
    drop: hero ? randOf(id, 'drop', 5) : randOf(id, 'drop', 9),
    showCaption: hero,
  };
}

function heroTile<T extends { id: string }>(moment: T, width: number): MomentWallTile<T> {
  return baseTile(moment, 'hero', width, 'landscape');
}

function smallTile<T extends { id: string }>(moment: T, width: number): MomentWallTile<T> {
  return baseTile(moment, 'small', width, smallAspectOf(moment.id));
}

function rowAlign(firstId: string): MomentWallAlign {
  return ALIGNS[randOf(firstId, 'align', ALIGNS.length)];
}

function planWide<T extends { id: string }>(moments: readonly T[]): MomentWallBlock<T>[] {
  const blocks: MomentWallBlock<T>[] = [];
  const marginOf = (firstId: string, index: number) =>
    index === 0 ? 0 : 12 + randOf(firstId, 'gy', 7);

  let index = 0;
  let lastWasHero = false;
  while (index < moments.length) {
    const remaining = moments.length - index;
    const first = moments[index];

    if (remaining === 1) {
      blocks.push({
        kind: 'row',
        align: 'center',
        gap: 0,
        sideGap: 0,
        sideColumns: 0,
        marginTop: marginOf(first.id, blocks.length),
        tiles: [smallTile(first, 22 + randOf(first.id, 'w', 2))],
      });
      index += 1;
      lastWasHero = false;
      continue;
    }

    if (remaining === 2) {
      const second = moments[index + 1];
      blocks.push({
        kind: 'row',
        align: 'center',
        gap: 9 + randOf(first.id, 'gap', 3),
        sideGap: 0,
        sideColumns: 0,
        marginTop: marginOf(first.id, blocks.length),
        tiles: [
          smallTile(first, 26 + randOf(first.id, 'w', 3)),
          smallTile(second, 26 + randOf(second.id, 'w', 3)),
        ],
      });
      index += 2;
      lastWasHero = false;
      continue;
    }

    if (remaining === 3) {
      const second = moments[index + 1];
      const third = moments[index + 2];
      blocks.push({
        kind: 'row',
        align: rowAlign(first.id),
        gap: 9 + randOf(first.id, 'gap', 3),
        sideGap: 0,
        sideColumns: 0,
        marginTop: marginOf(first.id, blocks.length),
        tiles: [
          smallTile(first, 27 + randOf(first.id, 'w', 3)),
          smallTile(second, 27 + randOf(second.id, 'w', 3)),
          smallTile(third, 27 + randOf(third.id, 'w', 3)),
        ],
      });
      index += 3;
      lastWasHero = false;
      continue;
    }

    if (remaining === 4) {
      const second = moments[index + 1];
      const third = moments[index + 2];
      const fourth = moments[index + 3];
      blocks.push({
        kind: 'row',
        align: rowAlign(first.id),
        gap: 8 + randOf(first.id, 'gap', 3),
        sideGap: 0,
        sideColumns: 0,
        marginTop: marginOf(first.id, blocks.length),
        tiles: [
          smallTile(first, 22 + randOf(first.id, 'w', 2)),
          smallTile(second, 22 + randOf(second.id, 'w', 2)),
          smallTile(third, 22 + randOf(third.id, 'w', 2)),
          smallTile(fourth, 22 + randOf(fourth.id, 'w', 2)),
        ],
      });
      index += 4;
      lastWasHero = false;
      continue;
    }

    const roll = randOf(first.id, 'block', 100);
    const useHero = blocks.length === 0 || (!lastWasHero && roll < 30);
    if (useHero) {
      const heroWidth = 43 + randOf(first.id, 'w', 3);
      const sideWidth = 22 + randOf(moments[index + 1].id, 'w', 2);
      blocks.push({
        kind: 'hero',
        align: rowAlign(first.id),
        gap: 8 + randOf(first.id, 'gap', 3),
        sideGap: 9 + randOf(first.id, 'sgap', 4),
        sideColumns: 2,
        marginTop: marginOf(first.id, blocks.length),
        tiles: [
          heroTile(first, heroWidth),
          smallTile(moments[index + 1], sideWidth),
          smallTile(moments[index + 2], sideWidth),
          smallTile(moments[index + 3], sideWidth),
          smallTile(moments[index + 4], sideWidth),
        ],
      });
      index += 5;
      lastWasHero = true;
      continue;
    }

    const second = moments[index + 1];
    const third = moments[index + 2];
    const fourth = moments[index + 3];
    blocks.push({
      kind: 'row',
      align: rowAlign(first.id),
      gap: 8 + randOf(first.id, 'gap', 3),
      sideGap: 0,
      sideColumns: 0,
      marginTop: marginOf(first.id, blocks.length),
      tiles: [
        smallTile(first, 22 + randOf(first.id, 'w', 2)),
        smallTile(second, 22 + randOf(second.id, 'w', 2)),
        smallTile(third, 22 + randOf(third.id, 'w', 2)),
        smallTile(fourth, 22 + randOf(fourth.id, 'w', 2)),
      ],
    });
    index += 4;
    lastWasHero = false;
  }
  return blocks;
}

function planCompact<T extends { id: string }>(moments: readonly T[]): MomentWallBlock<T>[] {
  const blocks: MomentWallBlock<T>[] = [];
  const marginOf = (firstId: string, index: number) =>
    index === 0 ? 0 : 10 + randOf(firstId, 'gy', 7);

  let index = 0;
  let lastWasHero = false;
  while (index < moments.length) {
    const remaining = moments.length - index;
    const first = moments[index];

    if (remaining === 1) {
      blocks.push({
        kind: 'row',
        align: 'center',
        gap: 0,
        sideGap: 0,
        sideColumns: 0,
        marginTop: marginOf(first.id, blocks.length),
        tiles: [smallTile(first, 34)],
      });
      index += 1;
      lastWasHero = false;
      continue;
    }

    if (remaining === 2) {
      const second = moments[index + 1];
      const widthFirst = 41 + randOf(first.id, 'w', 4);
      const widthSecond = 38 + randOf(second.id, 'w', 4);
      blocks.push({
        kind: 'row',
        align: rowAlign(first.id),
        gap: 7 + randOf(first.id, 'gap', 4),
        sideGap: 0,
        sideColumns: 0,
        marginTop: marginOf(first.id, blocks.length),
        tiles: [smallTile(first, widthFirst), smallTile(second, widthSecond)],
      });
      index += 2;
      lastWasHero = false;
      continue;
    }

    const roll = randOf(first.id, 'block', 100);
    const useHero = blocks.length === 0 || (!lastWasHero && roll < 28);
    if (useHero) {
      const heroWidth = 59 + randOf(first.id, 'w', 3);
      const sideWidth = 32 + randOf(moments[index + 1].id, 'w', 3);
      blocks.push({
        kind: 'hero',
        align: 'left',
        gap: 8 + randOf(first.id, 'gap', 3),
        sideGap: 8 + randOf(first.id, 'sgap', 3),
        sideColumns: 1,
        marginTop: marginOf(first.id, blocks.length),
        tiles: [
          heroTile(first, heroWidth),
          smallTile(moments[index + 1], sideWidth),
          smallTile(moments[index + 2], sideWidth),
        ],
      });
      index += 3;
      lastWasHero = true;
      continue;
    }

    const second = moments[index + 1];
    const third = moments[index + 2];
    // 三张小图一行：宽度略有差异，总和不超过 90%，窄屏也不会溢出
    let widths = [
      27 + randOf(first.id, 'w', 5),
      27 + randOf(second.id, 'w', 5),
      27 + randOf(third.id, 'w', 5),
    ];
    const sum = widths.reduce((total, value) => total + value, 0);
    if (sum > 90) {
      const excess = sum - 90;
      widths = [widths[0], widths[1], Math.max(24, widths[2] - excess)];
    }
    blocks.push({
      kind: 'row',
      align: rowAlign(first.id),
      gap: 7 + randOf(first.id, 'gap', 4),
      sideGap: 0,
      sideColumns: 0,
      marginTop: marginOf(first.id, blocks.length),
      tiles: [smallTile(first, widths[0]), smallTile(second, widths[1]), smallTile(third, widths[2])],
    });
    index += 3;
    lastWasHero = false;
  }
  return blocks;
}

export function planMomentWall<T extends { id: string }>(
  moments: readonly T[],
  options: MomentWallOptions = {},
): MomentWallBlock<T>[] {
  if (moments.length === 0) return [];
  const wide = options.wide === true;

  if (moments.length === 1) {
    return [
      {
        kind: 'row',
        align: 'center',
        gap: 0,
        sideGap: 0,
        sideColumns: 0,
        marginTop: 0,
        tiles: [heroTile(moments[0], wide ? 40 : 64)],
      },
    ];
  }

  if (moments.length === 2) {
    const first = moments[0];
    return [
      {
        kind: 'hero',
        align: wide ? 'center' : 'left',
        gap: wide ? 9 : 8 + randOf(first.id, 'gap', 3),
        sideGap: wide ? 10 : 8 + randOf(first.id, 'sgap', 3),
        sideColumns: 1,
        marginTop: 0,
        tiles: [
          heroTile(first, wide ? 42 : 60),
          smallTile(moments[1], wide ? 23 : 33),
        ],
      },
    ];
  }

  return wide ? planWide(moments) : planCompact(moments);
}

/**
 * 图钉连线：按块内相邻照片与块之间首尾连接，生成红蓝两色线；只做装饰，
 * 连线端点用随感 id 关联，组件按图钉实际位置算曲线。
 */
export function planMomentThreads<T extends { id: string }>(
  blocks: readonly MomentWallBlock<T>[],
): MomentThreadLink[] {
  const links: MomentThreadLink[] = [];
  const seen = new Set<string>();

  const add = (from: string, to: string, color: MomentThreadColor) => {
    if (!from || !to || from === to) return;
    const key = from < to ? `${from}|${to}` : `${to}|${from}`;
    if (seen.has(key)) return;
    seen.add(key);
    const hash = hashString(`${key}:thread`);
    const sign = hash & 1 ? 1 : -1;
    const magnitude = 0.45 + ((hash >>> 8) % 55) / 100;
    links.push({
      from,
      to,
      color,
      bend: Math.round(sign * magnitude * 100) / 100,
    });
  };

  blocks.forEach((block, blockIndex) => {
    const ids = block.tiles.map((tile) => tile.moment.id);
    if (block.kind === 'hero') {
      const heroTarget = ids.length > 2 ? ids[2] : ids[1];
      if (heroTarget) add(ids[0], heroTarget, 'red');
      if (ids.length > 2) add(ids[1], ids[ids.length - 1], 'blue');
    } else {
      if (ids.length >= 3) add(ids[0], ids[2], 'red');
      if (ids.length === 4) add(ids[1], ids[3], 'blue');
      if (ids.length === 2) add(ids[0], ids[1], blockIndex % 2 === 0 ? 'blue' : 'red');
    }
  });

  for (let index = 0; index + 1 < blocks.length; index += 1) {
    const prev = blocks[index].tiles[blocks[index].tiles.length - 1]?.moment.id;
    const next = blocks[index + 1].tiles[0]?.moment.id;
    if (prev && next) add(prev, next, index % 2 === 0 ? 'blue' : 'red');
  }

  return links;
}
