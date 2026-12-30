// 随感照片墙：软木板排布（大图 + 侧栏小图 / 三张小图行）、顺序、宽度、图钉与连线（纯函数）
import { planMomentThreads, planMomentWall } from '../src/lib/moment-wall.ts';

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

const moments = Array.from({ length: 24 }, (_, index) => ({ id: `m${String(index).padStart(2, '0')}` }));
const blocks = planMomentWall(moments);
const tiles = blocks.flatMap((block) => block.tiles);
const minInner = 252; // 320px 窄屏：284 内容宽 - 板边框 6 - 板内边距 26

// ---- 确定性与顺序 ----
{
  const again = planMomentWall(moments);
  check('重复计算得到完全相同的排布', JSON.stringify(blocks), JSON.stringify(again));
  check('不改变输入里的时间顺序', tiles.map((tile) => tile.moment.id), moments.map((moment) => moment.id));
  check('每条随感都恰好出现一次', new Set(tiles.map((tile) => tile.moment.id)).size, moments.length);
}

// ---- 块结构：大图块（1 大 + 2 小）与普通行（1–3 小）----
{
  check('每块 1–3 张', blocks.every((block) => block.tiles.length >= 1 && block.tiles.length <= 3), true);
  check('大图块一行 1 大 2 小', blocks
    .filter((block) => block.kind === 'hero')
    .every((block) => block.tiles.length === 3 && block.sideColumns === 1 && block.tiles[0].size === 'hero' && block.tiles.slice(1).every((tile) => tile.size === 'small')), true);
  check('普通行全是小图', blocks
    .filter((block) => block.kind === 'row')
    .every((block) => block.sideColumns === 0 && block.tiles.every((tile) => tile.size === 'small')), true);
  check('第一块是大图块', blocks[0]?.kind, 'hero');
  let consecutiveHero = false;
  for (let index = 1; index < blocks.length; index += 1) {
    if (blocks[index].kind === 'hero' && blocks[index - 1].kind === 'hero') consecutiveHero = true;
  }
  check('大图块不会连续出现', consecutiveHero, false);
  check('同时有小图和大图', [tiles.some((tile) => tile.size === 'small'), tiles.some((tile) => tile.size === 'hero')], [true, true]);
  check('只有大图显示文字', tiles.every((tile) => tile.showCaption === (tile.size === 'hero')), true);
}

// ---- 紧凑与不溢出 ----
{
  check('第一块顶部间距为 0', blocks[0]?.marginTop, 0);
  check('块间距紧凑', blocks.slice(1).every((block) => block.marginTop >= 10 && block.marginTop <= 16), true);
  check('块间距有变化', new Set(blocks.slice(1).map((block) => block.marginTop)).size > 1, true);
  check('块内间距有变化', new Set(blocks.map((block) => block.gap)).size > 1, true);
  check('行对齐方式不止一种', new Set(blocks.filter((block) => block.kind === 'row').map((block) => block.align)).size > 1, true);
  check('320px 窄屏不溢出', blocks.every((block) => {
    const sum = block.kind === 'hero'
      ? block.tiles[0].width + block.tiles[1].width
      : block.tiles.map((tile) => tile.width).reduce((total, value) => total + value, 0);
    const gaps = block.gap * (block.kind === 'hero' ? 1 : Math.max(0, block.tiles.length - 1));
    return (sum / 100) * minInner + gaps <= minInner + 0.01;
  }), true);
  check('普通行宽度总和不超过 90%', blocks
    .filter((block) => block.kind === 'row')
    .every((block) => block.tiles.reduce((sum, tile) => sum + tile.width, 0) <= 90), true);
  check('大图与侧栏宽度总和不超过 95%', blocks
    .filter((block) => block.kind === 'hero')
    .every((block) => block.tiles[0].width + block.tiles[1].width <= 95), true);
}

