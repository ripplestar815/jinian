import { buildMemoDetail } from '../src/lib/memo-detail.ts';
import type { Memo } from '../src/types.ts';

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

const base = {
  id: 'm1',
  completedAt: null,
  createdAt: new Date(2026, 11, 1, 8, 30).getTime(),
  updatedAt: new Date(2026, 11, 2, 19, 0).getTime(),
  deletedAt: null,
};

function make(overrides: Partial<Memo>): Memo {
  return { ...base, title: '', body: '', ...overrides };
}

// ---- 标题与正文拆分 ----
const titled = buildMemoDetail(
  make({ title: '  下周采购  ', body: ' 牛奶\n鸡蛋\n面包 ' }),
);
check('有标题时用标题', titled.title, '下周采购');
check('有标题时正文保留全文', titled.body, '牛奶\n鸡蛋\n面包');
check('有标题时 titleFromBody 为 false', titled.titleFromBody, false);

const untitled = buildMemoDetail(
  make({ title: '   ', body: '下周六记得带耳机\n放在书包侧袋' }),
);
check('无标题时首行当标题', untitled.title, '下周六记得带耳机');
check('无标题时正文去掉首行', untitled.body, '放在书包侧袋');
check('无标题时 titleFromBody 为 true', untitled.titleFromBody, true);

const leadingBlank = buildMemoDetail(
  make({ title: '', body: '\n\n第一行是标题\n第二行\n第三行' }),
);
check('跳过开头空行取标题', leadingBlank.title, '第一行是标题');
check('正文保留剩余多行', leadingBlank.body, '第二行\n第三行');

const bodyOnly = buildMemoDetail(make({ title: '', body: '只有一行' }));
check('只有一行时正文为空', bodyOnly.title, '只有一行');
check('只有一行时正文为空串', bodyOnly.body, '');

const empty = buildMemoDetail(make({ title: '', body: '   \n  ' }));
check('正文全空时的兜底标题', empty.title, '无标题备忘');
check('正文全空时正文为空串', empty.body, '');

const titleOnly = buildMemoDetail(make({ title: '只有标题', body: '   ' }));
check('只有标题时正文为空串', titleOnly.body, '');

// ---- 状态与时间 ----
const open = buildMemoDetail(make({ title: '待办', body: '内容' }));
check('未完成状态', open.status, { label: '待办中', detail: '', tone: 'open' });

const doneAt = new Date(2026, 11, 7, 21, 5).getTime();
const done = buildMemoDetail(make({ title: '完成', body: '内容', completedAt: doneAt }));
check('已完成状态带完成时间', done.status, {
  label: '已完成',
  detail: '完成于 12 月 7 日 21:05',
  tone: 'done',
});

check('落款：不是同一天就带日期', open.footText, '创建于 12 月 1 日 08:30 · 最后修改 12 月 2 日 19:00');

const sameDay = buildMemoDetail(
  make({
    title: '当天改过',
    body: 'x',
    createdAt: new Date(2026, 11, 9, 18, 39).getTime(),
    updatedAt: new Date(2026, 11, 9, 20, 9).getTime(),
  }),
);
check('落款：同一天只给时刻', sameDay.footText, '创建于 12 月 9 日 18:39 · 最后修改 20:09');

const untouched = buildMemoDetail(
  make({
    title: '没改过',
    body: 'x',
    createdAt: new Date(2026, 11, 9, 18, 39).getTime(),
    updatedAt: new Date(2026, 11, 9, 18, 39).getTime(),
  }),
);
check('落款：没改过就不写最后修改', untouched.footText, '创建于 12 月 9 日 18:39');

console.log(failed === 0 ? '\n全部通过' : `\n${failed} 项失败`);
if (failed > 0) throw new Error(`${failed} 项未通过`);
