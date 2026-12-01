# 《蟒蛇远征》合并清单（#59 收口 · 隔壁《智域守望》先行）

> 执行前提：《智域守望》分支 `feature/aissop-game` 已先行合入 `master`。本清单描述**之后**把 `master` 合入 `feature/python-game` 的步骤。
> 本文只是演练与操作手册；**#59 没有也不会把任何东西合进 `master`。**

## 0. 演练结果（只读，`git merge-tree`）

```powershell
# 隔壁分支尚未推到 origin（无 origin/feature/aissop-game），演练用本地引用 feature/aissop-game @ 1c4a9ea
# 我方 HEAD = feature/python-game-t20 @ 4f519e6（含集成分支 feature/python-game @ 310b192 的全部提交）
git merge-tree --write-tree --name-only feature/aissop-game HEAD
# → CONFLICT (content): GLOSSARY.md / mkdocs.yml / pyproject.toml   （exit 1）
```

| 文件 | 演练结果 | 处置（见 §2） |
|---|---|---|
| `GLOSSARY.md` | **内容冲突 ×4 处**：开头总述段；隔壁「安全运维闯关」整节 vs 我方「闯关游戏」整节；隔壁 冒险档案…称号 五条；隔壁「首次引导」vs 我方「冒险档案」 | 折叠：删 14 条重复机制词条，保留 智域守望 / 异常信号 / 首次引导 三条为游戏作用域词条 |
| `mkdocs.yml` | **内容冲突 ×1 处**：只在 `extra_javascript` 列表尾部（隔壁 16 个 `aissop-*.js` vs 我方 `pyquest-loader.js`）。**两组 nav、两份 `extra_css` 均自动合并成功** | 两份列表并存，`pyquest-loader.js` 保持最后一行 |
| `pyproject.toml` | **内容冲突 ×2 处**：dev 依赖组的注释行；`markers` 列表（`game` vs `pyquest`） | 单一 pytest 配置，两个标记都保留 |
| `uv.lock` | 无冲突：两边的 dev 组结果**逐字节相同**（489 行新增完全一致） | 合并后 `uv sync --group dev` 校验即可，**不要手工改锁文件** |
| `tests/conftest.py` | 无冲突：隔壁新增的根级 conftest（`game_server / game_url / game_page`）与我方 `tests/pyquest/conftest.py`（`pyquest_*`）夹具名互不相交；两处 `pytest_runtest_makereport` hookwrapper 可并存 | 不动 |
| `AGENTS.md` | 无冲突（我方未改；隔壁加了《智域守望》浏览器验收一节） | 合并后补一句两套测试的跑法（见 §3.6） |
| `docs/python.md`、`week-map.json`、`sync-week-map.py`、`linkcheck.py`、`pyv2-loader.js` | 隔壁都没碰 | 不动；`pyv2-loader.js` 的 `VER` **不升** |

## 1. 合并

```powershell
# 在集成分支的检出里（D:\workspace\courses-wiki-worktrees\pyquest），不要在主检出 D:\workspace\courses-wiki 操作
git switch feature/python-game
git merge --no-ff master        # 隔壁已落 master；预期停在 3 个文件冲突
git status                      # 应只列出 GLOSSARY.md / mkdocs.yml / pyproject.toml 为 both modified
```

## 2. 逐文件解冲突

### 2.1 `mkdocs.yml`

`extra_javascript`：保留全部 `javascripts/aissop-*.js` 行，**再**保留 `javascripts/pyquest-loader.js` 作为该列表最后一行（加载器只在挂载页注入资源，顺序对它无意义；放最后只是保持「只追加」的形状）。`extra_css` 与 `nav` 已自动合并：核对 `nav` 里**同时**存在「智能系统安全运维与实践」分组（`aissop.md` 起）与「Python 程序设计」分组下的 `蟒蛇远征 · 闯关: pyquest.md`。

### 2.2 `pyproject.toml`

```toml
[dependency-groups]
# 蟒蛇远征（#40）与《智域守望》：对构建后的 site/ 跑浏览器端到端测试 + 内容 JSON schema 校验
dev = [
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

（dev 组三行两边相同，锁文件无需再生成。）

### 2.3 `GLOSSARY.md`

1. **开头总述段**：取我方版本（已同时点名两款游戏）：
   「…以及闯关游戏（《智域守望》《蟒蛇远征》）共用的机制词汇与各自的内容词汇。」
2. **删重复**：隔壁「安全运维闯关」一节里的 情报站、试炼、关卡星级、完美通关、裂隙模式、协助通关、道具补星、进步奖励、冒险档案、补给站、荣耀殿堂、成就、称号、主线解锁 共 **14 条**全部删除——机制词以站点级「闯关游戏」一节为准（含义在两款游戏里完全相同，GDD §12/§18 绑定）。
3. **保留为游戏作用域词条**：在「闯关游戏」一节之后、「蟒蛇远征」一节之前新增 `### 智域守望`（与我方 `### 蟒蛇远征` 对称），放入三条，定义里把机制词指向站点级词条、不再复述：
   - **智域守望**：《智能系统安全运维与实践》的闯关游戏名称；玩家以守望者身份沿地区逐关修复失控区域。 _Avoid_: 课件游戏、学习平台
   - **异常信号**：《智域守望》中完成试炼后随机出现在已解锁地区的可选地图事件，不随现实时间消失，最多同时存在一个。 _Avoid_: 限时错过、强制弹窗、每日事件
   - **首次引导**：《智域守望》中新档案首次进入地图时的三步短引导（选中首节点、识别情报站与试炼、完成一次模拟选择并看到金币反馈预览），可随时跳过、可从设置重播，预览不发放金币。 _Avoid_: 新手教程弹窗、强制教学、试玩关卡
   （GDD §18 原文只点名前两条；「首次引导」是隔壁后来新增的独有机制，不与任何站点级词条重复，故一并保留——请 lead 确认。）
