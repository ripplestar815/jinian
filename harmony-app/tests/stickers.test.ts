// 随感贴纸：手绘小物 + 照片抠图贴纸的数据校验、摆放与备份往返（纯函数）
import {
  BUILTIN_STICKERS,
  MAX_PLACED_STICKERS,
  builtinPackOf,
  resolveSticker,
  sanitizeLibraryState,
  sanitizePlacedStickers,
  sanitizeStickerBackup,
  stickerBaseSize,
  stickerVisibleInPicker,
} from '../src/lib/stickers.ts';
import { buildBackup, parseBackup, splitBackup } from '../src/lib/backup.ts';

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

const imageSrc = 'data:image/png;base64,iVBORw0KGgo=';

// ---- 内置贴纸：只保留手绘小物 ----
{
  check('内置贴纸 id 唯一', new Set(BUILTIN_STICKERS.map((item) => item.id)).size, BUILTIN_STICKERS.length);
  check('内置贴纸只有手绘一类', [...new Set(BUILTIN_STICKERS.map((item) => item.pack))], ['doodle']);
  check('手绘小物 10 张', BUILTIN_STICKERS.length, 10);
  check('没有文字贴纸和胶带', BUILTIN_STICKERS.some((item) => /word|tape/i.test(item.id)), false);
  const star = resolveSticker('builtin:doodle-star', { custom: [], hiddenPacks: [] });
  check('能按 id 取到内置手绘贴纸', [star?.kind, star?.name], ['builtin', '小星星']);
  check('内置手绘贴纸为方形 86', stickerBaseSize(star!), { width: 86, height: 86 });
  check('内置分类归属', builtinPackOf(BUILTIN_STICKERS[0]), 'doodle');
  check('隐藏分类后从面板消失', [
    stickerVisibleInPicker(star!, { custom: [], hiddenPacks: ['doodle'] }),
    stickerVisibleInPicker(star!, { custom: [], hiddenPacks: [] }),
  ], [false, true]);

  const custom = {
    id: 'st-image-1',
    kind: 'image' as const,
    name: '人像',
    src: imageSrc,
    width: 512,
    height: 1024,
    createdAt: 1,
    updatedAt: 1,
  };
  check('自定义照片贴纸能取到', resolveSticker(custom.id, { custom: [custom], hiddenPacks: [] })?.name, '人像');
  check('取不存在的贴纸返回 null', resolveSticker('missing', { custom: [custom], hiddenPacks: [] }), null);
  check('隐藏内置分类不影响照片贴纸可见', stickerVisibleInPicker(custom, { custom: [custom], hiddenPacks: ['doodle'] }), true);
  check('照片贴纸长边压到 128 并保留比例', stickerBaseSize(custom), { width: 64, height: 128 });
}

// ---- 贴纸库校验：只接受透明/图像 data URL，过滤旧文字贴纸 ----
{
  const cleaned = sanitizeLibraryState({
    custom: [
      {
        id: 'st-image-1',
        kind: 'image',
        name: '人像',
        src: imageSrc,
        width: 512,
        height: 640,
        createdAt: 15,
        updatedAt: 16,
      },
      { id: 'st-image-2', kind: 'image', name: '  ', src: 'data:image/png;base64,AAAA', width: 0, height: -3 },
      { id: 'st-text-old', kind: 'text', name: '旧文字贴纸', text: '不需要了', paper: 'watercolor', ink: 'ink' },
      { id: 'st-bad', kind: 'image', src: 'javascript:alert(1)', width: 1, height: 1 },
      { id: 'st-image-1', kind: 'image', src: imageSrc, width: 1, height: 1 },
      { id: 'builtin:doodle-star', kind: 'image', src: imageSrc, width: 1, height: 1 },
      'not-an-object',
    ],
    hiddenPacks: ['doodle', 'words', 'tape', 'doodle', 'nope'],
  });
  check('只保留合法的照片贴纸', cleaned.custom.map((item) => item.id), ['st-image-1', 'st-image-2']);
  check('照片贴纸保留透明 png 与尺寸', (() => {
    const item = cleaned.custom[0];
    return [item.src, item.width, item.height, item.name];
  })(), [imageSrc, 512, 640, '人像']);
  check('空名称回落照片贴纸、非法尺寸修成至少 1', (() => {
    const item = cleaned.custom[1];
    return [item.name, item.width, item.height];
  })(), ['照片贴纸', 1, 1]);
  check('旧文字贴纸被过滤掉', cleaned.custom.some((item) => (item as { kind?: string }).kind === 'text'), false);
  check('隐藏分类只保留手绘并去重', cleaned.hiddenPacks, ['doodle']);
  check('非法库结构回落空库', sanitizeLibraryState('oops'), { custom: [], hiddenPacks: [] });
}

