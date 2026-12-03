"""T33 · 生命感（v2 工单 03 · P1，GDD §6 渲染风格 / 生命感，ADR-0004）：3D 大陆有了生命——
渐变天空穹顶 + 一张 AI 手绘云层（首帧之后才懒加载，缺失时程序化兜底）慢速漂移、与地形不同深度（视差），
云影与云层同步投在地形上；镜头聚焦某地区时太阳 / 雾色在 ~1 s 内过渡到该地区的光色（魔导塔冷青、龙巢暖红、
凯旋门金色，其余中性暖）；高配档有 seeded 路径的鸟群，低配档没有；河面有顺流条纹、桥墩有泡沫；
试炼结算解锁下一关后回到地图，镜头飞到新关卡、徽章揭幕、羊皮纸横幅「新关卡解锁 · Wxx」（动效减弱时不飞、横幅仍在）。

接缝（工单已约定）：只通过构建后的 site/ 在真实浏览器里驱动，并以公开的 window.PyQuestMap3D
（state().sky / light / life / water / unlock，unlock()，playUnlock(id)，setLayer）与磁盘上的资产目录做断言；不碰模块内部。
"""

from __future__ import annotations

import json
import re
import shutil
import time
from pathlib import Path

import pytest
from playwright.sync_api import Page, expect

from test_08_map import GAME, cleared_level, node, read_view
from test_09_trial import ARCHIVE_KEY, base_archive, back_to_map, enter_trial, play, settle, start_game as start_game_motion
from test_11_map3d import CANVAS, INSTRUMENT_WEBGL, enter_map_webgl, map3d, open_game, wait_camera_settled, wait_textures_settled


pytestmark = pytest.mark.pyquest

ROOT = Path(__file__).resolve().parents[2]
SKY_ASSETS = ROOT / "docs" / "pyquest" / "assets" / "sky"
SITE_SKY = ROOT / "site" / "pyquest" / "assets" / "sky"
SCREENSHOTS = ROOT / "test-results" / "screenshots" / "life"
CHECKPOINT = Path(r"D:\workspace\pyquest-notes\checkpoints\P1-life")  # P1 检查点（仓库外；不存在则跳过复制）
MB = 1024 * 1024
W02 = (960, 3640)  # PyQuestCampaign.levelById('w02').coordinate（工匠镇；四周不受视图夹紧）


def webp_info(data: bytes) -> tuple[int, int, bool]:
    """从 WebP 容器头读画布尺寸与是否带 alpha（VP8X 扩展：标志字节第 4 位 = 含 alpha），不依赖 Pillow。"""
    assert data[:4] == b"RIFF" and data[8:12] == b"WEBP", "不是 WebP 文件"
    assert data[12:16] == b"VP8X", "带透明通道的云层必须是 VP8X 扩展格式"
    return int.from_bytes(data[24:27], "little") + 1, int.from_bytes(data[27:30], "little") + 1, bool(data[20] & 0x10)


# 记录每个云层请求发出时的渲染帧数（在页面内取值，不经 Python 往返）
INSTRUMENT_SKY_REQUESTS = """
(() => {
  window.__pqSky = [];
  const note = (url) => { if (String(url).includes('/pyquest/assets/sky/')) {
    window.__pqSky.push({ url: String(url), frames: window.PyQuestMap3D && PyQuestMap3D.active ? PyQuestMap3D.state().frames : -1 }); } };
  const origFetch = window.fetch;
  window.fetch = function (url, ...rest) { note(url); return origFetch.call(this, url, ...rest); };
  const desc = Object.getOwnPropertyDescriptor(Image.prototype, 'src');
  Object.defineProperty(Image.prototype, 'src', { set(v) { note(v); desc.set.call(this, v); }, get() { return desc.get.call(this); }, configurable: true });
})();
"""


def unlock(page: Page) -> dict:
    return page.evaluate("PyQuestMap3D.unlock()")


def seed_archive(page: Page, archive: dict) -> None:
    page.evaluate("([key, value]) => localStorage.setItem(key, JSON.stringify(value))", [ARCHIVE_KEY, archive])


