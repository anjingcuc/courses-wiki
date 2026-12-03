"""T28 · 道具与材质（v2 工单 02 · P1，GDD §6 / §14，ADR-0004）：3D 大陆穿上有体积的低多边形道具与
手绘材质——共享树石（圆冠树 / 三层松 / 雪松 / 枯树）、8 座地区地标各有动画、每地区 3–6 件专属小道具、
16 个节点脚下的立体底垫；地形材质在地形首帧之后才异步加载，缺失时静默落回程序化顶点色。

接缝（工单已约定）：只通过构建后的 site/ 在真实浏览器里驱动，并以公开的 window.PyQuestMap3D.state()
（props 摘要 / textures / time / drawCalls）与磁盘上的资产目录做断言；不碰模块内部。
"""

from __future__ import annotations

import json
import re
import shutil
from pathlib import Path

import pytest
from playwright.sync_api import Page

from test_08_map import GAME, read_view
from test_11_map3d import enter_map_webgl, map3d, wait_camera_settled


pytestmark = pytest.mark.pyquest

ROOT = Path(__file__).resolve().parents[2]
TERRAIN_ASSETS = ROOT / "docs" / "pyquest" / "assets" / "terrain"
SITE_ASSETS = ROOT / "site" / "pyquest" / "assets" / "terrain"
SCREENSHOTS = ROOT / "test-results" / "screenshots" / "props"
CHECKPOINT = Path(r"D:\workspace\pyquest-notes\checkpoints\P1-props")  # P1 检查点（仓库外；不存在则跳过复制）
MB = 1024 * 1024
TEXTURE_NAMES = ("grass", "rock", "sand", "snow", "wood", "stone", "water")


def webp_size(data: bytes) -> tuple[int, int]:
    """从 WebP 容器头读画布尺寸（RIFF/WEBP → VP8X 扩展 / VP8 有损关键帧 / VP8L 无损），测试环境不依赖 Pillow。"""
    assert data[:4] == b"RIFF" and data[8:12] == b"WEBP", "不是 WebP 文件"
    chunk = data[12:16]
    if chunk == b"VP8X":  # 画布宽 −1 / 高 −1（24 位小端）
        return int.from_bytes(data[24:27], "little") + 1, int.from_bytes(data[27:30], "little") + 1
    if chunk == b"VP8 ":  # 关键帧：3 字节帧标签 + 9d 01 2a 起始码 + 宽（14 位）+ 高（14 位）
        assert data[23:26] == b"\x9d\x01\x2a"
        return int.from_bytes(data[26:28], "little") & 0x3FFF, int.from_bytes(data[28:30], "little") & 0x3FFF
    if chunk == b"VP8L":  # 签名 0x2f + 14 位宽 −1 + 14 位高 −1
        bits = int.from_bytes(data[21:25], "little")
        return (bits & 0x3FFF) + 1, ((bits >> 14) & 0x3FFF) + 1
    raise AssertionError(f"未知 WebP 块 {chunk!r}")


# ---------------------------------------------------------------- state().props：地标 / 底垫 / 道具清单


def test_props_summary_lists_landmarks_pads_and_kinds(pyquest_page: Page, pyquest_url: str) -> None:
    """state().props：8 座地区地标、16 个节点底垫、共享树石与地区小道具按种类计数——
    占位的二十面体（#65）已被真正的树替代，清单里不再有占位种类。"""
    page = pyquest_page
    enter_map_webgl(page, pyquest_url)
    props = map3d(page, "state().props")
    assert props is not None, "state() 必须暴露 props 摘要"
    assert props["landmarks"] >= 8, props
    assert set(props["landmarkKinds"]) >= {"camp", "forge", "crown", "harbor", "fort", "spire", "lair", "triumph"}, props["landmarkKinds"]
    assert props["pads"] == 16, "16 个关卡节点脚下各有一块立体底垫"
    counts = props["counts"]
    for kind in ("roundTree", "pine", "snowyPine", "deadTree", "rock", "bush"):
        assert counts.get(kind, 0) > 0, f"共享树石缺少 {kind}：{counts}"
    assert not any("placeholder" in k or "icosa" in k.lower() for k in counts), counts
    assert props["total"] == sum(counts.values()), "total 必须等于各种类之和"
    assert props["total"] > 200, props
    # 每地区 3–6 种专属小道具；8 座地标每座都有动画（火苗 / 发光 / 旗面 / 浮沉 / 地面光池 / 炊烟）
    assert all(n >= 3 for n in props["regionProps"].values()), props["regionProps"]
    assert props["animatedLandmarks"] >= 8, props
    assert set(props["animations"]) >= {"smoke", "flame", "glow", "wave", "bob"}, props["animations"]


