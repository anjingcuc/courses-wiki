"""T11 · Three.js 地图渲染器（v2 · 真实 3D 大陆，ADR-0004）：WebGL 可用时，地图在 HTML 节点叠层之下挂一张
Three.js 画布，画的是有起伏的大陆——高度图地形 + 卡通光照 + 阴影 + 雾；
相机由 PyQuestMap 的视口 {x, y, scale} 驱动（焦点 = 视图中心落在地形上的点，俯角随缩放在 38°/55° 间插值）。
相机是真正的透视相机（PerspectiveCamera 35°，Spec c1）：近大远小，DOM 节点每帧由 map.js 经
PyQuestMap3D.project(anchorAt(wx, wy)) 投影到舞台像素、踩在地形锚点上；data-pq-view 仍是地面平面的
卷动 / 缩放契约（视图中心 = 焦点）。
动效减弱（系统偏好 prefers-reduced-motion 或设置开关）去掉的是动效、不是 3D 渲染器：场景照常挂载，但转为
静态——动画时钟冻结（云 / 水 / 旗 / 炊烟 / 萤火 / 鸟不再动）、没有连续渲染循环（只在视图 / 尺寸 / 贴图 /
图层变化时按需重绘）、镜头即时落位；state().reduced 为 true，运行中切换开关在原地动画 ↔ 静态，不重建场景。
只有 WebGL 不可用才落回 SVG 浮雕，节点回到仿射公式 ((wx − x)·scale, (wy − y)·scale)。

接缝（工单已约定）：只通过构建后的 site/ 在真实浏览器里驱动玩家可见的 UI，并以公开的
window.PyQuestMap3D 接口（active / state / heightAt / anchorAt / project / setLayer / setFlags /
setSmokePoints / setReduced）与 PyQuestMap 的公开视口读取做断言；不碰模块内部。
"""

from __future__ import annotations

import re
from pathlib import Path

import pytest
from playwright.sync_api import Page, expect

from test_08_map import GAME, node, read_view, wait_view_settled


pytestmark = pytest.mark.pyquest

CANVAS = f"{GAME} .pq-map canvas.pq-map__canvas"
CONTINENT = f"{GAME} svg.pq-map__continent"
STAGE_W, STAGE_H = 1600, 900  # 舞台逻辑像素（GDD §4）
SCREENSHOTS = Path(__file__).parent.parent.parent / "test-results" / "screenshots"
MB = 1024 * 1024

# 三维库：主题层 import map（overrides/main.html）把裸模块名 "three" 解析到站点本地的 ES Modules
# javascripts/vendor/three/three.module.min.js（r185，与智域守望共用同一份）——它再导入同目录的 three.core.min.js；
# 模块映射缓存后同一文档只请求一次，反复进图 / 对象空间演示都不再下载
THREE_MODULE = "/javascripts/vendor/three/three.module.min.js"


def three_requests(network_log: list[str]) -> list[str]:
    """页面对三维库入口模块的请求（test_32 / test_33 的上下文账本用例共用）。"""
    return [url for url in network_log if url.endswith(THREE_MODULE)]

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


def open_game(page: Page, pyquest_url: str, query: str = "") -> None:
    """打开挂载页并等模块就绪。不等 load / networkidle：站点外壳的字体与 GitHub API 请求
    可能长时间挂着，而游戏挂载只取决于加载器把模块注入完毕。"""
    page.set_default_navigation_timeout(30_000)  # 导航耗时随机器负载（软件渲染）波动，逻辑等待仍用夹具的 10s
    page.goto(pyquest_url + query, wait_until="domcontentloaded")
    expect(page.locator(f"{GAME} .pq-titlebar")).to_be_visible()
    page.wait_for_function("window.PyQuestMap3D !== undefined && window.PyQuestMap !== undefined")


def start_game(page: Page, pyquest_url: str, query: str = "") -> None:
    """从主菜单进入地图：新档案是「开始游戏」，同源已有档案（另一页开过局）则是「继续游戏」。"""
    open_game(page, pyquest_url, query)
    page.get_by_role("button", name=re.compile(r"^(开始|继续)游戏$")).click()
    expect(page.get_by_role("region", name="地图", exact=True)).to_be_visible()


def enter_map_webgl(page: Page, pyquest_url: str, query: str = "") -> None:
    """进入地图，等 3D 场景挂好且镜头（视口动画 + 相机俯角缓动）落定。"""
    start_game(page, pyquest_url, query)
    page.wait_for_function("window.PyQuestMap3D && PyQuestMap3D.active === true")
    expect(page.locator(CANVAS)).to_have_count(1)
    wait_camera_settled(page)
    return read_view(page)


def map3d(page: Page, expression: str = "state()"):
    return page.evaluate(f"window.PyQuestMap3D.{expression}")


def wait_camera_settled(page: Page) -> None:
    """等 map.js 的视口动画结束且相机俯角缓动落定（state().camera.flying 为 false）。"""
    page.wait_for_function("selector => !document.querySelector(selector).hasAttribute('data-pq-anim')", arg=f"{GAME} .pq-map")
    page.wait_for_function("PyQuestMap3D.state().camera && PyQuestMap3D.state().camera.flying === false", timeout=15_000)
    page.wait_for_timeout(60)  # 最后一帧把状态写出后留一帧给布局稳定


# 节点的「脚下点」：细节模式卡片悬在点上方 44px（舞台像素），远景模式收成徽章、中心即脚下点；
# 全部换算成地图区域（section.pq-map）的逻辑像素——与 PyQuestMap3D.project 的舞台像素同一坐标系
NODE_FEET_JS = """selector => {
  const section = document.querySelector(selector), sr = section.getBoundingClientRect();
  const k = sr.width / section.clientWidth, far = section.classList.contains('is-far');
  return Object.fromEntries([...section.querySelectorAll('.pq-node')].map(el => {
    const r = el.getBoundingClientRect();
    const x = (r.left + r.width / 2 - sr.left) / k;
    const y = far ? (r.top + r.height / 2 - sr.top) / k : (r.bottom - sr.top) / k + 44;
    return [el.getAttribute('data-pq-level'), [x, y]];
  }));
}"""


def node_feet(page: Page) -> dict[str, list[float]]:
    return page.evaluate(NODE_FEET_JS, f"{GAME} .pq-map")


