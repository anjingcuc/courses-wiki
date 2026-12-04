# three@0.185.0 本地化探索笔记

> 只读探索，不修改仓库 D:\workspace\courses-wiki。按 4 项顺序边查边写，每项查完立即追加。
> 探索代理：three185-scout2 · 时间：2026-12-02 09:07 (Asia/Shanghai)

## 1. 依赖闭包

来源：`%TEMP%\three185-scout\package\`（`npm pack three@0.185.0` 解压，共 1195 文件）。

**核心 build 文件**（`build/`）：
- `three.module.min.js` = **365,552 B**；`three.core.min.js` = **385,390 B**（非 min：650,153 / 1,443,059）
- `three.module.min.js` 内部以**相对路径** `from"./three.core.min.js"` 导入并再导出（2 处），两者须同目录放置；min 文件自身不需要 import map。
- 其余 build 产物（不在此闭包内）：three.webgpu.min.js 667,728 B、three.tsl.min.js 23,676 B。

**7 个 postprocessing 文件均存在**（`examples/jsm/postprocessing/`）：

| 文件 | 字节 | import（去 `three` 裸导入后） |
|---|---|---|
| EffectComposer.js | 8,501 | `../shaders/CopyShader.js`、`./ShaderPass.js`、`./MaskPass.js` |
| RenderPass.js | 4,280 | `./Pass.js` |
| UnrealBloomPass.js | 14,921 | `./Pass.js`、`../shaders/CopyShader.js`、`../shaders/LuminosityHighPassShader.js` |
| SAOPass.js | 13,085 | `./Pass.js`、`../shaders/SAOShader.js`、`../shaders/DepthLimitedBlurShader.js`、`../shaders/CopyShader.js` |
| OutlinePass.js | 23,172 | `./Pass.js`、`../shaders/CopyShader.js` |
| OutputPass.js | 4,184 | `./Pass.js`、`../shaders/OutputShader.js` |
| ShaderPass.js | 3,228 | `./Pass.js` |

**二级依赖**（`examples/jsm/shaders/` + postprocessing/）：
- `Pass.js` 4,218 B（仅 `three`）、`MaskPass.js` 4,694 B（仅 `./Pass.js`）
- `CopyShader.js` 729 B（**无任何 import**，纯导出对象）、`OutputShader.js` 1,876 B（**无 import**）
- `LuminosityHighPassShader.js` 1,291 B（`three`：Color）、`SAOShader.js` 5,313 B（`three`：Matrix4, Vector2）、`DepthLimitedBlurShader.js` 3,952 B（`three`：Vector2）

**闭包事实**：
- 完整闭包 = **16 个文件，合计 844,386 B（824.6 KB）**：2 个 build + 10 个 postprocessing + 5 个 shaders。
- `SobelOperatorShader.js`（2,546 B）**存在于包中但不在闭包内**——7 个 pass 及其 shaders 无一处引用它（grep 零命中）。
- **无 `utils/`、`math/` 依赖**：14 个 addons 文件的 import 块中没有任何 `../utils/` 或 `../math/` 路径。
- 裸导入确认：14 个 addons 文件中 **11 个** `from 'three'`（例外：CopyShader.js、OutputShader.js 无 import；MaskPass.js 只相对导入 Pass.js）。所有 addons 内部互引均为相对路径（`./Pass.js`、`../shaders/X.js`），源码里的 `@three_import import … from 'three/addons/…'` 仅为 JSDoc 注释，非实际导入。
- 结论性事实：本地化后只需 import map 把 `three` 映射到本地 `three.module.min.js`，addons 原文件**无需改写**即可直接复制使用。

## 2. import map 落点

环境：Material for MkDocs **9.7.7**（`.venv/Lib/site-packages/material/templates/base.html`，259 行）+ MkDocs **1.6.1**。

**base.html 中 block 与脚本位置**：
- `{% block extrahead %}` — **L83**，位于 `</head>` 前最后一行（L84 是 `</head>`）。空 block，是官方扩展点。
- `{% block libs %}` — L59–63，`<head>` 内，只渲染 `config.extra.polyfills`（经 `script_tag`）。
- L79 `{% include "partials/javascripts/base.html" %}` — `<head>` 内一段**内联普通 `<script>`**（定义 `__md_scope`/`__md_hash`，**非 module**）。
- `{% block config %}` — L219–251，`<body>` 内，输出 `<script id="__config" type="application/json">`。
- `{% block content %}` — L186，页面正文（markdown 内嵌的原生 HTML 脚本落在这里）。
- `{% block scripts %}` — **L252–257**，`</body>` 前：先 `bundle.d7400e89.min.js`，再 `{% for script in config.extra_javascript %}{{ script | script_tag }}{% endfor %}`。
- **`base.html` 及 `partials/` 中不存在任何 `type="module"`**（grep 零命中）。

**`<script type="module">` 的实际落点**：
- 经 `extra_javascript` 注入时（字符串以 `.mjs` 结尾或显式 `type: module`）→ 落在 **`{% block scripts %}`（L252–257）**，即 `</body>` 前、bundle 之后。
- 页面 markdown 里内嵌的原生 HTML `<script type="module">` → 落在 **`{% block content %}`（L186）**。
- 两者都在 `<body>` 内、都晚于 `<head>` 中的所有 block。

**extra_javascript 能否注入 import map**：
- `ExtraScriptValue`（`mkdocs/config/config_options.py` L918–938）：`path = Type(str)`（必填）、`type = Type(str, default='')`、`defer`、`async_`。
- `type` 是**自由字符串**，**不是 `Choice`**——`type: importmap` **能通过配置校验**，不会报错。
- 但渲染由 `mkdocs/utils/templates.py` L43–55 `script_tag_filter` 完成：固定输出 `'<script src="{0}"'` + 可选 `type="…"` + `></script>`，**永远带 `src=`，无法输出内联内容**。
- 事实结果：`{path: x, type: importmap}` 会渲染成 `<script src="x" type="importmap"></script>`，这是带 `src` 的 import map，浏览器不会读取其内容；`extra_javascript` 没有任何办法产出内联 JSON。
- `ExtraScript.run_validation`（L946–952）：纯字符串以 `.mjs` 结尾 → 自动 `{path, type: 'module'}`；其它字符串原样返回 → 渲染为无 `type` 的普通 `<script src>`。
- 仓库现状：`mkdocs.yml` L152–169 的 17 条 `extra_javascript` 全是纯字符串、无 `type:`，全部落在 `{% block scripts %}`。

**overrides/main.html 应覆盖哪个 block**：
- 现状：`overrides/main.html` 仅 27 B，内容只有 `{% extends "base.html" %}`（L1），未覆盖任何 block；`mkdocs.yml` L64 `custom_dir: overrides`。
- 要"既在 module 之前又对全站生效"，`<head>` 内唯一处于所有 module 之前的空 block 是 **`{% block extrahead %}`（L83）**；`{% block libs %}`（L59）更早但语义为 polyfill，且 L60–62 会循环渲染 `extra.polyfills`。两者都在 `<head>` 内、早于 L186 content 与 L252 scripts，且每页都渲染。
- 仓库 `docs/` 下目前 **无任何** `type="module"`、`importmap` 或 `from 'three'`（grep 零命中）。

## 3. CI 路径重写

来源：`.github/workflows/mkdocs.yml`（40 行），`Replace paths for GitHub Pages` 步骤 L33–37，三条 sed：

| 行 | 目标选择 | 后缀 | sed 表达式 |
|---|---|---|---|
| L35 | `find docs/ -type f -name` | **`*.txt`** | `s\|/img/\|/courses-wiki/img/\|g` |
| L36 | `find docs/ -type f -name` | **`*.md`** | `s\|/img/\|/courses-wiki/img/\|g` |
| L37 | 单个显式文件 | **`material/slideshow.html`**（仓库根，7,425 B） | `s\|/assets/\|/courses-wiki/assets/\|g` |

**精确匹配的后缀只有三种：`.txt`、`.md`、以及一个固定的 `.html` 文件路径。** `-name "*.js"` 不存在；`docs/` 下任何 `.js`、`.html` 都不会被 find 选中。`docs/` 下现有 54 个 `.txt` 受 L35 影响。

**`docs/javascripts/vendor/*.js` 是否会被误改**：
- 现有 3 个文件：`gsap.min.js` 72,225 B、`ScrollTrigger.min.js` 43,391 B、`three.min.js` 608,087 B。
- `three.min.js` 是 **r149 UMD 全局构建**（`!function(t,e){"object"==typeof exports…`，版权 2010-2023，无 ESM `import`/`export`），**不是** 0.185.0 的任何 build 产物（对比：0.185.0 module.min 365,552 B / core.min 385,390 B）。
- 三个 vendor 文件均**无相对 import**（`from './…'`/`import('./…')` 零命中）。
- `docs/` 下全部 `.js` 中 `/img/`、`/assets/` 字面量 **0 命中**；`*.js`+`*.html` 合计亦 0 命中。
- 事实结论：CI sed **不会**触碰 `docs/javascripts/vendor/*.js`——(a) 后缀过滤 `*.txt`/`*.md`/单一 html 路径根本不选 `.js`；(b) 即便选中，`/img/`、`/assets/` 两个模式与 `./three.core.min.js`、`./Pass.js`、`../shaders/X.js` 这类模块说明符无交集。0.185.0 的 addons 源码相对导入在 CI 下保持原样。

## 4. objects.html 固定视角

来源：`docs/python/demos/objects.html`（426 行，20,643 B）。L8 `<script src="../../javascripts/vendor/three.min.js">`（r149 UMD，全局 `THREE`）、L9 gsap；主脚本 L95–424 是**普通 `<script>`**（非 module），整段包在 **IIFE** 里（L423 `})();`）。

**自制轨道控制（L176–201）初始球坐标**：
- 全在 L177 一个对象字面量里：`var orbit = { theta: 0.55, phi: 1.12, r: 22, tTheta: 0.55, tPhi: 1.12, tR: 22 }`——当前值 `theta/phi/r` 与目标值 `tTheta/tPhi/tR` **初始相等**。
- 输入只来自指针：`pointerdown` L179、`pointermove` L181–186（改 `tTheta`/`tPhi`，`tPhi` 夹在 0.25–2.6）、`wheel` L187–190（`tR` 夹在 9–46）。
- `updateCam()` L191–201：每帧 lerp 0.08/0.08/0.1（L192–194），`camera.position.set(r·sinφ·sinθ, r·cosφ+1.5, r·sinφ·cosθ)` L195–199，`camera.lookAt(1.2, 0.6, 0)` L200。
- 事实：**无输入时 lerp 作用于相等值，相机从第 0 帧起就是静止的**，位置完全由 L177 常量决定。

**动画循环是否依赖 performance.now/clock**：
- `loop()` L392–416：L393 先 `requestAnimationFrame(loop)`，L394 `t += 0.016`，L396–397 `rotation.y += 0.006`、`rotation.x += 0.002`，L398/403 `Math.sin(t*…)*0.0016` 累加，L414 `updateCam()`，L415 `renderer.render()`。
- **纯帧计数驱动**：`performance.now`、`THREE.Clock`、`Date.now`、`getElapsedTime` 全部 **0 命中**。场景状态是"已渲染帧数 N"的确定函数（t = 0.016·N），与墙钟时间、刷新率无关。
- GSAP 补间（L241–244、253、268–269、292、325、330、332，共 15 处）和 `setTimeout`（L314、L321）**全部只在步骤回调内触发**；GSAP 内部走墙钟，但不点按钮不会运行。

**URL 参数 / 全局变量**：
- `URLSearchParams`、`location.search`、`location.hash`：**0 命中**——没有任何 URL 参数可锁相机或锁帧。
- IIFE 作用域：`orbit`、`t`、`loop`、`updateCam`、`camera`、`renderer`、`scene`、`step` **均不挂到 `window`**，Playwright 无法从页面外直接读写。
- `window.addEventListener` 只有两处：`pointerup` L180、`resize` L418–422（重设 aspect/size）。
- 步骤驱动：`var step = -1` L353，只在 `#bNext` click 时 `step++` 并 `STEPS[step]()`（L354–363）；`#bPrev` 空函数 L364；`#bReset` = `location.reload()` L365。**加载时没有任何 STEPS 执行**，初始画面只有灯光（L129–131）、网格（L133）、星尘（L137–145），对象/名字/引用都在步骤回调里才创建。

**"在 Playwright 里稳定截一帧"的事实依据**：
- 相机：静止、常量决定；只要不发 pointermove/wheel 事件，任何帧的机位都相同。
- 帧内容：由帧数 N 决定，不由时间决定——截第 N 帧即可复现；Playwright 可用 `page.clock` 或 `addInitScript` 包一层 `requestAnimationFrame` 计数/暂停来定 N。
- 非确定性来源只有：(a) L141 `Math.random()` 生成 320 颗星尘坐标，**每次加载不同**，需 `addInitScript` 预置种子化 `Math.random`；(b) L126 `setPixelRatio(Math.min(devicePixelRatio, 2))` 与 L123/125 `innerWidth/innerHeight` → 视口与 DPR 必须固定；(c) WebGL 像素输出依赖 GPU/驱动。
- 页面自身不暴露"冻结"API，也没有帧锁定钩子；唯一的重置手段是 `location.reload()`（L365）。
