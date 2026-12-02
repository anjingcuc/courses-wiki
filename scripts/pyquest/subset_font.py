"""把 OFL 字体裁成游戏专用的 WOFF2 子集（美术资产工具，不被站点加载）。

为什么：GDD §14 要求标题用本地子集展示字体（ZCOOL QingKe HuangYou），旁白与课堂实录用 Noto Serif SC 子集，
正文不换字体。子集只装游戏真正会渲染的字，两套文件合计一百多 KB、只在游戏页加载（#78）。

  - pq-display.woff2 挂在 .pq-display（屏幕标题 / 面板标题牌 / 主按钮文案 / SVG 地区名）上，
    字形 = 这些文案的字符 + 可打印 ASCII（标题与按钮里的拉丁小字：W01 / AI / Base64 …）
  - pq-serif.woff2 挂在 .pq-serif（小蟒旁白 / 课堂实录 / 解析 / 结算小贴士）上，
    字形 = 旅程 JSON 全部 narration / fieldnote 原文 + 固定标签 + 结算静态贴士（拉丁字母随原文收）

字形来源（单一事实源）：
  1. 数据文件：docs/pyquest/game/*.journey.json（title / deckTabs / narration 与 fieldnote 的 text）、
     week-map.json（章节名，进「对照章节 · 第N章 …」弹窗标题）
  2. UI 文案：直接扫 docs/javascripts/pyquest/*.js —— 带 pq-display 的标题元素字面量、pq-btn--primary 按钮文案、
     弹窗 title、campaign.js 关卡名；正则扫不到的动态拼接（tier.name + "成就"、buildGroup 的组名）写在
     DISPLAY_EXTRA 里。改了 UI 文案后重新运行本脚本；
     tests/pyquest/test_25_typography.py 会独立扫一遍源码核对子集覆盖。

源字体走 jsDelivr 镜像（GitHub 直连常超时），断点续传（Range），缓存到 %LOCALAPPDATA%/courses-wiki/fonts。

用法（仓库根目录）：
    uv run --with fonttools --with brotli python scripts/pyquest/subset_font.py              # 下载 + 生成两个子集 + 许可证
    uv run --with fonttools --with brotli python scripts/pyquest/subset_font.py --download-only
    uv run --with fonttools --with brotli python scripts/pyquest/subset_font.py --source-dir <含源字体的目录>
"""

from __future__ import annotations

import argparse
import json
import os
import re
import shutil
import time
import urllib.request
from pathlib import Path

from fontTools import subset

ROOT = Path(__file__).resolve().parents[2]
GAME_DIR = ROOT / "docs" / "pyquest" / "game"
JS_DIR = ROOT / "docs" / "javascripts" / "pyquest"
OUT_DIR = ROOT / "docs" / "pyquest" / "assets" / "fonts"
WEEK_MAP = ROOT / "week-map.json"

# jsDelivr 的 gh 镜像：google/fonts（ZCOOL）与 googlefonts/noto-cjk（Noto Serif SC）
SOURCES = {
    "display": {
        "file": "ZCOOLQingKeHuangYou-Regular.ttf",
        "url": "https://cdn.jsdelivr.net/gh/google/fonts@main/ofl/zcoolqingkehuangyou/ZCOOLQingKeHuangYou-Regular.ttf",
        "licence": ("OFL-ZCOOLQingKeHuangYou.txt",
                    "https://cdn.jsdelivr.net/gh/google/fonts@main/ofl/zcoolqingkehuangyou/OFL.txt"),
        "out": "pq-display.woff2",
        "max_bytes": 80_000,  # #78：扩展到全部屏幕标题与主按钮后 80 KB（#52 的 40 KB 只够 40 个字）
    },
    "serif": {
        "file": "NotoSerifSC-Regular.otf",
        "url": "https://cdn.jsdelivr.net/gh/googlefonts/noto-cjk@main/Serif/SubsetOTF/SC/NotoSerifSC-Regular.otf",
        "licence": ("OFL-NotoSerifSC.txt", "https://cdn.jsdelivr.net/gh/googlefonts/noto-cjk@main/Serif/LICENSE"),
        "out": "pq-serif.woff2",
        # 旁白 + 实录 660 余字全覆盖实测 ≈ 110 KB（Regular 单字重）；60 KB 只能装一半、其余逐字回退会在同一段里混字体
        "max_bytes": 120_000,
    },
}

