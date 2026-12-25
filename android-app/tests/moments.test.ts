// 随感多图：读库/读备份时的补齐规则（纯函数，不碰 DOM）
import { normalizeMoment } from '../src/lib/normalize.ts';
import { MAX_MOMENT_PHOTOS, coverPhoto, momentPhotos } from '../src/lib/moments.ts';
import type { Moment } from '../src/types.ts';

let failed = 0;

function check(name: string, actual: unknown, expected: unknown) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (!ok) {
    failed += 1;
    console.log(`✗ ${name}`);
    console.log(`  实际: ${JSON.stringify(actual)}`);
    console.log(`  期望: ${JSON.stringify(expected)}`);
  } else {
    console.log(`✓ ${name}`);
  }
}

function moment(row: unknown): Moment {
  return normalizeMoment({ id: 'p1', createdAt: 1, updatedAt: 1, ...(row as Record<string, unknown>) });
}

// ---- 旧数据：只有单张 photo ----
check('旧数据补成一张', moment({ photo: 'a' }).photos, ['a']);
check('旧数据 photo 保持不变', moment({ photo: 'a' }).photo, 'a');
check('旧数据没有照片 → 空数组', moment({}).photos, []);
check('旧数据没有照片 → photo 空串', moment({}).photo, '');

// ---- 新数据：photos 为准 ----
check('多图照原样', moment({ photo: 'a', photos: ['a', 'b', 'c'] }).photos, ['a', 'b', 'c']);
check('photo 同步成第一张', moment({ photo: 'zzz', photos: ['a', 'b'] }).photo, 'a');
check('只有 photos 没有 photo', moment({ photos: ['a', 'b'] }).photos, ['a', 'b']);
check('只有 photos 时 photo 补第一张', moment({ photos: ['a', 'b'] }).photo, 'a');

// ---- 清洗 ----
check('过滤空串和非字符串', moment({ photos: ['a', '', 3, null, 'b'] }).photos, ['a', 'b']);
check('photos 不是数组时回落 photo', moment({ photo: 'a', photos: 'oops' }).photos, ['a']);
check('超出上限截断', (moment({ photos: Array.from({ length: 20 }, (_, i) => `p${i}`) }).photos ?? []).length, MAX_MOMENT_PHOTOS);
check('上限是 9', MAX_MOMENT_PHOTOS, 9);

// ---- 取图工具 ----
const legacy = moment({ photo: 'a' });
const multi = moment({ photo: 'a', photos: ['a', 'b'] });
check('momentPhotos 旧数据', momentPhotos(legacy), ['a']);
check('momentPhotos 多图', momentPhotos(multi), ['a', 'b']);
check('封面取第一张', coverPhoto(multi), 'a');
check('没有照片时封面为空', coverPhoto(moment({})), '');
check('自定义封面优先于第一张照片', coverPhoto(moment({ photos: ['a', 'b'], cover: 'cropped' })), 'cropped');
check('自定义封面空串按未设置处理', coverPhoto(moment({ photos: ['a'], cover: '' })), 'a');
check('normalize 保留自定义封面', moment({ photos: ['a'], cover: 'cropped' }).cover, 'cropped');
check('normalize 清理非法封面', moment({ photos: ['a'], cover: 123 }).cover, null);

// ---- 幂等：normalize 两次结果一致 ----
check('normalize 幂等', moment(moment({ photos: ['a', 'b'] })), moment({ photos: ['a', 'b'] }));

if (failed > 0) {
  throw new Error(`${failed} 项未通过`);
}
console.log('全部通过');