def assert_camera_follows_view(page: Page) -> dict:
    """等相机追上 map.js 的视口：state().camera 的 (x, y) = 视图中心的大陆坐标、scale = 视口 scale。"""
    page.wait_for_function(
        """() => { const v = PyQuestMap.view(PyQuestGame.active), s = PyQuestMap3D.state();
            return s.active && s.view && v && s.view.x === v.x && s.view.y === v.y && s.view.scale === v.scale; }"""
    )
    state = map3d(page)
    view = state["view"]
    assert state["camera"]["scale"] == view["scale"]
    assert state["camera"]["x"] == pytest.approx(view["x"] + STAGE_W / 2 / view["scale"], abs=0.6)
    assert state["camera"]["y"] == pytest.approx(view["y"] + STAGE_H / 2 / view["scale"], abs=0.6)
    return state


def wait_textures_settled(page: Page) -> None:
    """等首帧之后异步加载的手绘材质与云图各就各位（静态模式下每张到位都会按需重绘一帧：量「空闲不渲染」前先等它们落定）。"""
    page.wait_for_function(
        """() => { const s = PyQuestMap3D.state(), d = s.textures.detail, k = s.sky.texture.status;
            return d.status !== 'procedural' && d.status !== 'loading' && d.mix >= 1 && k !== 'procedural' && k !== 'loading'; }""",
        timeout=30_000,
    )


# 节点脚下点与透视投影的偏差：脚下点与投影在同一次 evaluate 里读（指针停在节点上时视差还在收敛，分两次读会差一帧的相机位移）
PROJECTED_OFFSETS_JS = """selector => { const section = document.querySelector(selector), sr = section.getBoundingClientRect();
  const k = sr.width / section.clientWidth, far = section.classList.contains('is-far');
  return [...section.querySelectorAll('.pq-node')].map(el => {
    const r = el.getBoundingClientRect(), id = el.getAttribute('data-pq-level'), [wx, wy] = PyQuestCampaign.levelById(id).coordinate;
    const fx = (r.left + r.width / 2 - sr.left) / k, fy = far ? (r.top + r.height / 2 - sr.top) / k : (r.bottom - sr.top) / k + 44;
    const p = PyQuestMap3D.project(PyQuestMap3D.anchorAt(wx, wy));
    return { id, dx: fx - p.x, dy: fy - p.y }; }); }"""


def assert_nodes_on_projected_anchors(page: Page, label: str) -> int:
    """16 个 DOM 节点的脚下点与各自地形锚点经透视相机的投影相差 ≤ 3px（节点跟着真实透视走）；返回节点数。"""
    result = page.evaluate(PROJECTED_OFFSETS_JS, f"{GAME} .pq-map")
    assert len(result) == 16
    worst = max(max(abs(item["dx"]), abs(item["dy"])) for item in result)
    assert worst <= 3, f"{label}: 节点脚下点与透视投影偏差 {worst:.2f}px > 3px：{[i for i in result if max(abs(i['dx']), abs(i['dy'])) > 3]}"
    return len(result)


def assert_idle_frames_are_frozen(page: Page, label: str, ms: int = 600) -> dict:
    """静态模式的空闲契约：ms 毫秒内帧计数与动画时钟都不变；返回这段开始时的 state()。"""
    before = map3d(page, "state()")
    page.wait_for_timeout(ms)
    after = map3d(page, "state()")
    assert after["frames"] == before["frames"], f"{label}: 静态模式空闲时不渲染，帧计数 {before['frames']} → {after['frames']}"
    assert after["time"] == before["time"], f"{label}: 静态模式动画时钟冻结，time {before['time']} → {after['time']}"
    return before


def drag_map(page: Page) -> None:
    box = page.locator(f"{GAME} [data-pq-map-viewport]").bounding_box()
    assert box is not None
    start_x, start_y = box["x"] + box["width"] * 0.12, box["y"] + box["height"] * 0.4
    page.mouse.move(start_x, start_y)
    page.mouse.down()
    page.mouse.move(start_x, start_y + 160, steps=5)
    page.mouse.up()


# ---------------------------------------------------------------- WebGL 开：画布、节点对齐、地形锚点


def test_webgl_canvas_sits_behind_nodes_and_nodes_follow_the_perspective_camera(pyquest_page: Page, pyquest_url: str) -> None:
    """WebGL 开：画布挂在节点叠层之下（节点可点、画布不吃指针）；细节与总览两种视图里，16 个 DOM 节点的脚下点
    与各自地形锚点经透视相机的投影 PyQuestMap3D.project(anchorAt(wx, wy)) 相差 ≤ 3px（节点跟着真实透视走）；
    同一视口切回 SVG 模式（WebGL 关闭的第二页）时脚下点等于仿射公式 ((wx − x)·scale, (wy − y)·scale)（≤ 2px）。"""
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
    assert_nodes_on_projected_anchors(page, "细节视图")
    detail_view = read_view(page)

    # 总览：16 个节点都在舞台内，每个节点中心点命中元素就在节点内部（全部可点）
    region.get_by_role("button", name="总览", exact=True).click()
    wait_camera_settled(page)
    assert_nodes_on_projected_anchors(page, "总览") == 16
    hit = page.evaluate(
        """selector => [...document.querySelectorAll(selector)].map(el => {
            const r = el.getBoundingClientRect();
            const hit = document.elementFromPoint((r.left + r.right) / 2, (r.top + r.bottom) / 2);
            return !!hit && (hit === el || el.contains(hit));
        })""",
        f"{GAME} .pq-node",
    )
    assert all(hit), f"总览中 16 个节点都必须能接收点击，实际 {hit}"

    # 同一视口下再切回 SVG 模式比对：用 WebGL 关闭的第二页复现同样的确定性视口（data-pq-view 是两种渲染器共用的契约），
    # 那里的脚下点必须等于地面平面的仿射公式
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

    def check_affine(label: str) -> None:
        view = read_view(svg_page)
        result = svg_page.evaluate(
            """([feet, view]) => PyQuestCampaign.LEVELS.map(level => {
                const [wx, wy] = level.coordinate;
                return { id: level.id, dx: feet[level.id][0] - (wx - view[0]) * view[2], dy: feet[level.id][1] - (wy - view[1]) * view[2] };
            })""",
            [node_feet(svg_page), view],
        )
        for item in result:
            assert abs(item["dx"]) <= 2 and abs(item["dy"]) <= 2, f"{label} · {item['id']} SVG 节点位置与仿射公式偏差 ({item['dx']:.2f}, {item['dy']:.2f}) px"

    check_affine("细节视图")
    svg_page.get_by_role("button", name="总览", exact=True).click()
    wait_view_settled(svg_page)
    check_affine("总览")
    svg_page.close()
    assert errors == []


