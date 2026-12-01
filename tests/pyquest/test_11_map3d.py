"""T11 · Three.js 地图渲染器：WebGL 可用且未开启动效减弱时，地图在 HTML 节点叠层之下挂一张
Three.js 正交 2.5D 画布（底图 = 程序化 SVG 大陆转 CanvasTexture），相机跟随 PyQuestMap 的
视口 {x, y, scale}，因此节点屏幕位置与 SVG 版逐像素一致；WebGL 不可用或动效减弱时落回 SVG。

接缝（seam 1，工单已约定）：只通过构建后的 site/ 在真实浏览器里驱动玩家可见的 UI，
并以工单公开给 #52 的 window.PyQuestMap3D 接口（active / state / setBaseTexture / setLayer /
setFlags）与 PyQuestMap 的公开视口读取做断言；不碰模块内部。
"""

from __future__ import annotations

import re

import pytest
from playwright.sync_api import Page, expect

from test_08_map import GAME, node, read_view, wait_view_settled


pytestmark = pytest.mark.pyquest

CANVAS = f"{GAME} .pq-map canvas.pq-map__canvas"
CONTINENT = f"{GAME} svg.pq-map__continent"

# WebGL 关闭：HTMLCanvasElement.getContext 对 webgl* 一律返回 null（走 SVG 路径）
NO_WEBGL = """
(() => {
  const orig = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (type, ...args) {
    if (typeof type === "string" && /^webgl/i.test(type)) return null;
    return orig.call(this, type, ...args);
  };
})();
"""

# 从平台侧数 WebGL 上下文的创建与丢失，证明反复进出地图不留上下文
INSTRUMENT_WEBGL = """
(() => {
  window.__pqWebgl = { created: 0, lost: 0 };
  const orig = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (type, ...args) {
    const ctx = orig.call(this, type, ...args);
    if (ctx && typeof type === "string" && /^webgl/i.test(type)) {
      window.__pqWebgl.created += 1;
      this.addEventListener("webglcontextlost", () => { window.__pqWebgl.lost += 1; });
    }
    return ctx;
  };
})();
"""


def open_game(page: Page, pyquest_url: str) -> None:
    """打开挂载页并等模块就绪。不等 load / networkidle：站点外壳的字体与 GitHub API 请求
    可能长时间挂着，而游戏挂载只取决于加载器把模块注入完毕。"""
    page.set_default_navigation_timeout(30_000)  # 导航耗时随机器负载（软件渲染）波动，逻辑等待仍用夹具的 10s
    page.goto(pyquest_url, wait_until="domcontentloaded")
    expect(page.locator(f"{GAME} .pq-titlebar")).to_be_visible()
    page.wait_for_function("window.PyQuestMap3D !== undefined && window.PyQuestMap !== undefined")


def start_game(page: Page, pyquest_url: str) -> None:
    """从主菜单进入地图：新档案是「开始游戏」，同源已有档案（另一页开过局）则是「继续游戏」。"""
    open_game(page, pyquest_url)
    page.get_by_role("button", name=re.compile(r"^(开始|继续)游戏$")).click()
    expect(page.get_by_role("region", name="地图", exact=True)).to_be_visible()


def enter_map_webgl(page: Page, pyquest_url: str) -> None:
    """新档案进入地图，等 3D 场景挂好且镜头落定。"""
    start_game(page, pyquest_url)
    page.wait_for_function("window.PyQuestMap3D && PyQuestMap3D.active === true")
    expect(page.locator(CANVAS)).to_have_count(1)
    return wait_view_settled(page)


def map3d(page: Page, expression: str = "state()"):
    return page.evaluate(f"window.PyQuestMap3D.{expression}")


def node_boxes(page: Page) -> dict[str, tuple[float, float, float, float]]:
    return page.evaluate(
        """selector => Object.fromEntries([...document.querySelectorAll(selector)].map(el => {
            const r = el.getBoundingClientRect();
            return [el.getAttribute('data-pq-level'), [r.left, r.top, r.right, r.bottom]];
        }))""",
        f"{GAME} .pq-node",
    )


