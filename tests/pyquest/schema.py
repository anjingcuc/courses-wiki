"""《蟒蛇远征》内容 JSON schema 校验器（GDD §16、§7）。

纯数据、无副作用、无第三方依赖；供 test_content_schema.py 与后续内容工单复用。
每个校验函数返回错误字符串列表（空列表即通过），便于一次列出全部问题。

两条经验来自集成分支上的真实内容（#43/#44）：
  - 无 HTML 标签规则只约束「展示文本」字段（q/explain/text/body/title/hint/caption/brief/context）；
    code/expect/note 是程序文本，合法地包含 < >（如 <class 'dict'>、if x < 3）。
  - demo.src 是站点根相对路径，可带查询串（?mode=…）；解析到 docs/ 下再判断文件是否存在。
  - demo 节拍二选一（#71 原生演示）：嵌入演示带 src，原生演示带 native（PyQuestNative.register 的 id）；
    id 是否已注册由浏览器端测试用 PyQuestNative.has(id) 核对（纯数据校验器不认识 JS 注册表）。
"""

from __future__ import annotations

import json
import posixpath
import re
from datetime import date
from pathlib import Path
from urllib.parse import urlsplit

WEEK_RE = re.compile(r"^w(0[1-9]|1[0-6])$")
SUPPLEMENT_ID_RE = re.compile(r"^w\d{2}-s\d{2}$")
BEAT_ID_RE = re.compile(r"^w\d{2}-b\d{2}$")
DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
# 题源锚点：课件页内 1-based 幻灯片序号（封面为 #1）；W07 B 段课件用 w07-venv#N
SOURCE_RE = re.compile(r"^(w\d{2}|w07-venv)#\d+$")
DECK_RE = re.compile(r"^w\d{2}(-[a-z0-9]+)?\.html$")
# 原生演示 id：与 docs/javascripts/pyquest/native.js 的 ID_RE 一致
NATIVE_ID_RE = re.compile(r"^[a-z0-9][a-z0-9-]*$")
# 原生演示 → 它在游戏内重制的那份演示原件（docs/python/demos/ 下的文件名）。
# 课件用 iframe 嵌了原件、旅程用原生演示承接时，靠这张表认定「已承接」；后续原生演示（解释器 / Base64 / 对象空间）在此追加。
NATIVE_SOURCE: dict[str, str] = {
    "rag-retrieval": "rag.html",
    "interpreter-pipeline": "interpreter.html",  # #81：W02 旅程的解释器演示节拍；#84 起 W01 的同名嵌入节拍也改为原生
    "object-space": "objects.html",  # #83：对象空间（native-objects.js）
    "base64-encoder": "base64.html",  # #82：W03 旅程的 Base64 演示节拍
}
# 标签形态：<tag ...> 或 </tag>；< 3、<class 'dict'> 之类的「<字母」后无「>」闭合不算
HTML_TAG_RE = re.compile(r"</?[a-zA-Z][^<>]*>")
# 行内代码（反引号）是允许的展示形式，其中的 < > 不算标签
INLINE_CODE_RE = re.compile(r"`[^`]*`")

MIN_QUESTIONS_PER_WEEK = 10
MIN_BEATS, MAX_BEATS = 8, 14
MIN_CHECKS, MAX_CHECKS = 1, 2
MAX_PLAYGROUNDS = 1
MAX_FIELDNOTES = 3

# 展示文本字段：必须是纯文本（允许行内反引号 `code`），不允许 HTML 标签
DISPLAY_TEXT_FIELDS = ("q", "explain", "text", "body", "title", "hint", "caption", "brief", "context")

# 节拍类型 → 必填字段（GDD §7）
BEAT_REQUIRED: dict[str, tuple[str, ...]] = {
    "narration": ("text",),
    "point": ("title", "body"),
    "code": ("title", "code", "note"),
    "demo": (),  # src / native 二选一，在 _check_demo 里判定
    "playground": ("code", "expect"),
    "check": ("q", "opts", "a", "explain"),
    "fieldnote": ("date", "text", "context"),
    "scene": ("art", "caption"),
}
BEAT_OPTIONAL: dict[str, tuple[str, ...]] = {
    "narration": ("speaker",),
    "point": ("code",),
    "demo": ("title", "hint", "src", "native"),
    "playground": ("title",),
}

