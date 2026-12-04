# 蟒蛇远征 · 游戏策划案（GDD）

Status: 定稿（2026-12-01 grill 收敛）。术语以根目录 `GLOSSARY.md` 为准；重制决策见 ADR-0003。本文件是 T01–T16 各任务的唯一设计依据，内容作者的 JSON schema 也以此为准。

## 1. 一句话

《Python 程序设计》的奇幻大陆闯关游戏：进入 `/pyquest/` 后主体是一个 16:9 游戏窗口，玩家以化身沿 8 个地区的路径逐周闯关，每周一关 = 课程旅程（基于周课件重制）+ 试炼（10 题抽题，1–3 星）；另有实验室、集市、裂隙、荣耀殿堂与本地冒险档案。

## 2. 世界与地区

一条从左下营地蜿蜒到右上凯旋门的纵向大陆，8 个地区各占一段路，地貌随模块主题变化。

| 幕 | 地区 | 强调色 | 地貌 / 据点意象 | 关卡 |
|---|---|---|---|---|
| M0 | 启程营地 | 橙 `#e07a2f` | 篝火、帐篷、启程路牌 | W01 导论 · AI 时代为什么学编程 |
| M1 | 工匠镇 | 铜 `#b5651d` | 铁匠铺、工具墙、烟囱 | W02 环境与工具链 |
| M2 | 王城核心 | 靛 `#6b3fa0` | 城堡、广场、王座 | W03 类型与数据结构 · W04 控制流与函数 · W05 IO、异常与类 |
| M3 | 港口渔村 | 蓝 `#2b7bbf` | 码头、渔网、灯塔 | W06 HTTP 与数据获取 · W07 数据可视化与虚拟环境（A/B 两 tab） |
| M4 | 要塞 | 铁灰 `#5a6b7a` | 城墙、闸门、哨塔 | W08 代码质量与模块化 |
| M5 | 魔导塔 | 青 `#19b3b3` | 高塔、符文、星象仪 | W09 API 深入与 Prompt 工程 · W10 结构化输出与 RAG 基础 · W11 RAG 实战与多模态 · W12 AI Agent · W13 FastAPI 前后端与方法论 |
| M6 | 龙巢迷宫 | 红 `#b23a3a` | 岩洞、龙骨、岔路 | W14 项目启动与冲刺一 · W15 联调、独立排查与部署 |
| M7 | 凯旋门 | 金 `#d4a017` | 凯旋门、旗帜、远景海 | W16 答辩与课程总结 |

对照章节（来自 `week-map.json`，只做入口不做关卡）：W01 第00章 · W02 第01章 · W03 第02章(主)/第04章 · W04 第03章/第09章 · W05 第05章/第06、09章 · W06 第11章/第12章 · W07 第13章/第08、14章 · W08 第07章 · W13 第10章；W09–W12、W14–W16 为全新内容周，不渲染对照入口。

## 3. 角色

- **小蟒**：AI 学伴化的小蛇，课程旅程旁白、地图提示、实验室简报的默认说话人；语气是「专业教师口吻」的课程侧写，不说成绩、不说考核。
- **安老师**：真实教师，只出现在「课堂实录」引述卡：老师原话 + 授课日期 + 场景注脚；**不编造台词**，原文只做轻度裁剪。
- **Bug 幻影**：每关据点上的捣蛋雾状小怪；试炼中每答对一题「格式化」一只，答错则它溜走；无暴力表现。
- **化身**：玩家在地图上的小角色，默认皮肤 + 7 款集市皮肤，纯装饰。

## 4. 页面与舞台

- 挂载页 `docs/pyquest.md`（front-matter `title: 蟒蛇远征`、`hide: [navigation, toc]`），站点 URL `/pyquest/`。**不要用 `docs/pyquest/index.md`**：`navigation.indexes` 会把它提升为分组索引，吞掉导航项并把「Python 程序设计」链接指向游戏。正文只有一个挂载根 `div.pq-root[data-pyquest-game]` + `<noscript>` 回退到 `/python/`。
- 运行时 `body.pq-active` 隐藏 Material 外壳（规则只挂在 `body.pq-active` 下，与隔壁 `body.zg-active` 互不干扰）。页面结构：纤细标题栏（LOGO、金币、设置、全屏）+ 舞台。
- 舞台 = 固定 **1600×900 逻辑坐标**，按 `min(可用宽/1600, 可用高/900)` 缩放（`transform-origin: top left`），可用高 = 视口高 − 标题栏高；窗口宽度 ≤700px 时舞台 100%×100% 重排为纵向滚动列，面板变全屏覆盖层，并提示「横屏体验更佳」。
- **Fullscreen API**：标题栏 ⶲ 按钮对挂载根 `requestFullscreen()`，`fullscreenchange` 时重算缩放；Esc 退出。
- `navigation.instant` 生命周期：`document$.subscribe(boot)`；`boot()` 先 `destroy()` 旧实例（移除监听、Three 场景 `dispose()` + `forceContextLoss()`、`body.pq-active`），再挂新实例；异步屏幕用 token 丢弃过期响应。

## 5. 屏幕（无 URL 路由，场景方法 `show*()`）

