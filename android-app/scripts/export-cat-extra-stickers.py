#!/usr/bin/env python3
"""把「被拎起」和「扒边探头」两张白猫贴纸切成透明 PNG。

用法（在 android-app 目录）:
    python scripts/export-cat-extra-stickers.py <drag.png> <peek.png> [--out public/cat]

处理规则:
- 从画布四边洪水填充纯白/近白背景（min >= 250 且色差 <= 12），保留被描边
  包住的白毛、贴纸白边和外圈深色描边；
- 保留面积 >= 100 像素的前景连通块：小猫主体之外还会带上黄色星星、动作线、
  问号等独立小装饰，同时过滤抗锯齿碎屑；
- drag.png：368×368 透明画布，整体等比缩放到最大 352px，水平居中、底边距 8px，
  与已有 9 张表情同一套画布比例；
- peek-side.png：按比例缩放到高 352px，宽度收紧到内容宽度（不留左右透明边），
  底边距 8px。原图墙面在左侧，贴左边时左缘直接贴屏；贴右边由 CSS 水平镜像。

需要 Pillow（pip install pillow）。
"""

from __future__ import annotations

import argparse
from collections import deque
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
DEFAULT_OUT = ROOT / "public" / "cat"

CANVAS_H = 368
CONTENT_MAX_H = 352
BOTTOM_PAD = 8

BG_MIN = 250
BG_MAX_SPREAD = 12
MIN_COMPONENT = 100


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
        if background[index] or not is_near_white(*px[x, y]):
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


def foreground_mask(px, width: int, height: int, background: bytearray) -> tuple[bytearray, tuple[int, int, int, int]]:
    """保留所有达到最小面积的前景连通块，返回掩码与整体 bbox。"""
    mask = bytearray(width * height)
    min_x = min_y = 10**9
    max_x = max_y = -1
    seen = bytearray(width * height)

    for sy in range(height):
        for sx in range(width):
            start = sy * width + sx
            if background[start] or seen[start]:
                continue
            queue: deque[tuple[int, int]] = deque([(sx, sy)])
            seen[start] = 1
            pixels: list[tuple[int, int]] = []
            while queue:
                x, y = queue.popleft()
                pixels.append((x, y))
                for nx, ny in ((x - 1, y), (x + 1, y), (x, y - 1), (x, y + 1)):
                    if not (0 <= nx < width and 0 <= ny < height):
                        continue
                    index = ny * width + nx
                    if background[index] or seen[index]:
                        continue
                    seen[index] = 1
                    queue.append((nx, ny))
            if len(pixels) < MIN_COMPONENT:
                continue
            for x, y in pixels:
                mask[y * width + x] = 255
                if x < min_x:
                    min_x = x
                if x > max_x:
                    max_x = x
                if y < min_y:
                    min_y = y
                if y > max_y:
                    max_y = y

    if max_x < 0:
        raise SystemExit("未找到前景内容")
    return mask, (min_x, min_y, max_x, max_y)


def cut_sprite(src_path: Path) -> Image.Image:
    src = Image.open(src_path).convert("RGB")
    width, height = src.size
    px = src.load()
    background = flood_background(px, width, height)
    mask, (min_x, min_y, max_x, max_y) = foreground_mask(px, width, height, background)

    crop_w = max_x - min_x + 1
    crop_h = max_y - min_y + 1
    crop_mask = bytearray(crop_w * crop_h)
    for y in range(crop_h):
        for x in range(crop_w):
            if mask[(y + min_y) * width + (x + min_x)]:
                crop_mask[y * crop_w + x] = 255

    sprite = src.crop((min_x, min_y, max_x + 1, max_y + 1)).convert("RGBA")
    sprite.putalpha(Image.frombytes("L", (crop_w, crop_h), bytes(crop_mask)))

    scale = min(1.0, CONTENT_MAX_H / crop_h)
    if scale < 1.0:
        new_w = max(1, round(crop_w * scale))
        new_h = max(1, round(crop_h * scale))
        sprite = sprite.resize((new_w, new_h), Image.Resampling.LANCZOS)
    return sprite


def place(sprite: Image.Image, name: str, out_dir: Path, flush_left: bool) -> None:
    if flush_left:
        canvas = Image.new("RGBA", (sprite.width, CANVAS_H), (0, 0, 0, 0))
        offset_x = 0
    else:
        canvas = Image.new("RGBA", (CANVAS_H, CANVAS_H), (0, 0, 0, 0))
        offset_x = (CANVAS_H - sprite.width) // 2
    offset_y = CANVAS_H - BOTTOM_PAD - sprite.height
    canvas.alpha_composite(sprite, (offset_x, offset_y))

    out_dir.mkdir(parents=True, exist_ok=True)
    target = out_dir / f"{name}.png"
    canvas.save(target, optimize=True)
    try:
        shown = target.relative_to(ROOT)
    except ValueError:
        shown = target
    print(
        f"{name}: {sprite.width}x{sprite.height} -> {shown} "
        f"({canvas.width}x{canvas.height}, {target.stat().st_size} bytes)"
    )


def export(drag_path: Path, peek_path: Path, out_dir: Path) -> None:
    place(cut_sprite(drag_path), "drag", out_dir, flush_left=False)
    place(cut_sprite(peek_path), "peek-side", out_dir, flush_left=True)
    print("done")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("drag", type=Path, help="被拎起（无手、后颈毛凸起）贴纸原图")
    parser.add_argument("peek", type=Path, help="扒边探头贴纸原图（默认扒左侧边）")
    parser.add_argument(
        "--out",
        type=Path,
        default=DEFAULT_OUT,
        help=f"输出目录（默认 {DEFAULT_OUT}）",
    )
    args = parser.parse_args()
    export(args.drag, args.peek, args.out)


if __name__ == "__main__":
    main()