def w01_cleared_archive() -> dict:
    """W01 试炼已通关一次（attempts = 1）→ W02 刚刚因主线解锁而开放、且是前沿。"""
    return base_archive(levels={"w01": cleared_level(correct=8, total=10, stars=2, attempts=1)})


def continue_with_unlock(page: Page, pyquest_url: str, archive: dict, level: str = "w02") -> None:
    """打开挂载页 → 写档案 → 重载（模块状态归零）→ 武装解锁演出 → 「继续游戏」进地图。"""
    open_game(page, pyquest_url)
    page.wait_for_load_state("networkidle")  # 加载器注入的模块全部到位再重载：半路的请求被重载打断会记成 requestfailed
    seed_archive(page, archive)
    page.reload(wait_until="domcontentloaded")
    expect(page.locator(f"{GAME} .pq-titlebar")).to_be_visible()
    page.wait_for_function("window.PyQuestMap3D !== undefined && window.PyQuestGame && PyQuestGame.active")
    assert page.evaluate("id => PyQuestMap3D.playUnlock(id)", level) is True, "地图未显示时武装下一次进图的演出"
    assert unlock(page)["pending"] == level
    page.get_by_role("button", name="继续游戏", exact=True).click()
    expect(page.get_by_role("region", name="地图", exact=True)).to_be_visible()


def copy_checkpoint(source: Path) -> Path | None:
    """P1 检查点目录在仓库外（本机才有）：存在其父目录就复制一份，test-results 会被清掉。"""
    if not CHECKPOINT.parent.is_dir():
        return None
    CHECKPOINT.mkdir(parents=True, exist_ok=True)
    target = CHECKPOINT / source.name
    shutil.copyfile(source, target)
    return target


# ---------------------------------------------------------------- 天空穹顶 + 手绘云层


def test_sky_dome_and_painted_cloud_layer_exist_and_load_after_first_paint(pyquest_page: Page, pyquest_url: str) -> None:
    """磁盘：一张 2048×1024 带 alpha 的手绘云层 WebP（≤ 清单预算 370 KB，全部美术资产 ≤ 2.5 MB 总账之内）+ 清单；
    运行时：穹顶与云层在场景挂好时就存在（程序化云团），云层贴图只在首帧之后才请求，到位后替换为手绘云
    （高配 512×256 上传，显存总账 ≤ 6 MB）。"""
    manifest = json.loads((SKY_ASSETS / "manifest.json").read_text(encoding="utf-8"))
    data = (SKY_ASSETS / manifest["file"]).read_bytes()
    assert webp_info(data) == (2048, 1024, True), webp_info(data)
    assert manifest["budgetBytes"] <= 600 * 1024 and len(data) <= manifest["budgetBytes"], f"云层 {len(data) / 1024:.0f} KB 超预算 {manifest['budgetBytes']}"
    assert manifest["bytes"] == len(data) and manifest["source"] in ("libtv", "procedural"), manifest

    page = pyquest_page
    page.add_init_script(INSTRUMENT_SKY_REQUESTS)
    enter_map_webgl(page, pyquest_url, "?pq-tier=high")
    sky = map3d(page, "state().sky")
    assert sky["dome"] is True, "渐变穹顶在场景里"
    assert sky["clouds"]["count"] == 1 and sky["skyClouds"] is True, sky
    assert sky["texture"]["status"] in ("procedural", "loading", "painted"), sky
    page.wait_for_function("PyQuestMap3D.state().sky.texture.status === 'painted'", timeout=20_000)
    sky = map3d(page, "state().sky")
    assert sky["texture"]["size"] == [512, 256], sky
    assert sky["shadow"]["strength"] > 0, "云影投在地形上"
    requests = page.evaluate("window.__pqSky")
    assert [r["url"].rsplit("/", 1)[-1] for r in requests] == ["manifest.json", "clouds.webp"], requests
    assert all(r["frames"] >= 1 for r in requests), f"云层请求必须在地形首帧之后：{requests}"
    assert map3d(page, "state().textures.bytes") <= 6 * MB, "显存口径（含云层）≤ 6 MB"