# ---------------------------------------------------------------- WebGL 开：画布与像素对齐


def test_webgl_canvas_sits_behind_nodes_and_matches_svg_positions(pyquest_page: Page, pyquest_url: str) -> None:
    """WebGL 开：画布挂在节点叠层之下（节点可点、画布不吃指针）；同一视口下 16 个节点的屏幕位置
    与 SVG 版相差 ≤ 2px——细节视图与总览视图都比。"""
    page = pyquest_page
    enter_map_webgl(page, pyquest_url)
    region = page.get_by_role("region", name="地图", exact=True)
    canvas = page.locator(CANVAS)
    expect(canvas).to_be_visible()
    assert canvas.evaluate("el => getComputedStyle(el).pointerEvents") == "none", "画布不得拦截节点的指针事件"
    assert region.locator(".pq-map__viewport").evaluate("el => el.firstElementChild === el.querySelector('canvas')"), "画布是视口的第一个子元素：绘制在 SVG 大陆与节点之下"
    expect(page.locator(f"{GAME} .pq-map")).to_have_class(re.compile(r"\bis-webgl\b"))

    # 细节视图：前沿 W01 真点击开面板（面板落在画布之上）
    node(page, "w01").click()
    expect(page.get_by_role("dialog", name="W01 · 导论 · AI 时代为什么学编程", exact=True)).to_be_visible()
    page.keyboard.press("Escape")
    expect(page.get_by_role("dialog")).to_have_count(0)
    detail_webgl = node_boxes(page)
    detail_view = read_view(page)

    # 总览：16 个节点都在舞台内，每个节点中心点命中元素就在节点内部（全部可点）
    region.get_by_role("button", name="总览", exact=True).click()
    wait_view_settled(page)
    overview_webgl = node_boxes(page)
    assert len(overview_webgl) == 16
    hit = page.evaluate(
        """selector => [...document.querySelectorAll(selector)].map(el => {
            const r = el.getBoundingClientRect();
            const hit = document.elementFromPoint((r.left + r.right) / 2, (r.top + r.bottom) / 2);
            return !!hit && (hit === el || el.contains(hit));
        })""",
        f"{GAME} .pq-node",
    )
    assert all(hit), f"总览中 16 个节点都必须能接收点击，实际 {hit}"

    # 同一页面、同一视口下再切回 SVG 模式比对位置：用 WebGL 关闭的第二页复现同样的确定性视口
    svg_page = page.context.new_page()
    svg_page.set_viewport_size({"width": 1366, "height": 768})
    svg_page.add_init_script(NO_WEBGL)
    # 与 conftest 同一口径：站点外围资源（字体等）离线 403 不算数，游戏资源失败与 pageerror 才算
    errors: list[str] = []
    svg_page.on("pageerror", lambda error: errors.append(f"pageerror: {error}"))
    svg_page.on("console", lambda message: errors.append(message.text) if message.type == "error" and "Failed to load resource" not in message.text else None)
    svg_page.on("response", lambda res: errors.append(f"http {res.status}: {res.url}") if res.status >= 400 and "/pyquest" in res.url else None)
    start_game(svg_page, pyquest_url)
    wait_view_settled(svg_page)
    assert read_view(svg_page) == detail_view, "SVG 版与 WebGL 版进入后的细节视口一致"
    assert svg_page.locator(CANVAS).count() == 0
    for level, box in detail_webgl.items():
        other = svg_page.locator(f"{GAME} .pq-node[data-pq-level='{level}']").bounding_box()
        assert other is not None
        assert abs(box[0] - other["x"]) <= 2 and abs(box[1] - other["y"]) <= 2, f"{level} 细节视图节点位置偏差 > 2px"
    svg_page.get_by_role("button", name="总览", exact=True).click()
    wait_view_settled(svg_page)
    for level, box in overview_webgl.items():
        other = svg_page.locator(f"{GAME} .pq-node[data-pq-level='{level}']").bounding_box()
        assert other is not None
        assert abs(box[0] - other["x"]) <= 2 and abs(box[1] - other["y"]) <= 2, f"{level} 总览节点位置偏差 > 2px"
    svg_page.close()
    assert errors == []