# v1 可用的课堂实录日期 → 允许出现在哪些周（GDD §7 盘点结论）
FIELDNOTE_WEEKS: dict[str, tuple[str, ...]] = {
    "2026-09-16": ("w02",),
    "2026-09-23": ("w03",),
    "2026-09-30": ("w02", "w08"),  # Git/GitLab/MCP 课：W02 尾巴与 W08
}

# 站点根相对路径的拒绝前缀（GDD §15 安全）
FORBIDDEN_URL_SCHEMES = ("javascript:", "data:", "http:", "https:", "//")


class SchemaError(ValueError):
    """内容文件不符合 schema。"""


# ---------- 小工具 ----------

def _is_str(value: object) -> bool:
    return isinstance(value, str)


def _is_int(value: object) -> bool:
    return isinstance(value, int) and not isinstance(value, bool)


def _is_plain_text(value: object) -> bool:
    if not _is_str(value) or value.strip() == "":
        return False
    return not HTML_TAG_RE.search(INLINE_CODE_RE.sub("", value))


def _is_relative_path_ok(src: object) -> bool:
    if not _is_str(src) or not src or not src.startswith("/"):
        return False
    lowered = src.lower()
    return not any(lowered.startswith(scheme) for scheme in FORBIDDEN_URL_SCHEMES)


def _tag(label: str, where: str) -> str:
    return f"{label}: {where}" if label else where


def _check_display_text(node: dict, field: str, where: str, errors: list[str], label: str) -> None:
    value = node.get(field)
    if not _is_str(value):
        errors.append(_tag(label, f"{where}.{field} 必须是字符串"))
    elif not value.strip():
        errors.append(_tag(label, f"{where}.{field} 不能为空"))
    elif HTML_TAG_RE.search(INLINE_CODE_RE.sub("", value)):
        errors.append(_tag(label, f"{where}.{field} 必须是纯文本，不允许 HTML 标签"))


def _check_question(node: object, where: str, errors: list[str], label: str) -> None:
    """补充题与理解检查共用：题干/解析纯文本、恰好 4 个选项、答案下标 0–3。"""
    if not isinstance(node, dict):
        errors.append(_tag(label, f"{where} 必须是对象"))
        return
    _check_display_text(node, "q", where, errors, label)
    _check_display_text(node, "explain", where, errors, label)
    opts = node.get("opts")
    if not isinstance(opts, list) or len(opts) != 4:
        errors.append(_tag(label, f"{where}.opts 必须恰好 4 项"))
    else:
        for index, opt in enumerate(opts):
            if not _is_str(opt) or not opt.strip():
                errors.append(_tag(label, f"{where}.opts[{index}] 必须是非空字符串"))
    answer = node.get("a")
    if not _is_int(answer) or not 0 <= answer <= 3:
        errors.append(_tag(label, f"{where}.a 必须是 0–3 的整数"))


# ---------- 补充题库 ----------

def validate_supplement(data: object, *, label: str = "") -> list[str]:
    """校验一份 wXX.supplement.json；返回错误列表。"""
    errors: list[str] = []
    if not isinstance(data, dict):
        return [_tag(label, "顶层必须是对象")]
    week = data.get("week")
    if not _is_str(week) or not WEEK_RE.match(week):
        errors.append(_tag(label, "week 必须形如 w03（w01–w16）"))
        week = None
    questions = data.get("questions")
    if not isinstance(questions, list):
        return errors + [_tag(label, "questions 必须是数组")]
    if len(questions) < MIN_QUESTIONS_PER_WEEK:
        errors.append(_tag(label, f"每周至少 {MIN_QUESTIONS_PER_WEEK} 题，当前 {len(questions)}"))
    for index, question in enumerate(questions):
        where = f"questions[{index}]"
        if not isinstance(question, dict):
            errors.append(_tag(label, f"{where} 必须是对象"))
            continue
        qid = question.get("id")
        if not _is_str(qid) or not SUPPLEMENT_ID_RE.match(qid):
            errors.append(_tag(label, f"{where}.id 必须形如 w03-s01"))
        elif week and not qid.startswith(week + "-"):
            errors.append(_tag(label, f"{where}.id {qid} 与 week {week} 不一致"))
        _check_question(question, where, errors, label)
        if "source" in question:
            source = question["source"]
            if not _is_str(source) or not SOURCE_RE.match(source):
                errors.append(_tag(label, f"{where}.source 必须形如 w03#5 或 w07-venv#12"))
    _check_consecutive_numbers(questions, "-s", errors, label)
    return errors