def test_missing_sky_asset_still_renders_with_procedural_clouds(pyquest_page: Page, pyquest_url: str) -> None:
    """把构建产物里的云层目录改名挪走：穹顶 / 云层 / 云影照常渲染（程序化云团），没有任何控制台错误
    （只有浏览器自己的 404 资源行），state().sky.texture.status = 'fallback'。"""
    assert SITE_SKY.is_dir(), "先 uv run mkdocs build"
    moved = SITE_SKY.with_name("sky.off")
    SITE_SKY.rename(moved)
    page = pyquest_page
    errors: list[str] = []
    try:
        page.on("pageerror", lambda error: errors.append(f"pageerror: {error}"))
        page.on("console", lambda message: errors.append(message.text) if message.type == "error" and "Failed to load resource" not in message.text else None)
        enter_map_webgl(page, pyquest_url)
        page.wait_for_function("PyQuestMap3D.state().sky.texture.status === 'fallback'", timeout=15_000)
        sky = map3d(page, "state().sky")
        assert sky["texture"]["size"] == [0, 0] and sky["clouds"]["count"] == 1 and sky["dome"] is True, sky
        f0 = map3d(page, "state().frames")
        page.wait_for_function(f"PyQuestMap3D.state().frames > {f0 + 3}")
        assert map3d(page, "state().drawCalls") > 0 and map3d(page, "state().props.landmarks") >= 8
    finally:
        moved.rename(SITE_SKY)
    assert errors == [], f"云层缺失不得产生控制台错误：{errors}"


def test_cloud_shadows_drift_with_the_cloud_layer_and_freeze_under_reduced_motion(pyquest_page: Page, pyquest_url: str) -> None:
    """云层自西向东慢速漂移；云影是同一张云图沿光线方向的偏移——两帧之间云层与云影的位移完全相同（影子跟着云走）；
    开启动效减弱后 3D 场景原地转静态（不拆）：天空层（穹顶 + 云层）仍在，云层 / 云影偏移与动画时钟冻结，
    鸟这种纯动态物不再画。"""
    page = pyquest_page
    enter_map_webgl(page, pyquest_url, "?pq-tier=high")
    wait_textures_settled(page)  # 贴图到位前每次加载都会按需重绘一帧：量静态空闲帧数前先等它们落定
    a = map3d(page, "state()")
    assert a["life"]["birds"]["flocks"] >= 3, "高配档动效模式下有鸟"
    page.wait_for_function(f"PyQuestMap3D.state().time > {a['time'] + 0.7}")
    b = map3d(page, "state()")
    moved = [b["sky"]["clouds"]["offset"][i] - a["sky"]["clouds"]["offset"][i] for i in range(2)]
    shadow = [b["sky"]["shadow"]["offset"][i] - a["sky"]["shadow"]["offset"][i] for i in range(2)]
    assert moved[0] > 0.5, f"云层必须向东漂移：{moved}"
    assert shadow == pytest.approx(moved, abs=0.05), f"云影位移必须与云层一致：{shadow} vs {moved}"
    assert b["sky"]["shadow"]["offset"] != b["sky"]["clouds"]["offset"], "云影相对云层沿光线方向偏移"

    page.locator(f"{GAME} [data-pq-settings]").click()
    page.get_by_role("dialog", name="设置", exact=True).get_by_role("checkbox", name="动效减弱", exact=True).check()
    page.wait_for_function("PyQuestMap3D.state().reduced === true")
    expect(page.locator(CANVAS)).to_have_count(1)
    frozen = map3d(page, "state()")
    assert frozen["active"] is True and frozen["sky"]["dome"] is True and frozen["sky"]["clouds"]["count"] == 1, frozen["sky"]
    assert frozen["sky"]["clouds"]["drift"] == [0, 0], "静态模式：云层不漂"
    assert frozen["life"]["birds"] == {"flocks": 0, "count": 0, "centers": []}, "静态模式：没有鸟"
    page.wait_for_timeout(600)
    after = map3d(page, "state()")
    assert after["time"] == frozen["time"], "动效减弱：动画时钟冻结"
    assert after["sky"]["clouds"]["offset"] == frozen["sky"]["clouds"]["offset"], "动效减弱：云层偏移冻结"
    assert after["sky"]["shadow"]["offset"] == frozen["sky"]["shadow"]["offset"], "动效减弱：云影偏移冻结"
    assert after["frames"] == frozen["frames"], "动效减弱：空闲不渲染"


