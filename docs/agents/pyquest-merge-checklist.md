# 《蟒蛇远征》合并清单（#59 首轮收口 + #84 v2 收口 · 隔壁《智域守望》先行）

> 执行前提：《智域守望》分支 `feature/aissop-game` 已先行合入 `master`。本清单描述**之后**把 `master` 合入 `feature/python-game` 的步骤。
> 本文只是演练与操作手册；**#59 / #84 没有也不会把任何东西合进 `master`。**
> v2（#84）新增：§0 重演（隔壁已到 V-T02）、§2.5–§2.7（.gitignore / uv.lock / Three.js 两份并存）、§4b v2 全屏拼图、§4c 原生演示保真拼图、§6 性能实测、§7 v2 收口记录（无障碍修复、六条后续、墨色决定、conftest 布局、加载器 VER 口径）。

## 0. 演练结果（只读，`git merge-tree`）

```powershell
# 2026-12-03 重演：隔壁本地分支 feature/aissop-game @ 7b419fa（含视觉 T01–T03，尚未进 master：master @ 1b43874 仍是隔壁合入前的状态）
# 我方 HEAD = feature/python-game-t36 @ #84 收口提交（分支 tip；含集成分支 feature/python-game @ ea518dc 的全部提交）
git merge-tree --write-tree --name-only feature/aissop-game HEAD
# → CONFLICT (content): .gitignore / GLOSSARY.md / mkdocs.yml / pyproject.toml / uv.lock   （exit 1；结果树 1fdd837）
```

| 文件 | 演练结果 | 处置（见 §2） |
|---|---|---|
| `.gitignore` | **内容冲突 ×1 处**：两边都在末尾追加 `test-results/`——隔壁多一行 `.pytest_cache/`，我方多一行注释 | 两边都留，`test-results/` 只留一条（§2.5） |
| `GLOSSARY.md` | **内容冲突 ×4 处**：开头总述段；隔壁「安全运维闯关」整节（14 条机制词 + 异常信号）vs 我方「闯关游戏」整节；隔壁 冒险档案…称号 六条 vs 我方空行；隔壁 区域 / 地标 / 运镜 / 反馈动效 / 渲染档位 / 首次引导 / 区域视图 七条 vs 我方 冒险档案…换肤 整节 | 折叠：删 14 条重复机制词条，保留 9 条为 `### 智域守望` 作用域词条（§2.3） |
| `mkdocs.yml` | **内容冲突 ×1 处**：只在 `extra_javascript` 列表尾部（隔壁 16 个 `aissop-*.js` vs 我方 `pyquest-loader.js`）。**两组 nav（第 11 行「智能系统安全运维与实践」/ 第 25 行「Python 程序设计」下第 27 行 `蟒蛇远征 · 闯关: pyquest.md`）、`extra_css` 均自动合并成功**；隔壁的 `overrides/main.html` import map 无冲突、原样进入结果树 | 两份列表并存，`pyquest-loader.js` 保持最后一行（§2.1） |
| `pyproject.toml` | **内容冲突 ×2 处**：dev 依赖组（隔壁多 `"pillow>=10.0.0"`，我方多一行注释）；`markers` 列表（`game` vs `pyquest`） | 单一 pytest 配置：dev 组四行（含 pillow）、两个标记都保留（§2.2） |
| `uv.lock` | **内容冲突（#84 起，首轮时无冲突）**：隔壁把 `pillow` 锁进 dev 组并把 `resolution-markers` 按 Python 版本拆成 `>= '3.11'` / `== '3.10.*'` 两档，我方仍是 `>= '3.10'` 一档 | **不要手工改锁文件**：解完 `pyproject.toml` 后 `uv sync --group dev`（或 `uv lock`）按合并后的依赖重算，再 `uv lock --check`（§2.6） |
| `docs/javascripts/vendor/three.min.js` | **无冲突但会被删掉**：隔壁删除了它（改用本地化 ES Modules `vendor/three/` + import map），我方从未改过它——「一方删除、另一方未改」自动判给删除。`git ls-tree --name-only feature/aissop-game docs/javascripts/vendor/three.min.js` 输出为空 = 隔壁已删；结果树 1fdd837 的 `vendor/` 下只剩 `ScrollTrigger.min.js / gsap.min.js / three/` | 合并后从我方历史恢复 r149 的 `three.min.js`，两份并存（§2.7） |
| `tests/conftest.py` | 无冲突：隔壁新增的根级 conftest（`game_server / game_url / game_page / scene_page / frozen_scene_page / baseline`，`BASELINE_MSE_LIMIT`，Pillow 比对与投影助手）与我方 `tests/pyquest/conftest.py`（`pyquest_*`）夹具名互不相交；两处 `pytest_runtest_makereport` hookwrapper 语义相同、可并存 | 不动；合并后可做的统一见 §7.5 |
| `AGENTS.md` | 无冲突（我方未改；隔壁加了《智域守望》浏览器验收一节） | 合并后补一句两套测试的跑法（见 §3.6） |
| `docs/python.md`、`week-map.json`、`sync-week-map.py`、`linkcheck.py`、`pyv2-loader.js`、`overrides/main.html` | 隔壁没碰或只有一方改（import map 是隔壁新增） | 不动；`pyv2-loader.js` 的 `VER` **不升**，`overrides/main.html` 的 import map **必须保留** |

