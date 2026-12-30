// 随感照片墙：多图成簇拆卡、纯文字纸片、顺序与棉线（纯函数）
import { planMomentThreads, planMomentWall } from '../src/lib/moment-wall.ts';
import type { MomentWallBlock, MomentWallMoment } from '../src/lib/moment-wall.ts';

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

type Source = MomentWallMoment & { note: string };

const m = (id: string, photos: string[], note = ''): Source => ({ id, photos, note });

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

// ---- 棉线：拉直放射、同组同色红蓝两色、不跨随感 ----
{
  const links = planMomentThreads(blocks);
  const tileGroup = new Map<string, string>();
  for (const tile of tiles) tileGroup.set(tile.id, tile.momentId);
  const groupOrder = new Map<string, string[]>();
  for (const tile of tiles) {
    if (tile.kind !== 'photo') continue;
    const list = groupOrder.get(tile.momentId) ?? [];
    list.push(tile.id);
    groupOrder.set(tile.momentId, list);
  }
  const clusters = blocks.filter((block) => block.kind === 'cluster');

  check('连线重复计算一致', JSON.stringify(links), JSON.stringify(planMomentThreads(blocks)));
  check('只有多图簇之间连线', clusters.reduce((sum, block) => sum + block.tiles.length - 1, 0), links.length);
  check('每条线只连接同一条随感', links.every((link) => tileGroup.get(link.from) === tileGroup.get(link.to)), true);
  check('没有自连线和重复边', new Set(links.map((link) => `${link.from}|${link.to}`)).size === links.length && links.every((link) => link.from !== link.to), true);
  check('同组同色且只用红蓝两色', clusters.every((block) => {
    const groupLinks = links.filter((link) => tileGroup.get(link.from) === block.groupId);
    return groupLinks.length > 0 && groupLinks.every((link) => link.color === groupLinks[0].color) && groupLinks.every((link) => link.color === 'red' || link.color === 'blue');
  }), true);
  check('多组之间红蓝交替出现', new Set(links.map((link) => link.color)).size, 2);
  check('同组内从首张（或前两张）放射到其余照片', clusters.every((block) => {
    const ordered = groupOrder.get(block.groupId) ?? [];
    const edges = links
      .filter((link) => tileGroup.get(link.from) === block.groupId)
      .map((link) => {
        const a = ordered.indexOf(link.from);
        const b = ordered.indexOf(link.to);
        return a < b ? [a, b] : [b, a];
      });
    const expected: number[][] = [[0, 1]];
    for (let index = 2; index < ordered.length; index += 1) {
      const hub = ordered.length >= 4 && index % 2 === 1 ? 1 : 0;
      expected.push([hub, index]);
    }
    return JSON.stringify(edges) === JSON.stringify(expected);
  }), true);
  check('单图与纯文字不拉线', links.every((link) => (groupOrder.get(tileGroup.get(link.from) ?? '')?.length ?? 0) >= 2), true);

  const wideLinks = planMomentThreads(wideBlocks);
  check('宽屏同样只在同组内放射', wideLinks.length, links.length);
  check('只有 1 张照片时不画线', planMomentThreads(planMomentWall([m('single', ['a'])])).length, 0);
  check('纯文字不画线', planMomentThreads(planMomentWall([m('text', [], '只剩文字')])).length, 0);
  check('2 张照片之间只有一条线', planMomentThreads(planMomentWall([m('pair', ['a', 'b'])])).length, 1);
  check('2 张照片的线从第 1 张连到第 2 张', planMomentThreads(planMomentWall([m('pair', ['a', 'b'])])).map((link) => [link.from, link.to]), [['pair#p0', 'pair#p1']]);
}

if (failed > 0) {
  throw new Error(` ${failed} 项未通过 `);
}
console.log('全部通过');
