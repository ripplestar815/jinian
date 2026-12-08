// 存到相册时的文件名规则（纯函数）
import { photoSaveName } from '../src/lib/photo-save.ts';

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

const JPG = 'data:image/jpeg;base64,AAA';
const PNG = 'data:image/png;base64,BBB';
const WEBP = 'data:image/webp;base64,CCC';
const day = new Date('2026-12-08T10:00:00').getTime();

check('日期 + 序号', photoSaveName(day, 0, JPG), 'jinian-20261208-1.jpg');
check('第二张序号是 2', photoSaveName(day, 1, JPG), 'jinian-20261208-2.jpg');
check('png 用 png 后缀', photoSaveName(day, 0, PNG), 'jinian-20261208-1.png');
check('webp 用 webp 后缀', photoSaveName(day, 0, WEBP), 'jinian-20261208-1.webp');
check('月份补零', photoSaveName(new Date('2026-01-05T08:00:00').getTime(), 0, JPG), 'jinian-20260105-1.jpg');

if (failed > 0) {
  throw new Error(`${failed} 项未通过`);
}
console.log('全部通过');