# ---------------------------------------------------------------- 动画：时间推进 / 动效减弱为零


def test_animations_advance_with_time_and_vanish_under_reduced_motion(pyquest_page: Page, pyquest_url: str) -> None:
    """道具有动画：场景的共享时间 uniform（state().time，驱动火苗 / 旗面 / 炊烟 / 窗灯）在两帧之间推进；
    开启动效减弱时 3D 场景原地转静态（state().reduced 为 true，场景不拆）：动画时间冻结、道具停在静止姿态。"""
    page = pyquest_page
    enter_map_webgl(page, pyquest_url)
    t0 = map3d(page, "state().time")
    f0 = map3d(page, "state().frames")
    page.wait_for_function(f"PyQuestMap3D.state().time > {t0 + 0.4} && PyQuestMap3D.state().frames > {f0 + 2}")
    t1 = map3d(page, "state().time")
    assert t1 > t0 + 0.4, "两帧之间动画时间必须推进"
    assert map3d(page, "state().props.animatedLandmarks") >= 8

    # 在标题栏设置里开启动效减弱：场景原地转静态，动画时间不再推进
    page.locator(f"{GAME} [data-pq-settings]").click()
    page.get_by_role("dialog", name="设置", exact=True).get_by_role("checkbox", name="动效减弱", exact=True).check()
    page.wait_for_function("PyQuestMap3D.state().reduced === true")
    frozen = map3d(page, "state()")
    assert frozen["active"] is True and frozen["reduced"] is True, "动效减弱：3D 场景仍在，只是静态"
    assert frozen["props"]["animatedLandmarks"] >= 8, "道具与地标的动画定义不变，只是不推进"
    page.wait_for_timeout(300)
    assert map3d(page, "state().time") == frozen["time"], "动效减弱：动画时间冻结"


# ---------------------------------------------------------------- 材质：资产预算 / 首帧之后懒加载 / 缺失兜底

# 记录每个材质请求发出时的渲染帧数（在页面内取值，不经 Python 往返）
INSTRUMENT_TEXTURE_REQUESTS = """
(() => {
  window.__pqTex = [];
  const note = (url) => { if (String(url).includes('/pyquest/assets/terrain/')) {
    window.__pqTex.push({ url: String(url), frames: window.PyQuestMap3D && PyQuestMap3D.active ? PyQuestMap3D.state().frames : -1 }); } };
  const origFetch = window.fetch;
  window.fetch = function (url, ...rest) { note(url); return origFetch.call(this, url, ...rest); };
  const desc = Object.getOwnPropertyDescriptor(Image.prototype, 'src');
  Object.defineProperty(Image.prototype, 'src', { set(v) { note(v); desc.set.call(this, v); }, get() { return desc.get.call(this); }, configurable: true });
})();
"""


def test_handpainted_textures_exist_within_budget_and_load_after_first_paint(pyquest_page: Page, pyquest_url: str) -> None:
    """磁盘：7 张 1024² WebP（草 / 岩 / 沙 / 雪 / 木 / 石 / 水）总体 ≤ 6 MB，清单列全；运行时：材质请求只在
    地形画出首帧之后才发出（先地形后材质，不阻塞），逐张到位后淡入，显存口径仍在预算内。"""
    manifest = json.loads((TERRAIN_ASSETS / "manifest.json").read_text(encoding="utf-8"))
    assert set(manifest["files"]) == set(TEXTURE_NAMES), manifest["files"]
    total = 0
    for name, meta in manifest["files"].items():
        path = TERRAIN_ASSETS / meta["file"]
        assert path.is_file(), path
        data = path.read_bytes()
        assert webp_size(data) == (1024, 1024), (name, webp_size(data))
        total += len(data)
    assert total <= 6 * MB and manifest["totalBytes"] == total, f"材质目录 {total / MB:.2f} MB"
    assert manifest["source"] in ("libtv", "procedural", "mixed"), manifest["source"]

    page = pyquest_page
    page.add_init_script(INSTRUMENT_TEXTURE_REQUESTS)
    enter_map_webgl(page, pyquest_url)
    page.wait_for_function("PyQuestMap3D.state().textures.detail && PyQuestMap3D.state().textures.detail.status === 'handpainted'", timeout=20_000)
    page.wait_for_function("PyQuestMap3D.state().textures.detail.mix >= 1")
    detail = map3d(page, "state().textures.detail")
    assert detail["files"] == 7 and detail["mix"] == 1, detail
    requests = page.evaluate("window.__pqTex")
    assert len(requests) == 8 and requests[0]["url"].endswith("manifest.json"), requests
    assert all(r["frames"] >= 1 for r in requests), f"材质请求必须在地形首帧之后：{requests}"
    assert map3d(page, "state().textures.bytes") <= 6 * MB, "显存口径（含 mipmap）≤ 6 MB"
    assert map3d(page, "state().textures.count") >= 12  # 高度图 ×2 + 点精灵 + 色阶 + 白贴图 + 7 张手绘


