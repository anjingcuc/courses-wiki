"""把 OFL 展示字体裁成只含游戏标题 / 地区名 / 屏幕标题字形的 WOFF2 子集（美术资产工具，不被站点加载）。

为什么：GDD §14 要求标题与地区名用本地子集中文展示字体（约 40 字，≤ 40 KB），正文不换字体。
.py-display 只挂在 h1 游戏标题、屏幕 h2 标题、标题栏 LOGO 与 SVG 地区名上，所以子集只收这些文案的字。

字形来源（单一事实源）：本文件的 GLYPHS 字符串 = "蟒蛇远征" + 八个地区名（campaign.js REGIONS.name）
+ 四个屏幕标题（地图 / 冒险档案 / 设置 / 关于）。改了地区名要同步这里并重新生成。

用法（仓库根目录）：
    uv run --with fonttools --with brotli python docs/pyquest/assets/tools/subset_font.py \
        --source <ZCOOLQingKeHuangYou-Regular.ttf> --out docs/pyquest/assets/fonts/pq-display.woff2
"""

from __future__ import annotations

import argparse
from pathlib import Path

from fontTools import subset

TITLE = "蟒蛇远征"
REGIONS = "启程营地工匠镇王城核心港口渔村要塞魔导塔龙巢迷宫凯旋门"
SCREENS = "地图冒险档案设置关于"
GLYPHS = "".join(dict.fromkeys(TITLE + REGIONS + SCREENS))  # 去重且保持顺序
MAX_BYTES = 40_000


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--source", required=True, type=Path, help="OFL 字体 TTF/OTF")
    parser.add_argument("--out", required=True, type=Path, help="输出 WOFF2（≤ 40 KB）")
    args = parser.parse_args()

    options = subset.Options()
    options.flavor = "woff2"
    options.hinting = False          # WOFF2 浏览器渲染不依赖 hinting，去掉可显著减小体积
    options.desubroutinize = True
    options.layout_features = []     # 单字标题不需要连字 / kern 等特性
    options.name_IDs = ["*"]         # 保留名称表：许可证与字体名随文件一起走
    options.notdef_outline = True
    font = subset.load_font(str(args.source), options)
    subsetter = subset.Subsetter(options)
    subsetter.populate(text=GLYPHS)
    subsetter.subset(font)
    args.out.parent.mkdir(parents=True, exist_ok=True)
    subset.save_font(font, str(args.out), options)

    size = args.out.stat().st_size
    print(f"{args.out.name}: {len(GLYPHS)} glyphs, {size / 1024:.1f} KB")
    if size > MAX_BYTES:
        raise SystemExit("字体子集超过 40 KB 预算")


if __name__ == "__main__":
    main()