# ---------------------------------------------------------------- 地区光色


def test_focusing_a_region_tints_sun_and_fog_within_1500ms(pyquest_page: Page, pyquest_url: str) -> None:
    """镜头聚焦魔导塔（W11）：~1.5 s 内雾色 / 太阳光色过渡到冷青白；聚焦龙巢（W14）：过渡到暖红；
    总览回到中性。地区光色写在 state().light（region / tint / target / sun / fog / dusk）。
    地区 → 光色的映射是公开契约（魔导塔冷、龙巢红、凯旋门金，GDD §6）。"""
    page = pyquest_page
    enter_map_webgl(page, pyquest_url, "?pq-tier=high")
    wait_camera_settled(page)

    def focus(level: str, region: str) -> dict:
        started = time.monotonic()
        page.evaluate("id => PyQuestMap.focusLevel(PyQuestGame.active, id)", level)
        page.wait_for_function(
            "([region]) => { const l = PyQuestMap3D.state().light; return l.region === region && l.tint.every((v, i) => Math.abs(v - l.target[i]) < 0.03); }",
            arg=[region], timeout=1500,
        )
        light = map3d(page, "state().light")
        light["_ms"] = round((time.monotonic() - started) * 1000)
        return light

    spire = focus("w11", "spire")
    assert spire["fog"][2] > spire["fog"][0] + 0.15, f"魔导塔的雾色偏冷青：{spire}"
    assert spire["sun"][2] >= spire["sun"][0] - 0.02, f"魔导塔的太阳光偏冷白：{spire}"
    assert spire["dusk"] < 0.8

    lair = focus("w14", "lair")
    assert lair["fog"][0] > lair["fog"][2] + 0.02, f"龙巢的雾色偏暖红：{lair}"
    assert lair["sun"][0] > lair["sun"][2] + 0.2, f"龙巢的太阳光偏红：{lair}"
    assert lair["dusk"] > 0.9, "龙巢是黄昏地区：窗灯 / 熔岩发光增强"
    assert max(abs(lair["fog"][i] - spire["fog"][i]) for i in range(3)) > 0.25, "两地区的雾色必须明显不同"

    page.get_by_role("button", name="总览", exact=True).click()
    page.wait_for_function("PyQuestMap3D.state().light.region === 'neutral' && PyQuestMap3D.state().light.tint.every(v => Math.abs(v - 1) < 0.03)", timeout=2500)
    neutral = map3d(page, "state().light")
    assert neutral["mix"] == 0 and neutral["dusk"] < 0.6, neutral


# ---------------------------------------------------------------- 鸟群 / 低配


def test_birds_fly_on_high_tier_and_are_absent_on_low(pyquest_page: Page, pyquest_url: str) -> None:
    """高配档：3 群以上鸟（每群 3–7 只）沿 seeded 路径飞过大陆，鸟群位置随时间推进；
    低配档（?pq-tier=low）：没有鸟、云层贴图减半（256×128）、穹顶上不画云；setLayer('birds') 可开关并跨进图记忆。"""
    page = pyquest_page
    enter_map_webgl(page, pyquest_url, "?pq-tier=high")
    birds = map3d(page, "state().life.birds")
    assert 3 <= birds["flocks"] <= 8 and birds["flocks"] * 3 <= birds["count"] <= birds["flocks"] * 7, birds
    assert len(birds["centers"]) == birds["flocks"]
    a = map3d(page, "state()")
    page.wait_for_function(f"PyQuestMap3D.state().time > {a['time'] + 0.5}")
    b = map3d(page, "state()")
    assert b["life"]["birds"]["centers"] != a["life"]["birds"]["centers"], "鸟群沿路径移动"
    assert map3d(page, "setLayer('birds', false)") is True and map3d(page, "state().layers.birds") is False
    assert map3d(page, "setLayer('birds', true)") is True

    enter_map_webgl(page, pyquest_url, "?pq-tier=low")
    page.wait_for_function("PyQuestMap3D.state().sky.texture.status === 'painted'", timeout=20_000)
    low = map3d(page, "state()")
    assert low["life"]["birds"] == {"flocks": 0, "count": 0, "centers": []}, "低配档没有鸟"
    assert low["sky"]["texture"]["size"] == [256, 128] and low["sky"]["skyClouds"] is False, low["sky"]
    assert low["sky"]["clouds"]["count"] == 1 and low["sky"]["dome"] is True, "低配档仍有 1 层云与穹顶"


