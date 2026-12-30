// 随感照片墙：多图成簇拆卡、纯文字纸片、顺序与棉线（纯函数）
import { planMomentThreads, planMomentWall } from '../src/lib/moment-wall.ts';
import type { MomentThreadNode, MomentWallBlock, MomentWallMoment } from '../src/lib/moment-wall.ts';

let failed = 0;

function check(name: string, actual: unknown, expected: unknown) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (!ok) {
    failed++;
    console.log(`✗ ${name}\n   期望 ${JSON.stringify(expected)}\n   实际 ${JSON.stringify(actual)}`);
  } else {
    console.log(`✓ ${name}`);
  }
}

type Source = MomentWallMoment & { note: string; createdAt: number };

let daySeed = 0;
const m = (id: string, photos: string[], note = '', createdAt?: number): Source => {
  daySeed += 1;
  return {
    id,
    photos,
    note,
    createdAt: createdAt ?? new Date(2026, 11, 1 + (daySeed % 12), 12).getTime(),
  };
};

const source: Source[] = [
  m('n1', [], '今天只写字，也值得记下来。'),
  m('s1', ['s1a']),
  m('m2', ['m2a', 'm2b']),
  m('s2', ['s2a'], '单图一'),
  m('s3', ['s3a']),
  m('s4', ['s4a']),
  m('m3', ['m3a', 'm3b', 'm3c'], '三张连在一起'),
  m('n2', [], '第二张纸片'),
  m('m5', ['m5a', 'm5b', 'm5c', 'm5d', 'm5e']),
  m('m9', Array.from({ length: 9 }, (_, i) => `m9-${i + 1}`)),
];

const expectedTiles: string[] = [];
for (const item of source) {
  const photos = item.photos ?? [];
  if (photos.length === 0) expectedTiles.push(`${item.id}#text`);
  else photos.forEach((_, index) => expectedTiles.push(`${item.id}#p${index}`));
}

function usageOf(block: MomentWallBlock<Source>, inner: number): number {
  if (block.kind === 'hero') {
    const hero = block.tiles[0];
    const side = block.tiles.slice(1);
    const columns = Math.max(1, block.sideColumns);
    const sideColumns = Array.from({ length: columns }, (_, index) =>
      side.filter((__, tileIndex) => tileIndex % columns === index),
    );
    const width = hero.width + sideColumns.reduce((sum, column) => sum + (column[0]?.width ?? 0), 0);
    return (width / 100) * inner + block.gap * sideColumns.length;
  }
  if (block.kind === 'cluster') {
    return Math.max(
      ...block.rows.map((row) => {
        const sum = row.reduce((total, tile) => total + tile.width, 0);
        return (sum / 100) * inner + block.gap * Math.max(0, row.length - 1);
      }),
    );
  }
  const sum = block.tiles.reduce((total, tile) => total + tile.width, 0);
  return (sum / 100) * inner + block.gap * Math.max(0, block.tiles.length - 1);
}

const blocks = planMomentWall(source);
const wideBlocks = planMomentWall(source, { wide: true });
const tiles = blocks.flatMap((block) => block.tiles);
const wideTiles = wideBlocks.flatMap((block) => block.tiles);