def test_perspective_camera_foreshortens_the_ground_and_keeps_the_focus_centred(pyquest_page: Page, pyquest_url: str) -> None:
    """真实透视（Spec c1）：projection = 'perspective'；地面上等距的三点（近 → 远）投影到舞台后，近处的间距大于远处
    （近大远小；正交相机下两者相等）；视图中心的地形锚点仍投影到舞台中心（视图中心 = 焦点）；锚点贴在地表上。
    细节与总览两种俯角都比。"""
    page = pyquest_page
    enter_map_webgl(page, pyquest_url)

    def check(label: str) -> None:
        result = page.evaluate(
            """() => { const s = PyQuestMap3D.state(), cam = s.camera, kz = cam.zScale, span = s.canvas.cssHeight / cam.scale / 6;
                // 地面平面 (y = 0) 上沿南北向等距的三点：焦点南 span（近，靠近相机）/ 焦点 / 焦点北 span（远）；span = 视口大陆高度的 1/6
                const ground = (wy) => PyQuestMap3D.project({ x: cam.x, y: 0, z: wy * kz });
                const south = ground(cam.y + span), centre = ground(cam.y), north = ground(cam.y - span);
                const near = Math.hypot(south.x - centre.x, south.y - centre.y), far = Math.hypot(centre.x - north.x, centre.y - north.y);
                const a = PyQuestMap3D.anchorAt(cam.x, cam.y), c = PyQuestMap3D.project(a);
                return { projection: cam.projection, tilt: cam.tilt, near, far, ratio: near / far, centre: [c.x, c.y], stage: [s.canvas.cssWidth, s.canvas.cssHeight],
                         anchor: [a.y, PyQuestMap3D.heightAt(a.x, a.z / kz)] }; }"""
        )
        assert result["projection"] == "perspective", result
        assert result["ratio"] > 1.15, f"{label}: 地面等距三点投影后近处间距应大于远处（近大远小），实际 {result['ratio']:.3f}"
        assert result["ratio"] < 3.5, f"{label}: 透视失真过强 {result['ratio']:.3f}"
        assert abs(result["centre"][0] - result["stage"][0] / 2) <= 1 and abs(result["centre"][1] - result["stage"][1] / 2) <= 1, f"{label}: 视图中心的锚点应投影到舞台中心 {result}"
        assert result["anchor"][0] == pytest.approx(result["anchor"][1], abs=1.5), f"{label}: 焦点锚点贴在地表上 {result}"

    check("细节视图")
    page.get_by_role("button", name="总览", exact=True).click()
    wait_camera_settled(page)
    check("总览")


def test_heightmap_matches_the_gdd_landmarks(pyquest_page: Page, pyquest_url: str) -> None:
    """高度图按 GDD §6 手工 authored：0–400 单位；北 / 东侧山脊、凯旋门立崖顶台地、港口在海平面、
    要塞踞山脊、魔导塔在孤峰（400）、龙巢是两道山脊之间的峡谷、外环是海、
    一条河从东北山中流经港口入海（沿程递减、河床低于两岸）。
    地貌以「显示位置」为准：anchorAt(x, y).y = 地图坐标 (x, y) 处看到的地表高度（视线落点）。"""
    page = pyquest_page
    enter_map_webgl(page, pyquest_url)
    at = lambda x, y: page.evaluate("([x, y]) => PyQuestMap3D.anchorAt(x, y).y", [x, y])  # noqa: E731
    raw = lambda x, y: page.evaluate("([x, y]) => PyQuestMap3D.heightAt(x, y)", [x, y])  # noqa: E731

    # 外环是海：四角与大陆之外的点都在海面之下；峰顶不超过 400
    assert all(raw(x, y) < 0 for x, y in [(20, 20), (2540, 20), (20, 4300), (2540, 4300), (60, 2650)]), "大陆外环是海"
    assert 395 <= at(1420, 1420) <= 400.5, "魔导塔孤峰 = 400，显示在地区中心"
    assert 150 <= at(1700, 1280) <= 380, "塔的邻居节点在孤峰山坡上"

    # 北 / 东侧山脊
    assert at(900, 300) > 200 and at(2200, 1200) > 220, "北 / 东侧山脊"
    # 凯旋门（W16，东北角）：崖顶台地——平、高；台地以南看到的是低地（陡崖）
    terrace = [at(1980 + dx, 260 + dy) for dx in (-50, 0, 50) for dy in (-50, 0, 50)]
    assert min(terrace) >= 295 and max(terrace) - min(terrace) <= 14, f"凯旋门台地平且高于 295 {sorted(terrace)}"
    assert at(1980, 600) <= at(1980, 260) - 100, "台地以南陡崖落到低地"

    # 港口在海平面；要塞踞山脊
    assert at(900, 2600) <= 6 and at(560, 2300) <= 12, "港口在海平面"
    assert at(1080, 1980) >= 180 and at(520, 2060) >= 170, "要塞踞山脊"

    # 龙巢：两道山脊夹一道峡谷
    north_ridge, south_ridge, floor = at(1400, 330), at(1400, 800), at(1400, 600)
    assert north_ridge >= 260 and south_ridge >= 260, "龙巢两侧山脊"
    assert floor <= 150 and floor <= north_ridge - 100 and floor <= south_ridge - 100, "龙巢峡谷底部远低于两侧山脊"

    # 河：沿程递减、河床低于两岸（取样点都在河道显示位置上）
    along = [at(2150, 1150), at(1600, 1800), at(1300, 2350), at(900, 2570)]
    assert all(a > b for a, b in zip(along, along[1:])), f"河从山中流经港口入海，沿程递减 {along}"
    assert along[-1] <= 8, "河在港口入海"
    river, bank_w, bank_e = at(1600, 1800), at(1470, 1800), at(1730, 1800)
    assert river <= min(bank_w, bank_e) - 15, f"河床低于两岸 {river} vs {bank_w}/{bank_e}"

    # 不可用 / 越界：大陆之外与画布之外都是海
    assert raw(-500, -500) < 0 and raw(9000, 9000) < 0