主菜单（开始/继续、新游戏（二次确认）、冒险档案、荣耀殿堂、设置、关于）→ 地图（默认落点 = 当前前沿关卡）→ 关卡面板 → 课程旅程 / 试炼 / 裂隙 / 对照章节（游戏内 iframe 打开经典播放器）/ 所属实验室；全局：集市、实验室总览、荣耀殿堂、冒险档案（导出/导入/清档）、设置（动效减弱、音效、音乐、皮肤）、弹窗（`role=dialog`，焦点归还，Esc 关闭）。每个屏幕是 `<section role="region" aria-label>`；加载中显示 `pq-loading` 占位。

## 6. 地图渲染（2.5D，ADR-0004）

- **真实 3D 场景**（复用站点唯一的一份 three：`javascripts/vendor/three/` 的 r185 ES Modules，主题层 import map 解析，`PyQuestMap3D.loadThree` 动态导入模块命名空间、不挂全局，与智域守望共用；懒加载，不引第二份）：大陆布局与 16 个节点坐标契约不变（2560×4320 纵向，营地左下 → 凯旋门右上）；在其上加**高度图**（0–400 单位）：北/东侧山脊，凯旋门立崖顶台地，港口在海平面，要塞踮山脊，魔导塔在孤峰，龙巢为峡谷溶洞；外环是海，一条河从山中流经港口入海。
- **相机**：透视 FOV 35° 的真实透视投影（近大远小：画面下缘的地形与道具更大、向北收敛，地面上等距的两点在近处的像素间距大于远处）；细节视角俯角 38°、总览 55°；缩放 = 沿视轴推拉并在两档俯角间插值；平移沿路径夹紧在大陆范围；指针视差为 ±3° 的微小偏航/俯仰；进入地图或点击节点时相机飞行动画 1.2 s（动效减弱时瞬时）。视口 {x, y, scale} 仍是地面平面的卷动 / 缩放契约：视图中心 = 相机焦点，scale = 焦点平面上的舞台像素 / 大陆单位。
- **渲染风格**：阶梯式卡通光照（3 段色阶）+ 烘焙 AO + 一盏暖色平行光软阴影（2048 阴影贴图）+ 雾色取地平线；水 = 正弦波 + 菲涅尔 + 岸边泡沫，河有流向；天空 = 渐变穹顶 + AI 手绘云层慢速视差 + 云影投在地形上；地区光色微调（魔导塔偏冷、龙巢偏红、凯旋门金色）。
- **道具与材质**：程序化低多边形（顶点色 + AI 生成的 tileable 手绘材质：草地、岩壁、沙地、雪、木、石、水）；8 座地区地标（篝火帐篷 / 铁匠铺 / 城堡 / 灯塔码头 / 城墙哨塔 / 高塔符文 / 龙骨岩洞 / 凯旋门）+ 共享树石；16 个关卡节点用立体徽章；道具有动画：炊烟、旗帜、窗灯、水花。材质或道具缺失时程序化兜底（顶点色），场景永远能渲染。
- **生命感**：云影、水面、林间飞鸟、炊烟、窗灯、萤火；`document.hidden` 或舞台离屏（IntersectionObserver）时暂停渲染。
- **关卡节点** = **DOM 叠层**：每帧把节点脚下地形锚点的三维坐标经透视相机投影到舞台像素定位 `<button class="pq-node">`（可键盘聚焦），四态 `is-locked / is-available / is-cleared / is-mastered`、0–3 星、裂隙角标三态不变；节点外观为立体徽章（DOM + 阴影）；点击时相机先飞到节点（1.2 s）再开面板，镜头已在该节点上或动效减弱时直接开。
- **移动端/低端机降配**：≤700px 或 GPU 等级低时 pixelRatio 1、粒子减半、阴影 1024、云层 1 层；只有 WebGL 不可用才回落。
- **动效减弱 = 静态 3D**（系统偏好 `prefers-reduced-motion` 或设置开关，二者取或）：不换渲染器——3D 大陆照常渲染，去掉的只是动效。动画层冻结（云与云影、水面与河流、旗面、炊烟、火苗、窗灯、光池停在当前姿态，道具回到静止姿态；不画飞鸟与萤火；指针视差关闭），没有连续渲染循环（挂载画一帧，之后只在视图 / 尺寸 / 贴图 / 图层变化时按需重绘，节点照旧按透视投影对位），镜头即时落位、地区光色即时切换；运行中切换开关在原地动画 ↔ 静态，不重建场景。
- **SVG 浮雕降级**（已按此实现并接受）：减少动效时渲染静态 3D（冻结动画层、按需重绘、即时镜头）；SVG 浮雕仅在 WebGL 不可用时使用。此时渲染同坐标的**程序化矢量浮雕**——`map.js buildContinentSvg` 用分层路径直接画出羊皮纸浮雕：海有浅→深色阶与岸线泡沫、陆地有沙滩与崖面、丘陵有向阳 / 背光面与雪帽、森林成团并各自带暗部与接触阴影、8 座地区地标带墨线与 2–3 色阶并在脚下投影、河有河岸与高光、路有木桥与脚印串、外加暗角；**不用手绘底图作背景，也不用 SVG 滤镜**（低端机），阴影与高光直接画。同样的节点、卷动与总览，节点按地面仿射公式定位。
- **性能预算**：集成显卡 1080p 60fps；pixelRatio ≤ 1.5；draw call < 300；贴图 ≤ 6 MB；首屏 < 3 s（材质与道具分批加载，先地形后道具）。

