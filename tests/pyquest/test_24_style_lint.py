"""T24 · 样式表 lint（#75 验收：token 单一来源；样式表无内联硬编码色；t37 起同口径管时长）。

规则：docs/stylesheets/pyquest/*.css 里，十六进制 / rgb() / rgba() / hsl() 与具名颜色只能出现在
base.css 的 token 块（选择器恰为 :root 或 .pq-root 的规则）里；其它任何声明都用 var(--pq-*) 或由 token
派生的 color-mix() 表达。接缝：样式表源码文本（与构建产物无关，不需要浏览器）。

写域：兄弟工单（#16 课件弹层 / #57 新实验室 / #65 2.5D 地图 / #71 换肤）全部落地后，pyquest 的全部样式表
都在本 lint 的写域内（OWNED）——硬编码色即失败；目录里出现未归档的新文件只报告。
期望值来自工单本身（"无内联硬编码色"），不靠被测样式算出。

时长（t37）：transition / animation 的时长与延迟一律用 base.css 的 --pq-dur-* 动效 token（GDD §14 的八个值）；
确实不同的时长（原件节拍、环境循环）保留字面量但必须登记在 DURATION_EXCEPTIONS 里，登记了却不再出现的条目同样失败。
"""

from __future__ import annotations

import re
from pathlib import Path

import pytest


pytestmark = pytest.mark.pyquest

ROOT = Path(__file__).resolve().parents[2]
CSS_DIR = ROOT / "docs" / "stylesheets" / "pyquest"

# 全部 pyquest 样式表（兄弟工单已全部落地，#75 起的「只报告不失败」宽限结束）
OWNED = {
    "base.css", "menu.css", "art.css", "chrome.css", "motion.css",
    "map.css", "trial.css", "journey.css", "labs.css", "shop.css", "rift.css", "achievements.css",
    "deck.css", "lab-new.css", "lab-new2.css", "map3d.css", "skin.css",
    "native-rag.css", "native-interpreter.css", "native-objects.css", "native-base64.css",
}
TOKEN_FILE = "base.css"  # 颜色 / 表面 token 块只认这一个文件里的 :root / .pq-root
TOKEN_SOURCES = (TOKEN_FILE, "art.css")  # 排版 token（--pq-font-* / --pq-fs-* / --pq-lh-*）归 #78，声明在 art.css 的 .pq-root 块
JS_WRITTEN = {"--pq-state-art"}  # 由 game.js 写进行内样式的自定义属性（图标 data URL）
COMPONENT_LOCAL = {"--pq-journey-pad"}  # 既有的组件内布局属性（随断点变化，不是 token）

# 允许保留字面量的时长（文件 → {字面量: 理由}）；GDD §14 动效 token 覆盖的八个值（0.35 / 0.25 / 0.6 / 0.8 / 1.2 s、120 / 150 ms、0.4 s）不在其列
DURATION_EXCEPTIONS: dict[str, dict[str, str]] = {
    "achievements.css": {"0.2s": "小蟒悬停", "1.6s": "小蟒扭动循环", "0.28s": "通知入场"},
    "deck.css": {"0.3s": "进度条跟随翻页"},
    "map.css": {"46s": "云漂移", "3.2s": "河流 / 节点流光", "0.9s": "火苗", "4s": "炊烟", "7s": "灯塔光束", "1.8s": "节点呼吸", "2.4s": "化身浮动"},
    "map3d.css": {"1.6s": "解锁横幅停留节拍（与 JS 1600 ms 同步）"},
    "native-base64.css": {"0.3s": "原件落字"},
    "native-interpreter.css": {"0.7s": "原件流水线推进", "0.3s": "原件悬停", "0.45s": "原件令牌弹出", "0.5s": "原件流水线推进"},
    "trial.css": {"0.55s": "虫子格式化", "0.3s": "淡入", "0.5s": "星星弹出"},
}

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
_DURATION = re.compile(r"(?<![\w.-])(\d*\.?\d+)(ms|s)\b")
_DURATION_DECL = re.compile(r"^\s*--pq-dur-[\w-]+\s*:")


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


def scan_durations(path: Path) -> list[str]:
    """返回文件中 token 声明之外的字面量时长（'0.35s' / '120ms'…；注释与 base.css 的 --pq-dur-* 声明不算）。"""
    hits: list[str] = []
    text = _strip_comments(path.read_text(encoding="utf-8"))
    for line in text.split("\n"):
        if path.name == TOKEN_FILE and _DURATION_DECL.match(line):
            continue
        hits.extend(m.group(1) + m.group(2) for m in _DURATION.finditer(line))
    return hits


def test_owned_stylesheets_have_no_hardcoded_colours() -> None:
    """pyquest 的全部样式表：base.css 的 token 块之外零硬编码色（hex / rgb / hsl / 具名色）——
    t37 起 #65 / #69 / #71 / #14 / #15 / #57 / #16 的样式表也在写域内（之前只报告不失败）。"""
    files = stylesheet_files()
    offenders = {name: hits for name in OWNED if name in files for hits in [scan(files[name])] if hits}
    assert not offenders, "\n".join(f"{name}: {len(hits)} 处\n  " + "\n  ".join(hits[:6]) for name, hits in offenders.items())


def test_every_stylesheet_is_classified() -> None:
    """目录里每张样式表都要在 OWNED 里（新文件先归档：硬编码色与字面量时长才会被管到）；OWNED 不指向不存在的文件。"""
    files = set(stylesheet_files())
    unclassified = sorted(files - OWNED)
    assert not unclassified, f"未归档的样式表（加进 OWNED）：{unclassified}"
    assert not (OWNED - files), f"OWNED 指向不存在的文件：{sorted(OWNED - files)}"
    assert set(DURATION_EXCEPTIONS) <= files, f"DURATION_EXCEPTIONS 指向不存在的文件：{sorted(set(DURATION_EXCEPTIONS) - files)}"


def test_css_durations_come_from_motion_tokens_except_listed_exceptions() -> None:
    """transition / animation 的时长与延迟一律用 base.css 的 --pq-dur-* 动效 token（GDD §14 的八个值，33 处字面量已替换）；
    确实不同的时长（原件节拍、环境循环）保留字面量但必须登记在 DURATION_EXCEPTIONS 里并写明理由——
    多出未登记的字面量即失败，登记了却不再出现的条目也失败（防止表项发霉）。"""
    files = stylesheet_files()
    offenders: dict[str, list[str]] = {}
    stale: dict[str, list[str]] = {}
    for name, path in files.items():
        literals = scan_durations(path)
        allowed = DURATION_EXCEPTIONS.get(name, {})
        extra = sorted(set(literals) - set(allowed))
        if extra:
            offenders[name] = extra
        gone = sorted(set(allowed) - set(literals))
        if gone:
            stale[name] = gone
    assert not offenders, f"未登记的字面量时长（用 var(--pq-dur-*) 或登记进 DURATION_EXCEPTIONS）：{offenders}"
    assert not stale, f"DURATION_EXCEPTIONS 里已不再出现的条目（删掉）：{stale}"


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
    assert "--pq-horizon" in declared_root, "地平线色是 token（map3d.css 视口底色与 map3d.js 清屏色共用）"