// ---- 比例、倾斜、下沉与图钉 ----
{
  const smalls = tiles.filter((tile) => tile.size === 'small');
  const heroes = tiles.filter((tile) => tile.size === 'hero');
  check('小图混有不同比例', new Set(smalls.map((tile) => tile.aspect)).size > 1, true);
  check('大图都是横图', heroes.every((tile) => tile.aspect === 'landscape'), true);

  const tilts = tiles.map((tile) => tile.tilt);
  check('倾斜有左有右', [tilts.some((tilt) => tilt < 0), tilts.some((tilt) => tilt > 0)], [true, true]);
  check('小图倾斜明显', smalls.every((tile) => Math.abs(tile.tilt) >= 1.0 && Math.abs(tile.tilt) <= 2.6), true);
  check('大图倾斜更克制', heroes.every((tile) => Math.abs(tile.tilt) >= 0.6 && Math.abs(tile.tilt) <= 1.6), true);

  check('有上下错落的下沉', new Set(smalls.map((tile) => tile.drop)).size > 1, true);
  check('下沉幅度受控', tiles.every((tile) => tile.drop >= 0 && tile.drop <= (tile.size === 'hero' ? 4 : 8)), true);

  check('每张照片都有彩色图钉', tiles.every((tile) => ['red', 'yellow', 'green', 'blue'].includes(tile.pin)), true);
  check('图钉颜色不止一种', new Set(tiles.map((tile) => tile.pin)).size > 1, true);
  check('小图图钉位置略偏左右', smalls.every((tile) => tile.pinX >= 36 && tile.pinX <= 64), true);
  check('大图图钉不跑太偏', heroes.every((tile) => tile.pinX >= 42 && tile.pinX <= 58), true);
  check('图钉位置有变化', new Set(tiles.map((tile) => tile.pinX)).size > 1, true);
}

// ---- 少量 / 筛选结果 ----
{
  const one = planMomentWall(moments.slice(0, 1));
  check('1 条居中大图并显示文字', [
    one.length,
    one[0].kind,
    one[0].align,
    one[0].tiles[0].size,
    one[0].tiles[0].width,
    one[0].tiles[0].showCaption,
  ], [1, 'row', 'center', 'hero', 64, true]);

  const two = planMomentWall(moments.slice(0, 2));
  check('2 条用一主一小的图钉块', [
    two.length,
    two[0].kind,
    two[0].tiles.map((tile) => tile.size),
    two[0].tiles.map((tile) => tile.showCaption),
  ], [1, 'hero', ['hero', 'small'], [true, false]]);

  const filtered = planMomentWall(moments.slice(10, 20));
  check('筛选后的子集仍稳定有序', filtered.flatMap((block) => block.tiles.map((tile) => tile.moment.id)), moments.slice(10, 20).map((moment) => moment.id));
}

