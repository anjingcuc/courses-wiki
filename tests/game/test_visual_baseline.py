"""T01：三维库升级前后的固定机位截图回归。

Python 三维演示（objects.html）此前没有任何测试；升级到 ES Modules 后光照默认改为物理模式、
输出默认改为 sRGB，文字与光晕的 CanvasTexture 若不标注色彩空间会变淡。这里先把升级前的画面
采集为基线入库，升级后重调光强，再用同一夹具比对，偏差超出容差即失败。

固定机位的依据（升级前探索 objects.html 源码核实）：
- objects.html 的相机初值等于目标值，无指针输入时从第 0 帧起静止，机位完全由源码常量决定；
  动画循环纯帧计数驱动（t += 0.016），GSAP 补间与 setTimeout 只在点击「下一步」后触发。
  因此冻结页面时钟、只在 run_for 时推进，画面就是「已渲染帧数」的确定函数。
- 唯一的随机源是 320 颗星尘的 Math.random()，用 add_init_script 预置种子化随机。
- 游戏地图已响应 prefers-reduced-motion：该公开设置下漂浮、粒子旋转与镜头冲击全部关闭，
  渲染为单帧静态画面，无需冻结时钟（冻结会让 Material 的 setTimeout(boot) 延迟触发并重建游戏）。
"""

from __future__ import annotations

import pytest
from playwright.sync_api import Page, expect


pytestmark = pytest.mark.game

DEMO_URL = "python/demos/objects.html"
# 每步补间最长 2.0s（光晕 yoyo×3），两处 setTimeout 延迟 450/350ms；一次性推进 3s 让所有补间收尾。
SETTLE_MS = 3_000


def test_python_objects_demo_matches_pre_upgrade_baseline(frozen_scene_page: Page, game_server: str, baseline) -> None:
    """objects.html 执行完全部 8 行代码后，整幅画面与升级前基线在容差内一致（含文字与光晕贴图的色彩）。"""
    page = frozen_scene_page
    page.goto(f"{game_server}{DEMO_URL}")
    page.wait_for_load_state("networkidle")
    page.evaluate("document.fonts.ready")
    next_button = page.get_by_role("button", name="下一步 →", exact=True)
    for _ in range(8):
        next_button.click()
    page.clock.run_for(SETTLE_MS)
    shot = page.screenshot(full_page=True)
    baseline.assert_matches("objects-1366x768", shot)
    # 画布贴图的色彩空间：漏标 sRGB 只让文字变淡，整幅 MSE 仅 +3，抓不住，所以局部断言。
    # 「float·3.14」标签最深处亮度须与基线一致（实测：标注 121，漏标 169）。
    label_box = (830, 195, 930, 235)
    assert abs(baseline.darkest(shot, label_box) - baseline.darkest(baseline.reference("objects-1366x768"), label_box)) <= 20
    # 浮点数对象周围的光晕环同理（实测：标注 MSE 10.5，漏标 75.9）。
    halo = baseline.ring_mask((894, 275), 40, 80)
    baseline.assert_matches("objects-1366x768", shot, mask=halo, limit=40.0)


def test_game_map_overview_matches_pre_upgrade_baseline(scene_page: Page, game_url: str, baseline) -> None:
    """游戏地图总览与升级前基线在容差内一致。"""
    page = scene_page
    page.emulate_media(reduced_motion="reduce")
    # 一份已完成首次引导的冒险档案：进入地图不被引导条覆盖。进入时镜头聚焦下一可玩地标（规格 #61 §5），
    # 这里核对的是总览取景：点「地图总览」回到总览再采集（减少动态效果下即时切换），基线图像继续守住总览。
    page.add_init_script(
        """
        try {
          localStorage.setItem("zhiyu-watch:archive:v1", JSON.stringify({
            version: 1, levelId: "terminal-rift", onboarding: { done: true, step: 3 }
          }));
        } catch (error) {}
        """
    )
    page.goto(game_url)
    page.wait_for_load_state("networkidle")
    page.get_by_role("button", name="继续远征", exact=True).click()
    canvas = page.get_by_role("img", name="浮空大陆立体地图", exact=True)
    canvas.wait_for(state="visible")
    page.get_by_role("button", name="地图总览", exact=True).click()
    expect(page.locator(".zg-map-field")).to_have_attribute("data-view", "overview")
    page.evaluate("document.fonts.ready")
    # Three.js 首帧在 loadThree().then 内同步绘制；再等两帧确保合成器拿到已绘制的画布。
    page.evaluate("new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))")
    assert canvas.evaluate("node => node.tagName") == "CANVAS"
    baseline.assert_matches("map-1366x768", page.screenshot(full_page=True))
