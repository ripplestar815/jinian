#!/usr/bin/env python3
"""从 assets/app-icon.png 生成所有尺寸的应用图标。

需要 Pillow（pip install pillow）。用法（在项目根目录）：

    python scripts/make-icons.py

会按需写：
- public/icon-192.png / icon-512.png / icon-512-maskable.png / icon-1024.png（PWA + 网页 favicon）
- harmony/AppScope/resources/base/media/app_icon.png（1024）与 entry 的 icon / startIcon（512）
- android/app/src/main/res/mipmap-*/ic_launcher*.png（含自适应的 foreground）

没装对应平台目录时自动跳过，所以同一份脚本在 harmony-app / android-app 都能用。
"""

from pathlib import Path

from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "assets" / "app-icon.png"

# 纸色 #FBF6EA：与应用主色、Android 自适应图标背景一致
PAPER = (251, 246, 234)
# 源图（1254×1254）里奶油色圆角方块的范围
SRC_BOX = (87, 84, 1167, 1164)


def rounded_mask(size: tuple[int, int], radius: int) -> Image.Image:
    mask = Image.new("L", size, 0)
    draw = ImageDraw.Draw(mask)
    draw.rounded_rectangle((0, 0, size[0] - 1, size[1] - 1), radius=radius, fill=255)
    return mask


def load_art() -> Image.Image:
    if not SRC.exists():
        raise SystemExit(f"缺少源图：{SRC}")
    art = Image.open(SRC).convert("RGB").crop(SRC_BOX)
    # 圆角外的白底换成纸色，放大后四角才不会发白
    out = Image.new("RGB", art.size, PAPER)
    out.paste(art, (0, 0), rounded_mask(art.size, radius=170))
    return out


def square_icon(art: Image.Image, size: int, inset: float = 0.0) -> Image.Image:
    canvas = Image.new("RGB", (size, size), PAPER)
    if inset <= 0:
        canvas.paste(art.resize((size, size), Image.LANCZOS), (0, 0))
        return canvas
    inner = int(round(size * (1 - inset * 2)))
    offset = (size - inner) // 2
    canvas.paste(art.resize((inner, inner), Image.LANCZOS), (offset, offset))
    return canvas


def save(image: Image.Image, path: Path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    # 纸纹理是高噪点图，转 256 色能压掉一半体积，肉眼几乎看不出差别
    image.quantize(colors=256, method=Image.MEDIANCUT, dither=Image.FLOYDSTEINBERG).save(
        path, "PNG", optimize=True
    )
    print(f"  {path.relative_to(ROOT)}  {image.width}x{image.height}  {path.stat().st_size // 1024} KB")


def main() -> None:
    art = load_art()

    print("public（PWA / favicon）")
    save(square_icon(art, 1024), ROOT / "public" / "icon-1024.png")
    save(square_icon(art, 512), ROOT / "public" / "icon-512.png")
    save(square_icon(art, 192), ROOT / "public" / "icon-192.png")
    # maskable：内容缩到 80%，系统怎么裁都不会切到图案
    save(square_icon(art, 512, inset=0.1), ROOT / "public" / "icon-512-maskable.png")

    harmony = ROOT / "harmony"
    if harmony.exists():
        print("harmony（AppScope + entry）")
        save(square_icon(art, 1024), harmony / "AppScope/resources/base/media/app_icon.png")
        save(square_icon(art, 512), harmony / "entry/src/main/resources/base/media/icon.png")
        save(square_icon(art, 512), harmony / "entry/src/main/resources/base/media/startIcon.png")


if __name__ == "__main__":
    main()