// ---- 顺序、完整性与成组 ----
{
  const again = planMomentWall(source);
  check('重复计算得到完全相同的排布', JSON.stringify(blocks), JSON.stringify(again));
  check('重复计算宽屏也一致', JSON.stringify(wideBlocks), JSON.stringify(planMomentWall(source, { wide: true })));
  check('不改变输入顺序：瓦片按随感与选图顺序展开', tiles.map((tile) => tile.id), expectedTiles);
  check('每条随感的每张照片恰好出现一次', new Set(tiles.map((tile) => tile.id)).size, expectedTiles.length);
  check('宽屏也不改变顺序', wideTiles.map((tile) => tile.id), expectedTiles);
  check('块 id 唯一', new Set(blocks.map((block) => block.id)).size, blocks.length);

  const clusters = blocks.filter((block) => block.kind === 'cluster');
  check('多图随感各自独立成簇，不被其他随感插队', clusters.map((block) => block.groupId), ['m2', 'm3', 'm5', 'm9']);
  check('多图簇按原片数拆成独立瓦片', clusters.map((block) => block.tiles.length), [2, 3, 5, 9]);
  check('簇内每张照片都保留原随感与下标', clusters.every((block) =>
    block.tiles.every((tile, index) => tile.momentId === block.groupId && tile.photoIndex === index && tile.photo === source.find((item) => item.id === block.groupId)?.photos?.[index]),
  ), true);
  check('簇内行展开顺序与阅读顺序一致', clusters.every((block) =>
    JSON.stringify(block.rows.flat().map((tile) => tile.id)) === JSON.stringify(block.tiles.map((tile) => tile.id)),
  ), true);
  check('多图随感不会出现在别的块里', (() => {
    const multiIds = ['m2', 'm3', 'm5', 'm9'];
    return blocks
      .filter((block) => block.kind !== 'cluster')
      .every((block) => block.tiles.every((tile) => !multiIds.includes(tile.momentId)));
  })(), true);

  const noteBlocks = blocks.filter((block) => block.kind === 'note');
  check('纯文字随感各自是纸片块', noteBlocks.map((block) => block.groupId), ['n1', 'n2']);
  check('纯文字纸片没有照片、没有占位图', noteBlocks.every((block) =>
    block.tiles.length === 1 && block.tiles[0].kind === 'note' && block.tiles[0].photo === null && block.tiles[0].photoIndex === -1,
  ), true);
  check('纸片不当作大图', noteBlocks.every((block) => block.tiles[0].size === 'small' && block.tiles[0].aspect === 'auto'), true);

  check('第一块顶部间距为 0', blocks[0].marginTop, 0);
  check('块间距有松有紧并保持可读', blocks.slice(1).every((block) => block.marginTop >= 15 && block.marginTop <= 31), true);
  check('块间距有变化', new Set(blocks.slice(1).map((block) => block.marginTop)).size > 1, true);
  check('只有一组主图照片显示文字', tiles.every((tile) => tile.showCaption === (tile.kind === 'photo' && tile.photoIndex === 0 && tile.size === 'hero')), true);
  check('纯文字随感单独成纸片，不共用主图文字', noteBlocks.every((block) => block.tiles[0].showCaption === false), true);
}

// ---- 多图簇结构 ----
{
  const compact = planMomentWall(source);
  const clusters = compact.filter((block) => block.kind === 'cluster');
  check('手机 2 图一主一小', clusters.find((block) => block.groupId === 'm2')?.rows.map((row) => row.map((tile) => tile.size)), [['hero', 'small']]);
  check('手机 3 图：主图一行 + 两张小图一行', clusters.find((block) => block.groupId === 'm3')?.rows.map((row) => row.length), [1, 2]);
  check('手机 5 图：主图带一张 + 三张一行', clusters.find((block) => block.groupId === 'm5')?.rows.map((row) => row.length), [2, 3]);
  check('手机 9 图：主图带一张 + 后续小图均匀分行', clusters.find((block) => block.groupId === 'm9')?.rows.map((row) => row.length), [2, 3, 2, 2]);
  check('簇内第一张都是主图并显示文字', clusters.every((block) => block.tiles[0].size === 'hero' && block.tiles[0].showCaption && block.tiles.slice(1).every((tile) => tile.size === 'small' && !tile.showCaption)), true);

  const wideClusters = wideBlocks.filter((block) => block.kind === 'cluster');
  check('平板 2 图一主一小', wideClusters.find((block) => block.groupId === 'm2')?.rows.map((row) => row.length), [2]);
  check('平板 3 图一排放下', wideClusters.find((block) => block.groupId === 'm3')?.rows.map((row) => row.length), [3]);
  check('平板 5 图：一排 3 张 + 一排 2 张', wideClusters.find((block) => block.groupId === 'm5')?.rows.map((row) => row.length), [3, 2]);
  check('平板 9 图：一排 3 张 + 两排各 3 张', wideClusters.find((block) => block.groupId === 'm9')?.rows.map((row) => row.length), [3, 3, 3]);
  check('平板普通行最多 4 张', wideBlocks.filter((block) => block.kind === 'row').every((block) => block.tiles.length <= 4), true);
  const wideRowFour = planMomentWall(
    [m('r1', ['a']), m('r2', ['b']), m('r3', ['c']), m('r4', ['d'])],
    { wide: true },
  );
  check('平板 4 张单图小图能排成一整行', wideRowFour.some((block) => block.kind === 'row' && block.tiles.length === 4), true);

  check('手机侧栏最多 1 列', blocks.filter((block) => block.kind === 'hero').every((block) => block.sideColumns === 1), true);
  check('平板主图块最多 2 列侧栏', wideBlocks.filter((block) => block.kind === 'hero').every((block) => block.sideColumns === 2), true);
}