ASCII = "".join(chr(c) for c in range(0x20, 0x7F))
# 正则扫不到的展示字体文案：殿堂分组标题 = TIERS[key].name + "成就"；集市分组 = buildGroup(game, "<组名>"…)；
# 裂隙结算标题是三元表达式；周标签 / 对照章节 / 完整课件 的固定前缀
DISPLAY_EXTRA = [
    "入门成就", "阶段成就", "实验成就", "精通成就", "隐藏成就",
    "道具", "皮肤", "裂隙完成", "时间到",
    "W01", "W16", "对照章节 · ", "完整课件 · ",
    "蟒蛇远征",  # h1 菜单标题 + 标题栏 LOGO（art.js decorateTitlebar）
]
# 固定的衬线文案：旅程 / 试炼 / 裂隙 / 实验室里以 .pq-serif 渲染的标签与静态贴士
SERIF_EXTRA = [
    "课堂实录", "课堂小贴士", "裂隙小贴士", "安老师",
    "答错的题会溜走。回到课程旅程把对应要点再读一遍，下次把它们全部格式化。",
    "试炼可以重复挑战，但只有刷新最佳成绩才有金币——不必为了金币反复刷同一关。",
    "先自己判断，再看解析。这和 AI 结对编程一样：先判断，再对照。",
    "解题卡会排除两个错误选项，但那一次会记为协助通关；想要完美通关就别用它。",
    "裂隙只看是否答完：先保证每题都作答，再回头追求对错。裂隙不发金币、不改星级。",
    "裂隙不发金币、不改星级；关卡星级只在试炼中产生。",
]

_TITLE_ELEMENT = re.compile(r'element\("h[1-4]",\s*"[^"]*\bpq-display\b[^"]*",([^;]*)\);')
_STRING_LITERAL = re.compile(r'"((?:[^"\\]|\\.)*)"')
_PRIMARY_BUTTON = re.compile(r'Core\.button\(([^;]*?),\s*"pq-btn[^"]*\bpq-btn--primary\b[^"]*"')  # 首参可为三元 / 拼接
_MODAL_TITLE = re.compile(r'\btitle:\s*"((?:[^"\\]|\\.)*)"')
_CAMPAIGN_TITLE = re.compile(r'"title":\s*"((?:[^"\\]|\\.)*)"')


def unique(text: str) -> str:
    return "".join(dict.fromkeys(text))


def _js_sources() -> str:
    return "\n".join(p.read_text(encoding="utf-8") for p in sorted(JS_DIR.glob("*.js")))


def _journeys() -> list[dict]:
    return [json.loads(p.read_text(encoding="utf-8")) for p in sorted(GAME_DIR.glob("*.journey.json"))]


def display_text() -> str:
    """展示子集的字形：UI 标题 / 主按钮 / 弹窗标题 / 关卡名 / 章节名 + ASCII。"""
    src = _js_sources()
    parts: list[str] = []
    for tail in _TITLE_ELEMENT.findall(src):
        parts += _STRING_LITERAL.findall(tail)
    for head in _PRIMARY_BUTTON.findall(src):
        parts += _STRING_LITERAL.findall(head)
    parts += _MODAL_TITLE.findall(src)
    parts += _CAMPAIGN_TITLE.findall((JS_DIR / "campaign.js").read_text(encoding="utf-8"))
    parts += DISPLAY_EXTRA
    for journey in _journeys():
        parts.append(journey["title"])
        parts += journey.get("deckTabs") or []
    chapters = json.loads(WEEK_MAP.read_text(encoding="utf-8"))["chapters"]
    parts += [f"第{meta['num']}章 {meta['name']}" for meta in chapters.values()]
    parts.append(ASCII)
    return unique("".join(parts))


def serif_text() -> str:
    """衬银子集的字形：全部旁白 / 课堂实录原文 + 固定衬线文案（拉丁字母随原文一起收，不另补 ASCII）。"""
    parts: list[str] = list(SERIF_EXTRA)
    for journey in _journeys():
        for beat in journey["beats"]:
            if beat["kind"] in ("narration", "fieldnote"):
                parts.append(beat["text"])
    return unique("".join(parts))


# ---------------------------------------------------------------- 源字体下载（断点续传）


def default_cache() -> Path:
    base = Path(os.environ.get("LOCALAPPDATA") or (Path.home() / ".cache"))
    return base / "courses-wiki" / "fonts"


