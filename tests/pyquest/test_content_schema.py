"""《蟒蛇远征》内容 JSON schema 校验（接缝 2：纯数据）。

两道闸门：
  1. 对仓库内真实的 docs/pyquest/game/*.json 全量校验（目录缺失或为空时通过）；
  2. 用合成样本钉死每条规则（GDD §16 / §7），确保后续内容工单在浏览器接缝之前就被拦下。
"""

from __future__ import annotations

import copy
import json
from pathlib import Path

import pytest

from schema import (  # type: ignore[import-not-found]  # tests/pyquest 是 conftest 所在目录
    MAX_BEATS,
    MIN_BEATS,
    check_game_dir,
    check_journeys,
    check_supplements,
    validate_journey,
    validate_supplement,
)


pytestmark = pytest.mark.pyquest

REPO = Path(__file__).resolve().parents[2]
GAME_DIR = REPO / "docs" / "pyquest" / "game"
DOCS = REPO / "docs"


# ---------- 合成样本 ----------

def supplement(week: str = "w03", count: int = 10) -> dict:
    return {
        "week": week,
        "questions": [
            {
                "id": f"{week}-s{index:02d}",
                "q": f"第 {index} 题：`len()` 的作用是什么？",
                "opts": ["返回长度", "返回类型", "返回索引", "返回哈希"],
                "a": 0,
                "explain": "len 返回序列长度，因为它是内置函数。",
                "source": f"{week}#{index + 1}",
            }
            for index in range(1, count + 1)
        ],
    }


def journey(week: str = "w03", checks: int = 2, playgrounds: int = 1) -> dict:
    beats: list[dict] = [
        {"id": f"{week}-b01", "kind": "narration", "speaker": "小蟒", "text": "欢迎来到王城核心。"},
        {"id": f"{week}-b02", "kind": "point", "title": "五种核心类型", "body": "数字、字符串、列表、元组、字典。", "code": "x = [1, 2]"},
        {"id": f"{week}-b03", "kind": "code", "title": "索引", "code": "print(type(x) < class 'dict' >)", "note": "注意 dir() 的输出。"},
        {"id": f"{week}-b04", "kind": "demo", "title": "一切皆对象", "src": "/python/demos/objects.html", "hint": "试着改一改。"},
        {"id": f"{week}-b05", "kind": "scene", "art": "w03-castle", "caption": "王城广场"},
        {"id": f"{week}-b06", "kind": "fieldnote", "date": "2026-09-23", "text": "老师原话……", "context": "讲 dict 时"},
    ]
    for index in range(checks):
        beats.append({
            "id": f"{week}-b{7 + index:02d}", "kind": "check",
            "q": "`d['k']` 与 `d.get('k')` 的区别？", "opts": ["没有区别", "后者可给默认值", "前者更快", "后者会报错"],
            "a": 1, "explain": "get 在键缺失时返回默认值。",
        })
    for index in range(playgrounds):
        beats.append({"id": f"{week}-b{7 + checks + index:02d}", "kind": "playground", "title": "试一试",
                      "code": "print(type({}) < class 'dict' >)", "expect": "<class 'dict'>"})
    return {"week": week, "title": "类型与数据结构", "decks": [f"{week}.html"], "deckTabs": [], "beats": beats, "crossRef": ["data-types-basic"]}


@pytest.fixture
def docs_root(tmp_path: Path) -> Path:
    """只造出被 demo/deck 引用到的文件。"""
    (tmp_path / "python" / "demos").mkdir(parents=True)
    (tmp_path / "python" / "demos" / "objects.html").write_text("<html></html>", encoding="utf-8")
    (tmp_path / "python" / "demos" / "lab.html").write_text("<html></html>", encoding="utf-8")
    (tmp_path / "python" / "v2" / "slides").mkdir(parents=True)
    for name in ("w03.html", "w07.html", "w07-venv.html"):
        (tmp_path / "python" / "v2" / "slides" / name).write_text("<html></html>", encoding="utf-8")
    return tmp_path


# ---------- 真实内容 ----------

def test_game_dir_passes_when_absent_or_empty(tmp_path: Path) -> None:
    assert check_game_dir(tmp_path / "nope", docs_root=DOCS) == []
    (tmp_path / "game").mkdir()
    assert check_game_dir(tmp_path / "game", docs_root=DOCS) == []


def test_real_content_files_validate() -> None:
    """对集成分支上的全部补充题库与课程旅程校验：零错误（没有文件时也通过）。"""
    errors = check_game_dir(GAME_DIR, docs_root=DOCS)
    assert errors == [], "\n".join(errors)


def test_real_file_names_match_their_week() -> None:
    for path in sorted(GAME_DIR.glob("*.json")) if GAME_DIR.is_dir() else []:
        data = json.loads(path.read_text(encoding="utf-8"))
        assert path.name.startswith(f"{data['week']}."), path.name


