"""T24 · 样式表 lint（#75 验收：token 单一来源；样式表无内联硬编码色）。

规则：docs/stylesheets/pyquest/*.css 里，十六进制 / rgb() / rgba() / hsl() 与具名颜色只能出现在
base.css 的 token 块（选择器恰为 :root 或 .pq-root 的规则）里；其它任何声明都用 var(--pq-*) 或由 token
派生的 color-mix() 表达。接缝：样式表源码文本（与构建产物无关，不需要浏览器）。

写域（ADR-0004 §20 / GDD §20，并发工单互斥）：
- OWNED：本工单可改的文件——违例即失败；
- SIBLING_OWNED：兄弟工单的文件（皮肤 / 课件弹层 / 新实验室 / 2.5D 地图）——暂不可改，只报告不失败；
- 两者都不是的新文件：同样只报告（提醒归档到某一边）。
期望值来自工单本身（"无内联硬编码色"），不靠被测样式算出。
"""

from __future__ import annotations

import re
import warnings
from pathlib import Path

import pytest


pytestmark = pytest.mark.pyquest

ROOT = Path(__file__).resolve().parents[2]
CSS_DIR = ROOT / "docs" / "stylesheets" / "pyquest"

OWNED = {  # #75 写域：设计 token / 组件 / 各功能样式表的 token 替换；#80 的动效样式表同口径（只引用 --pq-* token）
    "base.css", "menu.css", "art.css", "chrome.css", "motion.css",
    "map.css", "trial.css", "journey.css", "labs.css", "shop.css", "rift.css", "achievements.css",
}
SIBLING_OWNED = {  # 兄弟工单写域：此处只报告；拿到写域后把文件挪进 OWNED
    "deck.css": "#16/#54 课件弹层",
    "lab-new.css": "#14/#57 新实验室",
    "lab-new2.css": "#15/#57 新实验室（二）",
    "map3d.css": "#65/#69 2.5D 地图",
    "skin.css": "#71 换肤框架（t24）",
}
TOKEN_FILE = "base.css"  # 颜色 / 表面 token 块只认这一个文件里的 :root / .pq-root
TOKEN_SOURCES = (TOKEN_FILE, "art.css")  # 排版 token（--pq-font-* / --pq-fs-* / --pq-lh-*）归 #78，声明在 art.css 的 .pq-root 块
JS_WRITTEN = {"--pq-state-art"}  # 由 game.js 写进行内样式的自定义属性（图标 data URL）
COMPONENT_LOCAL = {"--pq-journey-pad"}  # 既有的组件内布局属性（随断点变化，不是 token）

_COMMENT = re.compile(r"/\*.*?\*/", re.S)
_HEX = re.compile(r"(?<![\w-])#[0-9a-fA-F]{3,8}\b")
_FUNC = re.compile(r"\brgba?\(|\bhsla?\(")
_NAMED = re.compile(
    r"(?:^|[:\s(,])(white|black|red|green|blue|yellow|orange|purple|violet|silver|gray|grey|"
    r"gold|cream|ivory|snow|tan|teal|navy|olive|maroon|lime|aqua|cyan|fuchsia|magenta|brown|"
    r"indigo|pink|coral|salmon|khaki|beige|bronze|copper)(?=[;\s,)!]|$)"
)
_TOKEN_SELECTORS = {":root", ".pq-root", ":root,.pq-root", ".pq-root,:root"}
_DECL = re.compile(r"(--pq-[\w-]+)\s*:")
_REF = re.compile(r"var\(\s*(--pq-[\w-]+)")


def _strip_comments(text: str) -> str:
    # 注释换成等长空白，行号保持不变便于定位
    return _COMMENT.sub(lambda m: re.sub(r"[^\n]", " ", m.group(0)), text)


def _blocks(text: str, start: int = 0, end: int | None = None) -> list[tuple[str, str, int]]:
    """按花括号配对切出 (prelude, body, body_offset)；@media / @keyframes 等嵌套块递归展开。"""
    out: list[tuple[str, str, int]] = []
    i = start
    limit = len(text) if end is None else end
    prelude_start = start
    while i < limit:
        ch = text[i]
        if ch == "{":
            depth = 1
            j = i + 1
            while j < limit and depth:
                depth += {"{": 1, "}": -1}.get(text[j], 0)
                j += 1
            prelude = text[prelude_start:i].strip()
            body = text[i + 1 : j - 1]
            if prelude.startswith("@") and "{" in body:
                out.extend(_blocks(text, i + 1, j - 1))
            else:
                out.append((prelude, body, i + 1))
            i = j
            prelude_start = j
        elif ch in "};":
            i += 1
            prelude_start = i
        else:
            i += 1
    return out