def fetch(url: str, dest: Path, *, retries: int = 6) -> Path:
    """带 Range 续传的下载：已存在的字节数作为起点；镜像不支持 Range 时从头重下。"""
    dest.parent.mkdir(parents=True, exist_ok=True)
    for attempt in range(1, retries + 1):
        have = dest.stat().st_size if dest.exists() else 0
        request = urllib.request.Request(url, headers={"User-Agent": "courses-wiki/scripts/pyquest/subset_font.py"})
        if have:
            request.add_header("Range", f"bytes={have}-")
        try:
            with urllib.request.urlopen(request, timeout=60) as response:
                append = have > 0 and response.status == 206
                with open(dest, "ab" if append else "wb") as handle:
                    shutil.copyfileobj(response, handle)
            print(f"  {dest.name}: {dest.stat().st_size:,} bytes")
            return dest
        except OSError as error:  # URLError / timeout / ConnectionReset 都是其子类
            if attempt == retries:
                raise SystemExit(f"下载失败（已重试 {retries} 次）：{url}\n  {error}")
            print(f"  {dest.name}: 第 {attempt} 次中断（{error}），{2 * attempt}s 后续传…")
            time.sleep(2 * attempt)
    raise SystemExit(f"下载失败：{url}")  # 理论上到不了这里


def ensure_sources(cache: Path, download: bool) -> dict[str, Path]:
    paths = {}
    for key, spec in SOURCES.items():
        source = cache / spec["file"]
        if download and not source.exists():
            print(f"下载 {spec['file']} ← {spec['url']}")
            fetch(spec["url"], source)
        paths[key] = source
        licence_name, licence_url = spec["licence"]
        if download:
            print(f"下载 {licence_name}")
            fetch(licence_url, cache / licence_name)
    return paths


# ---------------------------------------------------------------- 子集生成


def build_subset(source: Path, text: str, out: Path, max_bytes: int) -> None:
    options = subset.Options()
    options.flavor = "woff2"
    options.hinting = False           # 浏览器渲染 WOFF2 不依赖 hinting，去掉可显著减小体积
    options.desubroutinize = True     # CFF（Noto）子集实测比保留 subr 更小
    options.layout_features = []      # 标题 / 正文不需要连字 / kern 等特性
    options.drop_tables += ["vhea", "vmtx", "VORG", "BASE", "GPOS", "GSUB"]  # 无竖排、无排版特性：子集里只剩字形与度量
    options.name_IDs = ["*"]          # 保留名称表：许可证与字体名随文件一起走
    options.notdef_outline = True
    font = subset.load_font(str(source), options)
    subsetter = subset.Subsetter(options)
    subsetter.populate(text=text)
    subsetter.subset(font)
    out.parent.mkdir(parents=True, exist_ok=True)
    subset.save_font(font, str(out), options)

    size = out.stat().st_size
    covered = len(set(text) & set(chr(c) for c in font.getBestCmap()))
    print(f"  {out.name}: {covered} 字形, {size / 1024:.1f} KB")
    if size > max_bytes:
        raise SystemExit(f"{out.name} 超过 {max_bytes // 1000} KB 预算")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--cache", type=Path, default=default_cache(), help="源字体缓存目录（默认 %%LOCALAPPDATA%%/courses-wiki/fonts）")
    parser.add_argument("--source-dir", type=Path, help="已有源字体的目录：跳过下载")
    parser.add_argument("--download-only", action="store_true", help="只下载源字体与许可证")
    parser.add_argument("--skip-download", action="store_true", help="不联网，只用缓存里已有的源字体")
    args = parser.parse_args()

    download = not (args.source_dir or args.skip_download)
    cache = args.source_dir or args.cache
    sources = ensure_sources(cache, download)
    if args.download_only:
        return

    OUT_DIR.mkdir(parents=True, exist_ok=True)
    for spec in SOURCES.values():
        licence_cache = cache / spec["licence"][0]
        if licence_cache.is_file():
            shutil.copyfile(licence_cache, OUT_DIR / spec["licence"][0])
    print("生成展示子集 pq-display.woff2：")
    build_subset(sources["display"], display_text(), OUT_DIR / SOURCES["display"]["out"], SOURCES["display"]["max_bytes"])
    print("生成衬银子集 pq-serif.woff2：")
    build_subset(sources["serif"], serif_text(), OUT_DIR / SOURCES["serif"]["out"], SOURCES["serif"]["max_bytes"])


if __name__ == "__main__":
    main()