def test_webgl_unavailable_falls_back_to_svg_and_main_flow_still_works(pyquest_page: Page, pyquest_url: str, network_log: list[str]) -> None:
    """WebGL 关：不建画布、不请求 three.min.js，SVG 大陆照常卷动 / 总览 / 开面板。"""
    pyquest_page.add_init_script(NO_WEBGL)
    start_game(pyquest_page, pyquest_url)
    region = pyquest_page.get_by_role("region", name="地图", exact=True)
    expect(pyquest_page.locator(CONTINENT)).to_be_visible()
    expect(pyquest_page.locator(CANVAS)).to_have_count(0)
    assert map3d(pyquest_page, "active") is False
    wait_view_settled(pyquest_page)
    node(pyquest_page, "w01").click()
    expect(pyquest_page.get_by_role("dialog", name="W01 · 导论 · AI 时代为什么学编程", exact=True)).to_be_visible()
    pyquest_page.keyboard.press("Escape")
    region.get_by_role("button", name="总览", exact=True).click()
    _, _, scale = wait_view_settled(pyquest_page)
    assert scale == pytest.approx(900 / 4320, abs=0.005)
    assert [u for u in network_log if "three.min.js" in u] == [], "WebGL 不可用时连 Three.js 都不该下载"


# ---------------------------------------------------------------- 视口驱动画布


def assert_canvas_follows_view(page: Page) -> dict:
    """等 3D 场景追上 map.js 的视口（相机 zoom = 视口 scale），返回渲染状态。"""
    page.wait_for_function(
        """() => { const v = PyQuestMap.view(PyQuestGame.active), s = PyQuestMap3D.state();
            return s.active && s.view && v && s.view.x === v.x && s.view.y === v.y && s.view.scale === v.scale; }"""
    )
    state = map3d(page)
    assert state["camera"]["zoom"] == state["view"]["scale"]
    return state


# 陆地取样点（世界坐标，取自 map.js 据点之间的空地，避开节点卡片与化身）
LAND_POINTS = [
    (600, 3700), (1500, 4000), (1300, 3700), (900, 3650), (1100, 4150), (1700, 3550), (700, 4100), (1500, 3500),
    (400, 3400), (1800, 3600), (600, 3000), (1200, 3100), (2100, 2800), (700, 2300), (2000, 2300),
    (400, 1700), (1500, 1600), (700, 1100), (1300, 1500), (900, 600), (1800, 600), (1300, 300), (600, 400),
]


def sample_stage_colors(page: Page, points: list[tuple[int, int]] | None = None) -> list[list[int] | None]:
    """截一张舞台图，按坐标契约把世界取样点换算成舞台像素并取 RGB（视口外的点为 None）。"""
    import base64

    points = LAND_POINTS if points is None else points
    view = read_view(page)
    box = page.locator(f"{GAME} .pq-stage").bounding_box()
    assert box is not None
    shot = page.screenshot(clip=box)
    return page.evaluate(
        """([png, pts, view]) => new Promise(resolve => {
            const img = new Image();
            img.onload = () => {
                const c = document.createElement('canvas'); c.width = img.width; c.height = img.height;
                const ctx = c.getContext('2d'); ctx.drawImage(img, 0, 0);
                const k = img.width / 1600; // 舞台被 CSS 缩放，截图也随之缩放
                resolve(pts.map(([wx, wy]) => {
                    const px = Math.round((wx - view.x) * view.scale * k), py = Math.round((wy - view.y) * view.scale * k);
                    if (px < 0 || py < 0 || px >= img.width || py >= img.height) return null;
                    return Array.from(ctx.getImageData(px, py, 1, 1).data).slice(0, 3);
                }));
            };
            img.src = 'data:image/png;base64,' + png;
        })""",
        [base64.b64encode(shot).decode(), points, {"x": view[0], "y": view[1], "scale": view[2]}],
    )