# ---------------------------------------------------------------- 水：河面条纹 / 桥墩泡沫（存在性由 state 报告，观感由截图检查）


def test_river_has_flow_streaks_and_bridges_have_foam(pyquest_page: Page, pyquest_url: str) -> None:
    """海面波光 / 岸边泡沫 / 河面顺流条纹 / 桥墩泡沫四样都在（state().water），低配不减；'water' 层一并开关。"""
    page = pyquest_page
    enter_map_webgl(page, pyquest_url, "?pq-tier=low")
    water = map3d(page, "state().water")
    assert water["waves"] and water["foam"] and water["riverStreaks"], water
    assert water["bridgeFoam"] >= 1 and water["bridgeFoam"] == map3d(page, "state().props.bridges") * 4, water
    assert map3d(page, "setLayer('water', false)") is True and map3d(page, "state().layers.water") is False
    assert map3d(page, "setLayer('water', true)") is True


# ---------------------------------------------------------------- 解锁演出


def test_unlock_cinematic_flies_to_the_new_node_and_reveals_its_medallion(pyquest_page: Page, pyquest_url: str) -> None:
    """W01 刚通关、W02 刚开放：武装演出后进地图 → 镜头飞到 W02（3D 相机 flying），W02 的节点按钮带 is-unlocking、
    旁边出现「新关卡解锁 · W02」羊皮纸横幅并跟着节点走；落定后视图中心在 W02；~1.6 s 后横幅与揭幕类撤下。"""
    page = pyquest_page
    continue_with_unlock(page, pyquest_url, w01_cleared_archive())
    # 演出在 showMap 钩子里同步开始：点击一返回就能看到揭幕类与横幅（软件渲染下 3D 场景要晚 1–3 s 才挂上）。
    # 一次 evaluate 把演出期间的全部观察取回：慢机器上每个 Playwright 往返都要几百毫秒，1.6 s 的窗口经不起多次往返
    seen = page.evaluate(
        """() => { const btn = document.querySelector('[data-pyquest-game] .pq-node[data-pq-level="w02"]');
                   const banner = document.querySelector('[data-pyquest-game] [data-pq-unlock-banner]');
                   const rect = el => { const r = el.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; };
                   return { unlock: PyQuestMap3D.unlock(), btnClass: btn.className, parts: btn.querySelectorAll('.pq-node__badge, .pq-node__body').length,
                            w01: document.querySelector('[data-pyquest-game] .pq-node[data-pq-level="w01"]').className,
                            banner: banner && { text: banner.textContent, role: banner.getAttribute('role'), rect: rect(banner), banners: document.querySelectorAll('[data-pq-unlock-banner]').length },
                            btn: rect(btn) }; }"""
    )
    state, bb, nb, banner = seen["unlock"], seen["banner"] and seen["banner"]["rect"], seen["btn"], seen["banner"]
    assert state["active"] == "w02" and state["banner"] is True and state["reduced"] is False, state
    assert re.search(r"\bis-unlocking\b", seen["btnClass"]), seen["btnClass"]
    assert banner and banner["banners"] == 1 and banner["text"] == "新关卡解锁 · W02" and banner["role"] == "status", banner
    # 横幅贴着节点（两者按同一视口公式定位，飞行中相对位置不变）
    assert abs((bb["x"] + bb["width"] / 2) - (nb["x"] + nb["width"] / 2)) < 220 and abs(bb["y"] - nb["y"]) < 260, (nb, bb)
    assert not re.search(r"\bis-unlocking\b", seen["w01"]), seen["w01"]
    assert seen["parts"] == 2, "节点结构不被改动：只加类"
    btn = node(page, "w02")
    page.wait_for_function("PyQuestMap3D.state().active === true", timeout=30_000)  # 软件渲染下场景挂载可能晚几秒
    opening = map3d(page, "state().camera")
    wait_camera_settled(page)
    settled = map3d(page, "state().camera")
    assert settled["flying"] is False and settled["entryFly"] is True, "3D 相机从总览俯角飞到了细节俯角"
    assert settled["tilt"] == pytest.approx(38, abs=0.6) and (opening["flying"] or opening["tilt"] >= settled["tilt"])
    x, y, _ = read_view(page)
    assert abs(x + 800 - W02[0]) <= 2 and abs(y + 450 - W02[1]) <= 2, "镜头落定在 W02"
    page.wait_for_function("!document.querySelector('[data-pq-unlock-banner]')", timeout=8000)
    expect(btn).not_to_have_class(re.compile(r"\bis-unlocking\b"))
    assert unlock(page)["active"] is None and unlock(page)["pending"] is None
    # 已看过的演出不再重播：回主菜单再进地图是普通进图
    page.get_by_role("button", name="返回主菜单", exact=True).click()
    page.get_by_role("button", name="继续游戏", exact=True).click()
    page.wait_for_function("PyQuestMap3D.state().active === true")
    assert unlock(page)["active"] is None
    expect(page.locator(f"{GAME} [data-pq-unlock-banner]")).to_have_count(0)


