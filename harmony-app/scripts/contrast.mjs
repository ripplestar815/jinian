// 手绘主题（纸 / 黑板）的配色自检：文字对比度（WCAG 2.1）+ 等级色可区分度（OKLab ΔE）
// 界面里用 color-mix 混出来的色块、以及垫在文字下的半透明荧光笔带，这里都按同样的规则算一遍。
const LEVELS = {
  light: {
    10: '#c22250',
    9: '#b8461c',
    8: '#9a4d0c',
    7: '#855f00',
    6: '#646d05',
    5: '#1f7038',
    4: '#0a6f62',
    3: '#13637d',
    2: '#4e5a94',
    1: '#6f6474',
  },
  dark: {
    10: '#ff7a93',
    9: '#ff8a5c',
    8: '#ffa23e',
    7: '#e8c24a',
    6: '#b5d24a',
    5: '#7cd06a',
    4: '#4fd1ac',
    3: '#46bcd6',
    2: '#93a6e0',
    1: '#a79eb0',
  },
};

const ON_LV = { light: '#fffdf6', dark: '#1b1a18' };

const MARKERS = {
  yellow: '#ffe07a',
  pink: '#ffc4d6',
  mint: '#b9ecd2',
  blue: '#c3dcff',
  peach: '#ffd2b0',
  lilac: '#dccdff',
};

const themes = {
  light: {
    paper: '#fbf6ea',
    paperCard: '#fffdf6',
    ink: '#2b2927',
    inkSoft: '#5f5a53',
    pencil: '#6f695f',
    placeholder: '#787064',
    err: '#b3382a',
    focus: '#4a6fb5',
    btn: '#ffe07a',
    btnText: '#2b2927',
    toastBg: '#2b2927',
    toastFg: '#fbf6ea',
    toastAction: '#ffe07a',
    onMarker: '#2b2927',
    bandAlpha: 1,
  },
  dark: {
    paper: '#23211f',
    paperCard: '#2c2926',
    ink: '#f3ede0',
    inkSoft: '#c2b9a8',
    pencil: '#9a9184',
    placeholder: '#9a9184',
    err: '#f0836f',
    focus: '#9fc2ff',
    btn: '#ffe07a',
    btnText: '#23211f',
    toastBg: '#f3ede0',
    toastFg: '#23211f',
    toastAction: '#b3382a',
    onMarker: '#23211f',
    // 深色下的荧光笔带是 32% 半透明，压在卡片上
    bandAlpha: 32,
  },
};

const MIN_TEXT = 4.5;
const MIN_NON_TEXT = 3;
const MIN_DELTA_E = 0.05;

function lin(c) {
  const v = c / 255;
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
}

function gam(c) {
  const v = c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
  return Math.max(0, Math.min(255, Math.round(v * 255)));
}

function lum(hex) {
  const n = parseInt(hex.slice(1), 16);
  return 0.2126 * lin((n >> 16) & 255) + 0.7152 * lin((n >> 8) & 255) + 0.0722 * lin(n & 255);
}

function ratio(a, b) {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}