## 7. 课程旅程（情报站）

每周一份 `wXX.journey.json`，8–14 个**节拍**，按序呈现，进度条显示 n/N，顶部「返回地图」「完整课件」。

| kind | 内容 | 必填字段 |
|---|---|---|
| `narration` | 小蟒旁白（可选角色表情标签） | `text` |
| `point` | 要点卡：标题 + 正文（纯文本/`code` 行内）+ 可选代码 | `title` `body` |
| `code` | 代码块 + 注解 | `title` `code` `note` |
| `demo` | 嵌入演示（换肤后嵌入的现有演示原件）或原生演示（游戏内重制，见下） | `src`（站点根相对）或 `native`（原生演示 id） |
| `playground` | 迷你运行场（宿主页承载 pyv2 运行场组件） | `code` `expect` |
| `check` | 理解检查单题，答后即出解析，不计金币不计星级 | `q` `opts[4]` `a` `explain` |
| `fieldnote` | 课堂实录引述卡 | `date` `text` `context` |
| `scene` | 地区插画过场 | `art` `caption` |

约束：每周恰好 1–2 个 `check`；有可用演示/运行场的周至少 1 个 `demo` 或 `playground`；`fieldnote` 1–3 条，**只许来自生产仓日期文件夹的真实转写**，无覆盖的周不写。**v1 可用转写**（盘点结论）：`2026-09-16`（→ W02，`2026-09-16-episodes\work\transcript\koubo_16k.json`，243 段）、`2026-09-23`（→ W03，`2026-09-23-episodes\work\transcript\transcript.json`，词级）、`2026-09-30`（Git/GitLab/MCP 课，内容属 W02 尾巴与 W08 的 README/human-in-the-loop，`2026-09-30-episodes\work\transcript_global\`，含分集润色 SRT E20–E24）；其余 7 次课（10-14 → 11-30）只有录像、未转写，周次归属仅凭顺序推断，**转写是后续独立任务**，完成后按本 schema 零代码追加 `fieldnote`；所有文本纯文本，渲染只允许行内 `code`。**完成判定**：看过 ≥80% 节拍且全部 `check` 已作答 → `journey.completed`，首次 +20 金币（进步奖励，仅一次）。中途离开保存 `visited`。

**嵌入演示与换肤**：`demo` 节拍默认嵌入现有演示原件（同源 iframe，`allowfullscreen`），加载后由通用「演示皮肤」模块换肤：token 覆盖 + 字体 + 按钮/输入样式 + 隐藏页眉与回链 + 容器去边框，以游戏的框架与工具条包住；对自带变量的页面（爬虫选择器工作台、两个 W07 实验室）各有一张变量/硬编码色映射表。换肤只改外观不改内容。**原生演示**：最违和的四个演示在游戏内按原件的**全部教学交互**重制、不含 iframe——RAG 检索台（切分→向量化→检索→拼接→生成、top-k 滑块、RAG 开关、语义地图）、解释器流水线（编译四部曲 vs 字节码流水线粒子）、Base64（字节→比特→6 位重排→查表、自定义输入）、对象空间（名字绑定、`is` vs `==`、可旋转；复用 `THREE` 另起小场景）；每个原生演示附与原件并列的截图作为保真证据。其余三个只换肤。

**完整课件**：升级为**游戏全窗口模式**（不是弹窗）：保留游戏标题栏，加课内进度与地区色强调，标题用展示字体；仍是换肤 iframe（覆盖 20 个 `--pyv2-*` token、隐藏课件自带头部、返回按钮、`allowfullscreen`），W07 两个 tab。打开完整课件不计金币。

**运行场**：宿主页 `docs/pyquest/lab/playground.html` 换肤为无框代码面板（同一皮肤模块），Pyodide 走现有 CDN，加载失败显示「运行场需要联网」，**任何奖励不依赖它**。

## 8. 试炼与星级

- 题池 = 课件小测（适配器抓取周课件 `.quiz-data`，W07 含两份）+ 模块页小测中归属该周的题（关卡表指定下标）+ 补充题库（≥10 题）。加载时任一来源失败只记警告，池子照常。
- 每次 **随机抽 10 题**（池子不足则全抽，阈值按比例 `ceil(0.7n)`/`ceil(0.9n)`），题序与选项序由存档种子决定；可重复挑战，重抽。
- 逐题呈现：一屏一题 → 选择即锁定 → 显示对错与解析 → 下一题；顶部进度 n/10 与剩余 Bug 幻影数；「用解题卡」按钮在题旁（排除两个错误项，记 `assisted`）。
- 草稿：中途离开保存 `draft`（题序、选项序、已答、当前下标、是否协助），回到试炼先问「继续 / 重新开始」。
- 结算：`stars`（1/2/3）、`perfect`（n/n 且未协助）、`unassistedStars`、`displayStars = max(stars, 补星?3:0)`；动画顺序 = 幻影清场 → 星级逐颗 → 金币逐枚 → 掉落揭示 → 一条课堂小贴士。
- 金币：首次 `20 + 5×答对`；重打只发 `(答对 − 之前最佳)×5` 的正差；首达 2★ +30、3★ +60、首次完美 +40；双倍金币卡对整次结算 ×2（开始前启用，消耗）。

## 9. 裂隙与掉落

- 裂隙：该关有试炼记录后开放；120 秒倒计时，同 10 题重洗，须答完手动提交，超时自动结算；「完成」= 全部作答（不论对错），独立徽记与完成次数；**无金币、不改星级、不吃双倍**；时间沙漏 +30 秒（开始前用，放弃不退），护盾抵消一次答错（裂隙内一次性）；放弃不保存。
- 掉落（道具不分等级）：首通必掉；刷新最佳 60%；重打 20%；裂隙完成 60%；完美通关必掉；权重 解题卡 30 / 时间沙漏 25 / 双倍 120→15 / 知识卷轴 15 / 护盾 10 / 迷雾罗盘 5；同类持有上限 9，满则重抽其他类，全满进「待领取」列表（永不折算金币）；连续 3 次未掉保底；每次结算至多 1 次。加星卡与皮肤**不进掉落**，只能买。

## 10. 经济与集市

收入表与支出表见 ADR 同级的「经济数值」：

| 来源 | 金币 |
|---|---|
| 课程旅程首次完成 | +20 |
| 试炼首次 | 20 + 5×答对 |
| 重打进步 | Δ答对 × 5（正差） |
| 首达 2★ / 3★ | +30 / +60 |
| 首次完美通关 | +40 |
| 实验室任务 | 每场景首次 +50 / 重复 0 |
| 成就领取 | 入门 30 · 阶段 50 · 实验 50 · 精通 80 |
| 裂隙 / 完整课件 | 0 |

| 道具 id | 名称 | 价格 | 上限 | 效果 |
|---|---|---|---|---|
| `solve-card` | 解题卡 | 90 | 9 | 排除当前题两个错误选项；记协助通关 |
| `star-boost` | 加星卡 | 200 | 9 | 原始 2★ 关卡地图星补到 3★，每关一次，不改原始成绩 |
| `double-coin` | 双倍金币卡 | 120 | 9 | 下次试炼结算 ×2 |
| `hourglass` | 时间沙漏 | 60 | 9 | 裂隙 +30 秒 |
| `scroll` | 知识卷轴 | 40 | 9 | 实验室当前任务提示一次 |
| `shield` | 护盾 | 70 | 9 | 裂隙抵消一次答错 |
| `compass` | 迷雾罗盘 | 80 | 9 | 揭示一条隐藏成就线索 |
| `skin-*` | 皮肤 ×8 | 150–300 | 各 1 | 纯装饰 |

集市固定价格、无抽卡、无折扣、无真实货币；持有达上限的道具禁用购买并提示。全流程收入约 4,500，全买约 7,700——刻意让玩家取舍，加星卡是奢侈品。

## 11. 实验室

| 幕 | 实验室 | 场景（来源） |
|---|---|---|
| M0 | 提问工坊 | 好问题三要素拼装（新）· 坏问题诊断（新） |
| M1 | 解释器之旅 | 编译 vs 解释流水线（包 `interpreter.html`）+ 验证题 |
| M2 | 对象空间 | 名字绑定与 `is`/`==`（包 `objects.html`）· Base64 重排台（包 `base64.html`） |
| M3 | 爬虫靶场 | 选择器工作台（包 `crawler-web-bp.html`）· 数据变形器（包 `w07-visualization-lab.html`） |
| M4 | 工匠诊所 | 虚拟环境诊所（包 `w07-venv-lab.html`）· 代码审查找茬：点出 AI 代码五类问题（新） |
| M5 | 魔导工坊 | RAG 检索台（包 `rag.html`）· 人肉走一遍 ReAct（新） |
| M6 | 联调哨塔 | 联调三坑排查：CORS / 字段 / 类型（新） |
| M7 | 星象台 | 能力模型配点（新） |

**包装演示的场景** = iframe 演示 + 1 道**验证题**（奖励要求验证题答对，杜绝「点开即得」）。新建场景用 DOM/Canvas 实现，键盘可操作（拖拽必有按钮替代）。奖励：首做 +50、新场景 +50、重复 0；实验室全完成点亮徽章。注册契约：`PyQuestLabs.register({ id, module, title, eyebrow, summary, scenes[{id,title,brief,kind}], validateDraft?, showScene })`，中心提供 `sceneFrame / recordAttempt / completeScene / saveDraft / seededShuffle`。

## 12. 成就（28）

| id | 名称 | 条件 | 档 | 隐藏 |
|---|---|---|---|---|
| `first-step` | 启程 | 完成 W01 试炼 | 入门 | |
| `first-perfect` | 完美首战 | 任一试炼完美 | 入门 | |
| `first-drop` | 意外之喜 | 首次掉落 | 入门 | |
| `first-lab` | 动手派 | 首个实验室任务 | 入门 | |
| `toolchain` | 工具齐全 | W02 3★ | 阶段 | |
| `type-whisperer` | 看数据先看类型 | W03 3★ | 阶段 | |
| `loop-slayer` | 循环杀手克星 | W04 完美 | 阶段 | |
| `exception-proof` | 扛得住 | W05 3★ | 阶段 | |
| `ethics-three` | 伦理三问 | W06 完美 | 阶段 | |
| `honest-chart` | 不说谎的图 | W07 3★ | 阶段 | |
| `review-three-step` | 审查三步法 | W08 完美 | 阶段 | |
| `engine-hood` | 拧开引擎盖 | W09 3★ | 阶段 | |
| `machine-talk` | 机器话 | W10 3★ | 阶段 | |
| `react-human` | 人肉 ReAct | W12 3★ | 阶段 | |
| `three-pits` | 联调三坑 | W13 3★ | 阶段 | |
| `defense-three` | 答辩三问 | 完成 W16 | 阶段 | |
| `rift-walker` | 裂隙行者 | 5 关裂隙完成 | 阶段 | |
| `all-journeys` | 课堂常客 | 16 个课程旅程完成 | 阶段 | |
| `rag-handmade` | 手搓 RAG | RAG 检索台全任务 | 实验 | |
| `venv-doctor` | 环境医生 | 虚拟环境诊所全任务 | 实验 | |
| `all-labs` | 实验全能 | 全部实验任务 | 实验 | |
| `full-clear` | 全蟒通关 | 16 关试炼完成 | 精通 | |
| `all-stars` | 群星归位 | 16 关地图 3★（含补星） | 精通 | |
| `pure-three-star` | 无道具三星 | 16 关原始无协助 3★ | 精通 | |
| `comeback` | 逆风翻盘 | 同一关先 <2★ 再 3★ | 阶段 | ✓ |
| `speed-runner` | 速通者 | 裂隙剩余 ≥30 秒完成 | 阶段 | ✓ |
| `collector` | 收藏家 | 集齐皮肤 | 阶段 | ✓ |
| `easter-egg` | 蟒蛇彩蛋 | 点击地图彩蛋 | 阶段 | ✓ |

解锁**由状态推导**、不预存；导入存档若声称未满足的成就要拒绝；金币在荣耀殿堂**领取一次**；称号 = 最近解锁成就的名称；隐藏成就解锁前只显示悬念文案；解锁通知走队列逐条弹出。单周「3★」成就按**原始试炼星级**判定（加星卡补出的地图三星不算，协助通关的原始 3 星算）；只有「群星归位」数地图星级（含补星）。

## 13. 冒险档案

localStorage 键 `pyquest:archive:v1`（全游戏唯一存储键），导出文件名 `pyquest-archive-v1.json`，导入 = 解析 → 全模块 `validateArchive` → 弹窗确认 → 替换。

```ts
interface Archive {
  version: 1; levelId: string;
  settings: { reducedMotion: boolean; sfx: boolean; music: boolean };
  coins: number; rngState: number;              // 持久化 xorshift32，洗题/掉落可复现
  inventory: Record<ItemId, number>; skins: string[]; activeSkin: string; doubleArmed: boolean;
  levels: Record<WeekId, {
    journey: { visited: string[]; completed: boolean; rewarded: boolean };
    trial: { best: { correct: number; total: number; stars: 0|1|2|3; perfect: boolean;
                     unassistedStars: number; displayStars: number; starBoosted: boolean;
                     assisted: boolean; attempts: number };
             draft: TrialDraft | null; lastOrder: string[] };
    rift: { completed: boolean; completions: number; bestCorrect: number; draft: RiftDraft | null } };
  labs: Record<LabId, { scenes: Record<SceneId, { done: boolean; attempts: number }>; rewarded: string[] }>;
  achievements: { claimed: string[] };           // unlocked 不存，推导
  drops: { misses: number; pending: PendingDrop[] };
  createdAt: string; updatedAt: string;
}
interface TrialDraft { id: string; levelId: string; seed: number; questionOrder: string[];
  optionOrder: Record<string, number[]>; answers: Record<string, number>; assisted: boolean; index: number }