## 1. 合并

```powershell
# 在集成分支的检出里（D:\workspace\courses-wiki-worktrees\pyquest），不要在主检出 D:\workspace\courses-wiki 操作
git switch feature/python-game
git merge --no-ff master        # 隔壁已落 master；预期停在 5 个文件冲突
git status                      # 应只列出 .gitignore / GLOSSARY.md / mkdocs.yml / pyproject.toml / uv.lock 为 both modified
```

## 2. 逐文件解冲突

### 2.1 `mkdocs.yml`

`extra_javascript`：保留全部 `javascripts/aissop-*.js` 行（16 行），**再**保留 `javascripts/pyquest-loader.js` 作为该列表最后一行（加载器只在挂载页注入资源，顺序对它无意义；放最后只是保持「只追加」的形状）。`extra_css` 与 `nav` 已自动合并：核对 `nav` 里**同时**存在「智能系统安全运维与实践」分组（`aissop.md` 起）与「Python 程序设计」分组下的 `蟒蛇远征 · 闯关: pyquest.md`。`overrides/main.html` 里 `<script type="importmap">`（`three` → `javascripts/vendor/three/three.module.min.js`、`three/addons/`）是隔壁三维库的入口，**原样保留**——它是模板，不在 `extra_javascript` 里。

### 2.2 `pyproject.toml`

```toml
[dependency-groups]
# 《蟒蛇远征》与《智域守望》：对构建后的 site/ 跑浏览器端到端测试 + 内容 JSON schema 校验；pillow 供隔壁的固定机位截图比对
dev = [
    "pillow>=10.0.0",
    "playwright>=1.56.0",
    "pytest>=8.4.0",
    "pytest-playwright>=0.7.0",
]

[tool.pytest.ini_options]
testpaths = ["tests"]
markers = [
    "game: 《智域守望》构建产物浏览器端到端测试",
    "pyquest: 《蟒蛇远征》构建产物浏览器端到端测试与内容 schema 校验",
]
```

（首轮「dev 组三行两边相同、锁文件无需再生成」已不成立：隔壁把 pillow 锁了进去，见 §2.6。）

### 2.3 `GLOSSARY.md`

1. **开头总述段**：取我方版本（已同时点名两款游戏）：
   「…以及闯关游戏（《智域守望》《蟒蛇远征》）共用的机制词汇与各自的内容词汇。」
2. **删重复**：隔壁「安全运维闯关」一节里的 情报站、试炼、关卡星级、完美通关、裂隙模式、协助通关、道具补星、进步奖励、冒险档案、补给站、荣耀殿堂、成就、称号、主线解锁 共 **14 条**全部删除——机制词以站点级「闯关游戏」一节为准（含义在两款游戏里完全相同，GDD §12/§18 绑定）。
3. **保留为游戏作用域词条**（v2：首轮只点名 3 条，隔壁视觉工单 T01–T03 又新增 6 条独有机制，一并保留）：在「闯关游戏」一节之后、「蟒蛇远征」一节之前新增 `### 智域守望`（与我方 `### 蟒蛇远征` 对称），放入 9 条，定义里把机制词指向站点级词条、不再复述：
   - **智域守望**：《智能系统安全运维与实践》的闯关游戏名称；玩家以守望者身份沿区域逐关修复失控区域。 _Avoid_: 课件游戏、学习平台
   - **异常信号**：《智域守望》中完成试炼后随机出现在已解锁地区的可选地图事件，不随现实时间消失，最多同时存在一个。 _Avoid_: 限时错过、强制弹窗、每日事件
   - **首次引导**：《智域守望》中新档案首次进入地图时的三步短引导（选中首节点、识别情报站与试炼、完成一次模拟选择并看到金币反馈预览），可随时跳过、可从设置重播，预览不发放金币。 _Avoid_: 新手教程弹窗、强制教学、试玩关卡
   - **区域**：《智域守望》世界地图的三大地理区块（曙光港区、系统中枢、暗潮深渊）；与《蟒蛇远征》的「地区」不是同一个词，不要混用。 _Avoid_: 章节、大关、地图页
   - **地标**：《智域守望》区域中承载一个关卡的三维建筑实体，玩家直接点击建筑进入关卡。 _Avoid_: 节点卡片、岛屿、按钮
   - **运镜**：《智域守望》进入区域、解锁 / 选中地标时镜头的电影化移动；玩家拖拽或缩放即接管，减少动态效果下退化为直接切换。 _Avoid_: 镜头动画、过场、自动旋转
   - **反馈动效**：《智域守望》成就、升星、掉落、金币与按钮操作五级反馈的视效与音效体系，可随减少动态效果设置关闭。 _Avoid_: 庆祝弹窗、特效、动画皮肤
   - **渲染档位**：《智域守望》按设备图形能力划分的高、中、低三档视觉等级，只影响阴影、后处理与粒子密度。 _Avoid_: 画质设置、性能模式、设备分级
   - **区域视图**：《智域守望》镜头聚焦单一区域的地图视图（曙光港区 / 系统中枢 / 暗潮深渊），与「地图总览」相对；由地图上的区域视图条切换，玩家拖拽或缩放后停留在该视图直到切回总览。 _Avoid_: 放大模式、聚焦模式、关卡页
   （「区域」与我方「地区」、隔壁「地标」与我方「节点」形近义不同，所以全部限定在《智域守望》作用域下，不升为站点级词条。）