function toLab(hex) {
  const n = parseInt(hex.slice(1), 16);
  const R = lin((n >> 16) & 255);
  const G = lin((n >> 8) & 255);
  const B = lin(n & 255);
  const l = Math.cbrt(0.4122214708 * R + 0.5363325363 * G + 0.0514459929 * B);
  const m = Math.cbrt(0.2119034982 * R + 0.6806995451 * G + 0.1073969566 * B);
  const s = Math.cbrt(0.0883024619 * R + 0.2817188376 * G + 0.6299787005 * B);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

function fromLab(lab) {
  const L = lab[0];
  const A = lab[1];
  const Bb = lab[2];
  const l_ = L + 0.3963377774 * A + 0.2158037573 * Bb;
  const m_ = L - 0.1055613458 * A - 0.0638541728 * Bb;
  const s_ = L - 0.0894841775 * A - 1.291485548 * Bb;
  const l = l_ ** 3;
  const m = m_ ** 3;
  const s = s_ ** 3;
  const R = 4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s;
  const G = -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s;
  const B = -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s;
  return (
    '#' +
    [gam(R), gam(G), gam(B)]
      .map((v) => v.toString(16).padStart(2, '0'))
      .join('')
  );
}

/** color-mix(in oklab, A p%, B) */
function mix(a, b, p) {
  const A = toLab(a);
  const B = toLab(b);
  const w = p / 100;
  return fromLab([
    A[0] * w + B[0] * (1 - w),
    A[1] * w + B[1] * (1 - w),
    A[2] * w + B[2] * (1 - w),
  ]);
}

function deltaE(a, b) {
  const A = toLab(a);
  const B = toLab(b);
  return Math.hypot(A[0] - B[0], A[1] - B[1], A[2] - B[2]);
}

let failed = 0;
const problems = [];

function check(label, fg, bg, min) {
  const r = ratio(fg, bg);
  const ok = r >= min;
  if (!ok) {
    failed++;
    problems.push(`${label}  ${r.toFixed(2)}:1 < ${min}`);
  }
  return { ok, r };
}

for (const [mode, t] of Object.entries(themes)) {
  const lv = LEVELS[mode];
  const onLv = ON_LV[mode];
  console.log(`\n${mode} — 纸面上的文字`);

  for (const surface of ['paper', 'paperCard']) {
    for (const [name, key] of [
      ['正文墨色', 'ink'],
      ['次要文字', 'inkSoft'],
      ['铅笔灰', 'pencil'],
      ['占位文字', 'placeholder'],
    ]) {
      const { ok, r } = check(`${mode} ${name} / ${surface}`, t[key], t[surface], MIN_TEXT);
      console.log(`  ${ok ? '✓' : '✗'} ${name} / ${surface}  ${r.toFixed(2)}:1`);
    }
  }

  console.log(`${mode} — 交互元素`);
  const rows = [
    ['错误与删除文字 / 卡片', t.err, t.paperCard, MIN_TEXT],
    ['按钮文字 / 按钮', t.btnText, t.btn, MIN_TEXT],
    ['提示条文字 / 提示条', t.toastFg, t.toastBg, MIN_TEXT],
    ['提示条动作 / 提示条', t.toastAction, t.toastBg, MIN_TEXT],
    ['焦点环 / 纸面', t.focus, t.paper, MIN_NON_TEXT],
    ['焦点环 / 卡片', t.focus, t.paperCard, MIN_NON_TEXT],
  ];
  for (const [label, fg, bg, min] of rows) {
    const { ok, r } = check(`${mode} ${label}`, fg, bg, min);
    console.log(`  ${ok ? '✓' : '✗'} ${label}  ${r.toFixed(2)}:1（要求 ≥${min}）`);
  }

  console.log(`${mode} — 马克笔色块上的文字`);
  for (const [name, hex] of Object.entries(MARKERS)) {
    const { ok, r } = check(`${mode} 马克笔 ${name} 上的文字`, t.onMarker, hex, MIN_TEXT);
    console.log(`  ${ok ? '✓' : '✗'} ${name} ${hex}  ${r.toFixed(2)}:1`);
  }

  console.log(`${mode} — 垫在文字下的荧光笔带`);
  for (const [name, hex] of Object.entries(MARKERS)) {
    if (name === 'lilac') continue;
    const effective = t.bandAlpha === 1 ? hex : mix(hex, t.paperCard, t.bandAlpha);
    const { ok, r } = check(`${mode} 荧光笔带 ${name} 上的正文`, t.ink, effective, MIN_TEXT);
    console.log(`  ${ok ? '✓' : '✗'} ${name} ${effective}  ${r.toFixed(2)}:1`);
  }

  console.log(`${mode} — 马克笔淡色块上的文字`);
  for (const [name, hex] of Object.entries(MARKERS)) {
    const amount = mode === 'dark' ? 16 : name === 'yellow' || name === 'mint' || name === 'peach' ? 26 : 24;
    const bg = mix(hex, t.paperCard, amount);
    const inkRes = check(`${mode} 淡色块 ${name} 数值`, t.ink, bg, MIN_TEXT);
    const labelRes = check(`${mode} 淡色块 ${name} 标签`, t.inkSoft, bg, MIN_TEXT);
    console.log(
      `  ${inkRes.ok && labelRes.ok ? '✓' : '✗'} ${name} ${bg}  数值 ${inkRes.r.toFixed(2)}:1 / 标签 ${labelRes.r.toFixed(2)}:1`,
    );
  }

  console.log(`${mode} — 紧急程度 10 级`);
  const lvBad = [];
  for (const [k, hex] of Object.entries(lv)) {
    const c1 = check(`${mode} ${k} 级 / 纸面`, hex, t.paper, MIN_TEXT);
    const c2 = check(`${mode} ${k} 级 / 卡片`, hex, t.paperCard, MIN_TEXT);
    const c3 = check(`${mode} ${k} 级色块上的文字`, onLv, hex, MIN_TEXT);
    const tileBg = mix(hex, t.paperCard, 24);
    const c4 = check(`${mode} ${k} 级淡色块上的文字`, t.ink, tileBg, MIN_TEXT);
    if (!c1.ok || !c2.ok || !c3.ok || !c4.ok) lvBad.push(k);
  }
  console.log(
    `  ${lvBad.length ? '✗' : '✓'} 纸面 / 卡片 / 色块上文字 / 淡色块  ${
      lvBad.length ? `不达标：${lvBad.join('、')}` : '全部达标'
    }`,
  );
}

console.log('\n等级色可区分度（全部 45 对）');
for (const [mode, lv] of Object.entries(LEVELS)) {
  const keys = Object.keys(lv).map(Number);
  const pairs = [];
  for (let i = 0; i < keys.length; i++) {
    for (let j = i + 1; j < keys.length; j++) {
      pairs.push({ pair: `${keys[i]}–${keys[j]}`, d: deltaE(lv[keys[i]], lv[keys[j]]) });
    }
  }
  pairs.sort((a, b) => a.d - b.d);
  for (const p of pairs.slice(0, 3)) {
    const ok = p.d >= MIN_DELTA_E;
    if (!ok) {
      failed++;
      problems.push(`${mode} ${p.pair} 级 ΔE ${p.d.toFixed(3)} < ${MIN_DELTA_E}`);
    }
    console.log(
      `  ${ok ? '✓' : '✗'} ${mode} 最接近：${p.pair} 级  ΔE ${p.d.toFixed(3)}（要求 ≥${MIN_DELTA_E}）`,
    );
  }
}

if (failed > 0) {
  console.log(`\n${failed} 项未达标：`);
  for (const p of problems) console.log(`  - ${p}`);
  throw new Error(`${failed} 项未达标`);
}
console.log('\n配色全部达标');