def _check_consecutive_numbers(items: list, sep: str, errors: list[str], label: str) -> None:
    """id 尾号必须从 01 起连续递增（s01…sNN / b01…bNN）。"""
    numbers = []
    for item in items:
        if isinstance(item, dict) and _is_str(item.get("id")):
            tail = item["id"].rsplit(sep, 1)[-1]
            if tail.isdigit():
                numbers.append(int(tail))
    if numbers and numbers != list(range(1, len(numbers) + 1)):
        errors.append(_tag(label, f"id 尾号必须从 01 连续递增，当前 {numbers}"))


# ---------- 课程旅程 ----------

def validate_journey(data: object, *, docs_root: Path | str | None = None, label: str = "") -> list[str]:
    """校验一份 wXX.journey.json；给出 docs_root 时额外检查 demo/deck 文件存在。"""
    errors: list[str] = []
    if not isinstance(data, dict):
        return [_tag(label, "顶层必须是对象")]
    week = data.get("week")
    if not _is_str(week) or not WEEK_RE.match(week):
        errors.append(_tag(label, "week 必须形如 w03（w01–w16）"))
        week = None
    _check_display_text(data, "title", "", errors, label)

    decks = data.get("decks")
    tabs = data.get("deckTabs", [])
    if not isinstance(decks, list) or not decks or not all(_is_str(d) and DECK_RE.match(d) for d in decks):
        errors.append(_tag(label, "decks 必须是周课件文件名数组（如 w03.html / w07-venv.html）"))
        decks = []
    if not isinstance(tabs, list) or not all(_is_str(t) and t.strip() for t in tabs):
        errors.append(_tag(label, "deckTabs 必须是字符串数组"))
        tabs = []
    elif decks and len(tabs) not in (0, len(decks)):
        errors.append(_tag(label, f"deckTabs 长度必须为 0 或与 decks 一致（{len(decks)}）"))
    if docs_root and decks:
        for deck in decks:
            if DECK_RE.match(deck) and not (Path(docs_root) / "python" / "v2" / "slides" / deck).is_file():
                errors.append(_tag(label, f"decks 引用的周课件不存在：python/v2/slides/{deck}"))

    cross = data.get("crossRef", [])
    if not isinstance(cross, list) or not all(_is_str(c) and c.strip() for c in cross):
        errors.append(_tag(label, "crossRef 必须是字符串数组（对照章节 id）"))

    beats = data.get("beats")
    if not isinstance(beats, list):
        return errors + [_tag(label, "beats 必须是数组")]
    if not MIN_BEATS <= len(beats) <= MAX_BEATS:
        errors.append(_tag(label, f"节拍数必须在 {MIN_BEATS}–{MAX_BEATS}，当前 {len(beats)}"))

    kind_counts: dict[str, int] = {}
    seen_ids: set[str] = set()
    for index, beat in enumerate(beats):
        where = f"beats[{index}]"
        if not isinstance(beat, dict):
            errors.append(_tag(label, f"{where} 必须是对象"))
            continue
        bid = beat.get("id")
        if not _is_str(bid) or not BEAT_ID_RE.match(bid):
            errors.append(_tag(label, f"{where}.id 必须形如 w03-b01"))
        else:
            if week and not bid.startswith(week + "-"):
                errors.append(_tag(label, f"{where}.id {bid} 与 week {week} 不一致"))
            if bid in seen_ids:
                errors.append(_tag(label, f"{where}.id 重复：{bid}"))
            seen_ids.add(bid)
        kind = beat.get("kind")
        if not _is_str(kind) or kind not in BEAT_REQUIRED:
            errors.append(_tag(label, f"{where}.kind 未知：{kind!r}"))
            continue
        kind_counts[kind] = kind_counts.get(kind, 0) + 1
        allowed = set(BEAT_REQUIRED[kind]) | set(BEAT_OPTIONAL.get(kind, ())) | {"id", "kind"}
        for key in beat:
            if key not in allowed:
                errors.append(_tag(label, f"{where} 含未知字段 {key!r}（kind={kind}）"))
        for field in BEAT_REQUIRED[kind]:
            if field not in beat:
                errors.append(_tag(label, f"{where}.{field} 必填（kind={kind}）"))
        for field in BEAT_REQUIRED[kind] + BEAT_OPTIONAL.get(kind, ()):
            if field in beat and field in DISPLAY_TEXT_FIELDS:
                _check_display_text(beat, field, where, errors, label)
        if kind == "check":
            _check_question(beat, where, errors, label)
        if kind == "fieldnote":
            _check_fieldnote(beat, where, week, errors, label)
        if kind == "demo":
            _check_demo(beat, where, docs_root, errors, label)
        if kind in ("code", "playground"):
            for field in ("code", "expect", "note"):
                if field in beat and not _is_str(beat[field]):
                    errors.append(_tag(label, f"{where}.{field} 必须是字符串"))
        if kind == "scene" and "art" in beat and not _is_str(beat["art"]):
            errors.append(_tag(label, f"{where}.art 必须是字符串"))
    _check_consecutive_numbers(beats, "-b", errors, label)
    if docs_root:
        errors.extend(_check_deck_demos(decks, beats, docs_root, label))

    checks = kind_counts.get("check", 0)
    if not MIN_CHECKS <= checks <= MAX_CHECKS:
        errors.append(_tag(label, f"理解检查（check）必须 {MIN_CHECKS}–{MAX_CHECKS} 个，当前 {checks}"))
    if kind_counts.get("playground", 0) > MAX_PLAYGROUNDS:
        errors.append(_tag(label, f"运行场（playground）每周至多 {MAX_PLAYGROUNDS} 个，当前 {kind_counts['playground']}"))
    if kind_counts.get("fieldnote", 0) > MAX_FIELDNOTES:
        errors.append(_tag(label, f"课堂实录（fieldnote）每周至多 {MAX_FIELDNOTES} 条，当前 {kind_counts['fieldnote']}"))
    return errors