def test_canvas_pixels_match_the_svg_render_at_the_same_view(pyquest_page: Page, pyquest_url: str) -> None:
    """画布上画的大陆必须落在 SVG 契约的位置：同一视口下，陆地取样点在 WebGL 渲染与 SVG 渲染
    里的颜色一致（细节视图与总览视图都比）。动态层通过公开接口关掉以排除干扰；
    手绘底图（#52）在测试里拦掉，走程序化 SVG 大陆栅格这条占位 / 兜底路径。"""
    page = pyquest_page
    page.route("**/pyquest/assets/map/continent.webp*", lambda route: route.abort())  # 带 ?v= 查询串
    enter_map_webgl(page, pyquest_url)
    page.wait_for_function("PyQuestMap3D.state().baseTexture === 'svg'")
    for layer in ("clouds", "particles", "water", "flags"):
        assert map3d(page, f"setLayer('{layer}', false)") is True

    def compare(label: str) -> None:
        webgl = sample_stage_colors(page)
        page.evaluate("PyQuestMap3D.destroy()") # 同一视口原地落回 SVG：节点与视口都不动
        expect(page.locator(CANVAS)).to_have_count(0)
        expect(page.locator(CONTINENT)).to_be_visible()
        svg = sample_stage_colors(page)
        diffs = [max(abs(a - b) for a, b in zip(w, s)) for w, s in zip(webgl, svg) if w and s]
        close = sum(1 for d in diffs if d <= 24)
        assert len(diffs) >= 4, f"{label}: 视口内取样点太少 {len(diffs)}"
        assert close >= 0.75 * len(diffs), f"{label}: 只有 {close}/{len(diffs)} 个陆地取样点与 SVG 渲染同色（偏差 {sorted(diffs)}）"

    compare("细节视图")

    # 落回 SVG 后要再进一次地图才会重新挂 3D（图层开关跨进图记忆：仍全关）
    page.get_by_role("button", name="返回主菜单", exact=True).click()
    page.get_by_role("button", name="继续游戏", exact=True).click()
    page.wait_for_function("PyQuestMap3D.active === true")
    wait_view_settled(page)
    assert all(map3d(page, f"state().layers.{name}") is False for name in ("clouds", "particles", "water", "flags"))
    page.get_by_role("button", name="总览", exact=True).click()
    wait_view_settled(page)
    compare("总览")


def test_painted_map_from_art_ticket_becomes_base_with_its_own_anchors(pyquest_page: Page, pyquest_url: str) -> None:
    """#52 的 PyQuestArt 探测到手绘底图后调用 setBaseTexture：底图换成手绘图（'art'），旗帜 / 炊烟换成
    手绘图的锚点；水面 shader 只在岛屿轮廓之外起浪——手绘图里蓝色的港口陆地（岛内）纹丝不动。"""
    page = pyquest_page
    enter_map_webgl(page, pyquest_url)
    page.wait_for_function("PyQuestMap3D.state().baseTexture === 'art'")
    assert page.evaluate("PyQuestMap3D.setFlags(null)") == 6, "手绘底图自带一套 6 面旗帜的锚点"
    assert page.evaluate("PyQuestMap3D.setSmokePoints(null)") == 3
    for layer in ("clouds", "particles", "flags"):
        assert map3d(page, f"setLayer('{layer}', false)") is True  # 只留水面层，排除其它动态干扰
    page.get_by_role("button", name="总览", exact=True).click()
    wait_view_settled(page)
    assert_canvas_follows_view(page)

    harbor_land: list[tuple[int, int]] = [(820, 2150)]  # 港口渔村：手绘图里是蓝色陆地，远离节点卡片与地区名
    first = sample_stage_colors(page, harbor_land)[0]
    assert first is not None
    page.wait_for_timeout(900)  # 水面亮斑一直在游动
    second = sample_stage_colors(page, harbor_land)[0]
    assert first == second, "岛内陆地即使偏蓝也不得被水面 shader 当成海面"