```

每个模块提供 `ensureState(state)`（幂等补形）与 `validateArchive(value)`（导入即抛），由核心 `ensureArchiveShape / validateArchive` 串联。无后端、无账号、不是成绩册；页面不写成绩构成与考核方式。

## 14. 美术与音频

- **调色**：羊皮纸 `#f3e7c9` / `#e8d5a8`、墨 `#2b1d0e`；森林绿 `#2f6b3a`、河海青 `#3aa7b8`、山岩褐 `#8a7a66`、日落金 `#e3a33b`（星与金币）；地区强调色见 §2。与《智域守望》的赛博风格区分。
- **UI v2 组件（精致克制）**：面板 = 毛边羊皮纸 + brass 包角 + 分层投影；HUD = 木/铜刻条，金币与星级浮雕；按钮三态、按压位移 1px；空态/加载态用地区插画；可见焦点环。
- **字体**：标题/地区名/全部屏幕标题与主按钮用本地子集展示字体（≤80 KB WOFF2，#78 起覆盖全部标题字）；**旁白与课堂实录用 Noto Serif SC 子集**（衬线故事书感，≤120 KB WOFF2）；正文 Noto Sans SC；代码 JetBrains Mono。
- **图标 v2**：约 50 枚（原 38 + 地区徽章/裂隙/成就等级），统一左上光源与浮雕，2px 墨线 + 平涂 + 内高光。
- **动效规范**：屏幕切换 0.35 s 推入、面板 0.25 s 滑入、星级 0.6 s 逐颗 + 粒子、金币 0.8 s 计数 + 飞入 HUD、解锁飞行 1.2 s；全部受动效减弱约束。
- **地图资产**：AI 生成的 tileable 材质（草地/岩壁/沙地/雪/木/石/水，1024²）与手绘云层（2048×1024）；首版手绘底图 `continent.webp`（1.4 MB）已整体退出——3D 场景不用它，SVG 降级是程序化矢量浮雕；一切资产缺失时程序化兜底（顶点色）。
- **资产生成脚本**（子集字体、参考栅格、手绘材质 / 云层、皮肤 SVG 导出）放仓库 `scripts/pyquest/`，不进 `docs/`（否则会随 mkdocs 发布到站点）。
- **音频**：Web Audio 合成音效（点击木声、答对拨弦、答错闷响、金币叮、星星琶音、解锁号角、成就小号、裂隙滴答）；环境乐 = 100 bpm、4/4、8 小节循环的轻快生成式配乐，全部在 D 大调上：卡林巴 / 马林巴式拨弦旋律走 D 大调五声音阶（D E F# A B），由固定种子生成 2 小节乐句、隔句由较轻的长笛式答句接替、带小变化地循环；I–vi–IV–V（D / Bm / G / A）温暖三和弦每小节一换（每音两个 ±4 音分失谐的三角 / 锯齿声部过低通 1.2 kHz），正弦根音低音与沙锤 / 软底鼓 / 木鱼的手打击；旋律为电平参考（低音 −6 dB、和声 −8 dB、打击 −12 dB）。每地区再加一层性格友好的环境音（−10 dB）：启程营地 / 工匠镇 / 王城核心是明亮稀疏的鸟鸣与微风，港口渔村是柔和的白噪声浪与偶尔的海鸥，要塞只有轻风，魔导塔是 1:2:3 谐和泛音的明亮铃音，龙巢迷宫是主音上的马林巴脉冲与轻微炭火噼啪，凯旋门是更亮的铃音加高八度的和声垫；没有非谐铃音、低频嗡鸣、失谐对与布朗噪声。点「开始游戏」后音乐默认开，可静音并记忆；`visibilitychange` 隐藏时暂停。无音频文件。