4. 「生产侧」一节两边相同，不动。

### 2.4 提交

```powershell
git add .gitignore GLOSSARY.md mkdocs.yml pyproject.toml uv.lock docs/javascripts/vendor/three.min.js   # 逐个列名；不要 git add .
git diff --cached --name-only --diff-filter=D       # 必须为空（LFS 附件幽灵删除检查；three.min.js 恢复后这里也不该出现它）
git commit                                          # 保留默认的 "Merge branch 'master' into feature/python-game" 即可
```

### 2.5 `.gitignore`（v2 新增冲突）

两边都在文件末尾追加「浏览器测试产物不入库」。合并后保留一段即可，三条都要在：

```gitignore
# Browser test diagnostics（两套浏览器验收共用）
test-results/
.pytest_cache/
```

（首轮 #59 加的注释行可删可留；`test-results/` 只能出现一次。）

### 2.6 `uv.lock`（v2 新增冲突）

不要手工解冲突、也不要 `checkout --ours/--theirs` 了事——锁文件必须与合并后的 `pyproject.toml` 一致：

```powershell
git checkout --theirs uv.lock        # 任一侧都行，只是让 git 不再标记冲突
uv sync --group dev                  # 按 pyproject.toml（pillow + playwright + pytest + pytest-playwright）重算锁文件
uv lock --check                      # 期望：锁文件与 pyproject 一致（无输出、exit 0）
git add uv.lock
```

### 2.7 Three.js：两份并存（v2 新增）

事实：隔壁把 `docs/javascripts/vendor/three.min.js`（r149 UMD 全局 `THREE`）**删了**，换成 `docs/javascripts/vendor/three/`（本地化 ES Modules：`three.core.min.js` + `three.module.min.js` + `addons/`，import map 在 `overrides/main.html`，不依赖公共 CDN）。我方的 `map3d.js`（`THREE_URL = "javascripts/vendor/three.min.js"`，模块级单次加载）与 `native-objects.js`（复用同一份）都靠这个 UMD 全局；两份库在同一页面**不会同时加载**（隔壁的 ESM 只在 `/aissop/` 由 import map 解析，我方的 UMD 只在 `/pyquest/` 懒加载），所以并存没有运行时冲突，只是磁盘上多 608 KB（两份都不进任何页面的首屏）。

```powershell
# 合并提交里 three.min.js 被自动删除了：从我方历史恢复（内容与集成分支逐字节相同）
git checkout feature/python-game -- docs/javascripts/vendor/three.min.js
git ls-tree -l HEAD docs/javascripts/vendor/          # 应同时看到 three.min.js（608081 字节）与 three/ 目录
```

- 合并后验证：`uv run pytest tests/pyquest/test_11_map3d.py tests/pyquest/test_32_native_objects.py -q`（地图与对象空间都从 `three.min.js` 起场景）；`uv run pytest tests/game -m game -q`（隔壁的 ESM 地图）。
- **未来选项（不在本次合并里做）**：把 `map3d.js` / `native-objects.js` 迁到隔壁的 ESM（`import * as THREE from "three"`，import map 已在模板里）。收益：去掉一份 608 KB 的库、与隔壁同一版本；代价：两处加载器重写（UMD 全局 → 模块导入、单次加载与上下文账本要重做）、r149 → 新版的色彩管线变化会让 test_11 / test_28 / test_33 的像素比对与本文 §6 的性能数字全部重测。记为独立工单，等隔壁的 ESM 版本稳定后再评估。

