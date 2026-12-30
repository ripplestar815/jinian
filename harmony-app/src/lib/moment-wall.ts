/**
 * 随感照片墙排布（纯函数，不碰 DOM）：
 * - 一条随感的多张照片拆成独立瓦片，但始终留在同一个簇里，不被其他随感插队；
 * - 多图簇按顺序拼贴（手机 / 平板不同模板），照片阅读顺序保持时间与选图顺序；
 * - 纯文字随感是一张纸片卡，不占照片位；
 * - 单图随感仍以宽松的主图 / 小图行错落排布；
 * - 同一天的随感共用同一种图钉颜色，日期按本地自然日计算；
 * - 棉线不再按日期相连，而是按版面从上到下找最近的瓦片，形成纵向的垂线 / 分枝。
 * 所有尺寸、比例、倾斜、图钉和连线都由随感或瓦片 id 决定，刷新 / 搜索后不重排。
 */

export type MomentWallSize = 'small' | 'hero';
export type MomentWallAspect = 'square' | 'portrait' | 'landscape' | 'auto';
export type MomentWallPin = 'red' | 'yellow' | 'green' | 'blue';
export type MomentWallAlign = 'left' | 'center' | 'right';
export type MomentWallTileKind = 'photo' | 'note';

export interface MomentWallMoment {
  id: string;
  photos?: readonly string[];
  note?: string;
  /** 创建时间戳，用于按本地自然日决定图钉颜色 */
  createdAt?: number;
}

export interface MomentWallTile<T extends MomentWallMoment = MomentWallMoment> {
  /** 瓦片唯一 id：照片为 `随感id#p下标`，纯文字为 `随感id#text` */
  id: string;
  momentId: string;
  moment: T;
  kind: MomentWallTileKind;
  /** 照片 data URL；纯文字纸片为 null */
  photo: string | null;
  /** 照片在所属随感里的下标；纯文字为 -1 */
  photoIndex: number;
  size: MomentWallSize;
  /** 占所在行 / 侧栏的宽度百分比 */
  width: number;
  aspect: MomentWallAspect;
  /** 左右倾斜角度（度），带正负 */
  tilt: number;
  pin: MomentWallPin;
  /** 图钉横向位置（百分比），略偏左或偏右 */
  pinX: number;
  /** 相对所在行顶部的下沉距离（px） */
  drop: number;
  /** 只有一条随感第一张照片且是主图时才在照片下显示文字 */
  showCaption: boolean;
}

export type MomentWallBlockKind = 'hero' | 'row' | 'note' | 'cluster';

export interface MomentWallBlock<T extends MomentWallMoment = MomentWallMoment> {
  /** 稳定的块 id，也作为贴纸锚点 */
  id: string;
  kind: MomentWallBlockKind;
  /** 所属随感 id（单图 / 多图簇 / 纯文字都对应各自随感） */
  groupId: string;
  multiPhoto: boolean;
  align: MomentWallAlign;
  /** 主图块 / 普通行 / 簇内行内横向间距（px） */
  gap: number;
  /** 主图块右侧小图之间的纵向间距（px） */
  sideGap: number;
  /** 簇内行与行之间的间距（px） */
  rowGap: number;
  /** 主图右侧并排的侧栏列数：手机 1 列，平板 2 列；其余为 0 */
  sideColumns: number;
  /** 本块与上一块的垂直间距（px）；第一块为 0 */
  marginTop: number;
  /** 按阅读顺序展开的全部瓦片 */
  tiles: MomentWallTile<T>[];
  /** 多图簇的分行结构；非簇块为空 */
  rows: MomentWallTile<T>[][];
}

export interface MomentWallOptions {
  wide?: boolean;
}

export type MomentThreadColor = 'red' | 'blue';

export interface MomentThreadLink {
  from: string;
  to: string;
  color: MomentThreadColor;
}

