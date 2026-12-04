"""把 test-results/screenshots/<宽>x<高>/*.png 拼成每视口一张的 WebP 拼图（≤ 400 KB），供 docs/agents/pyquest-merge-checklist.md 索引。

用法（Pillow 不在项目依赖里，临时带上，不动 uv.lock）：
    uv run --with pillow python tests/pyquest/contact_sheet.py [--src test-results/screenshots] [--out docs/agents/pyquest-screens] [--prefix v2-]

PNG 来自 tests/pyquest/test_20_acceptance.py::test_viewport_screenshots_are_complete_without_horizontal_overflow；
v2 全屏 15 张（test_34_v2_acceptance.py）用 --src test-results/screenshots/v2-acceptance --prefix v2- → v2-<视口>.webp。
"""

from __future__ import annotations

import argparse
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parents[2]
MAX_BYTES = 400 * 1024
# 视口 → (缩略图宽, 列数)
LAYOUT = {"1366x768": (640, 5), "1920x1080": (640, 5), "390x844": (300, 5)}
GAP, LABEL, MARGIN = 12, 30, 16


def compose(pngs: list[Path], thumb_w: int, cols: int) -> Image.Image:
    font = ImageFont.load_default(size=20)
    thumbs: list[tuple[Image.Image, str]] = []
    for path in pngs:
        with Image.open(path) as im:
            im = im.convert("RGB")
            h = round(im.height * thumb_w / im.width)
            thumbs.append((im.resize((thumb_w, h), Image.LANCZOS), path.stem))
    rows = -(-len(thumbs) // cols)
    cell_h = max(t.height for t, _ in thumbs) + LABEL
    sheet = Image.new("RGB", (MARGIN * 2 + cols * thumb_w + (cols - 1) * GAP, MARGIN * 2 + rows * (cell_h + GAP)), (243, 231, 201))
    draw = ImageDraw.Draw(sheet)
    for i, (thumb, name) in enumerate(thumbs):
        x = MARGIN + (i % cols) * (thumb_w + GAP)
        y = MARGIN + (i // cols) * (cell_h + GAP)
        draw.text((x, y + 4), name, fill=(43, 29, 14), font=font)
        sheet.paste(thumb, (x, y + LABEL))
    return sheet


def encode(sheet: Image.Image, out: Path) -> int:
    out.parent.mkdir(parents=True, exist_ok=True)
    for quality in (82, 72, 62, 52):
        sheet.save(out, "WEBP", quality=quality, method=6)
        if out.stat().st_size <= MAX_BYTES:
            break
    return out.stat().st_size


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--src", type=Path, default=ROOT / "test-results" / "screenshots")
    parser.add_argument("--out", type=Path, default=ROOT / "docs" / "agents" / "pyquest-screens")
    parser.add_argument("--prefix", default="", help="输出文件名前缀（v2 全屏拼图用 v2-，与 #59 的三张并存）")
    args = parser.parse_args()
    for name, (thumb_w, cols) in LAYOUT.items():
        pngs = sorted((args.src / name).glob("*.png"))
        if not pngs:
            raise SystemExit(f"缺少 {args.src / name}/*.png：先跑截图测试")
        size = encode(compose(pngs, thumb_w, cols), args.out / f"{args.prefix}{name}.webp")
        print(f"{args.prefix}{name}.webp  {len(pngs)} 张  {size // 1024} KB  {'OK' if size <= MAX_BYTES else '超 400 KB'}")
        if size > MAX_BYTES:
            return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
