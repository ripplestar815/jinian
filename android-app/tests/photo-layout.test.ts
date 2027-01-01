// 随感照片手动摆位：数据校验、拖拽层级顺序与备份往返（纯函数）
import {
  MAX_PHOTO_LAYOUTS,
  nextPhotoOrder,
  photoLayoutMap,
  photoOffsetPixels,
  photoZIndex,
  prepareRestoredPhotoLayouts,
  sanitizePhotoLayouts,
} from '../src/lib/photo-layout.ts';
import { buildBackup, parseBackup } from '../src/lib/backup.ts';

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

// ---- 校验与默认值 ----
{
  const cleaned = sanitizePhotoLayouts([
    { id: 'm1#p0', x: 0.25, y: -0.5, order: 1 },
    { id: 'm1#p0', x: 0.9, y: 0.9, order: 2 },
    { id: '', x: 1, y: 1, order: 1 },
    { id: 'm2#p1', x: 999, y: -999, order: -3 },
    { id: 'm3#p0', x: 'bad', y: null, order: 'bad' },
    { id: 'm4#p0', x: 1, y: 1, order: 99999999 },
    'bad',
  ]);
  check('去重并过滤非法项', cleaned.map((item) => item.id), ['m1#p0', 'm2#p1', 'm3#p0', 'm4#p0']);
  check('合法摆位原样保留', [cleaned[0].x, cleaned[0].y, cleaned[0].order], [0.25, -0.5, 1]);
  check('越界偏移钳制', [cleaned[1].x, cleaned[1].y], [100, -100]);
  check('顺序号至少为 1', [cleaned[1].order, cleaned[2].order], [1, 1]);
  check('非法数字回落 0 / 1', [cleaned[2].x, cleaned[2].y, cleaned[2].order], [0, 0, 1]);
  check('超大顺序号钳制', cleaned[3].order, 1_000_000);
  check('非数组回落空列表', sanitizePhotoLayouts('oops'), []);
  check('最多保留 300 条', sanitizePhotoLayouts(
    Array.from({ length: MAX_PHOTO_LAYOUTS + 20 }, (_, index) => ({
      id: `tile-${index}`,
      x: 0.1,
      y: 0.2,
      order: index + 1,
    })),
  ).length, MAX_PHOTO_LAYOUTS);
}

// ---- 拖动顺序与层级：先拖动的压住后拖动的 ----
{
  const first = { id: 'a#p0', x: 0.1, y: 0.2, order: nextPhotoOrder([]) };
  const second = { id: 'b#p0', x: 0.2, y: 0.3, order: nextPhotoOrder([first]) };
  const third = { id: 'c#p0', x: 0.3, y: 0.4, order: nextPhotoOrder([first, second]) };
  check('首次拖动依次分配顺序号', [first.order, second.order, third.order], [1, 2, 3]);
  check('先拖动的层级更高', [photoZIndex(first) > photoZIndex(second), photoZIndex(second) > photoZIndex(third)], [true, true]);
  check('手动摆位层级都高于默认照片（大于 0）', photoZIndex(third) > 0, true);
  check('再拖已有照片保持原顺序号', nextPhotoOrder([first, second, third]), 4);
  const map = photoLayoutMap([first, second]);
  check('映射能取到指定瓦片摆位', [map.get('a#p0')?.order, map.get('missing')], [1, undefined]);
  check('偏移像素按墙宽换算', photoOffsetPixels(first, 400), { x: 40, y: 80 });
  check('未拖动或墙宽无效时偏移为 0', [photoOffsetPixels(undefined, 400), photoOffsetPixels(first, 0)], [{ x: 0, y: 0 }, { x: 0, y: 0 }]);
}

// ---- 备份往返 ----
{
  const layout = [{ id: 'm1#p0', x: 0.125, y: -0.75, order: 2 }];
  const base = {
    deviceId: 'dev',
    deviceName: 'device',
    schedules: [],
    memos: [],
    moments: [],
    recordSections: [],
    recordEntries: [],
    anniversaries: [],
    extras: { photoLayout: layout },
  };
  const parsed = parseBackup(JSON.stringify(buildBackup(base)));
  check('整份备份保留照片摆位', parsed.extras?.photoLayout, layout);

  const bad = buildBackup({
    ...base,
    extras: {
      photoLayout: [{ id: 'm1#p0', x: 9999, y: -9999, order: 1 }],
    } as never,
  });
  const badParsed = parseBackup(JSON.stringify(bad));
  check('备份里的越界摆位会钳制', badParsed.extras?.photoLayout?.[0], {
    id: 'm1#p0',
    x: 100,
    y: -100,
    order: 1,
  });

  // P2-3：带 photoLayoutBoardV2 标记的新备份恢复时保留分板偏移；无标记的旧备份恢复时清零旧整墙偏移、保留 order
  const v2Base = { ...base, extras: { photoLayout: layout, photoLayoutBoardV2: true } };
  const parsedV2 = parseBackup(JSON.stringify(buildBackup(v2Base)));
  check('新备份往返保留 photoLayoutBoardV2=true', parsedV2.extras?.photoLayoutBoardV2, true);
  check(
    '新备份恢复保留分板偏移',
    prepareRestoredPhotoLayouts(parsedV2.extras?.photoLayout, parsedV2.extras?.photoLayoutBoardV2 === true),
    layout,
  );

  const parsedOld = parseBackup(JSON.stringify(buildBackup({ ...base, extras: { photoLayout: layout } })));
  check('旧备份无 V2 标记字段', parsedOld.extras?.photoLayoutBoardV2, undefined);
  check(
    '旧备份恢复时清零旧整墙 x/y 并保留遮挡顺序 order',
    prepareRestoredPhotoLayouts(parsedOld.extras?.photoLayout, parsedOld.extras?.photoLayoutBoardV2 === true),
    [{ id: 'm1#p0', x: 0, y: 0, order: 2 }],
  );
}

if (failed > 0) {
  throw new Error(` ${failed} 项未通过 `);
}
console.log('全部通过');