4. 「生产侧」一节两边相同，不动。

### 2.4 提交

```powershell
git add GLOSSARY.md mkdocs.yml pyproject.toml      # 逐个列名；不要 git add .
git diff --cached --name-only --diff-filter=D       # 必须为空（LFS 附件幽灵删除检查）
git commit                                          # 保留默认的 "Merge branch 'master' into feature/python-game" 即可
```

## 3. 合并后验证（全部通过才算合并完成）

```powershell
uv sync --group dev
uv run mkdocs build                        # 零 ERROR（既有 WARNING 为 LFS 指针 / 旧链接，与本次无关）
uv run python sync-week-map.py --check     # 期望：OK: 5 类消费点与 week-map.json 一致，无漂移（第五处 = campaign.js 的 WEEKMAP 区）
uv run python linkcheck.py                 # 期望：只有 2 条既有误报（reveal notes-server ×2；innovation-report/ 为 CI 生成目录）
uv run pytest                              # 全量：tests/game（game 标记）+ tests/pyquest（pyquest 标记）
```

- #59 在合入前（仅本分支）的结果：`sync-week-map.py --check` OK；`linkcheck.py` 无新增断链；`tests/pyquest` 全量通过（Pyodide 在线用例按既有策略在 15 s 上限跳过）。
- 合并后 `tests/pyquest` 的用例数应为集成分支的 191 + #59 新增（见 §4）。
- `pyv2-loader.js` 的 `VER` 不动；游戏资源的缓存号在 `pyquest-loader.js` 的 `VER`（#59 已升到 `"10"`）。

### 3.6 顺手补文档（非冲突项）

`AGENTS.md` 里「《智域守望》浏览器验收」一节之后补一段《蟒蛇远征》的跑法：

```powershell
uv run mkdocs build && uv run pytest tests/pyquest -m pyquest --browser chromium   # 两套测试都不自行构建，改完 docs/ 必须先 build
```

## 4. 三视口基准截图索引（#59 A5）

| 视口 | 拼图 | 内容（每张 10 屏） |
|---|---|---|
| 1366×768 | `docs/agents/pyquest-screens/1366x768.webp`（147 KB） | 01-menu · 02-map · 03-map-achievement-toast · 04-journey · 05-trial · 06-result · 07-shop · 08-lab（RAG 检索台）· 09-hall · 10-archive |
| 1920×1080 | `docs/agents/pyquest-screens/1920x1080.webp`（150 KB） | 同上 |
| 390×844 | `docs/agents/pyquest-screens/390x844.webp`（205 KB） | 同上（纵向重排） |

- 03 号帧用真实路径触发：点地图上的小蟒 → 成就「蟒蛇彩蛋」解锁通知（顶栏中段、不吃指针事件）。06 号帧是 W01 重打后的结算页（无进度进步、不发金币），顺带带出「意外之喜」掉落通知。
- **通知位置复核**：桌面视口通知落在标题栏中段、不遮任何面板；390px 竖屏下通知比标题栏宽，曾会在显示期间盖住屏幕第一行（地图工具条 / 结算页眉）——已定夺改到屏幕底部（悬在「横屏体验更佳」提示上方，achievements.css 的 ≤700px 媒体查询），拼图里的 390 宽 03 号帧为旧位置，重跑截图后更新。
- PNG 原图（不入库）在 `test-results/screenshots/<宽>x<高>/`，由 `tests/pyquest/test_20_acceptance.py::test_viewport_screenshots_are_complete_without_horizontal_overflow` 生成；拼图用 `uv run --with pillow python tests/pyquest/contact_sheet.py`（Pillow 不进项目依赖，不动 uv.lock）。

## 5. 不要做的事

- 不要在主检出 `D:\workspace\courses-wiki` 操作（属隔壁会话）；不要 push `master`；`master` 的合并由 lead 在两边都推完后 `--no-ff` 执行。
- 不要改 `docs/javascripts/pyv2/**`、`docs/python/demos/**`、经典课件、`docs/python.md` 的 WEEKMAP 标记区。
- 不要手改 `uv.lock`。