def test_pan_and_overview_move_the_canvas_with_the_view(pyquest_page: Page, pyquest_url: str) -> None:
    """拖拽 / 滚轮 / 总览改变 map.js 的视口后，3D 场景的相机在同一帧内追到同一视口；
    画布像素尺寸 = 视口 CSS 尺寸 × pixelRatio（≤ 1.5），渲染帧持续推进。"""
    page = pyquest_page
    enter_map_webgl(page, pyquest_url)
    before = assert_canvas_follows_view(page)
    assert before["canvas"]["cssWidth"] == 1600 and before["canvas"]["cssHeight"] == 900
    assert 0 < before["canvas"]["pixelRatio"] <= 1.5
    assert before["canvas"]["width"] == round(1600 * before["canvas"]["pixelRatio"])
    assert before["canvas"]["height"] == round(900 * before["canvas"]["pixelRatio"])
    assert before["paused"] is False

    box = page.locator(f"{GAME} [data-pq-map-viewport]").bounding_box()
    assert box is not None
    start_x, start_y = box["x"] + box["width"] * 0.12, box["y"] + box["height"] * 0.4
    page.mouse.move(start_x, start_y)
    page.mouse.down()
    page.mouse.move(start_x, start_y + 160, steps=5)
    page.mouse.up()
    dragged = assert_canvas_follows_view(page)
    assert dragged["view"]["y"] < before["view"]["y"], "向下拖拽：相机随大陆上移"
    assert dragged["frames"] > before["frames"], "渲染循环在跑"

    page.mouse.move(start_x, start_y)
    page.mouse.wheel(0, -600)
    wheeled = assert_canvas_follows_view(page)
    assert wheeled["view"]["y"] < dragged["view"]["y"], "滚轮向上：相机继续上移"

    page.get_by_role("button", name="总览", exact=True).click()
    wait_view_settled(page)
    overview = assert_canvas_follows_view(page)
    assert overview["view"]["scale"] == pytest.approx(900 / 4320, abs=0.005)
    assert overview["camera"]["zoom"] == pytest.approx(900 / 4320, abs=0.005)
    assert overview["canvas"]["width"] == before["canvas"]["width"], "总览不改变画布像素尺寸，只改相机"
    assert map3d(page, "active") is True


# ---------------------------------------------------------------- 动效减弱：SVG


def test_system_reduced_motion_keeps_svg_map_and_skips_three(pyquest_page: Page, pyquest_url: str, network_log: list[str]) -> None:
    """prefers-reduced-motion：根本不建画布、不下载 Three.js；SVG 大陆照常总览。"""
    pyquest_page.emulate_media(reduced_motion="reduce")
    start_game(pyquest_page, pyquest_url)
    expect(pyquest_page.locator(CONTINENT)).to_be_visible()
    expect(pyquest_page.locator(CANVAS)).to_have_count(0)
    assert map3d(pyquest_page, "active") is False
    pyquest_page.get_by_role("button", name="总览", exact=True).click()
    _, _, scale = read_view(pyquest_page)
    assert scale < 0.5
    assert [u for u in network_log if "three.min.js" in u] == []


def test_user_reduced_motion_toggle_swaps_canvas_and_svg_in_place(pyquest_page: Page, pyquest_url: str, network_log: list[str]) -> None:
    """在 3D 地图上通过标题栏设置开启动效减弱：画布当场干净拆掉、SVG 大陆回来；
    关掉动效减弱又在原地挂回 3D——两次都用同一份 Three.js。"""
    page = pyquest_page
    enter_map_webgl(page, pyquest_url)
    page.locator(f"{GAME} [data-pq-settings]").click()
    dialog = page.get_by_role("dialog", name="设置", exact=True)
    switch = dialog.get_by_role("checkbox", name="动效减弱", exact=True)
    switch.check()
    page.wait_for_function("PyQuestMap3D.active === false")
    expect(page.locator(CANVAS)).to_have_count(0)
    expect(page.locator(CONTINENT)).to_be_visible()
    expect(page.locator(f"{GAME} .pq-map")).not_to_have_class(re.compile(r"\bis-webgl\b"))

    switch.uncheck()
    page.wait_for_function("PyQuestMap3D.active === true")
    expect(page.locator(CANVAS)).to_have_count(1)
    expect(page.locator(f"{GAME} .pq-map")).to_have_class(re.compile(r"\bis-webgl\b"))
    page.keyboard.press("Escape")
    assert_canvas_follows_view(page)
    assert len([u for u in network_log if "three.min.js" in u]) == 1