## 15. 命名空间与代码约定

- 类前缀 `pq-`、`@keyframes pq-*`、body 钩子 `body.pq-active`、token 挂 `.pq-root`；全局 `window.PyQuest*`（Core/Game/Campaign/Map/Journey/Trial/Questions/Economy/Shop/Rift/Drop/Labs/Achievements/Audio/Art）；属性 `data-pq-*`；存储键仅 `pyquest:archive:v1`。**禁用**：`zg-*`、`Zhiyu*`、`zhiyu-watch:*`、`data-game-*`、`window.THREE` 以外的隔壁全局。
- 经典脚本 IIFE，无构建步骤，可用 ES2015+ 语法；模块 = 服务对象 + `ensureState/validateArchive`；跨模块扩展用核心的屏幕钩子 `Game.hooks.after('showMap', fn)`（不猴子补丁）。
- 安全：课程内容只用 `textContent`，行内 `code` 走白名单；拒绝 `javascript:`/`data:`；外链 `noopener noreferrer`；课件 HTML 渲染白名单同隔壁（丢弃 script/style/iframe/object/embed/form/input/button，`demo` 节拍的 iframe 由游戏自己创建）。
- 无障碍：屏幕 `role=region aria-label`、反馈 `role=status|alert`、弹窗 `role=dialog aria-modal` + 焦点归还 + Esc、可见 3px 金色焦点环、`prefers-reduced-motion` + 用户开关。
- 加载：`mkdocs.yml` 只追加一个 `extra_javascript`（`pyquest-loader.js`），加载器检测到挂载根后按序注入 `stylesheets/pyquest/*.css` 与 `javascripts/pyquest/*.js`（`?v=VER`），Three 懒加载；`extra_css` 不追加。
- 共享文件只做追加：`mkdocs.yml`（nav 「Python 程序设计」组第二项 + 一行 extra_javascript）、`docs/python.md`（hero 区加「进入闯关」按钮，不碰 WEEKMAP 标记区）、`pyproject.toml`（`pyquest` 测试标记）、`GLOSSARY.md`（已完成）。