def test_webgl_unavailable_falls_back_to_svg_and_main_flow_still_works(pyquest_page: Page, pyquest_url: str, network_log: list[str]) -> None:
    """WebGL 关：不建画布、不下载 three，SVG 大陆照常卷动 / 总览 / 开面板；高度图仍可查询（纯数据）。"""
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
    assert three_requests(network_log) == [], "WebGL 不可用时连 Three.js 都不该下载"


# ---------------------------------------------------------------- 三维库：本地 r185 ES Modules，单次加载


def test_three_is_the_vendored_r185_module_requested_once_without_a_global(pyquest_page: Page, pyquest_url: str, network_log: list[str]) -> None:
    """三维库与智域守望共用同一份 r185：进图 2 次（回主菜单再继续）整页只请求一次入口模块 three.module.min.js（import map 解析）；
    PyQuestMap3D.loadThree() resolve 的是模块命名空间（原生对象空间演示经它拿到同一份 THREE），不再往 window.THREE 挂全局；
    三维库在控制台不发警告（PCFSoftShadowMap 已并入 PCFShadowMap：旧值会警告并自动降级，须直接用新值）。"""
    page = pyquest_page
    warnings: list[str] = []
    page.on("console", lambda message: warnings.append(message.text) if message.type == "warning" else None)
    enter_map_webgl(page, pyquest_url)
    page.get_by_role("button", name="返回主菜单", exact=True).click()
    page.wait_for_function("PyQuestMap3D.active === false")
    page.get_by_role("button", name="继续游戏", exact=True).click()
    page.wait_for_function("PyQuestMap3D.active === true")
    assert len(three_requests(network_log)) == 1, network_log
    assert page.evaluate("typeof window.THREE") == "undefined", "模块命名空间导入后不再需要 window.THREE 全局"
    assert page.evaluate("PyQuestMap3D.loadThree().then(T => [T.REVISION, typeof T.WebGLRenderer])") == ["185", "function"]
    assert [text for text in warnings if "THREE" in text] == [], f"三维库发出警告：{warnings}"


# ---------------------------------------------------------------- 视口驱动相机


def test_pan_and_overview_move_the_camera_with_the_view_and_tilt_changes(pyquest_page: Page, pyquest_url: str) -> None:
    """拖拽 / 滚轮 / 总览改变 map.js 的视口后，相机在同一帧内追到同一视口（焦点 = 视图中心）；
    缩放 = 推拉（总览相机更远）并在两档俯角间插值：细节 ≈ 38°、总览 ≈ 55°；
    画布像素尺寸 = 视口 CSS 尺寸 × pixelRatio（≤ 1.5），渲染帧持续推进并记录 fps。"""
    page = pyquest_page
    enter_map_webgl(page, pyquest_url)
    before = assert_camera_follows_view(page)
    assert before["camera"]["projection"] == "perspective" and before["camera"]["fov"] == 35
    assert before["canvas"]["cssWidth"] == 1600 and before["canvas"]["cssHeight"] == 900
    assert 0 < before["canvas"]["pixelRatio"] <= 1.5
    assert before["canvas"]["width"] == round(1600 * before["canvas"]["pixelRatio"])
    assert before["canvas"]["height"] == round(900 * before["canvas"]["pixelRatio"])
    assert before["paused"] is False
    assert before["view"]["scale"] == pytest.approx(1, abs=0.01)
    assert before["camera"]["tilt"] == pytest.approx(38, abs=0.6), "细节俯角 38°"

    box = page.locator(f"{GAME} [data-pq-map-viewport]").bounding_box()
    assert box is not None
    start_x, start_y = box["x"] + box["width"] * 0.12, box["y"] + box["height"] * 0.4
    page.mouse.move(start_x, start_y)
    page.mouse.down()
    page.mouse.move(start_x, start_y + 160, steps=5)
    page.mouse.up()
    dragged = assert_camera_follows_view(page)
    assert dragged["view"]["y"] < before["view"]["y"], "向下拖拽：相机随大陆上移"
    assert dragged["frames"] > before["frames"], "渲染循环在跑"

    page.mouse.move(start_x, start_y)
    page.mouse.wheel(0, -600)
    wheeled = assert_camera_follows_view(page)
    assert wheeled["view"]["y"] < dragged["view"]["y"], "滚轮向上：相机继续上移"

    page.get_by_role("button", name="总览", exact=True).click()
    wait_camera_settled(page)
    overview = assert_camera_follows_view(page)
    assert overview["view"]["scale"] == pytest.approx(900 / 4320, abs=0.005)
    assert overview["camera"]["tilt"] == pytest.approx(55, abs=0.6), "总览俯角 55°"
    assert overview["camera"]["tilt"] > before["camera"]["tilt"] + 10, "总览与细节的俯角必须不同"
    assert overview["camera"]["dolly"] > before["camera"]["dolly"] * 3, "总览 = 相机推远"
    assert overview["canvas"]["width"] == before["canvas"]["width"], "总览不改变画布像素尺寸，只改相机"
    assert overview["fps"] > 0 and overview["drawCalls"] > 0
    assert map3d(page, "active") is True


# ---------------------------------------------------------------- 飞行动画