# ---------------------------------------------------------------- 动态层 / 视差 / 底图接口（#52 用）


LAYERS = ("water", "clouds", "particles", "flags", "parallax")


def test_layers_toggle_and_base_texture_swap(pyquest_page: Page, pyquest_url: str) -> None:
    """五个动态层默认全开；setLayer 即时开关并跨进图记忆；setBaseTexture 换掉底图而相机契约不变，
    加载失败 reject 且保留原图；未知底图不带旗帜 / 炊烟锚点，setFlags / setSmokePoints 可显式给出；
    resetBaseTexture 回到默认底图（#52 手绘图或 SVG）与它的锚点。"""
    page = pyquest_page
    enter_map_webgl(page, pyquest_url)
    assert all(map3d(page, f"state().layers.{name}") for name in LAYERS), "默认全开"
    assert map3d(page, "state().baseTexture") in ("svg", "art"), "缺省底图：手绘大陆（#52）或其 SVG 占位"

    assert map3d(page, "setLayer('clouds', false)") is True
    assert map3d(page, "setLayer('water', false)") is True
    assert map3d(page, "state().layers.clouds") is False and map3d(page, "state().layers.water") is False
    assert map3d(page, "state().layers.flags") is True
    assert map3d(page, "setLayer('volcano', true)") is False, "未知图层名拒绝"

    # 底图换成 4×6 的纯色 PNG（模拟另一张手绘大陆）：契约不变、节点不动；未知底图不带旗帜 / 炊烟
    data_url = page.evaluate(
        """() => { const c = document.createElement('canvas'); c.width = 4; c.height = 6;
                   const x = c.getContext('2d'); x.fillStyle = '#3aa7b8'; x.fillRect(0, 0, 4, 6); return c.toDataURL(); }"""
    )
    w01_before = node(page, "w01").bounding_box()
    assert page.evaluate("url => PyQuestMap3D.setBaseTexture(url)", data_url) is True
    assert map3d(page, "state().baseTexture") == "custom"
    assert page.evaluate("PyQuestMap3D.setFlags(null)") == 0 and page.evaluate("PyQuestMap3D.setSmokePoints(null)") == 0
    assert_canvas_follows_view(page)
    assert node(page, "w01").bounding_box() == w01_before

    missing = page.evaluate("() => PyQuestMap3D.setBaseTexture('/courses-wiki/__no_such_map__.png').then(() => 'resolved', e => 'rejected')")
    assert missing == "rejected"
    assert map3d(page, "state().baseTexture") == "custom", "换图失败保留原图"

    assert page.evaluate("() => PyQuestMap3D.setFlags([{ x: 100, y: 100 }, { x: 200, y: 200, color: '#f00' }, null])") == 2
    assert page.evaluate("() => PyQuestMap3D.setFlags([])") == 0
    assert page.evaluate("() => PyQuestMap3D.setSmokePoints([[10, 20], [30], null, [50, 60]])") == 2

    # 覆盖底图跨进图记忆：回主菜单再进来仍是它（#52 每次进图报的默认底图不覆盖程序化设置）
    page.get_by_role("button", name="返回主菜单", exact=True).click()
    page.get_by_role("button", name="继续游戏", exact=True).click()
    page.wait_for_function("PyQuestMap3D.active === true")
    assert map3d(page, "state().layers.clouds") is False and map3d(page, "state().layers.water") is False
    assert map3d(page, "state().layers.particles") is True
    assert map3d(page, "state().baseTexture") == "custom"
    assert_canvas_follows_view(page)

    # 清掉覆盖：回到默认底图与它的锚点
    assert page.evaluate("() => PyQuestMap3D.resetBaseTexture()") is True
    assert map3d(page, "state().baseTexture") in ("svg", "art")
    assert page.evaluate("PyQuestMap3D.setFlags(null)") == 6 and page.evaluate("PyQuestMap3D.setSmokePoints(null)") == 3