## 16. 内容 JSON schema

**补充题库** `docs/pyquest/game/wXX.supplement.json`：

```json
{ "week": "w03",
  "questions": [ { "id": "w03-s01", "q": "…", "opts": ["…","…","…","…"], "a": 1, "explain": "…", "source": "w03#5" } ] }
```
`id` 形如 `^w\d{2}-s\d{2}$` 全局唯一；`opts` 恰好 4 项；`q`/`explain` 纯文本（允许行内反引号 `code`）；`source` 可选，指向对应课件页锚点；每周 ≥10 题；教师口吻，解析要说清「为什么」。

**课程旅程** `docs/pyquest/game/wXX.journey.json`：

```json
{ "week": "w03", "title": "类型与数据结构",
  "decks": ["w03.html"], "deckTabs": [],
  "beats": [
    { "id": "w03-b01", "kind": "narration", "speaker": "小蟒", "text": "…" },
    { "id": "w03-b02", "kind": "point", "title": "五种核心类型", "body": "…", "code": "…" },
    { "id": "w03-b03", "kind": "demo", "title": "一切皆对象", "src": "/python/demos/objects.html", "hint": "…" },
    { "id": "w03-b04", "kind": "check", "q": "…", "opts": ["…","…","…","…"], "a": 1, "explain": "…" },
    { "id": "w03-b05", "kind": "fieldnote", "date": "2026-10-14", "text": "老师原话…", "context": "讲 f-string 陷阱时" }
  ],
  "crossRef": ["data-types-basic", "data-types-advanced"] }
```
W07：`decks: ["w07.html","w07-venv.html"]`，`deckTabs: ["A 段 · 可视化","B 段 · 虚拟环境"]`。节拍 id `^w\d{2}-b\d{2}$`；`src` 为站点根相对路径（HTML 原件不被 CI 重写，必须相对或绝对到 `/courses-wiki/` 由加载器推导站点根）。