## 3. 合并后验证（全部通过才算合并完成）

```powershell
uv sync --group dev
uv run mkdocs build                        # 零 ERROR（既有 WARNING 为 LFS 指针 / 旧链接，与本次无关）
uv run python sync-week-map.py --check     # 期望：OK: 5 类消费点与 week-map.json 一致，无漂移（第五处 = campaign.js 的 WEEKMAP 区）
uv run python linkcheck.py                 # 期望：只有 3 条既有误报（reveal notes-server ×2；innovation-report/ 为 CI 生成目录）
uv run pytest                              # 全量：tests/game（game 标记）+ tests/pyquest（pyquest 标记）
```

- #84 在合入前（仅本分支，2026-12-03）的结果：`mkdocs build` 零 ERROR；`sync-week-map.py --check` OK；`linkcheck.py` 3 条既有误报；`tests/pyquest` 全量见 §7.6。
- 合并后 `tests/pyquest` 的用例数 = 380（集成分支 ea518dc）+ #84 新增 10 = 390（含 1 条按既有策略在 CDN 不可达时跳过）。
- `pyv2-loader.js` 的 `VER` 不动；游戏资源的缓存号在 `pyquest-loader.js` 的 `VER`（#84 升到 `"22"`，口径见 §7.4）。
- 注意 `pytest-playwright` 每次**会话开始都会清空**它的默认输出目录 `test-results/`（截图、perf JSON、失败诊断都在里面）：拼图要在截图会话结束后、下一次 pytest 之前生成（§4b 的命令）。

### 3.6 顺手补文档（非冲突项）

`AGENTS.md` 里「《智域守望》浏览器验收」一节之后补一段《蟒蛇远征》的跑法：

```powershell
uv run mkdocs build && uv run pytest tests/pyquest -m pyquest --browser chromium   # 两套测试都不自行构建，改完 docs/ 必须先 build
```

## 4. 三视口基准截图索引（#59 A5，首轮）

| 视口 | 拼图 | 内容（每张 10 屏） |
|---|---|---|
| 1366×768 | `docs/agents/pyquest-screens/1366x768.webp`（147 KB） | 01-menu · 02-map · 03-map-achievement-toast · 04-journey · 05-trial · 06-result · 07-shop · 08-lab（RAG 检索台）· 09-hall · 10-archive |
| 1920×1080 | `docs/agents/pyquest-screens/1920x1080.webp`（150 KB） | 同上 |
| 390×844 | `docs/agents/pyquest-screens/390x844.webp`（205 KB） | 同上（纵向重排） |

- 03 号帧用真实路径触发：点地图上的小蟒 → 成就「蟒蛇彩蛋」解锁通知（顶栏中段、不吃指针事件）。06 号帧是 W01 重打后的结算页（无进度进步、不发金币），顺带带出「意外之喜」掉落通知。
- **通知位置复核**：桌面视口通知落在标题栏中段、不遮任何面板；390px 竖屏下通知比标题栏宽，已定夺改到屏幕底部（achievements.css 的 ≤700px 媒体查询）。
- PNG 原图（不入库）在 `test-results/screenshots/<宽>x<高>/`，由 `tests/pyquest/test_20_acceptance.py::test_viewport_screenshots_are_complete_without_horizontal_overflow` 生成。
- 这三张是 **UI 升级前**（v1 组件）的基准，保留作对照；v2 的全屏拼图见 §4b。

## 4b. v2 三视口全屏拼图索引（#84 A1）

| 视口 | 拼图（≤ 400 KB） | 内容（每张 15 屏） |
|---|---|---|
| 1366×768 | `docs/agents/pyquest-screens/v2-1366x768.webp`（206 KB） | 01-menu · 02-map-detail · 03-map-overview · 04-level-panel · 05-journey-native（W01 的原生解释器演示节拍）· 06-trial · 07-result · 08-rift · 09-shop · 10-lab-hub · 11-lab-scene（原生 RAG 检索台，走完一遍链路）· 12-hall · 13-archive · 14-settings · 15-deck-mode（完整课件全窗口模式） |
| 1920×1080 | `docs/agents/pyquest-screens/v2-1920x1080.webp`（209 KB） | 同上 |
| 390×844 | `docs/agents/pyquest-screens/v2-390x844.webp`（326 KB） | 同上（纵向重排） |