def test_pointer_parallax_moves_only_floating_layers(pyquest_page: Page, pyquest_url: str) -> None:
    """指针在视口内移动 → 浮层视差趋向 ±12 舞台像素，回到中心归零；底图与节点位置分毫不动；
    关掉 parallax 图层后指针不再影响任何东西。"""
    page = pyquest_page
    enter_map_webgl(page, pyquest_url)
    w01_before = node(page, "w01").bounding_box()
    box = page.locator(f"{GAME} [data-pq-map-viewport]").bounding_box()
    assert box is not None
    # 舞台四角是 20px 圆角：指针位置内缩 12px（仍在圆角内），落在视口内而不是框架上；
    # 视差平滑趋近 ±12px（渐近），阈值取 10.5px
    page.mouse.move(box["x"] + box["width"] - 12, box["y"] + box["height"] - 12)
    page.wait_for_function("Math.abs(PyQuestMap3D.state().parallax.x) > 10.5 && Math.abs(PyQuestMap3D.state().parallax.y) > 10.5")
    assert node(page, "w01").bounding_box() == w01_before, "节点由 map.js 定位，视差绝不碰它们"
    assert_canvas_follows_view(page)
    page.mouse.move(box["x"] + box["width"] * 0.5, box["y"] + box["height"] * 0.5)
    page.wait_for_function("Math.abs(PyQuestMap3D.state().parallax.x) < 0.5 && Math.abs(PyQuestMap3D.state().parallax.y) < 0.5")
    page.mouse.move(box["x"] + 12, box["y"] + 12)
    page.wait_for_function("PyQuestMap3D.state().parallax.x < -10.5 && PyQuestMap3D.state().parallax.y < -10.5")

    page.evaluate("PyQuestMap3D.setLayer('parallax', false)")
    page.mouse.move(box["x"] + box["width"] * 0.9, box["y"] + box["height"] * 0.9)
    page.wait_for_timeout(300)
    assert map3d(page, "state().parallax") == {"x": 0, "y": 0}


# ---------------------------------------------------------------- 暂停


HIDDEN_CONTROL = """
(() => {
  // 让 document.hidden 可由测试控制（真实浏览器里只有标签页切走才会变）
  Object.defineProperty(Document.prototype, "hidden", { configurable: true, get() { return window.__pqHidden === true; } });
  Object.defineProperty(Document.prototype, "visibilityState", { configurable: true, get() { return window.__pqHidden ? "hidden" : "visible"; } });
})();
"""


def test_rendering_pauses_when_hidden_or_offscreen_and_resumes(pyquest_page: Page, pyquest_url: str) -> None:
    """document.hidden 或舞台离屏时停掉渲染帧（帧计数不再增长）；回来后继续，且相机仍对齐视口。"""
    page = pyquest_page
    page.add_init_script(HIDDEN_CONTROL)
    enter_map_webgl(page, pyquest_url)
    assert map3d(page, "state().paused") is False
    f0 = map3d(page, "state().frames")
    page.wait_for_function(f"PyQuestMap3D.state().frames > {f0 + 3}")

    page.evaluate("window.__pqHidden = true; document.dispatchEvent(new Event('visibilitychange'))")
    page.wait_for_function("PyQuestMap3D.state().paused === true")
    f1 = map3d(page, "state().frames")
    page.wait_for_timeout(400)
    assert map3d(page, "state().frames") == f1, "隐藏期间不渲染"

    page.evaluate("window.__pqHidden = false; document.dispatchEvent(new Event('visibilitychange'))")
    page.wait_for_function(f"PyQuestMap3D.state().paused === false && PyQuestMap3D.state().frames > {f1}")
    assert_canvas_follows_view(page)

    stage = page.locator(f"{GAME} .pq-stage")
    original = stage.evaluate("el => el.style.transform")
    stage.evaluate("el => { el.style.transform = 'translateY(3000px)'; }")
    page.wait_for_function("PyQuestMap3D.state().paused === true", timeout=5000)
    f2 = map3d(page, "state().frames")
    page.wait_for_timeout(300)
    assert map3d(page, "state().frames") == f2, "离屏期间不渲染"
    stage.evaluate("(el, t) => { el.style.transform = t; }", original)
    page.wait_for_function(f"PyQuestMap3D.state().paused === false && PyQuestMap3D.state().frames > {f2}")
    assert_canvas_follows_view(page)