# ---------- 补充题库规则 ----------

def test_valid_supplement_passes() -> None:
    assert validate_supplement(supplement()) == []


@pytest.mark.parametrize(("mutate", "fragment"), [
    (lambda d: d["questions"].pop(), "至少 10 题"),
    (lambda d: d["questions"][0].__setitem__("id", "w03-x01"), "id 必须形如"),
    (lambda d: d["questions"][0].__setitem__("id", "w04-s01"), "与 week w03 不一致"),
    (lambda d: d["questions"].insert(1, {**d["questions"][0], "id": "w03-s03"}), "连续递增"),
    (lambda d: d["questions"][0].__setitem__("opts", d["questions"][0]["opts"][:3]), "恰好 4 项"),
    (lambda d: d["questions"][0].__setitem__("a", 4), "0–3 的整数"),
    (lambda d: d["questions"][0].__setitem__("a", True), "0–3 的整数"),
    (lambda d: d["questions"][0].__setitem__("a", "1"), "0–3 的整数"),
    (lambda d: d["questions"][0].__setitem__("q", "下列哪个是 <b>列表</b>？"), "不允许 HTML 标签"),
    (lambda d: d["questions"][0].__setitem__("explain", "   "), "不能为空"),
    (lambda d: d["questions"][0].__setitem__("source", "w03#"), "source 必须形如"),
    (lambda d: d["questions"][0].__setitem__("source", "https://x"), "source 必须形如"),
    (lambda d: d.__setitem__("week", "3"), "week 必须形如"),
])
def test_supplement_rule_violations(mutate, fragment: str) -> None:
    data = supplement()
    mutate(data)
    errors = validate_supplement(data)
    assert errors and any(fragment in e for e in errors), errors


def test_supplement_allows_inline_code_and_w07_venv_anchor() -> None:
    data = supplement(week="w07")
    data["questions"][0]["q"] = "执行 `print(type({}))` 会输出 `<class 'dict'>` 吗？"
    data["questions"][0]["explain"] = "会；type 返回类型对象，若 x < 3 则为真。"
    data["questions"][0]["source"] = "w07-venv#12"
    assert validate_supplement(data) == []


def test_supplement_ids_are_globally_unique_across_weeks(tmp_path: Path) -> None:
    (tmp_path / "w03.supplement.json").write_text(json.dumps(supplement("w03")), encoding="utf-8")
    clash = supplement("w04")
    clash["questions"][0]["id"] = "w03-s01"  # 与 w03 撞 id（仍符合 wNN-sNN 形状）
    (tmp_path / "w04.supplement.json").write_text(json.dumps(clash), encoding="utf-8")
    errors = check_supplements(tmp_path)
    assert any("题 id 重复" in e for e in errors), errors


# ---------- 课程旅程规则 ----------

def test_valid_journey_passes_with_resolved_assets(docs_root: Path) -> None:
    assert validate_journey(journey(), docs_root=docs_root) == []


def test_journey_demo_src_may_carry_query_string(docs_root: Path) -> None:
    data = journey()
    data["beats"][3]["src"] = "/python/demos/lab.html?mode=pipeline&seed=1"
    assert validate_journey(data, docs_root=docs_root) == []


def test_w07_dual_decks_need_matching_deck_tabs(docs_root: Path) -> None:
    data = journey(week="w07")
    data["beats"][5] = {"id": "w07-b06", "kind": "scene", "art": "w07-harbor", "caption": "港口渔村"}  # 2026-09-23 的转写不属于 W07
    data["decks"] = ["w07.html", "w07-venv.html"]
    data["deckTabs"] = ["A 段 · 数据可视化", "B 段 · 虚拟环境与依赖管理"]
    assert validate_journey(data, docs_root=docs_root) == []
    data["deckTabs"] = ["A 段 · 数据可视化"]
    assert any("deckTabs 长度" in e for e in validate_journey(data, docs_root=docs_root))


def test_journey_playground_may_carry_optional_title(docs_root: Path) -> None:
    assert validate_journey(journey(playgrounds=1), docs_root=docs_root) == []  # 样本已含 title


def test_program_text_fields_may_contain_angle_brackets(docs_root: Path) -> None:
    """code/expect/note 是程序文本：<class 'dict'>、if x < 3 合法；展示文本里的 HTML 仍被拒。"""
    data = journey()
    data["beats"][2]["code"] = "print([i for i in range(5) if i < 3])  # <class 'list'>"
    assert validate_journey(data, docs_root=docs_root) == []
    data["beats"][1]["body"] = "请看 <script>alert(1)</script>"
    assert any("不允许 HTML 标签" in e for e in validate_journey(data, docs_root=docs_root))