def is_token_block(prelude: str, file_name: str) -> bool:
    return file_name == TOKEN_FILE and prelude.replace(" ", "") in _TOKEN_SELECTORS


def scan(path: Path) -> list[str]:
    """返回文件中 token 块之外的硬编码色（'行 N: 片段'）。"""
    raw = path.read_text(encoding="utf-8")
    text = _strip_comments(raw)
    hits: list[str] = []
    for prelude, body, offset in _blocks(text):
        if is_token_block(prelude, path.name):
            continue
        for match in list(_HEX.finditer(body)) + list(_FUNC.finditer(body)) + list(_NAMED.finditer(body)):
            line = text.count("\n", 0, offset + match.start()) + 1
            snippet = " ".join(body[max(0, match.start() - 30) : match.end() + 10].split())
            hits.append(f"{path.name}:{line}: … {snippet} …")
    return sorted(hits, key=lambda h: int(h.split(":")[1]))


def stylesheet_files() -> dict[str, Path]:
    return {p.name: p for p in sorted(CSS_DIR.glob("*.css"))}


def test_owned_stylesheets_have_no_hardcoded_colours() -> None:
    """本工单写域内的样式表：base.css 的 token 块之外零硬编码色（hex / rgb / hsl / 具名色）。"""
    files = stylesheet_files()
    offenders = {name: hits for name in OWNED if name in files for hits in [scan(files[name])] if hits}
    assert not offenders, "\n".join(f"{name}: {len(hits)} 处\n  " + "\n  ".join(hits[:6]) for name, hits in offenders.items())


def test_every_referenced_token_is_declared_in_a_token_block() -> None:
    """token 单一来源：样式表里引用的每个 var(--pq-*) 都要在 base.css（颜色 / 表面）或 art.css（排版，#78）的 .pq-root 块里
    有定义（JS 写进行内样式的 --pq-state-art 除外）——拼错的 token 名在这里失败，而不是在页面上静默失效。"""
    files = stylesheet_files()
    declared_root: set[str] = set()
    for name in TOKEN_SOURCES:
        for prelude, body, _ in _blocks(_strip_comments(files[name].read_text(encoding="utf-8"))):
            if prelude.replace(" ", "") in _TOKEN_SELECTORS:
                declared_root.update(_DECL.findall(body))
    referenced: dict[str, str] = {}
    for name, path in files.items():
        text = _strip_comments(path.read_text(encoding="utf-8"))
        for token in _REF.findall(text):
            referenced.setdefault(token, name)
    missing = {token: where for token, where in referenced.items() if token not in declared_root and token not in JS_WRITTEN and token not in COMPONENT_LOCAL}
    assert not missing, f"引用了未在 base.css .pq-root 声明的 token：{missing}"
    assert "--pq-accent" in declared_root, "地区强调色的根默认值必须在 token 块里"
    assert "--pq-focus-ring" in declared_root and "--pq-deckle" in declared_root


def test_sibling_owned_stylesheets_are_reported_not_failed() -> None:
    """兄弟工单的样式表暂不可改：把剩余硬编码色作为发现报告（warnings），不计失败；
    目录里出现两边都没归档的新文件也只报告。"""
    files = stylesheet_files()
    report = {name: scan(path) for name, path in files.items() if name not in OWNED}
    known = {name: hits for name, hits in report.items() if name in SIBLING_OWNED}
    unknown = sorted(name for name in report if name not in SIBLING_OWNED)
    for name, hits in known.items():
        warnings.warn(f"[sibling-owned] {name}（{SIBLING_OWNED[name]}）仍有 {len(hits)} 处硬编码色", stacklevel=1)
    if unknown:
        warnings.warn(f"[unclassified] 未归档的样式表：{unknown}", stacklevel=1)
    # 归档表不能指向不存在的文件（兄弟文件改名 / 合并后要同步）
    missing = sorted(set(SIBLING_OWNED) - set(files) - {"skin.css"})
    assert not missing, f"SIBLING_OWNED 指向不存在的文件：{missing}"
