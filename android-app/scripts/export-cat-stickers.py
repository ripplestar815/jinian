#!/usr/bin/env python3
"""把 3×3 白猫贴纸图裁成 9 张透明 PNG（小猫专注陪伴挂件素材）。

用法（在 android-app 目录）:
    python scripts/export-cat-stickers.py <sheet.png> [--out public/cat]

处理规则:
- 只把「从画布四边连通出去」的纯白/近白像素当背景并转成透明；被描边包住的
  白毛、贴纸白边与浅色高光保持不透明，外圈描边完整保留；
- 前景取 9 个最大的连通块（对应 3×3 的 9 张贴纸），杜绝相邻贴纸在裁切时互相串边；
- 水平居中、底部对齐放到统一的 368×368 透明画布，9 张贴纸相对大小一致、底边平齐。

需要 Pillow（pip install pillow）。
"""

from __future__ import annotations

import argparse
from collections import deque
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
DEFAULT_OUT = ROOT / "public" / "cat"

CANVAS = 368
BOTTOM_PAD = 8

# 近白判定：三个通道都足够亮，且没有明显色偏（避免误伤淡黄纸纹/浅粉）
BG_MIN = 250
BG_MAX_SPREAD = 12
# 9 个主贴纸的连通块都在 5 万像素以上；其余几千像素的小块是扫描噪点/抗锯齿碎屑
MIN_COMPONENT = 10000

# 3×3 网格顺序：第一排 idle / sleep / focus，第二排 pet / timer / question，第三排 cheer / flag / party
NAMES = [
    ["idle", "sleep", "focus"],
    ["pet", "timer", "question"],
    ["cheer", "flag", "party"],
]


def is_near_white(r: int, g: int, b: int) -> bool:
    lo = min(r, g, b)
    hi = max(r, g, b)
    return lo >= BG_MIN and hi - lo <= BG_MAX_SPREAD


def flood_background(px, width: int, height: int) -> bytearray:
    """从四条边向内洪水填充近白背景，返回 0/1 背景掩码。"""
    background = bytearray(width * height)
    queue: deque[tuple[int, int]] = deque()

    def push(x: int, y: int) -> None:
        index = y * width + x
        if background[index]:
            return
        if not is_near_white(*px[x, y]):
            return
        background[index] = 1
        queue.append((x, y))

    for x in range(width):
        push(x, 0)
        push(x, height - 1)
    for y in range(height):
        push(0, y)
        push(width - 1, y)

    while queue:
        x, y = queue.popleft()
        if x > 0:
            push(x - 1, y)
        if x + 1 < width:
            push(x + 1, y)
        if y > 0:
            push(x, y - 1)
        if y + 1 < height:
            push(x, y + 1)
    return background


def collect_foreground(px, width: int, height: int, background: bytearray) -> list[dict]:
    """收集前景连通块（4 邻接），只保留达到最小面积的贴纸。"""
    seen = bytearray(width * height)
    components: list[dict] = []
    for sy in range(height):
        for sx in range(width):
            start = sy * width + sx
            if background[start] or seen[start]:
                continue
            queue: deque[tuple[int, int]] = deque([(sx, sy)])
            seen[start] = 1
            pixels: list[tuple[int, int]] = []
            min_x = max_x = sx
            min_y = max_y = sy
            while queue:
                x, y = queue.popleft()
                pixels.append((x, y))
                if x < min_x:
                    min_x = x
                if x > max_x:
                    max_x = x
                if y < min_y:
                    min_y = y
                if y > max_y:
                    max_y = y
                for nx, ny in ((x - 1, y), (x + 1, y), (x, y - 1), (x, y + 1)):
                    if not (0 <= nx < width and 0 <= ny < height):
                        continue
                    index = ny * width + nx
                    if background[index] or seen[index]:
                        continue
                    seen[index] = 1
                    queue.append((nx, ny))
            if len(pixels) >= MIN_COMPONENT:
                components.append(
                    {
                        "pixels": pixels,
                        "bbox": (min_x, min_y, max_x, max_y),
                    }
                )
    return components


def export(src_path: Path, out_dir: Path) -> None:
    src = Image.open(src_path).convert("RGB")
    width, height = src.size
    px = src.load()
    background = flood_background(px, width, height)
    components = collect_foreground(px, width, height, background)
    if len(components) != 9:
        raise SystemExit(f"期望找到 9 张贴纸，实际找到 {len(components)} 个前景连通块")

    # 先按纵向位置分成 3 排，每排再按横向位置从左到右排序
    components.sort(key=lambda item: item["bbox"][1] + item["bbox"][3])
    rows = [
        sorted(
            components[row * 3 : (row + 1) * 3],
            key=lambda item: item["bbox"][0] + item["bbox"][2],
        )
        for row in range(3)
    ]

    out_dir.mkdir(parents=True, exist_ok=True)
    for row in range(3):
        for col in range(3):
            name = NAMES[row][col]
            component = rows[row][col]
            min_x, min_y, max_x, max_y = component["bbox"]
            crop_w = max_x - min_x + 1
            crop_h = max_y - min_y + 1
            if crop_w > CANVAS or crop_h > CANVAS - BOTTOM_PAD:
                raise SystemExit(
                    f"{name} 贴纸尺寸 {crop_w}x{crop_h} 超出统一画布 {CANVAS}x{CANVAS}"
                )

            mask = bytearray(crop_w * crop_h)
            for x, y in component["pixels"]:
                mask[(y - min_y) * crop_w + (x - min_x)] = 255

            sprite = src.crop((min_x, min_y, max_x + 1, max_y + 1)).convert("RGBA")
            sprite.putalpha(Image.frombytes("L", (crop_w, crop_h), bytes(mask)))

            canvas = Image.new("RGBA", (CANVAS, CANVAS), (0, 0, 0, 0))
            offset_x = (CANVAS - crop_w) // 2
            offset_y = CANVAS - BOTTOM_PAD - crop_h
            canvas.alpha_composite(sprite, (offset_x, offset_y))

            target = out_dir / f"{name}.png"
            canvas.save(target, optimize=True)
            try:
                shown = target.relative_to(ROOT)
            except ValueError:
                shown = target
            print(f"{name}: {crop_w}x{crop_h} -> {shown} ({target.stat().st_size} bytes)")

    print("done")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("sheet", type=Path, help="3×3 白猫贴纸原图路径")
    parser.add_argument(
        "--out",
        type=Path,
        default=DEFAULT_OUT,
        help=f"输出目录（默认 {DEFAULT_OUT}）",
    )
    args = parser.parse_args()
    export(args.sheet, args.out)


if __name__ == "__main__":
    main()