def test_missing_texture_folder_falls_back_silently(pyquest_page: Page, pyquest_url: str) -> None:
    """把构建产物里的材质目录改名挪走：地形照常渲染、动画照常、没有任何控制台错误（只有浏览器自己的 404 资源行），
    state().textures.detail.status = 'fallback'，淡入值为 0 = 纯程序化顶点色。"""
    assert SITE_ASSETS.is_dir(), "先 uv run mkdocs build"
    moved = SITE_ASSETS.with_name("terrain.off")
    SITE_ASSETS.rename(moved)
    page = pyquest_page
    errors: list[str] = []
    try:
        page.on("pageerror", lambda error: errors.append(f"pageerror: {error}"))
        page.on("console", lambda message: errors.append(message.text) if message.type == "error" and "Failed to load resource" not in message.text else None)
        enter_map_webgl(page, pyquest_url)
        page.wait_for_function("PyQuestMap3D.state().textures.detail && PyQuestMap3D.state().textures.detail.status === 'fallback'", timeout=15_000)
        detail = map3d(page, "state().textures.detail")
        assert detail["files"] == 0 and detail["mix"] == 0, detail
        f0 = map3d(page, "state().frames")
        page.wait_for_function(f"PyQuestMap3D.state().frames > {f0 + 3}")
        assert map3d(page, "state().drawCalls") > 0 and map3d(page, "state().props.landmarks") >= 8
        assert map3d(page, "state().textures.bytes") < 1.5 * MB, "兜底时显存里没有手绘贴图"
    finally:
        moved.rename(SITE_ASSETS)
    assert errors == [], f"材质缺失不得产生控制台错误：{errors}"


# ---------------------------------------------------------------- 岛形同步守卫


def _island(path: Path) -> list[tuple[str, str]]:
    text = path.read_text(encoding="utf-8")
    block = re.search(r"var ISLAND = \[(.*?)\];", text, re.S)
    assert block, f"{path.name} 里找不到 ISLAND 轮廓表"
    return re.findall(r"\[\s*(\d+),\s*(\d+)\s*\]", block.group(1))


def test_island_outline_stays_in_sync_with_map_js() -> None:
    """岛形轮廓是 map.js 的 SVG 大陆与 map3d.js 高度图共用的一组点（#69 重同步过）：两处字面量必须逐点一致，
    否则 3D 岸线（沙滩 / 泡沫 / 可放置范围）与 SVG 回退对不上。纯文件检查，不开浏览器。"""
    outline = _island(ROOT / "docs" / "javascripts" / "pyquest" / "map3d.js")
    assert len(outline) == 21, outline
    assert outline == _island(ROOT / "docs" / "javascripts" / "pyquest" / "map.js"), "map3d.js 的 ISLAND 与 map.js 的 SVG 大陆轮廓不一致，需同步"


# ---------------------------------------------------------------- 性能预算 + 截图检查点 / 降配 / 窄屏

# 截图机位：细节视图（营地 / 港口 / 魔导塔）+ 总览
SHOTS = {"camp": "w01", "harbor": "w06", "spire": "w11"}


def copy_checkpoint(name: str, source: Path) -> Path | None:
    """P1 检查点目录在仓库外（本机才有）：存在其父目录就复制一份，test-results 会被清掉。"""
    if not CHECKPOINT.parent.is_dir():
        return None
    CHECKPOINT.mkdir(parents=True, exist_ok=True)
    target = CHECKPOINT / source.name
    shutil.copyfile(source, target)
    return target


