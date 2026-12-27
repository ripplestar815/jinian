#!/usr/bin/env python3
"""把两批 3×3 白猫新形态贴纸图裁成 18 张透明 PNG（小猫专注陪伴挂件素材）。

用法（在 android-app 目录）:
    python scripts/export-cat-new-stickers.py <日常情绪.png> <活力游戏.png> [--out public/cat]

两批顺序（与贴纸原图 3×3 排列一致）:
- 第一批（日常与情绪）: stretch / tea / music / daydream / read / shy / pout / flower / blanket
- 第二批（打番茄与活力）: game / victory / typing / eat / garden / panic / hero / workout / box

处理规则:
- 从画布四边洪水填充纯白/近白背景（min >= 250 且色差 <= 12），保留被描边
  包住的白毛、贴纸白边与外圈深色描边；
- 前景连通块按外接框中心归到 3×3 均匀网格对应的贴纸，避免相邻贴纸/装饰跨过
  1/3 分割线时被硬裁断；保留面积 >= 40 像素的装饰（音符、星星、Zzz、月亮等），
  过滤抗锯齿碎屑；
- 每张贴纸统一放到 368×368 透明画布：水平居中、底边距 8px，与已有表情同一套
  画布比例；超尺寸时等比缩小。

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

BG_MIN = 250
BG_MAX_SPREAD = 12
# 第一批里最小的小星星约 57 像素；6~8 像素的碎屑直接丢弃
MIN_COMPONENT = 40

SHEETS = [
    [
        ["stretch", "tea", "music"],
        ["daydream", "read", "shy"],
        ["pout", "flower", "blanket"],
    ],
    [
        ["game", "victory", "typing"],
        ["eat", "garden", "panic"],
        ["hero", "workout", "box"],
    ],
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


def collect_foreground(px, width: int, height: int, background: bytearray) -> list[dict]:
    """收集前景连通块（4 邻接），保留贴纸主体与独立小装饰。"""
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


def export_sheet(src_path: Path, names: list[list[str]], out_dir: Path) -> None:
    src = Image.open(src_path).convert("RGB")
    width, height = src.size
    px = src.load()
    background = flood_background(px, width, height)
    components = collect_foreground(px, width, height, background)

    # 按外接框中心归入 3×3 均匀网格（边界 = 宽高各三等分），避免硬裁剪截断
    cells: list[list[list[dict]]] = [[[] for _ in range(3)] for _ in range(3)]
    for component in components:
        min_x, min_y, max_x, max_y = component["bbox"]
        cx = (min_x + max_x) / 2
        cy = (min_y + max_y) / 2
        col = min(2, int(cx * 3 / width))
        row = min(2, int(cy * 3 / height))
        cells[row][col].append(component)

    out_dir.mkdir(parents=True, exist_ok=True)
    for row in range(3):
        for col in range(3):
            name = names[row][col]
            group = cells[row][col]
            if not group:
                raise SystemExit(f"{src_path.name}: 第 {row + 1} 排第 {col + 1} 列未找到贴纸（{name}）")
            # 主贴纸最大，必须存在足够大的主体，避免把碎屑当成贴纸
            if max(len(item["pixels"]) for item in group) < 5000:
                raise SystemExit(f"{src_path.name}: {name} 未找到足够大的贴纸主体")

            min_x = min(item["bbox"][0] for item in group)
            min_y = min(item["bbox"][1] for item in group)
            max_x = max(item["bbox"][2] for item in group)
            max_y = max(item["bbox"][3] for item in group)
            crop_w = max_x - min_x + 1
            crop_h = max_y - min_y + 1

            mask = bytearray(crop_w * crop_h)
            for item in group:
                for x, y in item["pixels"]:
                    mask[(y - min_y) * crop_w + (x - min_x)] = 255

            sprite = src.crop((min_x, min_y, max_x + 1, max_y + 1)).convert("RGBA")
            sprite.putalpha(Image.frombytes("L", (crop_w, crop_h), bytes(mask)))

            max_w = CANVAS
            max_h = CANVAS - BOTTOM_PAD
            scale = min(1.0, max_w / crop_w, max_h / crop_h)
            if scale < 1.0:
                sprite = sprite.resize(
                    (max(1, round(crop_w * scale)), max(1, round(crop_h * scale))),
                    Image.Resampling.LANCZOS,
                )

            canvas = Image.new("RGBA", (CANVAS, CANVAS), (0, 0, 0, 0))
            offset_x = (CANVAS - sprite.width) // 2
            offset_y = CANVAS - BOTTOM_PAD - sprite.height
            canvas.alpha_composite(sprite, (offset_x, offset_y))

            target = out_dir / f"{name}.png"
            canvas.save(target, optimize=True)
            try:
                shown = target.relative_to(ROOT)
            except ValueError:
                shown = target
            print(
                f"{name}: {crop_w}x{crop_h} ({len(group)} 块) -> {shown} "
                f"({target.stat().st_size} bytes)"
            )


def export(daily_path: Path, active_path: Path, out_dir: Path) -> None:
    export_sheet(daily_path, SHEETS[0], out_dir)
    export_sheet(active_path, SHEETS[1], out_dir)
    print("done")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("daily", type=Path, help="第一批（日常与情绪）3×3 贴纸原图")
    parser.add_argument("active", type=Path, help="第二批（打番茄与活力）3×3 贴纸原图")
    parser.add_argument(
        "--out",
        type=Path,
        default=DEFAULT_OUT,
        help=f"输出目录（默认 {DEFAULT_OUT}）",
    )
    args = parser.parse_args()
    export(args.daily, args.active, args.out)


if __name__ == "__main__":
    main()