// ---- 摆放数据校验 ----
{
  const placed = sanitizePlacedStickers([
    {
      id: 'p1',
      stickerId: 'builtin:doodle-star',
      anchor: 'tile:m1#p0',
      rx: 100,
      ry: -100,
      fx: 2,
      fy: -1,
      scale: 99,
      rotation: 999,
      z: 5,
    },
    { id: 'p1', stickerId: 'dup' },
    { id: 'p2', stickerId: '' },
    'bad',
    {
      id: 'p3',
      stickerId: 'st-image-1',
      anchor: '',
      rx: 0.25,
      ry: 0.5,
      fx: 0.4,
      fy: 0.6,
      scale: 1.2,
      rotation: -15,
      z: 2,
    },
  ]);
  check('过滤非法并去重', placed.map((item) => item.id), ['p1', 'p3']);
  check('越界数值被钳制', [
    placed[0].rx,
    placed[0].ry,
    placed[0].fx,
    placed[0].fy,
    placed[0].scale,
    placed[0].rotation,
  ], [20, -20, 1, 0, 3.5, 360]);
  check('空锚点回落 page', placed[1].anchor, 'page');
  check('正常数值原样保留', [placed[1].rx, placed[1].scale, placed[1].rotation], [0.25, 1.2, -15]);
  check('最多摆 120 张', sanitizePlacedStickers(
    Array.from({ length: 150 }, (_, index) => ({
      id: `p${index}`,
      stickerId: 'builtin:doodle-star',
      anchor: 'page',
      rx: 0.5,
      ry: 0.5,
      fx: 0.5,
      fy: 0.5,
      scale: 1,
      rotation: 0,
      z: index,
    })),
  ).length, MAX_PLACED_STICKERS);
}

// ---- 备份校验与往返 ----
{
  const backup = sanitizeStickerBackup({
    library: { custom: [], hiddenPacks: ['doodle'] },
    placed: [],
  });
  check('备份片段能过滤并保留', backup?.library.hiddenPacks, ['doodle']);
  check('空对象不算贴纸备份', sanitizeStickerBackup({}), undefined);
  check('非法值不算贴纸备份', sanitizeStickerBackup('oops'), undefined);

  const stickerState = {
    library: {
      custom: [
        {
          id: 'st-image-1',
          kind: 'image' as const,
          name: '人像',
          src: imageSrc,
          width: 200,
          height: 320,
          createdAt: 200,
          updatedAt: 200,
        },
      ],
      hiddenPacks: ['doodle' as const],
    },
    placed: [
      {
        id: 'sp-1',
        stickerId: 'st-image-1',
        anchor: 'tile:m1#p0',
        rx: 0.25,
        ry: 0.5,
        fx: 0.5,
        fy: 0.5,
        scale: 1.2,
        rotation: -8,
        z: 3,
      },
    ],
  };
  const base = {
    deviceId: 'dev',
    deviceName: 'device',
    schedules: [],
    memos: [],
    moments: [],
    recordSections: [],
    recordEntries: [],
    anniversaries: [],
    extras: { stickers: stickerState },
  };
  const payload = buildBackup(base);
  const parsed = parseBackup(JSON.stringify(payload));
  check('整份备份保留照片贴纸库与摆放', [
    parsed.extras?.stickers?.library.custom.map((item) => item.id),
    parsed.extras?.stickers?.library.hiddenPacks,
    parsed.extras?.stickers?.placed.map((item) => item.id),
  ], [['st-image-1'], ['doodle'], ['sp-1']]);
  check('备份里的透明贴纸图片与摆放参数完整', [
    parsed.extras?.stickers?.library.custom[0].src,
    parsed.extras?.stickers?.placed[0].anchor,
    parsed.extras?.stickers?.placed[0].rotation,
  ], [imageSrc, 'tile:m1#p0', -8]);

  const chunks = splitBackup(base);
  const chunkParsed = parseBackup(chunks[0].jsonText ?? chunks[0].text);
  check('分片备份也带上贴纸数据', [
    chunkParsed.extras?.stickers?.library.custom.length,
    chunkParsed.extras?.stickers?.placed.length,
  ], [1, 1]);

  const bad = buildBackup({
    ...base,
    extras: {
      stickers: {
        library: { custom: [{ id: 'bad', kind: 'image', src: 'http://x', width: 1, height: 1 }], hiddenPacks: [] },
        placed: [],
      },
    } as never,
  });
  check('非法贴纸图片不会进备份', parseBackup(JSON.stringify(bad)).extras?.stickers, {
    library: { custom: [], hiddenPacks: [] },
    placed: [],
  });
}

if (failed > 0) {
  throw new Error(` ${failed} 项未通过 `);
}
console.log('全部通过');