@pytest.mark.parametrize(("mutate", "fragment"), [
    (lambda d: d.__setitem__("beats", d["beats"][: MIN_BEATS - 1]), f"节拍数必须在 {MIN_BEATS}"),
    (lambda d: d["beats"].extend(dict(d["beats"][-1], id=f"w03-b{n:02d}") for n in range(10, MAX_BEATS + 2)), f"节拍数必须在 {MIN_BEATS}"),
    (lambda d: d["beats"].append({**d["beats"][6], "id": "w03-b10"}), "check）必须 1–2"),
    (lambda d: d.__setitem__("beats", [b for b in d["beats"] if b["kind"] != "check"]), "check）必须 1–2"),
    (lambda d: d["beats"].append({**d["beats"][8], "id": "w03-b10"}), "playground）每周至多 1"),
    (lambda d: d["beats"].extend({**d["beats"][5], "id": f"w03-b{n:02d}"} for n in range(10, 13)), "fieldnote）每周至多 3"),
    (lambda d: d["beats"][5].__setitem__("date", "2026/09/23"), "YYYY-MM-DD"),
    (lambda d: d["beats"][5].__setitem__("date", "2026-02-30"), "不是有效日期"),
    (lambda d: d["beats"][5].__setitem__("date", "2026-10-14"), "不在 v1 可用转写日期"),
    (lambda d: d["beats"][5].__setitem__("date", "2026-09-16"), "不属于 w03"),
    (lambda d: d["beats"][3].__setitem__("src", "python/demos/objects.html"), "站点根相对路径"),
    (lambda d: d["beats"][3].__setitem__("src", "javascript:alert(1)"), "站点根相对路径"),
    (lambda d: d["beats"][3].__setitem__("src", "/python/demos/missing.html"), "演示页不存在"),
    (lambda d: d["beats"][3].__setitem__("src", "/python/demos/missing.html?mode=x"), "演示页不存在"),
    (lambda d: d["beats"][2].__setitem__("kind", "video"), "kind 未知"),
    (lambda d: d["beats"][1].__setitem__("extra", 1), "未知字段"),
    (lambda d: d["beats"][1].pop("title"), "title 必填"),
    (lambda d: d["beats"][2].__setitem__("id", "w03-b09"), "id 尾号"),
    (lambda d: d["beats"][2].__setitem__("id", "w04-b03"), "与 week w03 不一致"),
    (lambda d: d["beats"][2].__setitem__("id", "w03-b02"), "重复"),
    (lambda d: d["beats"][6].__setitem__("opts", ["a", "b", "c"]), "恰好 4 项"),
    (lambda d: d["beats"][6].__setitem__("a", 2.0), "0–3 的整数"),
    (lambda d: d.__setitem__("decks", ["w03.htm"]), "decks 必须"),
    (lambda d: d.__setitem__("decks", ["w04.html"]), "周课件不存在"),
    (lambda d: d.__setitem__("title", "<h1>标题</h1>"), "不允许 HTML 标签"),
])
def test_journey_rule_violations(mutate, fragment: str, docs_root: Path) -> None:
    data = journey()
    mutate(data)
    errors = validate_journey(data, docs_root=docs_root)
    assert errors and any(fragment in e for e in errors), errors


def test_journey_without_docs_root_skips_file_existence() -> None:
    data = journey()
    data["beats"][3]["src"] = "/python/demos/missing.html"
    assert validate_journey(data) == []


def test_journey_beat_ids_are_globally_unique_across_weeks(tmp_path: Path, docs_root: Path) -> None:
    (tmp_path / "w03.journey.json").write_text(json.dumps(journey("w03")), encoding="utf-8")
    clash = journey("w04")
    clash["beats"][0]["id"] = "w03-b01"
    (tmp_path / "w04.journey.json").write_text(json.dumps(clash), encoding="utf-8")
    errors = check_journeys(tmp_path, docs_root=docs_root)
    assert any("节拍 id 重复" in e for e in errors), errors


def test_file_name_must_match_week(tmp_path: Path, docs_root: Path) -> None:
    (tmp_path / "w04.supplement.json").write_text(json.dumps(supplement("w03")), encoding="utf-8")
    (tmp_path / "w04.journey.json").write_text(json.dumps(journey("w03")), encoding="utf-8")
    errors = check_game_dir(tmp_path, docs_root=docs_root)
    assert sum("文件名与 week w03 不一致" in e for e in errors) == 2, errors


def test_unparsable_file_is_reported_not_crash(tmp_path: Path) -> None:
    (tmp_path / "w03.supplement.json").write_text("{broken", encoding="utf-8")
    errors = check_supplements(tmp_path)
    assert errors and "无法解析 JSON" in errors[0]


def test_valid_journey_survives_deep_copy_roundtrip(docs_root: Path) -> None:
    data = copy.deepcopy(journey())
    assert validate_journey(json.loads(json.dumps(data)), docs_root=docs_root) == []