def test_fly_to_on_open_and_on_node_focus_moves_the_camera_then_settles(pyquest_page: Page, pyquest_url: str) -> None:
    """进地图：相机从总览角度飞到前沿（state().camera.flying 为 true，落定后 false，俯角到 38°、缩放到细节）；
    总览中点击已解锁节点（Spec a3）：相机先飞到该节点（1.2 s，焦点 = 该节点的大陆坐标），飞行落定后面板才打开，
    Esc 照常关闭并把焦点还给节点。动效减弱时不飞、直接静态落位（见下）。"""
    page = pyquest_page
    start_game(page, pyquest_url)
    page.wait_for_function("PyQuestMap3D.active === true")
    assert map3d(page, "state().camera.flying") is True, "刚进地图相机在飞"
    opening = map3d(page, "state().camera")
    wait_camera_settled(page)
    settled = map3d(page, "state().camera")
    assert settled["flying"] is False
    assert settled["scale"] == pytest.approx(1, abs=0.01) and settled["tilt"] == pytest.approx(38, abs=0.6)
    assert opening["tilt"] > settled["tilt"] + 8, "飞行从更俯视的角度开始，落定后压到细节俯角"
    # 进图飞行 = 视图动画（map.js，1.1 s）+ 相机俯角缓动（1.2 s）；场景挂得慢时视图动画可能已结束，
    # 但俯角飞行一定发生过——四项里至少一项在飞行中变化
    assert (settled["x"], settled["y"], settled["scale"], settled["tilt"]) != (opening["x"], opening["y"], opening["scale"], opening["tilt"]), "飞行中相机在移动（焦点 / 缩放 / 俯角）"

    page.get_by_role("button", name="总览", exact=True).click()
    wait_camera_settled(page)
    node(page, "w01").click()  # 总览中点击已解锁节点：退出总览、飞到该节点，落定后才开面板
    page.wait_for_function("PyQuestMap3D.state().camera.flying === true")
    expect(page.get_by_role("dialog")).to_have_count(0), "飞行中还没落定：面板尚未打开"
    page.wait_for_function("!document.querySelector('[data-pyquest-game] .pq-map').hasAttribute('data-pq-anim')")
    expect(page.get_by_role("dialog", name="W01 · 导论 · AI 时代为什么学编程", exact=True)).to_be_visible()
    wait_camera_settled(page)
    page.keyboard.press("Escape")
    final = map3d(page, "state().camera")
    assert final["flying"] is False
    # W01 离西缘只有 420 单位：视图在 x 方向夹紧（左上角 0），纵向同样在南缘夹紧
    assert final["x"] == pytest.approx(800, abs=1) and 3800 <= final["y"] <= 3960, "焦点落在 W01（西缘 / 南缘夹紧）"
    assert final["scale"] == pytest.approx(1, abs=0.01) and final["tilt"] == pytest.approx(38, abs=0.6)
    expect(node(page, "w01")).to_be_focused()


# ---------------------------------------------------------------- 动效减弱：静态 3D（去掉的是动效，不是渲染器）


def test_system_reduced_motion_renders_a_static_3d_scene(pyquest_page: Page, pyquest_url: str, network_log: list[str]) -> None:
    """prefers-reduced-motion（系统偏好）：3D 大陆照常挂载——画布在、is-webgl、透视相机、节点仍踩在投影锚点上（≤ 3px），
    但场景是静态的：state().reduced 为 true，进图没有相机飞行；手绘材质 / 云图到位后空闲 600 ms 帧计数不涨、
    动画时钟冻结；拖拽与总览各按需重绘（帧计数上涨，相机即时追上视口、节点重新对齐）。Three.js 照常只请求一份。"""
    page = pyquest_page
    page.emulate_media(reduced_motion="reduce")
    start_game(page, pyquest_url)
    page.wait_for_function("PyQuestMap3D.active === true")
    expect(page.locator(CANVAS)).to_have_count(1)
    expect(page.locator(f"{GAME} .pq-map")).to_have_class(re.compile(r"\bis-webgl\b"))
    state = map3d(page, "state()")
    assert state["reduced"] is True, state
    assert state["camera"]["projection"] == "perspective"
    assert state["camera"]["flying"] is False and state["camera"]["entryFly"] is False, "静态模式：进图没有相机飞行，俯角直接落在细节档"
    assert state["camera"]["tilt"] == pytest.approx(38, abs=0.6)
    wait_textures_settled(page)
    assert_nodes_on_projected_anchors(page, "静态 · 细节视图")
    idle = assert_idle_frames_are_frozen(page, "静态 · 细节视图")

    drag_map(page)
    page.wait_for_function(f"PyQuestMap3D.state().frames > {idle['frames']}")
    dragged = assert_camera_follows_view(page)
    assert dragged["view"]["y"] < idle["view"]["y"], "向下拖拽：相机随大陆上移"
    assert_nodes_on_projected_anchors(page, "静态 · 拖拽后")

    page.get_by_role("button", name="总览", exact=True).click()
    page.wait_for_function(f"PyQuestMap3D.state().frames > {dragged['frames']}")
    overview = assert_camera_follows_view(page)
    assert overview["view"]["scale"] == pytest.approx(900 / 4320, abs=0.005)
    assert overview["camera"]["tilt"] == pytest.approx(55, abs=0.6), "总览俯角即时落在 55°"
    assert_nodes_on_projected_anchors(page, "静态 · 总览") == 16
    assert_idle_frames_are_frozen(page, "静态 · 总览")
    assert len(three_requests(network_log)) == 1, "Three.js 照常只请求一份"


def test_webgl_unavailable_under_reduced_motion_still_falls_back_to_svg(pyquest_page: Page, pyquest_url: str) -> None:
    """SVG 浮雕只给 WebGL 不可用：动效减弱 + WebGL 关闭时没有画布、SVG 大陆照常（高度图仍可查询）。"""
    pyquest_page.emulate_media(reduced_motion="reduce")
    pyquest_page.add_init_script(NO_WEBGL)
    start_game(pyquest_page, pyquest_url)
    expect(pyquest_page.locator(CONTINENT)).to_be_visible()
    expect(pyquest_page.locator(CANVAS)).to_have_count(0)
    assert map3d(pyquest_page, "active") is False
    assert map3d(pyquest_page, "heightAt(900, 300)") > 0