CINEMATIC_SEEN = """(id) => { const btn = document.querySelector('[data-pyquest-game] .pq-node[data-pq-level="' + id + '"]');
                   const banner = document.querySelector('[data-pyquest-game] [data-pq-unlock-banner]');
                   return { unlock: PyQuestMap3D.unlock(), btnClass: btn.className, bannerText: banner && banner.textContent,
                            bannerRole: banner && banner.getAttribute('role'), anim: document.querySelector('[data-pyquest-game] .pq-map').hasAttribute('data-pq-anim') }; }"""


def cinematic_seen(page: Page, level: str) -> dict:
    """一次 evaluate 取回演出期间的观察（慢机器上每个往返几百毫秒，1.6 s 的窗口经不起多次往返）。"""
    page.wait_for_function("id => PyQuestMap3D.unlock().active === id && !!document.querySelector('[data-pq-unlock-banner]')", arg=level)
    return page.evaluate(CINEMATIC_SEEN, level)


def test_unlock_cinematic_under_reduced_motion_skips_the_fly_but_still_shows_the_banner(pyquest_page: Page, pyquest_url: str) -> None:
    """prefers-reduced-motion：没有视口飞行动画（无 data-pq-anim，视图瞬间落在 W02），但节点照样带 is-unlocking、
    横幅照样出现并在 ~1.6 s 后撤下；3D 场景照常挂载、只是静态（state().reduced 为 true，进图没有相机飞行）。"""
    page = pyquest_page
    page.emulate_media(reduced_motion="reduce")
    continue_with_unlock(page, pyquest_url, w01_cleared_archive())
    seen = cinematic_seen(page, "w02")
    assert seen["anim"] is False, "动效减弱：不飞"
    x, y, _ = read_view(page)
    assert abs(x + 800 - W02[0]) <= 2 and abs(y + 450 - W02[1]) <= 2, "视图瞬间落在 W02"
    assert seen["unlock"] == {"pending": None, "active": "w02", "banner": True, "reduced": True, "flying": False}, seen["unlock"]
    assert re.search(r"\bis-unlocking\b", seen["btnClass"]) and seen["bannerText"] == "新关卡解锁 · W02" and seen["bannerRole"] == "status", seen
    SCREENSHOTS.mkdir(parents=True, exist_ok=True)
    shot = SCREENSHOTS / "life-unlock-banner-1366x768.png"
    page.screenshot(path=str(shot))  # 演出留档（静态 3D 地图、无飞行）：横幅贴在 W02 徽章旁
    copy_checkpoint(shot)
    page.wait_for_function("!document.querySelector('[data-pq-unlock-banner]')", timeout=5000)
    expect(node(page, "w02")).not_to_have_class(re.compile(r"\bis-unlocking\b"))
    page.wait_for_function("PyQuestMap3D.active === true", timeout=30_000)  # 软件渲染下场景挂载可能晚几秒
    camera = map3d(page, "state().camera")
    assert map3d(page, "state().reduced") is True and camera["flying"] is False and camera["entryFly"] is False, "动效减弱：3D 场景静态挂载，没有进图飞行"
    assert camera["projection"] == "perspective"
    x, y, _ = read_view(page)
    assert abs(x + 800 - W02[0]) <= 2 and abs(y + 450 - W02[1]) <= 2, "3D 场景挂上后视图仍停在 W02"