// ---- 不溢出（320px 手机 / 600px 平板竖屏）----
{
  const minInner = 252; // 320px 窄屏：284 内容宽 - 板边框 6 - 板内边距 26
  const minWideInner = 510; // 600px：552 内容宽 - 板边框 6 - 宽屏内边距 36
  check('320px 窄屏所有块都不溢出', blocks.every((block) => usageOf(block, minInner) <= minInner + 0.01), true);
  check('平板 600px 所有块都不溢出', wideBlocks.every((block) => usageOf(block, minWideInner) <= minWideInner + 0.01), true);
  check('手机普通行宽度总和不超过 90%', blocks
    .filter((block) => block.kind === 'row')
    .every((block) => block.tiles.reduce((sum, tile) => sum + tile.width, 0) <= 90), true);
  check('手机每个簇内每行至少 1 张且不超过 3 张', blocks
    .filter((block) => block.kind === 'cluster')
    .every((block) => block.rows.every((row) => row.length >= 1 && row.length <= 3)), true);
  check('平板每个簇内每行不少于 3 张或只剩收尾', wideBlocks
    .filter((block) => block.kind === 'cluster')
    .every((block) => block.rows.slice(0, -1).every((row) => row.length >= 3)), true);
}

// ---- 比例、倾斜、下沉、图钉 ----
{
  const photoTiles = tiles.filter((tile) => tile.kind === 'photo');
  const smalls = photoTiles.filter((tile) => tile.size === 'small');
  const heroes = photoTiles.filter((tile) => tile.size === 'hero');
  check('小图混有不同比例', new Set(smalls.map((tile) => tile.aspect)).size > 1, true);
  check('大图都是横图', heroes.every((tile) => tile.aspect === 'landscape'), true);

  const tilts = tiles.map((tile) => tile.tilt);
  check('倾斜有左有右', [tilts.some((tilt) => tilt < 0), tilts.some((tilt) => tilt > 0)], [true, true]);
  check('小图倾斜明显', smalls.every((tile) => Math.abs(tile.tilt) >= 0.9 && Math.abs(tile.tilt) <= 2.4), true);
  check('大图倾斜更克制', heroes.every((tile) => Math.abs(tile.tilt) >= 0.6 && Math.abs(tile.tilt) <= 1.5), true);

  check('有上下错落的下沉', new Set(smalls.map((tile) => tile.drop)).size > 1, true);
  check('下沉幅度受控', tiles.every((tile) => tile.drop >= 0 && tile.drop <= (tile.size === 'hero' ? 4 : 7)), true);

  check('每张照片都有手绘图钉', tiles.every((tile) => ['red', 'yellow', 'green', 'blue'].includes(tile.pin)), true);
  check('图钉颜色不止一种', new Set(tiles.map((tile) => tile.pin)).size > 1, true);
  check('小图图钉位置略偏左右', tiles.filter((tile) => tile.size === 'small').every((tile) => tile.pinX >= 38 && tile.pinX <= 62), true);
  check('大图图钉不跑太偏', heroes.every((tile) => tile.pinX >= 44 && tile.pinX <= 56), true);
}

