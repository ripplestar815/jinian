// 纪念日卡片快照：条目映射、照片封面收集与签名（纯函数）
import {
  anniversaryWidgetSignature,
  buildAnniversaryWidgetSnapshot,
  collectAnniversaryCovers,
} from '../src/lib/anniversary-widget.ts';
import type { Anniversary } from '../src/types.ts';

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

const TODAY = '2026-12-22';
const NOW = new Date(2026, 11, 22, 9, 0).getTime();

function item(overrides: Partial<Anniversary> = {}): Anniversary {
  return {
    id: 'a1',
    title: '在一起',
    date: '2026-12-25',
    mode: 'until',
    yearly: false,
    note: '',
    pinned: false,
    cover: { kind: 'preset', value: 'cover-03' },
    reminder: { enabled: false, timing: 'same-day', time: '09:00', status: 'off' },
    createdAt: 1,
    updatedAt: 1,
    deletedAt: null,
    ...overrides,
  };
}

const PHOTO = 'data:image/jpeg;base64,AAAA';

// ---- 快照映射 ----
{
  const rows: Anniversary[] = [
    item(),
    item({
      id: 'a2',
      title: '  她的生日  ',
      mode: 'since',
      yearly: true,
      cover: { kind: 'photo', value: PHOTO },
      pinned: true,
    }),
    item({ id: 'a3', title: '', cover: null }),
  ];
  const snapshot = buildAnniversaryWidgetSnapshot(rows, TODAY, { now: NOW });
  check('版本为 1', snapshot.version, 1);
  check('带上当天日期', snapshot.today, TODAY);
  check('顺序保持传入顺序', snapshot.items.map((row) => row.id), ['a1', 'a2', 'a3']);
  check('预置封面原样下发', [snapshot.items[0].coverKind, snapshot.items[0].coverId], ['preset', 'cover-03']);
  check('照片封面标记为 photo', [snapshot.items[1].coverKind, snapshot.items[1].coverId], ['photo', '']);
  check('预置封面没有指纹', snapshot.items[0].coverVersion, '');
  check('照片封面带内容指纹', snapshot.items[1].coverVersion.length > 0, true);
  const samePhoto = buildAnniversaryWidgetSnapshot(
    [item({ id: 'a2', cover: { kind: 'photo', value: PHOTO } })],
    TODAY,
    { now: NOW },
  );
  const otherPhoto = buildAnniversaryWidgetSnapshot(
    [item({ id: 'a2', cover: { kind: 'photo', value: `${PHOTO}BBBB` } })],
    TODAY,
    { now: NOW },
  );
  check('同一张照片指纹稳定', snapshot.items[1].coverVersion, samePhoto.items[0].coverVersion);
  check('换一张照片指纹变化', samePhoto.items[0].coverVersion !== otherPhoto.items[0].coverVersion, true);
  check('标题去空格', snapshot.items[1].title, '她的生日');
  check('纪念模式不带每年重复', snapshot.items[1].yearly, false);
  check('空标题兜底', snapshot.items[2].title, '未命名纪念日');
  check('没指定封面时自动分配预置编号', snapshot.items[2].coverKind, 'preset');
  check('自动编号非空', snapshot.items[2].coverId.length > 0, true);

  const long = buildAnniversaryWidgetSnapshot([item({ title: '很长'.repeat(40) })], TODAY, {
    now: NOW,
  });
  check('长标题截断到 40 字', long.items[0].title.length, 40);
}

// ---- 照片封面单独收集 ----
{
  const rows = [
    item(),
    item({ id: 'a2', cover: { kind: 'photo', value: PHOTO } }),
  ];
  const covers = collectAnniversaryCovers(rows);
  check('只收集照片封面', Object.keys(covers), ['a2']);
  check('照片封面内容一致', covers.a2, PHOTO);
}

// ---- 签名去重 ----
{
  const base = buildAnniversaryWidgetSnapshot([item()], TODAY, { now: NOW });
  const later = buildAnniversaryWidgetSnapshot([item()], TODAY, { now: NOW + 5000 });
  const covers = collectAnniversaryCovers([item()]);
  check('生成时间不同签名一致', anniversaryWidgetSignature(base, covers), anniversaryWidgetSignature(later, covers));
  check('内容未变不重推', anniversaryWidgetSignature(base, {}), anniversaryWidgetSignature(later, {}));

  const tomorrow = buildAnniversaryWidgetSnapshot([item()], '2026-12-23', { now: NOW });
  check('跨天改变签名', anniversaryWidgetSignature(base, {}) !== anniversaryWidgetSignature(tomorrow, {}), true);

  const renamed = buildAnniversaryWidgetSnapshot([item({ title: '改个名' })], TODAY, { now: NOW });
  check('标题变化改变签名', anniversaryWidgetSignature(base, {}) !== anniversaryWidgetSignature(renamed, {}), true);

  const photoRows = [item({ cover: { kind: 'photo', value: PHOTO } })];
  const photoSnap = buildAnniversaryWidgetSnapshot(photoRows, TODAY, { now: NOW });
  const photoCovers = collectAnniversaryCovers(photoRows);
  const changedCovers = { a1: `${PHOTO}BBBB` };
  check(
    '照片封面变化改变签名',
    anniversaryWidgetSignature(photoSnap, photoCovers) !== anniversaryWidgetSignature(photoSnap, changedCovers),
    true,
  );
}

if (failed > 0) {
  throw new Error(`${failed} 项未通过`);
}
console.log('全部通过');