def _check_fieldnote(beat: dict, where: str, week: str | None, errors: list[str], label: str) -> None:
    value = beat.get("date")
    if not _is_str(value) or not DATE_RE.match(value):
        errors.append(_tag(label, f"{where}.date 必须形如 YYYY-MM-DD"))
        return
    try:
        date.fromisoformat(value)
    except ValueError:
        errors.append(_tag(label, f"{where}.date 不是有效日期：{value}"))
        return
    allowed_weeks = FIELDNOTE_WEEKS.get(value)
    if allowed_weeks is None:
        errors.append(_tag(label, f"{where}.date {value} 不在 v1 可用转写日期内（{'/'.join(FIELDNOTE_WEEKS)}）"))
    elif week and week not in allowed_weeks:
        errors.append(_tag(label, f"{where}.date {value} 的转写不属于 {week}"))


def _check_demo(beat: dict, where: str, docs_root: Path | str | None, errors: list[str], label: str) -> None:
    """嵌入演示（src）与原生演示（native，#71）二选一。"""
    has_src, native = "src" in beat, beat.get("native")
    if not has_src and native is None:
        errors.append(_tag(label, f"{where} 的 demo 节拍需要 src（站点根相对路径）或 native（原生演示 id）之一"))
        return
    if has_src and native is not None:
        errors.append(_tag(label, f"{where} 的 demo 节拍 src 与 native 只能二选一"))
        return
    if native is not None:
        if not _is_str(native) or not NATIVE_ID_RE.match(native):
            errors.append(_tag(label, f"{where}.native 必须是原生演示 id（小写字母、数字、连字符，如 native-example）"))
        return
    src = beat.get("src")
    if not _is_relative_path_ok(src):
        errors.append(_tag(label, f"{where}.src 必须是站点根相对路径（如 /python/demos/objects.html）"))
        return
    if docs_root:
        path = urlsplit(src).path.lstrip("/")
        if not (Path(docs_root) / path).is_file():
            errors.append(_tag(label, f"{where}.src 引用的演示页不存在：{path}"))


# 周课件里嵌入的演示：<iframe src="../../demos/X.html?mode=…">（相对 slides/ 目录）；只有 <a href> 链接不算嵌入
IFRAME_SRC_RE = re.compile(r"<iframe\b[^>]*\bsrc=[\"']([^\"']+)[\"']", re.I)
SLIDES_URL_DIR = "python/v2/slides"  # docs/python/v2/slides/ 在站点里的位置（相对站点根）


def deck_demo_paths(deck_html: str) -> list[str]:
    """课件 HTML 里 iframe 嵌入的演示页，归一为站点根相对路径（/python/demos/X.html，去掉查询串）。"""
    out: list[str] = []
    for raw in IFRAME_SRC_RE.findall(deck_html):
        path = posixpath.normpath(posixpath.join(SLIDES_URL_DIR, urlsplit(raw).path))
        if posixpath.dirname(path) == "python/demos" and path not in out:
            out.append("/" + path)
    return out


