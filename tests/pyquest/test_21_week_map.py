"""T21 · week-map 第五个消费点：《蟒蛇远征》关卡表的元数据区（campaign.js 的 WEEKMAP 标记区）。

背景：campaign.js 曾手抄 week-map.json 的 chapters 与每周 title / summary / primary / secondary，
改映射就会漂移。现在 sync-week-map.py 渲染 marker 区（CHAPTERS + 每周元数据），游戏专属数据
（坐标 / 地区 / 课件）留在 marker 之外；--check 对它同样校验漂移。

接缝：① sync-week-map.py 的生成函数与 --check 子进程；② 构建产物里的 PyQuestCampaign（真实浏览器）。
期望值来自 week-map.json（单一事实源），不靠被测代码算。
"""

from __future__ import annotations

import importlib.util
import json
import re
import subprocess
import sys
from pathlib import Path

import pytest
from playwright.sync_api import Page


pytestmark = pytest.mark.pyquest

ROOT = Path(__file__).resolve().parents[2]
SCRIPT = ROOT / "sync-week-map.py"
WEEK_MAP = ROOT / "week-map.json"
CAMPAIGN = ROOT / "docs" / "javascripts" / "pyquest" / "campaign.js"
BEGIN, END = "/* WEEKMAP:BEGIN pyquest */", "/* WEEKMAP:END pyquest */"
REGION_RE = re.compile(re.escape(BEGIN) + r"\n(.*?)\n" + re.escape(END), re.S)
WEEK_KEYS = {"id", "week", "title", "summary", "primaryCrossRef", "secondaryCrossRef"}

GAME = "[data-pyquest-game]"


@pytest.fixture(scope="module")
def sync():
    """把 sync-week-map.py 当模块导入（main() 只在 __main__ 下运行，导入无副作用）。"""
    spec = importlib.util.spec_from_file_location("sync_week_map", SCRIPT)
    assert spec and spec.loader
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def expected_payload() -> dict:
    """从 week-map.json 独立推出 marker 区应承载的内容。"""
    data = json.loads(WEEK_MAP.read_text(encoding="utf-8"))
    weeks = [
        {
            "id": w["week"], "week": int(w["week"][1:]), "title": w["title"], "summary": w["summary"],
            "primaryCrossRef": w["primary"], "secondaryCrossRef": list(w["secondary"]),
        }
        for w in data["weeks"]
    ]
    return {"chapters": data["chapters"], "weeks": weeks}


def payload_of(block: str) -> dict:
    match = REGION_RE.search(block)
    assert match, "marker 区缺失"
    body = match.group(1)
    # JSON 字面量：去掉 `var WEEKMAP = ` 前缀与结尾分号后必须是合法 JSON（也是合法 JS）
    assert body.startswith("  var WEEKMAP = {") and body.rstrip().endswith("};"), body[:40]
    return json.loads(body[len("  var WEEKMAP = "):].rstrip().rstrip(";"))


def test_generated_block_is_json_matching_week_map_json(sync) -> None:
    """生成块 = BEGIN/END marker + 一个 JSON 字面量：chapters 与 16 周的 title / summary / 对照章节逐字等于 week-map.json；
    只承载映射元数据，不含坐标 / 地区 / 课件等游戏专属字段。"""
    block = sync.gen_campaign_block()
    assert block.startswith(BEGIN + "\n") and block.endswith(END)
    payload = payload_of(block)
    assert payload == expected_payload()
    assert all(set(week) == WEEK_KEYS for week in payload["weeks"]), "marker 区只放映射元数据"


def test_campaign_source_marker_region_is_generated_not_hand_edited(sync) -> None:
    """campaign.js 源文件里 marker 之间的内容与生成器输出逐字一致（手改即漂移）。"""
    text = CAMPAIGN.read_text(encoding="utf-8")
    assert text.count(BEGIN) == 1 and text.count(END) == 1, "恰好一对 marker"
    match = REGION_RE.search(text)
    assert match, "campaign.js 缺少 WEEKMAP 标记区"
    assert BEGIN + "\n" + match.group(1) + "\n" + END == sync.gen_campaign_block()


def test_game_specific_data_stays_outside_the_marker() -> None:
    """坐标 / 地区 / 课件是游戏专属数据：在 marker 之外，且每周关卡记录仍然齐全。"""
    text = CAMPAIGN.read_text(encoding="utf-8")
    region = REGION_RE.search(text).group(1)
    assert "coordinate" not in region and "decks" not in region and "REGIONS" not in region
    outside = REGION_RE.sub("", text)
    for needle in ("var REGIONS =", "var REGION_ORDER", 'decks: ["w07.html", "w07-venv.html"]', "coordinate: [420, 3960]"):
        assert needle in outside, needle


def test_sync_week_map_check_exits_zero() -> None:
    """--check 把第五个消费点一并校验：与 week-map.json 一致时退出码 0。"""
    proc = subprocess.run([sys.executable, str(SCRIPT), "--check"], cwd=ROOT, capture_output=True, text=True, encoding="utf-8")
    assert proc.returncode == 0, proc.stdout + proc.stderr
    assert "5 类消费点" in proc.stdout, proc.stdout


def test_generator_rewrites_a_hand_edited_marker_region(sync) -> None:
    """marker 区被手改 → 文本与生成器输出不再一致（--check 据此报漂移）；重跑 sync_campaign 即复原。"""
    text = CAMPAIGN.read_text(encoding="utf-8")
    drifted = text.replace('"环境与工具链"', '"环境与工具链（手改）"', 1)
    assert drifted != text, "夹具准备：替换命中了 marker 区里的 W02 标题"
    assert REGION_RE.search(drifted).group(1) != REGION_RE.search(text).group(1), "手改即漂移"
    assert sync.sync_campaign(drifted) == text, "重跑生成器逐字复原，marker 之外的内容原样保留"


def test_built_campaign_matches_week_map_json_in_the_browser(pyquest_page: Page, pyquest_url: str) -> None:
    """构建产物里的 PyQuestCampaign：CHAPTERS 与每关的 week / title / summary / primaryCrossRef / secondaryCrossRef
    等于 week-map.json（关卡表真的消费了 marker 区，而不是另有一份手抄副本）。"""
    pyquest_page.goto(pyquest_url)
    pyquest_page.wait_for_selector(f"{GAME} .pq-titlebar", state="visible", timeout=30_000)
    out = pyquest_page.evaluate(
        """() => ({
            chapters: PyQuestCampaign.CHAPTERS,
            levels: PyQuestCampaign.LEVELS.map(l => ({ id: l.id, week: l.week, title: l.title, summary: l.summary,
                                                       primaryCrossRef: l.primaryCrossRef, secondaryCrossRef: l.secondaryCrossRef })),
            labels: [PyQuestCampaign.chapterLabel('data-types-basic'), PyQuestCampaign.weekLabel(PyQuestCampaign.LEVELS[6])],
        })"""
    )
    expected = expected_payload()
    assert out["chapters"] == expected["chapters"]
    assert out["levels"] == expected["weeks"], "16 关按主线顺序，元数据逐字等于 week-map.json"
    assert out["labels"] == ["第02章 数据类型基础", "W07"], "显示名仍由 CHAPTERS / week 派生"
