// 把 dist-native/ 同步到鸿蒙工程的 rawfile 目录。
// ArkWeb 通过 onInterceptRequest 把 https://app.local/* 映射到这里，
// 所以 rawfile 里必须是完整的 dist-native 内容（index.html + assets + 图标）。
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

const root = resolve(process.cwd());
const src = join(root, 'dist-native');
const dest = join(root, 'harmony', 'entry', 'src', 'main', 'resources', 'rawfile');

if (!existsSync(join(src, 'index.html'))) {
  console.error('✗ 找不到 dist-native/index.html，先执行 npm run build:native');
  process.exit(1);
}

rmSync(dest, { recursive: true, force: true });
mkdirSync(dest, { recursive: true });
cpSync(src, dest, { recursive: true });

// 1024 图标只给应用市场 / 桌面 PWA 用，WebView 里 manifest 只引用 192 / 512，
// 不带进 HAP 能省掉近 1 MB 体积
rmSync(join(dest, 'icon-1024.png'), { force: true });

const assetsDir = join(dest, 'assets');
const assets = existsSync(assetsDir) ? readdirSync(assetsDir) : [];
const scripts = assets.filter((name) => name.endsWith('.js'));
const styles = assets.filter((name) => name.endsWith('.css'));

if (scripts.length === 0 || styles.length === 0) {
  console.error('✗ rawfile/assets 缺少 JS 或 CSS，构建产物不完整');
  process.exit(1);
}

for (const required of ['index.html', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png']) {
  if (!existsSync(join(dest, required))) {
    console.error(`✗ rawfile 缺少 ${required}`);
    process.exit(1);
  }
}

function totalSize(dir) {
  let sum = 0;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    sum += entry.isDirectory() ? totalSize(full) : statSync(full).size;
  }
  return sum;
}

const kb = (totalSize(dest) / 1024).toFixed(0);
console.log(`✓ 已同步 dist-native → harmony/entry/src/main/resources/rawfile（${kb} KB）`);
console.log(`  JS: ${scripts.join(', ')}`);
console.log(`  CSS: ${styles.join(', ')}`);