- 全部用 `everything_done_archive` 夹具（16 关 3★、28 成就、全部皮肤）截取：总览、裂隙、实验室、课件模式都可达；每张截图前断言 `documentElement` 无横向溢出，控制台错误由 `pyquest_page` 夹具兜底。
- PNG 原图（不入库）在 `test-results/screenshots/v2-acceptance/<宽>x<高>/`，由 `tests/pyquest/test_34_v2_acceptance.py::test_v2_screenshots_cover_every_screen_in_three_viewports` 生成；拼图：
  `uv run --with pillow python tests/pyquest/contact_sheet.py --src test-results/screenshots/v2-acceptance --out docs/agents/pyquest-screens --prefix v2-`
  （Pillow 不进项目依赖、不动 uv.lock；隔壁合入后 pillow 已在 dev 组，可直接 `uv run python`。）**必须在截图会话之后、下一次 pytest 之前拼**——`test-results/` 会被下一次会话清空。
- 与 §4 的差别：地图拆成细节 + 总览两屏；旅程停在原生演示节拍（#84 起 W01 的解释器演示不再嵌 iframe）；新增关卡面板、裂隙、实验室枢纽、设置、全窗口课件模式；成就通知不再单独截（#59 已验证，位置未变）。

## 4c. 原生演示保真拼图（#84 A2，GDD §7 / §19）

