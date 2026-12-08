"""把鸿蒙用的 1024 图标转成安卓各密度的启动图标。

- ic_launcher.png：传统方形图标（各 launcher 直接显示）
- ic_launcher_round.png：圆形图标，用纸色底 + 圆角遮罩
- ic_launcher_foreground.png：自适应图标前景层，艺术图缩到画布 64% 居中，四周透明
"""

from pathlib import Path
from PIL import Image, ImageDraw

HERE = Path(__file__).resolve().parent.parent
# 优先用本目录的图，没有就退回鸿蒙工程那张（两边同一张图）
SRC = HERE / "assets" / "app-icon.png"
if not SRC.exists():
    SRC = Path(r"D:\QuickDO\harmony\AppScope\resources\base\media\app_icon.png")
RES = HERE / "android" / "app" / "src" / "main" / "res"
PAPER = (251, 246, 234, 255)

DENSITIES = {
    "mdpi": 1.0,
    "hdpi": 1.5,
    "xhdpi": 2.0,
    "xxhdpi": 3.0,
    "xxxhdpi": 4.0,
}

src = Image.open(SRC).convert("RGBA")


def circular(img: Image.Image) -> Image.Image:
    """4 倍超采样画遮罩，缩回去边缘才不毛躁"""
    size = img.size[0]
    big = size * 4
    mask = Image.new("L", (big, big), 0)
    ImageDraw.Draw(mask).ellipse((0, 0, big - 1, big - 1), fill=255)
    mask = mask.resize((size, size), Image.LANCZOS)
    out = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    out.paste(img, (0, 0), mask)
    return out


for name, scale in DENSITIES.items():
    folder = RES / f"mipmap-{name}"
    folder.mkdir(parents=True, exist_ok=True)

    # 传统方形图标
    size = int(48 * scale)
    square = src.resize((size, size), Image.LANCZOS)
    square.save(folder / "ic_launcher.png")

    # 圆形图标：先铺纸色底，再把图缩到 90% 居中，最后圆裁
    canvas = Image.new("RGBA", (size, size), PAPER)
    inner = int(size * 0.9)
    artwork = src.resize((inner, inner), Image.LANCZOS)
    offset = (size - inner) // 2
    canvas.paste(artwork, (offset, offset), artwork)
    circular(canvas).save(folder / "ic_launcher_round.png")

    # 自适应图标前景层（108dp 画布）
    fg_size = int(108 * scale)
    fg = Image.new("RGBA", (fg_size, fg_size), (0, 0, 0, 0))
    inner = int(fg_size * 0.64)
    artwork = src.resize((inner, inner), Image.LANCZOS)
    offset = (fg_size - inner) // 2
    fg.paste(artwork, (offset, offset), artwork)
    fg.save(folder / "ic_launcher_foreground.png")

    print(f"{name}: launcher {size}px, foreground {fg_size}px")

print("done")