// ---- 少量 / 筛选结果 ----
{
  const one = planMomentWall(source.slice(1, 2));
  check('1 张照片居中主图', [
    one.length,
    one[0].kind,
    one[0].align,
    one[0].tiles[0].size,
    one[0].tiles[0].width,
    one[0].tiles[0].showCaption,
  ], [1, 'row', 'center', 'hero', 64, true]);

  const oneWide = planMomentWall(source.slice(1, 2), { wide: true });
  check('平板 1 张照片居中主图', [oneWide[0].align, oneWide[0].tiles[0].width, oneWide[0].tiles[0].showCaption], ['center', 40, true]);

  const noteOnly = planMomentWall(source.slice(0, 1));
  check('只有一条纯文字随感也能成纸片', [noteOnly.length, noteOnly[0].kind, noteOnly[0].tiles[0].kind], [1, 'note', 'note']);

  const twoPhotos = planMomentWall([m('pair', ['a', 'b'])]);
  check('一条随感两张照片拆成两片并同簇', [twoPhotos.length, twoPhotos[0].kind, twoPhotos[0].tiles.map((tile) => tile.id)], [1, 'cluster', ['pair#p0', 'pair#p1']]);

  const filtered = planMomentWall(source.slice(2, 7));
  check('筛选后的子集仍稳定有序且不溢出', filtered.flatMap((block) => block.tiles.map((tile) => tile.id)), expectedTiles.slice(2, 10));
}

// ---- 图钉：同一天同色，相邻自然日不同色 ----
{
  const sameDayMorning = new Date(2026, 11, 30, 8, 15).getTime();
  const sameDayNight = new Date(2026, 11, 30, 23, 40).getTime();
  const nextDay = new Date(2026, 11, 31, 8, 15).getTime();
  const dated = planMomentWall([
    m('day-a', ['a'], '', sameDayMorning),
    m('day-b', ['b1', 'b2'], '', sameDayNight),
    m('day-c', [], '只写字', sameDayNight),
    m('day-d', ['d'], '', nextDay),
  ]);
  const tilesOf = (id: string) => dated.flatMap((block) => block.tiles).filter((tile) => tile.momentId === id);
  const pinA = tilesOf('day-a')[0].pin;
  const pinB = tilesOf('day-b').map((tile) => tile.pin);
  const pinC = tilesOf('day-c')[0].pin;
  const pinD = tilesOf('day-d')[0].pin;
  check('同一天不同随感与多图共用同色图钉', [pinB.every((pin) => pin === pinA), pinC === pinA], [true, true]);
  check('同一条多图随感的每张照片图钉同色', new Set(tilesOf('day-b').map((tile) => tile.pin)).size, 1);
  check('相邻两天用不同颜色的图钉', pinD !== pinA, true);
}