def test_user_reduced_motion_toggle_switches_static_and_animated_3d_in_place(pyquest_page: Page, pyquest_url: str, network_log: list[str]) -> None:
    """系统偏好关闭、在 3D 地图上通过标题栏设置开启动效减弱：同一个场景原地切成静态（state().reduced 为 true）——
    还是同一张画布、没有第二次挂载（WebGL 上下文账本不变）、SVG 大陆不回来；空闲 600 ms 不渲染、节点仍踩在投影锚点上；
    关掉动效减弱又原地恢复动画（帧计数与动画时钟再次推进）。两次都用同一份 Three.js。"""
    page = pyquest_page
    page.add_init_script(INSTRUMENT_WEBGL)
    enter_map_webgl(page, pyquest_url)
    wait_textures_settled(page)
    assert map3d(page, "state().reduced") is False
    page.evaluate("window.__pqCanvas = document.querySelector('[data-pyquest-game] canvas.pq-map__canvas')")
    ledger = page.evaluate("window.__pqWebgl")
    assert ledger["created"] == 2, f"探测 1 + 场景 1：{ledger}"  # 探测用的上下文已归还（lost 1），场景的在
    f0 = map3d(page, "state().frames")
    page.wait_for_function(f"PyQuestMap3D.state().frames > {f0 + 2}")

    page.locator(f"{GAME} [data-pq-settings]").click()
    switch = page.get_by_role("dialog", name="设置", exact=True).get_by_role("checkbox", name="动效减弱", exact=True)
    switch.check()
    page.wait_for_function("PyQuestMap3D.state().reduced === true")
    expect(page.locator(CANVAS)).to_have_count(1)
    expect(page.locator(f"{GAME} .pq-map")).to_have_class(re.compile(r"\bis-webgl\b"))
    assert page.evaluate("window.__pqCanvas === document.querySelector('[data-pyquest-game] canvas.pq-map__canvas') && window.__pqCanvas.isConnected"), "原地切换：还是同一张画布"
    assert page.locator(CONTINENT).evaluate("el => getComputedStyle(el).visibility") == "hidden", "SVG 大陆不回来"
    wait_textures_settled(page)
    assert_nodes_on_projected_anchors(page, "开关动效减弱后")
    idle = assert_idle_frames_are_frozen(page, "动效减弱（设置开关）")

    switch.uncheck()
    page.wait_for_function("PyQuestMap3D.state().reduced === false")
    page.wait_for_function(f"PyQuestMap3D.state().frames > {idle['frames']}")
    page.wait_for_function(f"PyQuestMap3D.state().time > {idle['time'] + 0.3}")
    assert_camera_follows_view(page)
    page.keyboard.press("Escape")
    assert page.evaluate("window.__pqWebgl") == ledger, "原地切换不新建、不丢失 WebGL 上下文"
    assert len(three_requests(network_log)) == 1, "Three.js 照常只请求一份"


def test_os_reduced_motion_change_at_runtime_flips_static_and_animated_in_place(pyquest_page: Page, pyquest_url: str) -> None:
    """系统偏好 prefers-reduced-motion 在地图显示期间切换（不重载页面）：场景原地在动画 ↔ 静态之间切换，
    不拆画布；切回 no-preference 后动画时钟与渲染循环继续。"""
    page = pyquest_page
    enter_map_webgl(page, pyquest_url)
    wait_textures_settled(page)
    assert map3d(page, "state().reduced") is False
    page.evaluate("window.__pqCanvas = document.querySelector('[data-pyquest-game] canvas.pq-map__canvas')")
    wait_camera_settled(page)
    page.emulate_media(reduced_motion="reduce")
    page.wait_for_function("PyQuestMap3D.state().reduced === true")
    expect(page.locator(CANVAS)).to_have_count(1)
    assert page.evaluate("window.__pqCanvas === document.querySelector('[data-pyquest-game] canvas.pq-map__canvas') && window.__pqCanvas.isConnected")
    idle = assert_idle_frames_are_frozen(page, "系统偏好切到 reduce")

    page.emulate_media(reduced_motion="no-preference")
    page.wait_for_function("PyQuestMap3D.state().reduced === false")
    page.wait_for_function(f"PyQuestMap3D.state().frames > {idle['frames']}")
    page.wait_for_function(f"PyQuestMap3D.state().time > {idle['time'] + 0.3}")
    assert page.evaluate("window.__pqCanvas === document.querySelector('[data-pyquest-game] canvas.pq-map__canvas') && window.__pqCanvas.isConnected")
    assert map3d(page, "active") is True


# ---------------------------------------------------------------- 动态层 / 视差


LAYERS = ("water", "clouds", "particles", "flags", "parallax")


def test_layers_toggle_and_remember_across_entries(pyquest_page: Page, pyquest_url: str) -> None:
    """五个动态层默认全开；setLayer 即时开关并跨进图记忆；缺省旗帜是 8 面地区旗，setFlags / setSmokePoints 可显式给出锚点。
    （真实 3D 大陆没有底图可换：state().baseTexture 恒为 'terrain'，没有 setBaseTexture 接口——手绘底图已随 #69 退出。）"""
    page = pyquest_page
    enter_map_webgl(page, pyquest_url)
    assert all(map3d(page, f"state().layers.{name}") for name in LAYERS), "默认全开"
    assert map3d(page, "state().baseTexture") == "terrain", "底图就是地形本身"
    assert page.evaluate("typeof PyQuestMap3D.setBaseTexture") == "undefined", "真实 3D 大陆不再有底图接口（死代码已删）"

    assert map3d(page, "setLayer('clouds', false)") is True
    assert map3d(page, "setLayer('water', false)") is True
    assert map3d(page, "state().layers.clouds") is False and map3d(page, "state().layers.water") is False
    assert map3d(page, "state().layers.flags") is True
    assert map3d(page, "setLayer('volcano', true)") is False, "未知图层名拒绝"
    w01_before = node(page, "w01").bounding_box()
    camera_before = map3d(page, "state().camera")
    assert map3d(page, "state().baseTexture") == "terrain"

    assert page.evaluate("() => PyQuestMap3D.setFlags([{ x: 100, y: 100 }, { x: 200, y: 200, color: '#f00' }, null])") == 2
    assert page.evaluate("() => PyQuestMap3D.setFlags([])") == 0
    assert page.evaluate("() => PyQuestMap3D.setSmokePoints([[10, 20], [30], null, [50, 60]])") == 2
    assert page.evaluate("PyQuestMap3D.setFlags(null)") == 8, "缺省：8 面地区旗"
    assert page.evaluate("PyQuestMap3D.setSmokePoints(null)") == 3
    assert node(page, "w01").bounding_box() == w01_before, "旗帜 / 炊烟锚点不影响节点"
    assert map3d(page, "state().camera") == camera_before

    # 图层开关跨进图记忆：回主菜单再进来仍是它
    page.get_by_role("button", name="返回主菜单", exact=True).click()
    page.get_by_role("button", name="继续游戏", exact=True).click()
    page.wait_for_function("PyQuestMap3D.active === true")
    assert map3d(page, "state().layers.clouds") is False and map3d(page, "state().layers.water") is False
    assert map3d(page, "state().layers.particles") is True
    assert map3d(page, "state().baseTexture") == "terrain"
    wait_camera_settled(page)
    assert_camera_follows_view(page)