// ---- 平板宽屏：木板更宽、大图配 2 列 4 小图、普通行 4 张小图 ----
{
  const wideBlocks = planMomentWall(moments, { wide: true });
  const wideTiles = wideBlocks.flatMap((block) => block.tiles);
  check('宽屏重复计算一致', JSON.stringify(wideBlocks), JSON.stringify(planMomentWall(moments, { wide: true })));
  check('宽屏不改变时间顺序', wideTiles.map((tile) => tile.moment.id), moments.map((moment) => moment.id));
  check('宽屏第一块是大图块', wideBlocks[0]?.kind, 'hero');
  check('宽屏大图块为 1 大 + 2 列共 4 小', wideBlocks
    .filter((block) => block.kind === 'hero')
    .every((block) => block.tiles.length === 5 && block.sideColumns === 2 && block.tiles[0].size === 'hero' && block.tiles.slice(1).every((tile) => tile.size === 'small')), true);
  check('宽屏普通行最多 4 张小图', wideBlocks
    .filter((block) => block.kind === 'row')
    .every((block) => block.tiles.length >= 1 && block.tiles.length <= 4 && block.sideColumns === 0), true);
  check('宽屏有 4 张小图一整行', wideBlocks.some((block) => block.kind === 'row' && block.tiles.length === 4), true);
  let wideConsecutiveHero = false;
  for (let index = 1; index < wideBlocks.length; index += 1) {
    if (wideBlocks[index].kind === 'hero' && wideBlocks[index - 1].kind === 'hero') wideConsecutiveHero = true;
  }
  check('宽屏大图块不连续', wideConsecutiveHero, false);
  check('宽屏只有大图显示文字', wideTiles.every((tile) => tile.showCaption === (tile.size === 'hero')), true);

  // 600px 平板竖屏：主内容 552 - 木板边框 6 - 宽屏内边距 36 = 510px
  const minWideInner = 510;
  check('宽屏 600px 窄板不溢出', wideBlocks.every((block) => {
    const sum = block.kind === 'hero'
      ? block.tiles[0].width + block.sideColumns * block.tiles[1].width
      : block.tiles.map((tile) => tile.width).reduce((total, value) => total + value, 0);
    const gaps = block.gap * (block.kind === 'hero' ? block.sideColumns : Math.max(0, block.tiles.length - 1));
    return (sum / 100) * minWideInner + gaps <= minWideInner + 0.01;
  }), true);

  // 大图块右侧 4 张小图按「从左到右、从上到下」轮流分布，阅读顺序仍是时间顺序
  const wideHero = wideBlocks.find((block) => block.kind === 'hero')!;
  const side = wideHero.tiles.slice(1);
  const rowMajor = [];
  for (let row = 0; row < Math.ceil(side.length / wideHero.sideColumns); row += 1) {
    for (let column = 0; column < wideHero.sideColumns; column += 1) {
      const tile = side[row * wideHero.sideColumns + column];
      if (tile) rowMajor.push(tile.moment.id);
    }
  }
  check('宽屏侧栏按时间顺序排布', [wideHero.tiles[0].moment.id, ...rowMajor], wideHero.tiles.map((tile) => tile.moment.id));

  const wideOne = planMomentWall(moments.slice(0, 1), { wide: true });
  check('宽屏 1 条居中大图', [wideOne[0].align, wideOne[0].tiles[0].width, wideOne[0].tiles[0].showCaption], ['center', 40, true]);
  const wideTwo = planMomentWall(moments.slice(0, 2), { wide: true });
  check('宽屏 2 条居中一主一小', [wideTwo[0].kind, wideTwo[0].align, wideTwo[0].tiles.map((tile) => tile.size)], ['hero', 'center', ['hero', 'small']]);
}

// ---- 图钉连线：确定性、只连已有随感、红蓝都有、弯向受控 ----
{
  const links = planMomentThreads(blocks);
  const ids = new Set(moments.map((moment) => moment.id));
  check('连线重复计算一致', JSON.stringify(links), JSON.stringify(planMomentThreads(blocks)));
  check('连线只连接已有随感', links.every((link) => ids.has(link.from) && ids.has(link.to)), true);
  check('连线不连自己', links.every((link) => link.from !== link.to), true);
  check('连线没有重复边', new Set(links.map((link) => (link.from < link.to ? `${link.from}|${link.to}` : `${link.to}|${link.from}`))).size, links.length);
  check('连线同时有红蓝两色', [links.some((link) => link.color === 'red'), links.some((link) => link.color === 'blue')], [true, true]);
  check('连线数量适中', links.length > 0 && links.length <= moments.length, true);
  check('连线弯向受控', links.every((link) => Math.abs(link.bend) >= 0.45 && Math.abs(link.bend) <= 1), true);

  const wideLinks = planMomentThreads(planMomentWall(moments, { wide: true }));
  check('宽屏也有红蓝连线', [wideLinks.some((link) => link.color === 'red'), wideLinks.some((link) => link.color === 'blue')], [true, true]);

  check('只有 1 条随感时不画线', planMomentThreads(planMomentWall(moments.slice(0, 1))).length, 0);
  check('2 条随感之间也有一条线', planMomentThreads(planMomentWall(moments.slice(0, 2))).length, 1);
}

if (failed > 0) {
  throw new Error(` ${failed} 项未通过 `);
}
console.log('全部通过');