def test_playing_unlock_while_the_map_is_showing_focuses_the_node_in_place(pyquest_page: Page, pyquest_url: str) -> None:
    """地图已显示时 playUnlock('w03')：镜头在原地飞到 W03（PyQuestMap.focusLevel），横幅 / 揭幕类同样出现一次。"""
    page = pyquest_page
    enter_map_webgl(page, pyquest_url)
    before = read_view(page)
    assert page.evaluate("id => PyQuestMap3D.playUnlock(id)", "w03") is True
    seen = cinematic_seen(page, "w03")
    assert seen["unlock"]["active"] == "w03" and seen["unlock"]["banner"] is True and re.search(r"\bis-unlocking\b", seen["btnClass"]), seen
    assert seen["bannerText"] == "新关卡解锁 · W03", seen
    wait_camera_settled(page)
    after = read_view(page)
    assert (after[0], after[1]) != (before[0], before[1]), "镜头移到了 W03"
    page.wait_for_function("!document.querySelector('[data-pq-unlock-banner]')", timeout=5000)
    assert unlock(page)["active"] is None


def test_real_trial_settlement_plays_the_unlock_cinematic_on_return(pyquest_page: Page, pyquest_url: str) -> None:
    """真实路径：新档案进地图 → W01 试炼全对 → 结算（PyQuestTrial.onResult 武装演出）→ 返回地图：
    镜头飞到刚开放的 W02，W02 徽章揭幕、横幅出现。"""
    page = pyquest_page
    start_game_motion(page, pyquest_url, reduced_motion=False)
    enter_trial(page, "w01")
    assert unlock(page)["pending"] is None, "结算前没有待演出的解锁"
    play(page, [True] * 10)
    settle(page)
    page.wait_for_function("PyQuestMap3D.unlock().pending === 'w02'")
    back_to_map(page)
    seen = cinematic_seen(page, "w02")
    assert seen["bannerText"] == "新关卡解锁 · W02" and re.search(r"\bis-unlocking\b", seen["btnClass"]), seen
    wait_camera_settled(page)
    x, y, _ = read_view(page)
    assert abs(x + 800 - W02[0]) <= 2 and abs(y + 450 - W02[1]) <= 2


# ---------------------------------------------------------------- 性能预算 + 截图检查点 / 泄漏账本

# 截图机位：白天营地、港口（水）、魔导塔冷青、龙巢暖红、总览（云）、窄屏
SHOTS = {"camp": "w01", "harbor": "w06", "spire": "w11", "lair": "w14"}