目录 `docs/agents/pyquest-screens/native/`，每张 = 左「演示原件」、右「游戏内原生演示」驱动到同一状态（WebP ≤ 300 KB，由 `tests/pyquest/test_3x_*::test_fidelity_side_by_side_with_the_original` 产出的 PNG 转码；原件 `D:\workspace\pyquest-notes\checkpoints\native\` 另存一份）：

| 原生演示 | 拼图 | 对齐的状态 |
|---|---|---|
| RAG 检索台（#74，`rag-retrieval`） | `rag-side-by-side-rag-on-top3.webp`（164 KB）· `rag-side-by-side-rag-off-top1.webp`（115 KB） | 同问题、top-k 3 + RAG 开（命中 #5 #6 #7）；top-k 1 + RAG 关（幻觉，跳过检索与组装） |
| 解释器流水线（#81 / #84，`interpreter-pipeline`） | `interpreter-side-by-side-step3.webp`（127 KB）· `interpreter-side-by-side-done.webp`（139 KB） | 两条流水线各走到第 3 步；走完 |
| Base64（#82，`base64-encoder`） | `b64-side-by-side-he.webp`（113 KB）· `b64-side-by-side-man.webp`（113 KB）· `b64-side-by-side-py.webp`（111 KB） | 自定义输入 `he` / `man` / `py` 走完（字节 → 比特 → 6 位重排 → 查表） |
| 对象空间（#83，`object-space`） | `objects-side-by-side-five-objects.webp`（125 KB）· `objects-side-by-side-is-vs-eq.webp`（139 KB） | 五个对象的名字绑定；`is` vs `==` |

- 转码：`uv run --with pillow python -c "…"`（Pillow `save(…, 'WEBP', quality=82, method=6)`，逐级降到 ≤ 300 KB；实际 82 档即达标）。
- 这 9 张是从集成分支 ea518dc 的构建重新生成的（#74/#81/#82/#83 的检查点目录里没有 RAG 的那两张），比直接拷贝旧检查点更贴近收口状态。

## 5. 不要做的事

- 不要在主检出 `D:\workspace\courses-wiki` 操作（属隔壁会话）；不要 push `master`；`master` 的合并由 lead 在两边都推完后 `--no-ff` 执行。
- 不要改 `docs/javascripts/pyv2/**`、`docs/python/demos/**`、经典课件、`docs/python.md` 的 WEEKMAP 标记区。
- 不要手改 `uv.lock`（§2.6）。
- 不要在合并里把 `three.min.js` 的删除「顺手接受」——我方地图与对象空间都靠它（§2.7）。

## 6. v2 性能实测（#84 A3，GDD §6 预算；t37 真实透视相机后复测）

机位：1920×1080 视口、高配档（`?pq-tier=high`）、`everything_done_archive` 夹具、手绘材质与云层到位后；每机位等镜头与地区光色落定、fps 窗口（0.5 s）刷新后读 `PyQuestMap3D.state()`。
机器：本机 headless Chromium（**软件光栅化**，无 GPU）——`fps` 只记录不断言，不代表集成显卡；其余口径与 `test_11 / test_28 / test_33` 的预算断言一致。复现：`uv run pytest tests/pyquest/test_34_v2_acceptance.py -k perf -s`，JSON 落 `test-results/perf/v2-perf.json`。

> **t37 复测（相机改为真实透视，Spec c1）**：渲染预算不变——draw call **24**、贴图 **5.70 MB**（13 张）、pixelRatio 1、阴影贴图 2048，四个机位数字与下表相同；新增首屏时间见下。魔导塔机位改为落在塔的邻居节点 W09（透视下近端放大，落在 W11 时塔身出画）。

| 机位 | draw call（< 300） | 贴图显存（≤ 6 MB） | pixelRatio | 画布 | 阴影贴图 | 道具 | 鸟 | 地区光色 | 记录 fps |
|---|---|---|---|---|---|---|---|---|---|
| 细节 · 营地（W01） | **24** | **5.70 MB**（13 张：7 张手绘材质 + 云层 512×256 + 渐变 / 法线缓冲等） | 1 | 1600×900（舞台 1600×900 CSS px，DPR 1） | 2048 | 445（共享 350 + 地标 8 + 底垫 16 + 桥 3 + …） | 26（高配档） | camp | 10 |
| 总览 | 24 | 5.70 MB | 1 | 1600×900 | 2048 | 445 | 26 | neutral | 10 |
| 细节 · 魔导塔（W09） | 24 | 5.70 MB | 1 | 1600×900 | 2048 | 445 | 26 | spire | 10 |
| 细节 · 龙巢（W14） | 24 | 5.70 MB | 1 | 1600×900 | 2048 | 445 | 26 | lair | 10 |

- **首屏时间（GDD §6「首屏 < 3 s」，t37 新增记录，`state().firstFrameMs` = 导航开始 → 第一帧地形）**：本机本地静态服务、软件光栅化——导航开始 → 第一帧地形 **1610 ms**（含测试自己的重载与等网络空闲）；回主菜单再「继续游戏」→ 第一帧地形 **726 ms**（玩家点开地图到看见大陆的等待，更接近真实首屏；three.min.js 已在缓存里，这段是场景构建——高度图、道具合批、贴图上传——加首帧的阴影贴图）。只记录不断言：本地开发环境，不代表用户的加载时间；真机验收时在同一位置读 `PyQuestMap3D.state().firstFrameMs`。
- **fps 的口径**：软件光栅化下 1600×900 的卡通光照 + 阴影 + 描边后处理只能跑到 ~10 fps——**软件光栅下 fps 只记录不断言；集成显卡 1080p 60 fps 由用户在真机上验收**（`PyQuestMap3D.state().fps` 现场读，不加 `?pq-tier=high` 即可）。
- 低配档（390px 或 GPU 等级低）：`test_33` 已钉 pixelRatio 1、云层 256×128、无鸟；本文不重复。

## 7. v2 收口记录（#84）

### 7.1 无障碍扫描（A4）——发现并修复 4 处

`tests/pyquest/test_34_v2_acceptance.py::test_a11y_sweep_over_every_v2_screen`（1366×768 与 390×844）走遍 v2 的 20 个屏幕状态（含 v2 新增的地图总览、原生演示节拍、原生「展开」弹层、全窗口课件模式、原生 RAG 实验场景两种状态），每屏过 test_20 的 `A11Y_JS`（region / dialog / 可访问名称 / 焦点环 / live region）、test_24 的 `CONTRAST_JS`（WCAG 2.1 AA）与 `OVERFLOW_JS`，另钉三处 Esc 焦点归还（关卡面板 → 节点、原生展开弹层 → 「展开」、课件模式 → 「完整课件」）。首轮扫描的 4 处对比度失败，均为颜色级修复：

| 屏 | 元素 | 实测 | 根因 | 修复 |
|---|---|---|---|---|
| 地图总览 / 回前沿 | `p.pq-map__status` 播报胶囊 | 墨字 rgb(43,29,14) 对墨色 86% 底 **1.12:1**（肉眼几乎看不见，§4b 的 03 帧可见） | base.css 的 `body.pq-active .pq-root :where(p …) { color: inherit }`（0,2,1）压过 `.pq-map__status`（0,1,0）的羊皮纸字色 | map.css 选择器改为 `.pq-root .pq-map p.pq-map__status`（只提特异度，颜色不变） |
| 地图总览（悬停） | 「总览」按钮按下态 | 亮金 rgb(242,195,61) 对悬停浅钢底 **3.96:1**（15px/600 不算大字） | `[aria-pressed="true"]` 只改字色，底色仍跟着 `:hover` 变浅钢 | chrome.css 按下态（含悬停）钉住 `--pq-steel-dark` 底 → 6.2:1 |
| 原生 RAG | `em.pq-rag__topk-label`「top-k = n」 | 地区色青 rgb(25,179,179) 对卡纸 **2.53:1** | 直接用 `--pq-accent`（地区色本身是装饰色） | `color-mix(in srgb, var(--pq-accent) 55%, var(--pq-ink))`（任何地区色都 ≥ 5.8:1） |
| 原生 RAG（走完后） | `.pq-rag__prompt .is-q` 问题高亮 | 营地橙 rgb(224,122,47) 对羊皮纸 **2.44:1** | 直接用 `--pq-camp` | 改用既有 token `--pq-camp-ink`（集市 / 殿堂同款，5.6:1） |

### 7.2 六条后续（B）

| # | 问题 | 落点 | 钉住它的测试 |
|---|---|---|---|
| B1 | `test_deck_mode_fills_the_stage_under_the_titlebar_without_modal` 在集成分支上假失败：#80 的 0.35 s 屏幕推入（`section.is-entering`）还没跑完就量盒子（量到偏右 5.5px 的中途态） | 只改测试：`open_deck` 等换肤握手后再等 `is-entering` 摘掉（animationend），断言 `transform: none / opacity: 1` 后再量「铺满舞台」 | `test_26_deck_mode.py`（`wait_screen_entered`） |
| B2 | W01 旅程的解释器演示节拍仍是 iframe 嵌入，而 W02 早已是原生（#81） | `w01.journey.json` 的 `w01-b08`：`src` → `"native": "interpreter-pipeline"`（id / title / hint 不变，13 拍不变）；旅程里剩下的嵌入演示只有 W07 的两个实验室页 | `test_23_skin.py`（首个测试改用 W07 可视化实验室，`HOSTS` / `EXPECT` 去掉 interpreter.html，3 个嵌入演示）、`test_10_journey.py`（两处 iframe 断言改为原生容器）、`test_23_native.py`（`pop("src", None)`）、`schema.py` 注释 |
| B3 | `.pq-result__tip-text` 在 390px 撑出屏幕宿主 53px：窄屏给 `.pq-result__beat` 开的 `flex-wrap` 让纵向排布的小贴士按高度折成两列，正文被挤到标题右侧按自身最大宽度铺开 | trial.css ≤700px 块：`.pq-result__tip { flex-wrap: nowrap }` + `.pq-result__tip-text { max-width: 100%; overflow-wrap: anywhere }` | `test_34::test_result_tip_stacks_under_its_title_and_stays_inside_the_narrow_screen` |
| B4 | 16 个节点底垫的顶面渲染成白色圆盘（`0xd8d2c6` 经三段卡通光照最亮档后纯白 255/255/255） | map3d.js `buildPads` 只改两个材质色：顶面 `0x827670`、八角石座 `0x5e564c`（读数 240/198/160，亮度 0.615，暖色） | `test_34::test_node_pads_are_warm_flagstones_not_white_discs`（WebGL 画布同帧 `readPixels` 采样 W02 底垫顶面） |
| B5 | 图标墨 `#1f1a17`（art.js `ICON_INK`，refs/README §3 从参考图采样）与正文墨 `--pq-ink #2b1d0e`（GDD §14）不一致 | **决定不统一**：`PyQuestArt.iconUrl` 把图标序列化成脱离 CSS 级联的 data: URL（`<img>` / CSS 背景图），`var()` / `currentColor` 在那里解析不了，统一只能改 54 枚图标的常量，而 `test_26_icons` 把 `#1f1a17` 钉为 GDD / 参考图的期望值；两种墨都远深于羊皮纸（≥ 7:1，AAA），并存不构成无障碍回退。想统一时另开工单同时改常量与测试 | `test_34::test_icon_ink_and_text_ink_both_stay_far_darker_than_parchment` |
| B6 | 合并清单 v2 | 本文 §0 / §2.5–2.7 / §4b / §4c / §6 / §7 | `git merge-tree --write-tree --name-only feature/aissop-game HEAD` 可随时重演 |

### 7.3 禁用文案扫描（A5）

`test_20::test_no_grading_policy_wording_on_game_pages`（构建产物 + docs/pyquest + 脚本样式）与 `test_34::test_no_grading_policy_wording_in_v2_assets_and_native_demos`（`docs/pyquest/**` 含资产清单、原生演示脚本与样式、动效 / 地图渲染模块、挂载页、`site/pyquest/**`）：「成绩构成 / 评分比例 / 考核方式」命中 **0**。

### 7.4 加载器 VER 口径

- `pyquest-loader.js` 的 `VER` 给 `stylesheets/pyquest/*.css` 与 `javascripts/pyquest/*.js` 的 `?v=` 用：**改动这两个目录下任何文件就 +1**（#84：21 → 22，改了 map3d.js / trial.css / map.css / chrome.css / native-rag.css）。`docs/pyquest/game/*.json` 与 `docs/pyquest/assets/**` 走 `Core.assetVersion`（同一个 VER），也随之上。
- 合并 `master` 时若只动了 `docs/javascripts/vendor/three.min.js`（恢复）与 `overrides/main.html`（隔壁的 import map），**不升**；若合并解冲突碰到我方 css / js，再 +1。`pyv2-loader.js` 的 `VER` 是课件组件的，与游戏无关，不升。

### 7.5 `tests/conftest.py` 统一布局（提案，不在合并提交里做）

现状：根级 `tests/conftest.py`（隔壁：`game_server / game_url / game_page / scene_page / frozen_scene_page / baseline`，`BASELINE_MSE_LIMIT`，Pillow 的 `mean_squared_error / ring_mask / darkest_luminance`，投影助手）与 `tests/pyquest/conftest.py`（我方：`pyquest_server / pyquest_url / pyquest_page / network_log`）。两边各有一份「把 site/ 映射到 `/courses-wiki/` 前缀的静态服务」、一份 `pytest_runtest_makereport` hookwrapper、一份失败落截图逻辑——夹具名互不相交，**合并时不动**。

合并后可做的最小统一（独立小工单）：
1. 根级 conftest 抽一个 `site_server(required)` 工厂 + session 夹具 `courses_site_server`（校验 `site/` 存在即可，不绑定某一页）；`game_server` / `pyquest_server` 都变成 `courses_site_server` 的别名（保留名字，测试不改）。
2. `pytest_runtest_makereport` 只留根级一份（两边语义相同）；`game_page` / `pyquest_page` 的失败落盘抽成 `_dump_failure(page, request, diagnostics)`。
3. Pillow 比对助手留在根级 conftest（或挪到 `tests/_visual.py`），《蟒蛇远征》的拼图脚本 `contact_sheet.py` 从此直接 `uv run python`（pillow 已在 dev 组）。

### 7.6 #84 在本分支的最终数字

| 检查 | 结果 |
|---|---|
| `uv run mkdocs build` | 零 ERROR（WARNING 为既有 LFS 指针 / 旧链接） |
| `uv run python sync-week-map.py --check` | OK：5 类消费点与 week-map.json 一致，无漂移 |
| `uv run python linkcheck.py` | 5375 条链接引用，3 条既有误报（reveal notes-server ×2、innovation-report/ 为 CI 生成目录） |
| `uv run pytest tests/pyquest -q`（全量，390 条） | **389 通过 + 1 跳过**（Pyodide 在线用例，CDN 不可达），49 分 42 秒——提交后 `git merge feature/python-game`（已是最新）→ 重新 build → 全量重跑的那一次。此前一轮在隔壁会话同时活动、机器不静默时有 1 条失败 + 1 条 teardown 错误（`test_18_rift` 的 `native-base64.css` 本地静态服务连接被重置、`test_29` 重置后立刻读令牌透明度读到过渡中途态），两条单独复跑均通过（19 s）且最终全量重跑全绿——是负载瞬态，不是产品缺陷 |

### 7.7 t37 两轴复审修复（2026-12-03，分支 `feature/python-game-t37`）

Spec（c1 真实透视相机 / a1 SVG 降级按实现改写 / a3 点击节点先飞后开面板 / a4 字体预算 / c2 性能口径）与 Standards（硬 2 & 3 token、死代码、死资产、文案）两类共九项，提交序列：`23d4c3d`（map3d 透视相机 / 取景 / 雪帽 / 菲涅尔）→ `25560f6`（map.js 节点投影 / 先飞后面板 / SVG 浮雕打磨）→ `592677d`（删除 continent.webp 与 make_base_map.py）→ `a7d46d4`（死代码与重复代码）→ `141a2ff`（RAG 语料措辞 + 禁用文案 lint）→ `02b9522`（token）→ 本提交（文档 + 拼图 + 加载器 VER 23）。

| 检查 | 结果 |
|---|---|
| `uv run mkdocs build` | 零 ERROR（WARNING 为既有 LFS 指针 / 旧链接） |
| `git merge feature/python-game` | Already up to date（集成分支自 6a4d93d 未动）→ 重新 build → 全量重跑 |
| `uv run pytest tests/pyquest -q`（全量，395 条） | **393 通过 + 2 跳过**（两条都因 cdn.jsdelivr.net 不可达：Pyodide 在线用例与 pyv2 运行场换肤），55 分 49 秒（软件光栅、本机） |
| `git diff --cached --name-only --diff-filter=D` | 只有 `docs/pyquest/assets/map/continent.webp`、`scripts/pyquest/make_base_map.py`（有意删除） |

与工单不同的做法（已核实原因）：魔导塔的「淡青半透明圆盘」不是精灵而是孤峰峰顶的雪帽（全大陆唯一高过 335–355 固定雪线的地形，经魔导塔冷色光色染成圆盘）——修法是雪改为北境山脊雪原（雪线随纬度抬到 430、叠噪声），孤峰无雪，`test_11` 按地标周围窗口采样淡青色族 ≤ 1%（修复前 14.6%）；`native-objects.js` 的 WebGL 探测与 `MAX_PIXEL_RATIO` 保留（前者避免无 WebGL 时白下载 600 KB，后者是在用的像素比上限），只删了重复的 three.min.js 注入兜底；`map3d.js` 的 `setBaseTexture / resetBaseTexture` 垫片随底图一起删除（唯一调用方 art.js 已删）。