def test_pointer_parallax_orbits_the_camera_and_nodes_follow_the_terrain(pyquest_page: Page, pyquest_url: str) -> None:
    """指针在视口内移动 → 相机绕焦点做 ±3° 的微小偏航 / 俯仰（视差），回到中心归零；焦点不动；
    节点每帧跟着透视投影走（与 anchorAt 的投影相差 ≤ 3px，视差中也不脱节）；关掉 parallax 图层后指针不再影响任何东西。"""
    page = pyquest_page
    enter_map_webgl(page, pyquest_url)
    box = page.locator(f"{GAME} [data-pq-map-viewport]").bounding_box()
    assert box is not None
    focus = map3d(page, "state().camera")

    def nodes_follow() -> None:
        # 节点脚下点与投影在同一次 evaluate 里读：视差还在收敛，分两次读会差一帧的相机位移
        result = page.evaluate(
            """selector => { const section = document.querySelector(selector), sr = section.getBoundingClientRect();
              const k = sr.width / section.clientWidth, far = section.classList.contains('is-far');
              const worst = Math.max(...[...section.querySelectorAll('.pq-node')].map(el => {
                const r = el.getBoundingClientRect(), id = el.getAttribute('data-pq-level'), [wx, wy] = PyQuestCampaign.levelById(id).coordinate;
                const fx = (r.left + r.width / 2 - sr.left) / k, fy = far ? (r.top + r.height / 2 - sr.top) / k : (r.bottom - sr.top) / k + 44;
                const p = PyQuestMap3D.project(PyQuestMap3D.anchorAt(wx, wy));
                return Math.max(Math.abs(fx - p.x), Math.abs(fy - p.y)); }));
              const c = PyQuestMap3D.state().camera; return { worst, x: c.x, y: c.y }; }""",
            f"{GAME} .pq-map",
        )
        assert result["worst"] <= 3, f"视差中节点脚下点与透视投影偏差 {result['worst']:.2f}px > 3px"
        assert result["x"] == focus["x"] and result["y"] == focus["y"], "焦点分毫不动"

    # 舞台四角是 20px 圆角：指针位置内缩 12px（仍在圆角内），落在视口内而不是框架上；
    # 视差平滑趋近 ±3°（渐近），阈值取 2.5°
    page.mouse.move(box["x"] + box["width"] - 12, box["y"] + box["height"] - 12)
    page.wait_for_function("Math.abs(PyQuestMap3D.state().camera.parallax.yaw) > 2.5 && Math.abs(PyQuestMap3D.state().camera.parallax.pitch) > 2.5")
    nodes_follow()
    assert_camera_follows_view(page)
    page.mouse.move(box["x"] + box["width"] * 0.5, box["y"] + box["height"] * 0.5)
    page.wait_for_function("Math.abs(PyQuestMap3D.state().camera.parallax.yaw) < 0.5 && Math.abs(PyQuestMap3D.state().camera.parallax.pitch) < 0.5")
    page.mouse.move(box["x"] + 12, box["y"] + 12)
    page.wait_for_function("PyQuestMap3D.state().camera.parallax.yaw < -2.5 && PyQuestMap3D.state().camera.parallax.pitch < -2.5")
    nodes_follow()

    page.evaluate("PyQuestMap3D.setLayer('parallax', false)")
    page.mouse.move(box["x"] + box["width"] * 0.9, box["y"] + box["height"] * 0.9)
    page.wait_for_timeout(300)
    assert map3d(page, "state().camera.parallax") == {"yaw": 0, "pitch": 0}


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
    assert_camera_follows_view(page)

    stage = page.locator(f"{GAME} .pq-stage")
    original = stage.evaluate("el => el.style.transform")
    stage.evaluate("el => { el.style.transform = 'translateY(3000px)'; }")
    page.wait_for_function("PyQuestMap3D.state().paused === true", timeout=5000)
    f2 = map3d(page, "state().frames")
    page.wait_for_timeout(300)
    assert map3d(page, "state().frames") == f2, "离屏期间不渲染"
    stage.evaluate("(el, t) => { el.style.transform = t; }", original)
    page.wait_for_function(f"PyQuestMap3D.state().paused === false && PyQuestMap3D.state().frames > {f2}")
    assert_camera_follows_view(page)


# ---------------------------------------------------------------- 降配


def test_low_tier_lowers_pixel_ratio_and_shadow_map(pyquest_page: Page, pyquest_url: str) -> None:
    """降配开关：?pq-tier=low（≤700px 或低 GPU 等级的同一档）→ pixelRatio 1、阴影贴图 1024；
    ?pq-tier=high → 阴影贴图 2048、pixelRatio ≤ 1.5。档位与来源写在 state().tier。"""
    page = pyquest_page
    enter_map_webgl(page, pyquest_url, "?pq-tier=low")
    low = map3d(page, "state()")
    assert low["tier"]["name"] == "low" and low["tier"]["source"] == "query"
    assert low["canvas"]["pixelRatio"] == 1 and low["shadowMap"] == 1024
    assert low["canvas"]["width"] == 1600 and low["canvas"]["height"] == 900

    enter_map_webgl(page, pyquest_url, "?pq-tier=high")
    high = map3d(page, "state()")
    assert high["tier"]["name"] == "high" and high["tier"]["source"] == "query"
    assert high["shadowMap"] == 2048 and 0 < high["canvas"]["pixelRatio"] <= 1.5

    # 自动探测（无查询串）：档位来源 heuristic；窄窗（≤700px）必为 low
    page.set_viewport_size({"width": 600, "height": 900})
    enter_map_webgl(page, pyquest_url)
    narrow = map3d(page, "state()")
    assert narrow["tier"]["name"] == "low" and narrow["tier"]["source"] == "heuristic"
    assert narrow["canvas"]["pixelRatio"] == 1 and narrow["shadowMap"] == 1024


# ---------------------------------------------------------------- 性能预算 + 截图检查点