# ---------- 课堂实录：2026-09-30（Git / GitLab / MCP 课）的引述落到 W02 / W08 ----------

# (周, 引述里必须出现的片段, 场景注脚里必须出现的片段) —— 出处见 D:\workspace\python-course\2026-09-30-episodes\E21\E21.srt、
# E22\E22.srt、E23\E23.srt（润色分集字幕）；只裁剪加标点，不改写
SEPT_30_QUOTES = {
    "w02": [("直接贴密钥", "留好占位符", "MCP")],
    "w08": [("human-in-the-loop", "介入其中", "作业"), ("写得非常的规整", "测试用例", "Base64")],
}


def test_sept_30_transcript_quotes_land_in_w02_and_w08() -> None:
    """E21（Access Token 该填在哪）→ W02 一条；E22（human-in-the-loop）与 E23（AI 写的测试用例）→ W08 各一条：
    date = 2026-09-30，引述与场景注脚带可核对的原话片段；替换 / 新增后每周节拍仍 8–14 个、理解检查 1–2 道、实录 ≤3 条。"""
    for week, expected in SEPT_30_QUOTES.items():
        data = json.loads((GAME_DIR / f"{week}.journey.json").read_text(encoding="utf-8"))
        notes = [beat for beat in data["beats"] if beat["kind"] == "fieldnote" and beat["date"] == "2026-09-30"]
        assert len(notes) == len(expected), (week, [beat["id"] for beat in notes])
        for beat, (text_fragment, text_fragment_2, context_fragment) in zip(notes, expected):
            assert text_fragment in beat["text"] and text_fragment_2 in beat["text"], (week, beat["id"], beat["text"])
            assert context_fragment in beat["context"], (week, beat["id"], beat["context"])
        beats = data["beats"]
        kinds = [beat["kind"] for beat in beats]
        assert MIN_BEATS <= len(beats) <= MAX_BEATS, (week, len(beats))
        assert 1 <= kinds.count("check") <= 2 and kinds.count("fieldnote") <= 3, (week, kinds)


# ---------- 课件里嵌入的演示，课程旅程必须有对应的 demo 节拍 ----------


def deck_with_iframes(docs_root: Path, deck: str, sources: list[str], extra: str = "") -> None:
    frames = "".join(f'<div class="demo-frame"><iframe src="{src}" loading="lazy"></iframe></div>' for src in sources)
    (docs_root / "python" / "v2" / "slides" / deck).write_text(f"<html><body>{frames}{extra}</body></html>", encoding="utf-8")


def test_deck_iframe_demos_require_a_matching_demo_beat(docs_root: Path) -> None:
    """周课件用 demo-frame / iframe 嵌入的每个演示页，课程旅程至少要有一个 demo 节拍指向它（按路径比较，忽略 ?mode= 查询串）；
    只有 <a href> 链接、没有 iframe 的演示不触发。"""
    (docs_root / "python" / "demos" / "lab.html").write_text("<html></html>", encoding="utf-8")
    deck_with_iframes(docs_root, "w03.html", ["../../demos/objects.html", "../../demos/lab.html?mode=a"])
    data = journey()  # 样本只有 objects.html 一个 demo 节拍
    assert any("python/demos/lab.html" in e and "demo 节拍" in e for e in validate_journey(data, docs_root=docs_root)), "课件嵌入的演示缺对应 demo 节拍"
    data["beats"].append({"id": "w03-b10", "kind": "demo", "title": "实验室", "src": "/python/demos/lab.html?mode=b"})
    assert validate_journey(data, docs_root=docs_root) == [], "路径相同即算对应，mode 查询串可以不同"

    deck_with_iframes(docs_root, "w03.html", ["../../demos/objects.html"], extra='<a href="../../demos/lab.html">新窗口打开</a>')
    data["beats"].pop()  # 去掉 lab 的 demo：课件里 lab 只剩链接、没有 iframe，不再要求
    assert validate_journey(data, docs_root=docs_root) == []

    # 没有 docs_root（纯数据校验）时不读课件：与「文件存在性」同类，交给目录级校验
    deck_with_iframes(docs_root, "w03.html", ["../../demos/lab.html"])
    assert any("python/demos/lab.html" in e for e in validate_journey(data, docs_root=docs_root)), "错误信息点名演示页"
    assert validate_journey(data) == []


def test_real_decks_embedded_demos_all_have_demo_beats() -> None:
    """仓库内真实内容：每份周课件 iframe 嵌入的演示，当周课程旅程都有 demo 节拍（test_real_content_files_validate 的专项说明）。"""
    errors = check_journeys(GAME_DIR, docs_root=DOCS)
    assert not [e for e in errors if "demo 节拍" in e], errors