def test_perf_budgets_and_checkpoint_screenshots(pyquest_page: Page, pyquest_url: str) -> None:
    """1920×1080、高配档、手绘材质到位后：细节（营地 / 港口 / 魔导塔）与总览各采样一次 state()——
    draw call < 300、贴图显存 ≤ 6 MB；截图落到 test-results/screenshots/props/ 并复制到 P1-props 检查点。"""
    page = pyquest_page
    page.set_viewport_size({"width": 1920, "height": 1080})
    enter_map_webgl(page, pyquest_url, "?pq-tier=high")
    page.wait_for_function("PyQuestMap3D.state().textures.detail && PyQuestMap3D.state().textures.detail.mix >= 1", timeout=20_000)
    SCREENSHOTS.mkdir(parents=True, exist_ok=True)
    report = {}

    def sample(label: str) -> None:
        wait_camera_settled(page)
        state = map3d(page, "state()")
        assert state["drawCalls"] < 300, f"{label}: draw call {state['drawCalls']} 超预算"
        assert state["textures"]["bytes"] <= 6 * MB, f"{label}: 贴图 {state['textures']['bytes'] / MB:.2f} MB 超预算"
        assert state["textures"]["detail"]["status"] == "handpainted", state["textures"]["detail"]
        shot = SCREENSHOTS / f"props-{label}-1920x1080.png"
        page.screenshot(path=str(shot), timeout=30_000)  # 软件渲染下 1920×1080 截图偶发超过夹具的 10 s
        assert shot.stat().st_size > 60_000, f"{label}: 截图过小，画布可能是空白"
        copy_checkpoint(label, shot)
        report[label] = {
            "drawCalls": state["drawCalls"], "textureMB": round(state["textures"]["bytes"] / MB, 2), "fps": round(state["fps"], 1),
            "props": state["props"]["total"], "shared": state["props"]["shared"], "landmarks": state["props"]["landmarks"],
            "pads": state["props"]["pads"], "screenshot": str(shot),
        }

    sample("detail")
    for name, level in SHOTS.items():
        page.evaluate("id => PyQuestMap.focusLevel(PyQuestGame.active, id)", level)
        sample(name)
    page.get_by_role("button", name="总览", exact=True).click()
    sample("overview")
    print("\nperf:", report)


def test_low_tier_halves_prop_counts(pyquest_page: Page, pyquest_url: str) -> None:
    """?pq-tier=low：共享树石与装饰件减半（地标与底垫不减）；像素比 1；渲染照常。"""
    page = pyquest_page
    enter_map_webgl(page, pyquest_url, "?pq-tier=low")
    low = map3d(page, "state().props")
    enter_map_webgl(page, pyquest_url, "?pq-tier=high")
    high = map3d(page, "state().props")
    assert high["shared"] >= 300 and low["shared"] * 2 <= high["shared"] + 2, (low["shared"], high["shared"])
    assert low["total"] < high["total"] * 0.75 and low["total"] > high["total"] * 0.4, (low["total"], high["total"])
    assert low["landmarks"] == high["landmarks"] == 8 and low["pads"] == high["pads"] == 16, "地标与底垫不减"
    assert low["counts"]["roundTree"] * 2 <= high["counts"]["roundTree"] + 1
    assert map3d(page, "state().tier.name") == "high"


def test_narrow_390px_viewport_still_renders_props(pyquest_page: Page, pyquest_url: str) -> None:
    """390px 窄屏：纵向重排下地图照常挂 3D（低配档），道具与底垫在，截图留档。"""
    page = pyquest_page
    page.set_viewport_size({"width": 390, "height": 844})
    enter_map_webgl(page, pyquest_url)
    state = map3d(page, "state()")
    assert state["tier"]["name"] == "low" and state["props"]["pads"] == 16 and state["props"]["landmarks"] >= 8
    assert state["canvas"]["cssWidth"] > 0 and state["canvas"]["cssHeight"] > 0
    SCREENSHOTS.mkdir(parents=True, exist_ok=True)
    shot = SCREENSHOTS / "props-narrow-390x844.png"
    page.screenshot(path=str(shot))
    assert shot.stat().st_size > 20_000
