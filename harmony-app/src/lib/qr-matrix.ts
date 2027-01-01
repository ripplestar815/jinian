import qrcodeDefault from 'qrcode-generator';

export interface QrMatrix {
  /** 含静区（quiet zone）的总边长模块数 */
  size: number;
  /** size × size 的布尔矩阵，true 为深色模块 */
  cells: boolean[][];
  /** 二维码本身的模块边长（不含静区） */
  modules: number;
  quietZone: number;
}

export const QR_QUIET_ZONE_MODULES = 4;

/** 生成标准 QR 码布尔矩阵（M 级容错，适合印在海报白框里用相机扫） */
export function buildQrMatrix(text: string): QrMatrix {
  // 兼容 bundler ESM 导入与 node 直接 import 时 CJS 模块挂在 default 上的两种形态
  const imported = qrcodeDefault as unknown;
  const makeQr =
    typeof imported === 'function'
      ? (imported as typeof qrcodeDefault)
      : (imported as { default: typeof qrcodeDefault }).default;
  const qr = makeQr(0, 'M');
  qr.addData(text);
  qr.make();
  const modules = qr.getModuleCount();
  const quietZone = QR_QUIET_ZONE_MODULES;
  const size = modules + quietZone * 2;
  const cells: boolean[][] = [];
  for (let y = 0; y < size; y += 1) {
    const row: boolean[] = [];
    for (let x = 0; x < size; x += 1) {
      const r = y - quietZone;
      const c = x - quietZone;
      row.push(r >= 0 && r < modules && c >= 0 && c < modules ? qr.isDark(r, c) : false);
    }
    cells.push(row);
  }
  return { size, cells, modules, quietZone };
}