def test_perf_budgets_and_checkpoint_screenshots(pyquest_page: Page, pyquest_url: str) -> None:
    """1920×1080、高配档：细节与总览各采样一次 state()——draw call < 300、贴图 ≤ 6 MB；
    fps 只记录不断言（CI 机器不等同集成显卡）。落两张截图到 test-results/screenshots/ 供 P1 检查点。"""
    page = pyquest_page
    page.set_viewport_size({"width": 1920, "height": 1080})
    enter_map_webgl(page, pyquest_url, "?pq-tier=high")
    SCREENSHOTS.mkdir(parents=True, exist_ok=True)
    report = {}

    def sample(label: str) -> None:
        state = map3d(page, "state()")
        assert state["drawCalls"] < 300, f"{label}: draw call {state['drawCalls']} 超预算"
        assert state["textures"]["bytes"] <= 6 * MB, f"{label}: 贴图 {state['textures']['bytes'] / MB:.2f} MB 超预算"
        assert state["canvas"]["cssWidth"] == 1600 and state["canvas"]["cssHeight"] == 900
        shot = SCREENSHOTS / f"map3d-{label}-1920x1080.png"
        page.screenshot(path=str(shot))
        assert shot.stat().st_size > 60_000, f"{label}: 截图过小，画布可能是空白"
        report[label] = {
            "drawCalls": state["drawCalls"], "textureMB": round(state["textures"]["bytes"] / MB, 2),
            "fps": round(state["fps"], 1), "pixelRatio": state["canvas"]["pixelRatio"], "shadowMap": state["shadowMap"],
            "tilt": round(state["camera"]["tilt"], 1), "screenshot": str(shot),
        }

    sample("detail")
    # 第三个检查点：魔导塔（镜头落在塔的邻居节点 W09——真实透视下近端放大，落在 W11 时塔身会出画）——能看到高塔、崖壁、阴影与河道
    page.evaluate("PyQuestMap.focusLevel(PyQuestGame.active, 'w09')")
    wait_camera_settled(page)
    sample("detail-spire")
    page.get_by_role("button", name="总览", exact=True).click()
    wait_camera_settled(page)
    sample("overview")
    print("\nperf:", report)


# ---------------------------------------------------------------- 视觉缺陷回归：魔导塔上不得再有「淡青圆盘」


# 在 map3d 渲染循环的同一帧里读回整帧画布像素（requestAnimationFrame 按注册顺序执行：渲染器的回调先跑、这里后跑，
# 读到的是刚画好的一帧），在给定舞台像素矩形（画布像素比换算、夹在画布内）里数「淡青圆盘」色族：
# G 明显高于 R 且 B ≈ G（海水的 B 明显高于 G、羊皮纸 / 石座 R 最高，都不算）。透视下画面上缘的地平线（雾色 = 地平线色）
# 也落在这个色族里，所以只数地标周围的窗口，不数整帧
PALE_CYAN_SHARE_JS = """([wx, wy, half, minY]) => new Promise(resolve => {
  const canvas = document.querySelector('[data-pyquest-game] .pq-map canvas.pq-map__canvas');
  const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
  requestAnimationFrame(() => {
    const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight, k = w / canvas.clientWidth, px = new Uint8Array(w * h * 4);
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px); // OpenGL 原点在左下：窗口按舞台坐标（左上原点）给出，行号翻转
    const c = PyQuestMap3D.project(PyQuestMap3D.anchorAt(wx, wy));
    const x0 = Math.max(0, Math.round((c.x - half) * k)), x1 = Math.min(w, Math.round((c.x + half) * k));
    const y0 = Math.max(minY, Math.round((c.y - half) * k)), y1 = Math.min(h, Math.round((c.y + half) * k)); // 上缘地平线带（雾色，也是淡青）不数
    let count = 0, total = 0; const sum = [0, 0, 0];
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
      const i = ((h - 1 - y) * w + x) * 4, r = px[i], g = px[i + 1], b = px[i + 2]; total++;
      if (r >= 95 && r <= 200 && g - r >= 30 && Math.abs(b - g) <= 16 && Math.max(r, g, b) <= 245) { count++; sum[0] += r; sum[1] += g; sum[2] += b; }
    }
    resolve({ share: count / total * 100, mean: count ? sum.map(v => Math.round(v / count)) : null, window: [x0, y0, x1, y1], size: [w, h] });
  });
})"""


def test_spire_view_has_no_pale_disc_over_the_landmark(pyquest_page: Page, pyquest_url: str) -> None:
    """回归（P1-life 截图 life-spire 的视觉缺陷）：魔导塔周围曾有一枚 ~250px 的淡青半透明圆盘盖住地标。它不是精灵，
    而是孤峰山顶的雪帽——全大陆唯一高过 335–355 固定雪线的地形——经魔导塔冷色光色染成的圆盘。雪改为北境山脊雪原
    （雪线随纬度抬升、边缘参差），孤峰无雪：地标周围 520×520 舞台像素窗口里淡青色族占比 ≤ 1%（修复前圆盘占整帧 ≈ 2.9%，
    几乎全部落在这个窗口里）。"""
    page = pyquest_page
    page.set_viewport_size({"width": 1920, "height": 1080})
    enter_map_webgl(page, pyquest_url, "?pq-tier=high")
    page.evaluate("PyQuestMap.focusLevel(PyQuestGame.active, 'w09')")  # 塔的邻居节点（1780, 1780）：符文高塔在画面左上
    wait_camera_settled(page)
    page.wait_for_function("PyQuestMap3D.state().textures.detail && PyQuestMap3D.state().textures.detail.mix >= 1", timeout=20_000)
    page.wait_for_timeout(300)
    landmark = page.evaluate("PyQuestMap3D.project(PyQuestMap3D.anchorAt(1420, 1600))")
    assert 260 < landmark["x"] < 1340 and 260 < landmark["y"] < 640, f"符文高塔应完整落在画面内 {landmark}"
    result = page.evaluate(PALE_CYAN_SHARE_JS, [1420, 1600, 260, 150])  # 符文高塔地标（LANDMARKS spire）的显示位置；上缘 150px 是地平线带
    print(f"\nspire pale-cyan share around the landmark: {result['share']:.2f}% mean={result['mean']} window={result['window']}")
    assert result["share"] <= 1.0, f"魔导塔周围淡青圆盘色族占 {result['share']:.2f}% > 1%：{result}"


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
    assert len(three_requests(network_log)) == 1, "同一页面反复进图只请求一份 Three.js"
    assert len([u for u in network_log if "/javascripts/pyquest/map3d.js" in u]) == 1, "模块脚本只执行一次"