# ---------------------------------------------------------------- 即时导航：上下文不泄漏


def test_repeated_entries_via_instant_navigation_leak_no_contexts_and_load_three_once(
    pyquest_page: Page, pyquest_server: str, network_log: list[str]
) -> None:
    """从课程页经侧栏即时进入游戏，再后退 / 前进 5 次：每次离开画布干净拆除、PyQuestMap3D.active 为 false、
    文档里没有孤儿画布；每个 WebGL 上下文创建后都被释放；整页只请求过一次 three.min.js。"""
    page = pyquest_page
    page.add_init_script(INSTRUMENT_WEBGL)
    page.set_default_navigation_timeout(30_000)
    page.set_default_timeout(30_000)  # 后退 / 前进的 popstate 与异步销毁在负载下可能慢：条件等待本身不变，只给足预算
    # 不等 networkidle：Material 页面的外围资源（字体 / GitHub API）可能长时间挂着，
    # 这里只需要即时导航就绪（document$ 由 Material 的脚本建立）
    page.goto(f"{pyquest_server}python/introduction/")
    page.wait_for_function("window.document$ !== undefined")
    page.get_by_role("link", name="蟒蛇远征 · 闯关", exact=True).click()
    page.wait_for_function("location.pathname === '/courses-wiki/pyquest/'")
    expect(page.locator(f"{GAME} .pq-titlebar")).to_be_visible()
    page.get_by_role("button", name="开始游戏", exact=True).click()
    page.wait_for_function("PyQuestMap3D.active === true")
    expect(page.locator(CANVAS)).to_have_count(1)

    def leave_via_menu() -> None:
        page.get_by_role("button", name="返回主菜单", exact=True).click()
        page.wait_for_function("PyQuestMap3D.active === false")
        expect(page.locator(CANVAS)).to_have_count(0)

    leave_via_menu()
    for _ in range(5):
        page.go_back()
        page.wait_for_function("location.pathname === '/courses-wiki/python/introduction/'")
        # 即时导航的销毁是异步的（document$ → setTimeout(boot)），等它落定再查
        page.wait_for_function("PyQuestGame.active === null && PyQuestMap3D.active === false")
        assert page.evaluate("document.querySelectorAll('canvas.pq-map__canvas').length") == 0, "孤儿画布必须随场景一起移除"

        page.go_forward()
        page.wait_for_function("location.pathname === '/courses-wiki/pyquest/'")
        expect(page.locator(f"{GAME} .pq-titlebar")).to_have_count(1)
        page.get_by_role("button", name="继续游戏", exact=True).click()
        page.wait_for_function("PyQuestMap3D.active === true")
        expect(page.locator(CANVAS)).to_have_count(1)
        leave_via_menu()

    # 上下文账本：探测 1 + 首次进图 1 + 5 次重返 5，全部已释放（forceContextLoss / lose_context 各自触发 lost 事件）
    page.wait_for_function("window.__pqWebgl.lost === window.__pqWebgl.created")
    ledger = page.evaluate("window.__pqWebgl")
    assert ledger == {"created": 7, "lost": 7}, f"WebGL 上下文账本 {ledger}"
    assert len([u for u in network_log if "three.min.js" in u]) == 1, "同一页面反复进图只请求一份 Three.js"
    assert len([u for u in network_log if "/javascripts/pyquest/map3d.js" in u]) == 1, "模块脚本只执行一次"
