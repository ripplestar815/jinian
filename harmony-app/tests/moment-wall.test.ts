// 随感照片墙：软木板排布（大图 + 侧栏小图 / 三张小图行）、顺序、宽度与图钉（纯函数）
import { planMomentWall } from '../src/lib/moment-wall.ts';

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
    .every((block) => block.tiles.length === 3 && block.tiles[0].size === 'hero' && block.tiles.slice(1).every((tile) => tile.size === 'small')), true);
  check('普通行全是小图', blocks
    .filter((block) => block.kind === 'row')
    .every((block) => block.tiles.every((tile) => tile.size === 'small')), true);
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

if (failed > 0) {
  throw new Error(` ${failed} 项未通过 `);
}
console.log('全部通过');