/** 用于纵向连线的瓦片几何信息（相对照片墙左上角） */
export interface MomentThreadNode {
  id: string;
  left: number;
  top: number;
  width: number;
  height: number;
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
const MAX_PHOTOS = 9;

/** 本地自然日的连续序号，用来把同一天的随感映射到同一种图钉颜色 */
function localDayNumber(timestamp: number): number {
  const date = new Date(timestamp);
  return Math.floor(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86_400_000);
}

function pinOfMoment(moment: MomentWallMoment): MomentWallPin {
  if (typeof moment.createdAt === 'number' && Number.isFinite(moment.createdAt)) {
    const day = localDayNumber(moment.createdAt);
    return PINS[((day % PINS.length) + PINS.length) % PINS.length];
  }
  return PINS[randOf(moment.id, 'pin', PINS.length)];
}

function photosOf(moment: MomentWallMoment): string[] {
  if (!Array.isArray(moment.photos)) return [];
  return moment.photos
    .filter((photo): photo is string => typeof photo === 'string' && photo.length > 0)
    .slice(0, MAX_PHOTOS);
}

function tiltOf(id: string, hero: boolean): number {
  const hash = hashString(`${id}:tilt`);
  const sign = hash & 1 ? 1 : -1;
  const unit = ((hash >>> 8) % 100) / 100;
  const magnitude = hero ? 0.6 + unit * 0.9 : 0.9 + unit * 1.5;
  return Math.round(sign * magnitude * 100) / 100;
}

function smallAspectOf(id: string): MomentWallAspect {
  const roll = randOf(id, 'aspect', 100);
  if (roll < 62) return 'square';
  if (roll < 84) return 'portrait';
  return 'landscape';
}

function rowAlign(id: string): MomentWallAlign {
  return ALIGNS[randOf(id, 'align', ALIGNS.length)];
}

interface TileSpec {
  momentId: string;
  photoIndex: number;
  size: MomentWallSize;
  width: number;
  aspect: MomentWallAspect;
  showCaption: boolean;
}

function makeTile<T extends MomentWallMoment>(moment: T, spec: TileSpec): MomentWallTile<T> {
  const photos = photosOf(moment);
  const photo = spec.photoIndex >= 0 ? photos[spec.photoIndex] ?? '' : null;
  const id = spec.photoIndex >= 0 ? `${moment.id}#p${spec.photoIndex}` : `${moment.id}#text`;
  const hero = spec.size === 'hero';
  return {
    id,
    momentId: moment.id,
    moment,
    kind: spec.photoIndex >= 0 ? 'photo' : 'note',
    photo,
    photoIndex: spec.photoIndex,
    size: spec.size,
    width: spec.width,
    aspect: spec.aspect,
    tilt: tiltOf(id, hero),
    pin: pinOfMoment(moment),
    pinX: hero ? 44 + randOf(id, 'pinx', 13) : 38 + randOf(id, 'pinx', 25),
    drop: hero ? randOf(id, 'drop', 4) : randOf(id, 'drop', 7),
    showCaption: spec.showCaption,
  };
}

function heroSpec(momentId: string, photoIndex: number, width: number): TileSpec {
  return {
    momentId,
    photoIndex,
    size: 'hero',
    width,
    aspect: 'landscape',
    showCaption: photoIndex === 0,
  };
}

function smallSpec(momentId: string, photoIndex: number, width: number): TileSpec {
  return {
    momentId,
    photoIndex,
    size: 'small',
    width,
    aspect: smallAspectOf(`${momentId}#p${photoIndex}`),
    showCaption: false,
  };
}

function photoSpecsForRow(
  momentId: string,
  photoIndexes: readonly number[],
  base: number,
  vary: number,
  salt: string,
  maxSum: number,
): TileSpec[] {
  const widths = photoIndexes.map(
    (photoIndex) => base + randOf(`${momentId}#p${photoIndex}`, salt, vary + 1),
  );
  let sum = widths.reduce((total, value) => total + value, 0);
  // 超出上限时轮流收窄，保持确定性且不至于把某一张压得太小
  let guard = 0;
  while (sum > maxSum && guard < 200) {
    const index = guard % widths.length;
    if (widths[index] > 16) {
      widths[index] -= 1;
      sum -= 1;
    }
    guard += 1;
  }
  return photoIndexes.map((photoIndex, index) =>
    smallSpec(momentId, photoIndex, widths[index]),
  );
}

/** 把 n 张剩余照片尽量均匀分成每行不超过 max 张的若干行（避免最后一行只剩一张） */
function balancedChunks(n: number, max: number): number[] {
  if (n <= 0) return [];
  const rowCount = Math.ceil(n / max);
  const base = Math.floor(n / rowCount);
  const extra = n % rowCount;
  return Array.from({ length: rowCount }, (_, index) => base + (index < extra ? 1 : 0));
}

/**
 * 多图随感簇：照片拆成独立瓦片，第一张作为主图，其余按顺序排进后续行。
 * compact 与 wide 模板不同，但都保证行宽不溢出且顺序从 1 到 N。
 */
function buildCluster<T extends MomentWallMoment>(
  moment: T,
  photos: readonly string[],
  wide: boolean,
): MomentWallBlock<T> {
  const count = photos.length;
  const rows: MomentWallTile<T>[][] = [];

  if (!wide) {
    if (count === 2) {
      const gap = 8 + randOf(moment.id, 'gap', 3);
      rows.push([
        makeTile(moment, heroSpec(moment.id, 0, 57 + randOf(moment.id, 'hw', 2))),
        ...photoSpecsForRow(moment.id, [1], 32, 2, 'sw', 35).map((spec) => makeTile(moment, spec)),
      ]);
      return clusterBlock(moment.id, rows, 'center', gap, 8, 18);
    }
    if (count === 3) {
      rows.push([
        makeTile(moment, heroSpec(moment.id, 0, 58 + randOf(moment.id, 'hw', 2))),
      ]);
      rows.push(
        photoSpecsForRow(moment.id, [1, 2], 40, 3, 'sw', 84).map((spec) => makeTile(moment, spec)),
      );
      return clusterBlock(moment.id, rows, rowAlign(moment.id), 8 + randOf(moment.id, 'gap', 3), 8 + randOf(moment.id, 'rgap', 3), 18);
    }
    // 4 张及以上：第一行 1 主图 + 1 小图，其余照片按 2–3 张一行均匀排下去
    rows.push([
      makeTile(moment, heroSpec(moment.id, 0, 57 + randOf(moment.id, 'hw', 2))),
      ...photoSpecsForRow(moment.id, [1], 31, 2, 'sw', 33).map((spec) => makeTile(moment, spec)),
    ]);
    let nextIndex = 2;
    for (const size of balancedChunks(count - 2, 3)) {
      const indexes = Array.from({ length: size }, (_, index) => nextIndex + index);
      nextIndex += size;
      const base = size <= 1 ? 34 : size === 2 ? 40 : 27;
      const cap = size <= 1 ? 36 : 84;
      rows.push(
        photoSpecsForRow(moment.id, indexes, base, 2, 'sw', cap).map((spec) => makeTile(moment, spec)),
      );
    }
    return clusterBlock(moment.id, rows, rowAlign(moment.id), 8 + randOf(moment.id, 'gap', 3), 8 + randOf(moment.id, 'rgap', 3), 18);
  }

  // wide：更宽的板子，单行可放下 1 主图 + 2 小图，后续每行最多 4 张小图
  if (count === 2) {
    rows.push([
      makeTile(moment, heroSpec(moment.id, 0, 45 + randOf(moment.id, 'hw', 2))),
      ...photoSpecsForRow(moment.id, [1], 27, 2, 'sw', 30).map((spec) => makeTile(moment, spec)),
    ]);
    return clusterBlock(moment.id, rows, rowAlign(moment.id), 9 + randOf(moment.id, 'gap', 3), 10, 22);
  }
  if (count === 3) {
    rows.push([
      makeTile(moment, heroSpec(moment.id, 0, 42 + randOf(moment.id, 'hw', 2))),
      ...photoSpecsForRow(moment.id, [1, 2], 22, 1, 'sw', 45).map((spec) => makeTile(moment, spec)),
    ]);
    return clusterBlock(moment.id, rows, rowAlign(moment.id), 9 + randOf(moment.id, 'gap', 3), 10, 22);
  }
  rows.push([
    makeTile(moment, heroSpec(moment.id, 0, 42 + randOf(moment.id, 'hw', 2))),
    ...photoSpecsForRow(moment.id, [1, 2], 22, 1, 'sw', 45).map((spec) => makeTile(moment, spec)),
  ]);
  let nextIndex = 3;
  for (const size of balancedChunks(count - 3, 4)) {
    const indexes = Array.from({ length: size }, (_, index) => nextIndex + index);
    nextIndex += size;
    const base = size <= 1 ? 24 : size === 2 ? 28 : size === 3 ? 26 : 21;
    const vary = size === 4 ? 1 : 2;
    const cap = size <= 1 ? 28 : size === 2 ? 60 : size === 3 ? 84 : 88;
    rows.push(
      photoSpecsForRow(moment.id, indexes, base, vary, 'sw', cap).map((spec) => makeTile(moment, spec)),
    );
  }
  return clusterBlock(moment.id, rows, rowAlign(moment.id), 9 + randOf(moment.id, 'gap', 3), 10, 22);
}

function clusterBlock<T extends MomentWallMoment>(
  momentId: string,
  rows: MomentWallTile<T>[][],
  align: MomentWallAlign,
  gap: number,
  rowGap: number,
  marginBase: number,
): MomentWallBlock<T> {
  return {
    id: `cluster:${momentId}`,
    kind: 'cluster',
    groupId: momentId,
    multiPhoto: true,
    align,
    gap,
    sideGap: 0,
    rowGap,
    sideColumns: 0,
    marginTop: marginBase,
    tiles: rows.flat(),
    rows,
  };
}

function noteBlock<T extends MomentWallMoment>(
  moment: T,
  wide: boolean,
  first: boolean,
): MomentWallBlock<T> {
  const width = wide ? 32 + randOf(moment.id, 'nw', 5) : 58 + randOf(moment.id, 'nw', 9);
  const tile = makeTile(moment, {
    momentId: moment.id,
    photoIndex: -1,
    size: 'small',
    width,
    aspect: 'auto',
    showCaption: false,
  });
  return {
    id: `note:${moment.id}`,
    kind: 'note',
    groupId: moment.id,
    multiPhoto: false,
    align: rowAlign(moment.id),
    gap: 0,
    sideGap: 0,
    rowGap: 0,
    sideColumns: 0,
    marginTop: first ? 0 : (wide ? 18 : 15) + randOf(moment.id, 'gy', 8),
    tiles: [tile],
    rows: [],
  };
}

function heroLooseBlock<T extends MomentWallMoment>(
  items: readonly T[],
  wide: boolean,
  first: boolean,
): MomentWallBlock<T> {
  const firstMoment = items[0];
  const heroWidth = wide ? 43 + randOf(firstMoment.id, 'w', 3) : 59 + randOf(firstMoment.id, 'w', 3);
  const sideWidth = wide
    ? 22 + randOf(items[1].id, 'w', 2)
    : 32 + randOf(items[1].id, 'w', 3);
  const tiles = [
    makeTile(firstMoment, heroSpec(firstMoment.id, 0, heroWidth)),
    ...items
      .slice(1)
      .map((moment, index) => {
        const width = wide && index >= 2 ? 22 + randOf(moment.id, 'w', 2) : sideWidth;
        return makeTile(moment, smallSpec(moment.id, 0, width));
      }),
  ];
  return {
    id: `hero:${firstMoment.id}`,
    kind: 'hero',
    groupId: firstMoment.id,
    multiPhoto: false,
    align: wide ? rowAlign(firstMoment.id) : 'left',
    gap: wide ? 8 + randOf(firstMoment.id, 'gap', 3) : 8 + randOf(firstMoment.id, 'gap', 3),
    sideGap: 9 + randOf(firstMoment.id, 'sgap', 4),
    rowGap: 0,
    sideColumns: wide ? 2 : 1,
    marginTop: first ? 0 : (wide ? 16 : 14) + randOf(firstMoment.id, 'gy', 8),
    tiles,
    rows: [],
  };
}

function rowLooseBlock<T extends MomentWallMoment>(
  items: readonly T[],
  specs: TileSpec[],
  align: MomentWallAlign,
  gap: number,
  marginBase: number,
  first: boolean,
): MomentWallBlock<T> {
  const firstId = items[0]?.id ?? 'row';
  return {
    id: `row:${firstId}:${items.length}`,
    kind: 'row',
    groupId: firstId,
    multiPhoto: false,
    align,
    gap,
    sideGap: 0,
    rowGap: 0,
    sideColumns: 0,
    marginTop: first ? 0 : marginBase + randOf(firstId, 'gy', 8),
    tiles: items.map((moment, index) => makeTile(moment, { ...specs[index], momentId: moment.id })),
    rows: [],
  };
}

function planSinglePhotos<T extends MomentWallMoment>(
  run: readonly T[],
  wide: boolean,
  blocks: MomentWallBlock<T>[],
): void {
  let index = 0;
  let lastWasHero = false;
  while (index < run.length) {
    const remaining = run.length - index;
    const first = run[index];
    const firstOverall = blocks.length === 0 && index === 0;

    if (remaining === 1) {
      const spec: TileSpec = firstOverall
        ? {
            momentId: first.id,
            photoIndex: 0,
            size: 'hero',
            width: wide ? 40 : 64,
            aspect: 'landscape',
            showCaption: true,
          }
        : smallSpec(first.id, 0, wide ? 22 + randOf(first.id, 'w', 2) : 34);
      blocks.push({
        id: `row:${first.id}:1`,
        kind: 'row',
        groupId: first.id,
        multiPhoto: false,
        align: 'center',
        gap: 0,
        sideGap: 0,
        rowGap: 0,
        sideColumns: 0,
        marginTop: blocks.length === 0 ? 0 : (wide ? 16 : 14) + randOf(first.id, 'gy', 8),
        tiles: [makeTile(first, spec)],
        rows: [],
      });
      index += 1;
      lastWasHero = false;
      continue;
    }

    if (remaining === 2) {
      const second = run[index + 1];
      const specs = photoSpecsForRow(first.id, [0], wide ? 26 : 40, wide ? 3 : 4, 'w', 44);
      const other = photoSpecsForRow(second.id, [0], wide ? 26 : 38, wide ? 3 : 4, 'w', 44);
      // 单图随感只有一张照片，不能用 photoSeries 的多图下标规则
      const firstSpec: TileSpec = {
        ...smallSpec(first.id, 0, specs[0].width),
      };
      const secondSpec: TileSpec = {
        ...smallSpec(second.id, 0, other[0].width),
      };
      blocks.push(
        rowLooseBlock(
          [first, second],
          [firstSpec, secondSpec],
          rowAlign(first.id),
          wide ? 8 + randOf(first.id, 'gap', 3) : 7 + randOf(first.id, 'gap', 4),
          wide ? 16 : 14,
          blocks.length === 0,
        ),
      );
      index += 2;
      lastWasHero = false;
      continue;
    }

    const roll = randOf(first.id, 'block', 100);
    if (!wide) {
      if (remaining >= 3 && (firstOverall || (!lastWasHero && roll < 30))) {
        const group = [run[index], run[index + 1], run[index + 2]];
        blocks.push(heroLooseBlock(group, false, blocks.length === 0));
        index += 3;
        lastWasHero = true;
        continue;
      }
      const group = [run[index], run[index + 1], run[index + 2]];
      let widths = [
        27 + randOf(group[0].id, 'w', 5),
        27 + randOf(group[1].id, 'w', 5),
        27 + randOf(group[2].id, 'w', 5),
      ];
      const sum = widths.reduce((total, value) => total + value, 0);
      if (sum > 88) {
        const excess = sum - 88;
        widths = [widths[0], widths[1], Math.max(24, widths[2] - excess)];
      }
      const specs = group.map((moment, i) => smallSpec(moment.id, 0, widths[i]));
      blocks.push(
        rowLooseBlock(
          group,
          specs,
          rowAlign(first.id),
          7 + randOf(first.id, 'gap', 4),
          14,
          blocks.length === 0,
        ),
      );
      index += 3;
      lastWasHero = false;
      continue;
    }

    if (remaining >= 5 && (firstOverall || (!lastWasHero && roll < 32))) {
      const group = run.slice(index, index + 5);
      blocks.push(heroLooseBlock(group, true, blocks.length === 0));
      index += 5;
      lastWasHero = true;
      continue;
    }
    if (remaining >= 4) {
      const group = run.slice(index, index + 4);
      const specs = group.map((moment) =>
        smallSpec(moment.id, 0, 22 + randOf(moment.id, 'w', 2)),
      );
      blocks.push(
        rowLooseBlock(
          group,
          specs,
          rowAlign(first.id),
          8 + randOf(first.id, 'gap', 3),
          16,
          blocks.length === 0,
        ),
      );
      index += 4;
      lastWasHero = false;
      continue;
    }
    // remaining === 3
    const group = run.slice(index, index + 3);
    const specs = group.map((moment) =>
      smallSpec(moment.id, 0, 26 + randOf(moment.id, 'w', 3)),
    );
    blocks.push(
      rowLooseBlock(
        group,
        specs,
        rowAlign(first.id),
        8 + randOf(first.id, 'gap', 3),
        16,
        blocks.length === 0,
      ),
    );
    index += 3;
    lastWasHero = false;
  }
}

export function planMomentWall<T extends MomentWallMoment>(
  moments: readonly T[],
  options: MomentWallOptions = {},
): MomentWallBlock<T>[] {
  if (moments.length === 0) return [];
  const wide = options.wide === true;
  const blocks: MomentWallBlock<T>[] = [];
  let index = 0;

  while (index < moments.length) {
    const moment = moments[index];
    const photos = photosOf(moment);

    if (photos.length >= 2) {
      const block = buildCluster(moment, photos, wide);
      block.marginTop = blocks.length === 0 ? 0 : block.marginTop + randOf(moment.id, 'gy', 7);
      blocks.push(block);
      index += 1;
      continue;
    }

    if (photos.length === 0) {
      blocks.push(noteBlock(moment, wide, blocks.length === 0));
      index += 1;
      continue;
    }

    // 连续的单图随感放在一起，用主图 / 错落小图行排布
    const run: T[] = [];
    let cursor = index;
    while (cursor < moments.length && photosOf(moments[cursor]).length === 1) {
      run.push(moments[cursor]);
      cursor += 1;
    }
    planSinglePhotos(run, wide, blocks);
    index = cursor;
  }

  // 第一块 marginTop 保证为 0
  if (blocks[0]) blocks[0].marginTop = 0;
  return blocks;
}

/**
 * 纵向编织棉线：按瓦片实际位置分出上下层，只连接相邻两层。
 * - 下层瓦片先按横向位置对应到上层附近，再按行号奇偶交替交换相邻两根，
 *   形成一左一右、有节奏的斜向交叉；其余保持直落，错落但不打结；
 * - 每个下层瓦片只接一根线；上层瓦片可以接多个下层，形成分枝；
 * - 同一行的父瓦片按左右位置交替用红 / 蓝线，交叉处形成双色编织感。
 */
export function planMomentThreads(nodes: readonly MomentThreadNode[]): MomentThreadLink[] {
  if (nodes.length < 2) return [];
  const sorted = [...nodes].sort((a, b) => a.top - b.top || a.left - b.left || a.id.localeCompare(b.id));
  const rows: MomentThreadNode[][] = [];
  for (const item of sorted) {
    const current = rows[rows.length - 1];
    if (!current) {
      rows.push([item]);
      continue;
    }
    const rowTop = Math.min(...current.map((node) => node.top));
    // 同一行会有几像素的下沉 / 倾斜，超过这个落差才归到下一层
    if (item.top - rowTop <= 36) current.push(item);
    else rows.push([item]);
  }

  for (const row of rows) {
    row.sort((a, b) => a.left + a.width / 2 - (b.left + b.width / 2) || a.id.localeCompare(b.id));
  }

  const links: MomentThreadLink[] = [];
  const seen = new Set<string>();
  for (let rowIndex = 0; rowIndex < rows.length - 1; rowIndex += 1) {
    const upper = rows[rowIndex];
    const lower = rows[rowIndex + 1];
    if (upper.length === 0 || lower.length === 0) continue;

    const targets = lower.map((_, lowerIndex) => {
      if (upper.length <= 1) return 0;
      if (lower.length <= 1) return Math.floor(upper.length / 2);
      const mapped = Math.round(((lowerIndex + 0.5) / lower.length) * upper.length - 0.5);
      return Math.min(upper.length - 1, Math.max(0, mapped));
    });

    // 奇偶层交替错开一对，让交叉位置左右移动，而不是所有线都叠在同一个地方
    const start = rowIndex % 2 === 0 ? 0 : 1;
    for (let index = start; index + 1 < lower.length; index += 2) {
      if (targets[index] !== targets[index + 1]) {
        const swap = targets[index];
        targets[index] = targets[index + 1];
        targets[index + 1] = swap;
      }
    }

    lower.forEach((child, lowerIndex) => {
      const parentIndex = targets[lowerIndex];
      const parent = upper[parentIndex];
      if (!parent) return;
      const key = `${parent.id}|${child.id}`;
      if (seen.has(key)) return;
      seen.add(key);
      links.push({
        from: parent.id,
        to: child.id,
        color: parentIndex % 2 === 0 ? 'red' : 'blue',
      });
    });
  }
  return links;
}