def demo_source_path(beat: object) -> str | None:
    """demo 节拍承接的演示页（站点根相对路径，去掉查询串）：嵌入演示取 src，原生演示取 NATIVE_SOURCE 映射；都没有则 None。"""
    if not isinstance(beat, dict) or beat.get("kind") != "demo":
        return None
    if _is_str(beat.get("src")):
        return urlsplit(beat["src"]).path
    native = beat.get("native")
    source = NATIVE_SOURCE.get(native) if _is_str(native) else None
    return "/python/demos/" + source if source else None


def _check_deck_demos(decks: list, beats: list, docs_root: Path | str, label: str) -> list[str]:
    """课程旅程必须用 demo 节拍承接课件的每个嵌入演示（按路径比较，忽略 ?mode= 查询串）。

    承接方式二选一：嵌入演示（src 指向该页）或原生演示（native 在 NATIVE_SOURCE 里映射到该页，#74）。"""
    embedded: list[str] = []
    for deck in decks:
        deck_path = Path(docs_root) / SLIDES_URL_DIR / deck
        if DECK_RE.match(deck) and deck_path.is_file():
            for path in deck_demo_paths(deck_path.read_text(encoding="utf-8", errors="replace")):
                if path not in embedded:
                    embedded.append(path)
    if not embedded:
        return []
    offered = {path for path in map(demo_source_path, beats) if path}
    return [
        _tag(label, f"课件用 iframe 嵌入了演示 {path}，但课程旅程没有指向它的 demo 节拍（src={path} 或 native 映射到它）")
        for path in embedded
        if path not in offered
    ]


# ---------- 文件级 / 目录级 ----------

def _load(path: Path) -> tuple[object, str | None]:
    try:
        return json.loads(path.read_text(encoding="utf-8")), None
    except (OSError, ValueError) as error:
        return None, f"无法解析 JSON：{error}"


def validate_supplement_file(path: Path | str) -> list[str]:
    path = Path(path)
    data, load_error = _load(path)
    if load_error:
        return [f"{path.name}: {load_error}"]
    errors = validate_supplement(data, label=path.name)
    if isinstance(data, dict) and not path.name.startswith(f"{data.get('week')}."):
        errors.append(f"{path.name}: 文件名与 week {data.get('week')} 不一致")
    return errors


def validate_journey_file(path: Path | str, *, docs_root: Path | str | None = None) -> list[str]:
    path = Path(path)
    data, load_error = _load(path)
    if load_error:
        return [f"{path.name}: {load_error}"]
    errors = validate_journey(data, docs_root=docs_root, label=path.name)
    if isinstance(data, dict) and not path.name.startswith(f"{data.get('week')}."):
        errors.append(f"{path.name}: 文件名与 week {data.get('week')} 不一致")
    return errors


def check_supplements(game_dir: Path | str) -> list[str]:
    """校验目录内全部 wXX.supplement.json；额外检查 id 跨周全局唯一。"""
    errors: list[str] = []
    owners: dict[str, str] = {}
    for path in sorted(Path(game_dir).glob("*.supplement.json")):
        errors.extend(validate_supplement_file(path))
        data, _ = _load(path)
        if isinstance(data, dict):
            for question in data.get("questions", []):
                if isinstance(question, dict) and isinstance(question.get("id"), str):
                    qid = question["id"]
                    if qid in owners:
                        errors.append(f"{path.name}: 题 id 重复（已出现在 {owners[qid]}）：{qid}")
                    owners[qid] = path.name
    return errors


def check_journeys(game_dir: Path | str, *, docs_root: Path | str | None = None) -> list[str]:
    """校验目录内全部 wXX.journey.json；额外检查节拍 id 跨周全局唯一。"""
    errors: list[str] = []
    owners: dict[str, str] = {}
    for path in sorted(Path(game_dir).glob("*.journey.json")):
        errors.extend(validate_journey_file(path, docs_root=docs_root))
        data, _ = _load(path)
        if isinstance(data, dict):
            for beat in data.get("beats", []):
                if isinstance(beat, dict) and isinstance(beat.get("id"), str):
                    bid = beat["id"]
                    if bid in owners:
                        errors.append(f"{path.name}: 节拍 id 重复（已出现在 {owners[bid]}）：{bid}")
                    owners[bid] = path.name
    return errors


def check_game_dir(game_dir: Path | str, *, docs_root: Path | str | None = None) -> list[str]:
    """目录不存在或为空时通过；否则返回全部错误。"""
    game_dir = Path(game_dir)
    if not game_dir.is_dir():
        return []
    return check_supplements(game_dir) + check_journeys(game_dir, docs_root=docs_root)