## 17. 任务拆分（写域互斥，并发 ≤5）

| 任务 | 产出 | 写域 | 依赖 |
|---|---|---|---|
| T01 骨架 | 挂载页、加载器、`core.js`（舞台/全屏/钩子/档案/种子随机/站点根推导）、`base.css`、mkdocs/python.md/pyproject 追加、测试 conftest | `docs/pyquest.md`、`docs/javascripts/pyquest-loader.js`、`docs/javascripts/pyquest/core.js`、`docs/stylesheets/pyquest/base.css`、`mkdocs.yml`、`docs/python.md`、`pyproject.toml`、`tests/pyquest/conftest.py` | — |
| T02 关卡表 | `campaign.js`（16 关、地区、节点坐标、对照章节、题源、旅程引用、实验室归属）、`map-fallback.js` | `docs/javascripts/pyquest/campaign.js`、`map-fallback.js` | T01 |
| T03 地图渲染 | `map.js`、`map.css` | `docs/javascripts/pyquest/map.js`、`docs/stylesheets/pyquest/map.css` | T01, T02 |
| T04 界面壳 | `ui.js`、`ui.css`（菜单/HUD/面板/弹窗/设置/档案/通知队列/全屏按钮） | `docs/javascripts/pyquest/ui.js`、`docs/stylesheets/pyquest/ui.css` | T01 |
| T05 课程旅程 | `journey.js`、`journey.css`、`deck-skin.js`、运行场宿主页、旅程 JSON schema 校验器 | `docs/javascripts/pyquest/journey.js`、`deck-skin.js`、`docs/stylesheets/pyquest/journey.css`、`docs/pyquest/lab/playground.html` | T01, T04 |
| T06 试炼引擎 | `trial.js`、`questions.js`（适配器）、`trial.css` | `docs/javascripts/pyquest/trial.js`、`questions.js`、`docs/stylesheets/pyquest/trial.css` | T01, T02, T04 |
| T07 补充题库 | 160 题（拆 2：W01–08 / W09–16） | `docs/pyquest/game/wXX.supplement.json` | schema（本文件） |
| T08 经济与集市 | `economy.js`、`shop.js`、`economy.css` | `docs/javascripts/pyquest/economy.js`、`shop.js`、`docs/stylesheets/pyquest/economy.css` | T01, T04 |
| T09 裂隙与掉落 | `rift.js`、`drop.js`、`rift.css` | `docs/javascripts/pyquest/rift.js`、`drop.js`、`docs/stylesheets/pyquest/rift.css` | T06, T08 |
| T10 实验室框架 | `labs.js`、`labs.css`、6 个包装场景 | `docs/javascripts/pyquest/labs.js`、`lab-wrapped.js`、`docs/stylesheets/pyquest/labs.css` | T01, T04 |
| T11 新建实验 | 6 个新场景 | `docs/javascripts/pyquest/lab-*.js` | T10 |
| T12 成就殿堂 | `achievements.js`、`achievements.css` | `docs/javascripts/pyquest/achievements.js`、`docs/stylesheets/pyquest/achievements.css` | T04, T08 |
| T13 音效 | `audio.js` | `docs/javascripts/pyquest/audio.js` | T01 |
| T14 美术资产 | 底图、36 图标、8 皮肤、`art.js` 兜底 | `docs/pyquest/assets/**`、`docs/javascripts/pyquest/art.js` | T03（坐标约定） |
| T15 旅程内容 | 16 份旅程 JSON + 课堂实录（拆 4：W01–04 / 05–08 / 09–12 / 13–16） | `docs/pyquest/game/wXX.journey.json` | schema（本文件） |
| T16 测试验收 | `tests/pyquest/*.py`、linkcheck、三视口截图 | `tests/pyquest/**` | 全部 |

每人独立 worktree `courses-wiki-worktrees\pyquest-tNN`，分支 `feature/python-game-tNN`，`--no-ff` 合回 `feature/python-game`。

## 18. 合并清单（隔壁先行）

1. 《智域守望》合并到 `master` 后，把 `master` 合入 `feature/python-game`。
2. `GLOSSARY.md`：把隔壁「安全运维闯关」一节并入「闯关游戏」——删除重复的机制词条，保留 `智域守望`、`异常信号` 两条（作用域写明《智域守望》），把它们定义里的《智域守望》指向改为站点级词条。
3. `mkdocs.yml`：两组 nav 与两份 extra_* 并存；`pyproject.toml`：单一 pytest 配置含 `game` 与 `pyquest` 两个标记。
4. 跑 `uv run python sync-week-map.py --check`、`uv run python linkcheck.py`、全量 `uv run pytest`。

## 19. 验收标准