def test_perf_budgets_and_checkpoint_screenshots(pyquest_page: Page, pyquest_url: str) -> None:
    """1920×1080、高配档、手绘材质与云层到位后：营地 / 港口 / 魔导塔 / 龙巢细节与总览各采样一次 state()——
    draw call < 300、贴图显存 ≤ 6 MB（含云层）；截图落到 test-results/screenshots/life/ 并复制到 P1-life 检查点；
    390×844 窄屏（低配档）一张。"""
    page = pyquest_page
    page.set_viewport_size({"width": 1920, "height": 1080})
    enter_map_webgl(page, pyquest_url, "?pq-tier=high")
    page.wait_for_function(
        "PyQuestMap3D.state().textures.detail && PyQuestMap3D.state().textures.detail.mix >= 1 && PyQuestMap3D.state().sky.texture.status === 'painted'",
        timeout=20_000,
    )
    SCREENSHOTS.mkdir(parents=True, exist_ok=True)
    report: dict[str, dict] = {}

    def sample(label: str) -> dict:
        wait_camera_settled(page)
        state = map3d(page, "state()")
        assert state["drawCalls"] < 300, f"{label}: draw call {state['drawCalls']} 超预算"
        assert state["textures"]["bytes"] <= 6 * MB, f"{label}: 贴图 {state['textures']['bytes'] / MB:.2f} MB 超预算"
        shot = SCREENSHOTS / f"life-{label}-1920x1080.png"
        page.screenshot(path=str(shot), timeout=30_000)
        assert shot.stat().st_size > 60_000, f"{label}: 截图过小，画布可能是空白"
        copy_checkpoint(shot)
        report[label] = {
            "drawCalls": state["drawCalls"], "textureMB": round(state["textures"]["bytes"] / MB, 2), "fps": round(state["fps"], 1),
            "light": state["light"]["region"], "birds": state["life"]["birds"]["count"], "screenshot": str(shot),
        }
        return state

    camp = sample("camp")
    assert camp["light"]["dusk"] < 0.9 and camp["sky"]["clouds"]["count"] == 1
    for name, level in SHOTS.items():
        if name == "camp":
            continue
        page.evaluate("id => PyQuestMap.focusLevel(PyQuestGame.active, id)", level)
        if name in ("spire", "lair"):
            page.wait_for_function("region => { const l = PyQuestMap3D.state().light; return l.region === region && l.tint.every((v, i) => Math.abs(v - l.target[i]) < 0.03); }", arg=name, timeout=3000)
        state = sample(name)
        assert state["light"]["region"] == name, state["light"]
    page.get_by_role("button", name="总览", exact=True).click()
    sample("overview")
    print("\nperf:", report)

    page.set_viewport_size({"width": 390, "height": 844})
    enter_map_webgl(page, pyquest_url)
    page.wait_for_function("PyQuestMap3D.state().sky.texture.status === 'painted'", timeout=20_000)
    narrow = map3d(page, "state()")
    assert narrow["tier"]["name"] == "low" and narrow["sky"]["texture"]["size"] == [256, 128]
    shot = SCREENSHOTS / "life-narrow-390x844.png"
    page.screenshot(path=str(shot), timeout=30_000)
    assert shot.stat().st_size > 20_000
    copy_checkpoint(shot)


def test_five_entries_and_leaves_leak_no_contexts_or_orphan_banners(pyquest_page: Page, pyquest_url: str, network_log: list[str]) -> None:
    """云层贴图与解锁演出都是跨进图会重建的东西：进出地图 5 次，每次离开画布干净拆除、没有孤儿横幅、
    没有待演出的残留；每个 WebGL 上下文创建后都被释放；Three.js 与模块脚本都只请求一次。"""
    page = pyquest_page
    page.add_init_script(INSTRUMENT_WEBGL)
    enter_map_webgl(page, pyquest_url)
    page.wait_for_function("PyQuestMap3D.state().sky.texture.status === 'painted'", timeout=20_000)
    for _ in range(5):
        page.get_by_role("button", name="返回主菜单", exact=True).click()
        page.wait_for_function("PyQuestMap3D.active === false")
        expect(page.locator(CANVAS)).to_have_count(0)
        expect(page.locator(f"{GAME} [data-pq-unlock-banner]")).to_have_count(0)
        assert unlock(page)["active"] is None
        page.get_by_role("button", name="继续游戏", exact=True).click()
        page.wait_for_function("PyQuestMap3D.active === true && PyQuestMap3D.state().sky.texture.status === 'painted'", timeout=20_000)
        expect(page.locator(CANVAS)).to_have_count(1)
    page.get_by_role("button", name="返回主菜单", exact=True).click()  # 最后一次离开：第 7 个上下文也要归还
    page.wait_for_function("PyQuestMap3D.active === false")
    expect(page.locator(f"{GAME} [data-pq-unlock-banner]")).to_have_count(0)
    ledger = page.evaluate("window.__pqWebgl")
    assert ledger["created"] == 7, f"探测 1 + 首次进图 1 + 5 次重返 5：{ledger}"
    page.wait_for_function("window.__pqWebgl.lost === window.__pqWebgl.created", timeout=20_000)  # forceContextLoss 的 lost 事件可能晚一拍
    ledger = page.evaluate("window.__pqWebgl")
    assert ledger == {"created": 7, "lost": 7}, f"WebGL 上下文账本 {ledger}"
    assert len([u for u in network_log if "three.min.js" in u]) == 1
    assert len([u for u in network_log if "/javascripts/pyquest/map3d.js" in u]) == 1