// ---- 棉线：按上下位置纵向相连，不按日期，不横连同一行 ----
{
  const node = (
    id: string,
    left: number,
    top: number,
    width = 100,
    height = 100,
  ): MomentThreadNode => ({ id, left, top, width, height });
  const linkPairs = (nodes: MomentThreadNode[]) =>
    planMomentThreads(nodes)
      .map((link) => `${link.from}->${link.to}`)
      .sort();

  check('没有瓦片不画线', planMomentThreads([]).length, 0);
  check('只有一个瓦片不画线', planMomentThreads([node('only', 0, 0)]).length, 0);

  const oneRow = [
    node('r1a', 0, 0),
    node('r1b', 120, 4),
    node('r1c', 240, 1),
  ];
  check('同一行左右相邻不横向连线', planMomentThreads(oneRow).length, 0);

  const rows = [
    node('a', 0, 0),
    node('b', 110, 6),
    node('c', 220, 2),
    node('d', 8, 140),
    node('e', 118, 146),
    node('f', 228, 142),
    node('g', 6, 282),
    node('h', 116, 288),
    node('i', 226, 284),
  ];
  const vertical = planMomentThreads(rows);
  const byId = new Map(rows.map((item) => [item.id, item]));
  check('上下层之间左右交替交叉，其余直落', linkPairs(rows), [
    'a->e',
    'b->d',
    'c->f',
    'd->g',
    'e->i',
    'f->h',
  ]);
  check('相邻层之间有斜向交叉，但不跨层乱连', (() => {
    const cross = (a: MomentThreadNode, b: MomentThreadNode) => {
      const ax = a.left + a.width / 2;
      const ay = a.top + a.height / 2;
      const bx = b.left + b.width / 2;
      const by = b.top + b.height / 2;
      return { ax, ay, bx, by };
    };
    const segments = vertical.map((link) => {
      const from = cross(byId.get(link.from)!, byId.get(link.from)!);
      const to = cross(byId.get(link.to)!, byId.get(link.to)!);
      return { x1: from.ax, y1: from.ay, x2: to.bx, y2: to.by };
    });
    const ccw = (ax: number, ay: number, bx: number, by: number, cx: number, cy: number) =>
      (cy - ay) * (bx - ax) - (by - ay) * (cx - ax);
    const intersects = (s: typeof segments[number], t: typeof segments[number]) =>
      ccw(s.x1, s.y1, s.x2, s.y2, t.x1, t.y1) * ccw(s.x1, s.y1, s.x2, s.y2, t.x2, t.y2) < 0 &&
      ccw(t.x1, t.y1, t.x2, t.y2, s.x1, s.y1) * ccw(t.x1, t.y1, t.x2, t.y2, s.x2, s.y2) < 0;
    let crossings = 0;
    for (let a = 0; a < segments.length; a += 1) {
      for (let b = a + 1; b < segments.length; b += 1) {
        if (intersects(segments[a], segments[b])) crossings += 1;
      }
    }
    return crossings;
  })(), 2);
  check('每条线都从上方瓦片连到下方瓦片', vertical.every((link) => {
    const from = byId.get(link.from)!;
    const to = byId.get(link.to)!;
    return from.top < to.top && from.top + from.height <= to.top + 12;
  }), true);
  check('每个下方瓦片最多只有一个上方连线', (() => {
    const children = vertical.map((link) => link.to);
    return new Set(children).size === children.length;
  })(), true);
  check('纵向连线重复计算一致', JSON.stringify(vertical), JSON.stringify(planMomentThreads(rows)));
  check('没有自连线和重复边', new Set(vertical.map((link) => `${link.from}|${link.to}`)).size === vertical.length && vertical.every((link) => link.from !== link.to), true);
  check('连线只用红蓝两色', vertical.every((link) => link.color === 'red' || link.color === 'blue'), true);
  check('只有一个上层瓦片时左右两枝同色', (() => {
    const branch = planMomentThreads([
      node('branch-parent', 100, 0, 120, 100),
      node('branch-left', 70, 140, 80, 100),
      node('branch-right', 170, 144, 80, 100),
    ]);
    const colors = branch.filter((link) => link.from === 'branch-parent').map((link) => link.color);
    return branch.length === 2 && colors.length === 2 && colors[0] === colors[1];
  })(), true);

  check('一个上方瓦片可以分枝连到多个下方瓦片', linkPairs([
    node('fan-parent', 100, 0, 120, 100),
    node('fan-left', 70, 140, 80, 100),
    node('fan-right', 170, 144, 80, 100),
  ]), ['fan-parent->fan-left', 'fan-parent->fan-right']);
  check('一个下方瓦片只接上层的一根线', linkPairs([
    node('pick-a', 0, 0, 80, 100),
    node('pick-b', 120, 0, 80, 100),
    node('pick-child', 105, 140, 80, 100),
  ]), ['pick-b->pick-child']);
  check('三层竖向只会接到相邻上层，不跨层乱连', linkPairs([
    node('chain-a', 50, 0),
    node('chain-b', 50, 140),
    node('chain-c', 50, 280),
  ]), ['chain-a->chain-b', 'chain-b->chain-c']);
  check('分枝与纵向连线在不同输入下红蓝都会出现', (() => {
    const parents = ['p1', 'p2', 'p3', 'p4', 'p5', 'p6'].map((id, index) =>
      node(id, index * 120, 0, 100, 100),
    );
    const children = ['c1', 'c2', 'c3', 'c4', 'c5', 'c6'].map((id, index) =>
      node(id, index * 120 + 4, 140, 100, 100),
    );
    const colors = new Set(planMomentThreads([...parents, ...children]).map((link) => link.color));
    return colors.size;
  })(), 2);
}

if (failed > 0) {
  throw new Error(` ${failed} 项未通过 `);
}
console.log('全部通过');