- `uv run mkdocs build` 零错误；`linkcheck.py` 无新增断链。
- 1366×768、1920×1080、390×844 三视口截图：主菜单、地图、课程旅程、试炼、结算、集市、实验室、荣耀殿堂均完整可见、无横向滚动、无控制台错误。
- WebGL 关闭时 SVG 地图可完成全部主线流程。
- 16 关全部可通关到 3★；28 成就可解锁；导入损坏档案被拒且不改进度。
- 页面不出现成绩构成、评分比例、考核方式。
- 性能预算达标（§6）：draw call < 300、贴图 ≤ 6 MB、pixelRatio ≤ 1.5 由自动化断言；**fps 在软件光栅下只记录不断言，集成显卡 1080p 60 fps 由用户在真机验收**；首屏时间（导航开始 → 第一帧地形，本地开发环境）记入 `docs/agents/pyquest-merge-checklist.md` §6，同样只记录、待真机验收。四个原生演示各附与原件并列的保真截图；换肤后的嵌入演示与游戏调色板一致（截图比对）。

> **复核状态（2026-12-03，#84 v2 收口，分支 `feature/python-game`）**：六条全部达成——`mkdocs build` 零错误、`linkcheck.py` 只有 3 条既有误报、`sync-week-map.py --check` 无漂移；三视口 15 屏拼图 `docs/agents/pyquest-screens/v2-{1366x768,1920x1080,390x844}.webp`，无障碍扫描（region / dialog / 可访问名称 / 焦点环 / live region / WCAG AA 对比度 / 三处 Esc 焦点归还）通过；SVG 主线流程、16 关 3★ 与 28 成就、损坏导入拒绝由 `test_20` 钉住；禁用文案扫描为零（`test_20` / `test_34`）；性能预算实测与四个原生演示的 9 张并列保真图见 `docs/agents/pyquest-merge-checklist.md` §6 / §4c；全量 `uv run pytest tests/pyquest -q` 绿（390 条）。
>
> **两轴复审修复（2026-12-03，t37，Spec c1 / a1 / a3 / a4 / c2 + Standards）**：相机改为真实透视（节点按透视投影每帧定位，`test_11`），魔导塔的「淡青圆盘」查明是孤峰雪帽、雪改为北境山脊雪原，海面加菲涅尔，点击节点先飞到再开面板（`test_08` / `test_11`），手绘底图与裁图工具删除（`test_13`），样式表硬编码色与字面量时长归 token（`test_24`），原生 RAG 语料的课堂检测措辞改写（`test_34`）；§6 SVG 降级一段按实现改写为程序化矢量浮雕（无手绘底图、无 SVG 滤镜），§14 字体预算按已验收的 80 / 120 KB 更正，§19 性能口径改为软件光栅只记录 fps、集成显卡 60 fps 待用户真机验收，首屏时间记入合并清单 §6；三视口拼图按透视相机重出，P2 检查点截图（`D:\workspace\pyquest-notes\checkpoints\P2-perspective\`）；全量 `uv run pytest tests/pyquest -q` 393 通过 + 2 跳过（CDN 不可达的 Pyodide / pyv2 运行场在线用例），细节见 `docs/agents/pyquest-merge-checklist.md` §7.7。

## 20. UI 升级工单（第二轮，ADR-0004；P1 与 P3 末各一次截图检查点）

| 阶段 | 工单 | 依赖 |
|---|---|---|
| P1 地图 2.5D | ① 地形与相机（高度图、透视相机、投影、性能预算）② 道具与材质（AI tileable 材质、程序化低多边形道具、8 地标、16 徽章、程序化兜底）③ 生命感（天空/云影/水/雾/粒子/飞鸟/炊烟/窗灯 + 解锁飞行）④ SVG 浮雕地图重绘 | ①→②→③；④ 独立 |
| P2 整合 | ⑤ 换肤框架（通用皮肤模块 + 3 页变量/硬编码色映射 + 原生演示容器）⑥ 完整课件全窗口模式 + 运行场无框化 ⑦ 原生演示：RAG 检索台 | ⑤→⑥/⑦ |
| P3 UI v2 | ⑧ 面板/HUD/按钮组件 ⑨ 图标 v2 + 节点徽章立体化 ⑩ 字体与排版（展示字体扩展、Noto Serif SC 子集）⑪ 动效规范与粒子 | ⑧→⑨→⑪；⑩ 独立 |
| P4 原生化 | ⑫ 原生演示：解释器流水线 ⑬ 原生演示：Base64 ⑭ 原生演示：对象空间 ⑮ 收口（三视口截图、性能实测、无障碍、合并清单更新） | ⑤→⑫/⑬/⑭；⑮ 最后 |

> **状态（2026-12-03）**：① #65 · ② #66 · ③ #68 · ④ #69 · ⑤ #71 · ⑥ #72 · ⑦ #74 · ⑧ #75 · ⑨ #77 · ⑩ #78 · ⑪ #80 · ⑫ #81 · ⑬ #82 · ⑭ #83 · ⑮ #84——十五张全部落地于集成分支 `feature/python-game`（#84 的收口证据：三视口拼图、性能实测、无障碍扫描、合并清单 v2，见 `docs/agents/pyquest-merge-checklist.md` §4b / §4c / §6 / §7；§19 复核状态见上）。

写域与首轮同一约定（`docs/javascripts/pyquest/`、`docs/stylesheets/pyquest/`、`docs/pyquest/assets/`、`scripts/pyquest/`、`tests/pyquest/`），并发 ≤5；检查点交付 1920/1366/390 三视口截图。
