"""把绘图模型输出（9:16 带海面补边）裁回 2560×4320 并编码为 WebP 底图（美术资产工具，不被站点加载）。

坐标契约：render_continent_reference.py 把 2560×4320 的大陆上下各补约 115 px 海面成 9:16
（2560×4551）再交给模型；模型按 9:16 出图，所以按同样比例裁掉上下补边、再缩放到 2560×4320，
大陆坐标就与 campaign.js 的节点坐标重新对齐（底图像素坐标即世界坐标）。

用法（仓库根目录）：
    uv run --with pillow python docs/pyquest/assets/tools/make_base_map.py --source <模型 png> \
        --out docs/pyquest/assets/map/continent.webp [--debug <叠加节点坐标的检查图 png>]

体积：GDD/工单要求底图 ≤ 1.5 MB；超出时逐级降低 WebP 质量直到达标。
"""

from __future__ import annotations

import argparse
import re
from pathlib import Path

from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parents[4]
WORLD = (2560, 4320)
PAD_TOP, PAD_BOTTOM, PADDED_H = 115, 116, 4551  # 与 render_continent_reference 的补边一致
MAX_BYTES = 1_500_000
DEBUG_MARK = (255, 0, 255)


def level_coordinates() -> list[tuple[str, int, int]]:
    """从 campaign.js 读取 16 个关卡坐标：底图与节点共用同一坐标系，检查图据此画点。"""
    text = (ROOT / "docs" / "javascripts" / "pyquest" / "campaign.js").read_text(encoding="utf-8")
    return [(m.group(1), int(m.group(2)), int(m.group(3))) for m in re.finditer(r'id: "(w\d\d)".*?coordinate: \[(\d+), (\d+)\]', text)]


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--source", required=True, type=Path, help="模型输出的 9:16 PNG")
    parser.add_argument("--out", required=True, type=Path, help="输出 WebP（≤ 1.5 MB）")
    parser.add_argument("--debug", type=Path, help="可选：叠加 16 个关卡坐标的检查图")
    parser.add_argument("--quality", type=int, default=86, help="WebP 起始质量（超出体积预算时自动下调）")
    args = parser.parse_args()

    src = Image.open(args.source).convert("RGB")
    w, h = src.size
    top, bottom = round(h * PAD_TOP / PADDED_H), round(h * PAD_BOTTOM / PADDED_H)
    img = src.crop((0, top, w, h - bottom)).resize(WORLD, Image.LANCZOS)
    args.out.parent.mkdir(parents=True, exist_ok=True)

    quality = args.quality
    while True:
        img.save(args.out, "WEBP", quality=quality, method=6)
        size = args.out.stat().st_size
        if size <= MAX_BYTES or quality <= 40:
            break
        quality -= 4
    print(f"{args.out.name}: {WORLD[0]}x{WORLD[1]} {size / 1024:.0f} KB (quality {quality})")
    if size > MAX_BYTES:
        raise SystemExit("底图超过 1.5 MB 预算")

    if args.debug:
        canvas = img.copy()
        draw = ImageDraw.Draw(canvas)
        for level_id, x, y in level_coordinates():
            draw.ellipse((x - 22, y - 22, x + 22, y + 22), outline=DEBUG_MARK, width=8)
            draw.line((x - 36, y, x + 36, y), fill=DEBUG_MARK, width=4)
            draw.line((x, y - 36, x, y + 36), fill=DEBUG_MARK, width=4)
            draw.text((x + 30, y - 50), level_id, fill=DEBUG_MARK)
        args.debug.parent.mkdir(parents=True, exist_ok=True)
        canvas.save(args.debug)
        print(f"debug overlay: {args.debug}")


if __name__ == "__main__":
    main()
