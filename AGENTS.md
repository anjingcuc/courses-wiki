# AGENTS.md — courses-wiki 仓库

《课程资料》站点：MkDocs + Material for MkDocs 9.x，部署到 GitHub Pages（<https://anjingcuc.github.io/courses-wiki/>）。姊妹仓库 `D:\workspace\python-course` 是内容生产区（微课脚本/教案/录像），发布时拷贝进 `docs/python/v2/`。

## 构建与验证

```bash
uv sync                    # 安装依赖
uv run mkdocs build        # 构建到 site/（本地与 CI 同一条）
uv run python linkcheck.py # 全站断链检查（已知误报 2 条：reveal notes-server ×2；innovation-report/ 为 CI 生成目录，本地缺失亦属既有）
```

《智域守望》浏览器验收（`tests/game/`，`game` 标记）**不自行构建**：夹具直接托管现成 `site/`，所以改完 `docs/` 下任何 JS/CSS/题库后必须先 `mkdocs build` 再跑 pytest，否则跑的是旧产物，会出现看似随机的失败：

```bash
uv sync --group dev                        # 首次：安装 pytest / playwright
uv run playwright install chromium         # 首次：下载浏览器
uv run mkdocs build && uv run pytest -m game --browser chromium   # 每次验收
```

固定机位截图回归（tests/game/test_visual_baseline.py）：tests/game/screenshots/baseline/ 是 1366×768 基线——Python 演示 objects 为三维库升级前（r149）采集，游戏地图 map 在视觉 T02（投影对位）、T03（曙光港区精细重建）、T04（系统中枢工业平台重建）、T05（暗潮深渊坑洞重建）、V3-T01（修三个渲染缺陷）与 V3-T02（城市光云与湿地反光）与 V3-T03（三区色编码与底色提亮）与 V3-T04（终端层直角化：顶栏由切角改直角、地图视口左下多了区域码）各重定一次（进入地图时镜头聚焦下一可玩地标，地图基线在点「地图总览」回到总览取景后采集，守住的是总览布局）；容差与依据见 tests/conftest.py 的 BASELINE_MSE_LIMIT。SCREENSHOT_RECORD=delivered 把本次采集写入 screenshots/delivered/——**该目录不入库**（.gitignore）：PNG 几乎不可压缩、每票重采都是全新 blob，曾让仓库涨到 199MB，而它只给人看、不参与回归；需要交付截图时本地重采即可。baseline/ 的两张是回归比对的参照，必须留在版本库里。SCREENSHOT_RECORD=baseline 只在有意重定基线时使用，且只跑对应的单条用例，别把演示基线一起重写。三维库是本地化的 ES Modules（docs/javascripts/vendor/three/，import map 在 overrides/main.html），不依赖公共 CDN。

浏览器测试在 Windows 上让无头 Chromium 走本机 GPU（tests/conftest.py 的 browser_type_launch_args，ANGLE/D3D11）：地图自 T03 起启用阴影、环境光遮蔽与泛光，软件渲染下每帧数百毫秒，Playwright 的点击会因元素两帧间位置不稳定而等待；GAME_TEST_GPU=0 可强制回到软件渲染。地图按渲染器自动分档：SwiftShader / llvmpipe 走低档，否则高档；玩家可在设置面板的「渲染档位」（自动 / 高档 / 中档 / 低档）手动覆盖，选择随冒险档案 settings.renderTier 保存，切换档位会在对话框下方重建地图。三档只影响画面：高档全部后处理与 2048 阴影，中档关环境光遮蔽、阴影 1024，低档泛光减半（UnrealBloomPass 的 strength 0.35 → 0.175，只减半不关：软件渲染下泛光仍是最便宜的一档后处理，关掉霓虹就只是一块平涂）、关阴影与色彩锚点的点光源、粒子与水面细分减半；生效档位与各项开关写在画布的 data-render-tier / data-render-preference / data-render-sao / data-render-shadows / data-render-particles / data-render-bloom（full / half / off）/ data-render-lights（场景点光源总数）/ data-render-anchor-lights（其中色彩锚点的盏数）上，三档的玩法、可交互性与奖励完全一致（tests/game/test_visual_tiers.py 用同一份存档在三档下完成同一试炼并比对帧率；tests/game/test_visual_lowtier.py 核对低档的声明与画面）。点光源按片元计价——每盏都进全部受光材质的着色循环，三区共 19 盏（每区 3 盏色彩锚点、霓虹源 3 + 3 + 2，暗潮深渊另有 2 盏前脸补光；每块锚点只有一盏灯——曙光港区与系统中枢的泼色灯是 6 cd，由 T03 时的 5 cd 主灯与同位的 1 cd 补灯并成，同位同色的两盏灯在着色上就是一盏，多一盏就多付一份片元开销；tests/game/test_visual_tiers.py 核对这份账）是低档最大的开销之一，所以低档不下发锚点的 9 盏（colorAnchor 的 spec.light 为 false、区域按 settings.anchorLights 决定），色编码由雾色、云色与自发光牌面继续承载。

地图的三个渲染缺陷（V3-T01）各有规律，改后处理前先读：环境光遮蔽的参数必须写在 `saoPass.params` 上——pass 实例上的 kernelRadius / minDistance / maxDistance 是死属性，实际跑的是默认值；`saoScale` 取 40 把单像素遮蔽量夹在 1 以内（默认 1 配正交相机的 far=120 会把任何法线起伏放大 120 倍，水面波谷整片自我遮挡，遮蔽量越界后 1 − 遮蔽 成了负辐射，经 ACES 变成纯黑或假白——旧画面里的辉光有一部分是这个假象）。泛光阈值 1.0（只有 HDR 大于 1 的像素才晕开，此前阈值 50 从未生效），发光件的 HDR 倍率由 aissop-lowpoly 的 glowMaterial 夹在 3 以内（在着色器里夹，kit.build / kitGeometry 与运行期改倍率的路径一并覆盖）。场景雾色跟随视图：区域视图取该区模块导出的 fogColor，聚焦取锚定地标所在区域，地图总览取三区线性均值，约 600ms 插值、减少动态效果下直切，当前值写在画布 data-fog-color 上。亮度门槛在 tests/game/test_visual_brightness.py：镜头停稳后截画布盒子做 Rec.709 统计，亮度低于 20 的像素不超过 15% 已守住；均值不低于 70 由曙光港区与系统中枢守住（V3-T03 三区色编码 / 底色提亮 / 色彩锚点后实测 76.4 / 78.1，标记已摘），地图总览（63.1，V3-T05 收口复测 63.2）与暗潮深渊（69.2，复测不变）仍是已知未达项（xfail strict；剩余暗源不再是近黑材质——四视图低于 20 的像素都不超过 1.5%——而是画面本身：总览约 57% 是水面、本体 48 左右，深渊坑底只吃到环境光；门槛不放宽、标记不摘，xfail 的原因文案与本段一致），各视图实测写入 test-results/map-brightness.json。

城市光云与湿地反光（V3-T02）各有一条规律，改云或水之前先读。城市光云是 aissop-lowpoly 的 cityCloud：三层错位叠放的水平圆片，贴径向渐变贴图（cloudTexture）做柔边，不受光（MeshBasicMaterial 自发光），按区域色编码染色——区域模块只导出自己的 cloudColor（曙光港区暖橙灰、系统中枢青绿灰、暗潮深渊品红灰），并仍投影（圆片的几何轮廓就是云的轮廓，阴影贴图按它绘制；不要给云加 alphaTest，那会把柔边重新切成硬边）；云登记进 aoExclude。此前它是压扁的二十面体配受光材质，背对主光又透出暗水面，渲染成黑团。漂移逻辑不变，但相位取 t=0 落在原位（x0）：减少动态效果下 update(0) 反复调用，云停在各自区域的上空，而不是漂移区间里偏西 20 单位的回绕点。湿地反光有三层：水面本色 0x2a5a7a、粗糙度 0.08、自发光底色 0x144a66 × 0.35（夜空很暗，环境反射只给水面添几分亮度，底色才是画面不黑的保证）；场景环境贴图改从真实场景烘出（captureEnvironment：天球、落日与三区的云、霓虹一并烘进 PMREM，environmentIntensity 0.6）——等距正交相机下整片水面映的是同一个镜面方向，环境里有云与霓虹的自发光，水面才映出它们的颜色；霓虹倒影光带（lightStreak）贴在水面镜面点上朝观众方向拉长，由 aissop-game.js 按相机视线方向铺（区域交出 waterLights），光带要抬到水面波峰（约 0.28）之上，否则被起伏的水面自己挡住。投影层把云心与镜面点写在画布 data-cloud-points / data-water-points 上（"dawn:x,y,x,y;system:…"，与 data-anchor-x/y 同一布局像素空间，取整后不变不写 DOM），tests/game/test_visual_lightcloud.py 据此采样云本体亮度、色相与水面反射亮度，不写死像素位置。

三区色编码与色彩锚点（V3-T03）各有规律，改雾色或广告牌前先读。色编码（GLOSSARY）落在雾色、云色与广告牌高亮三处：区域模块导出的 fogColor 同时是天空底色，相对亮度按 8 位 sRGB 值的 Rec.709 加权亮度 / 255 计（与亮度门槛同一把尺），每区不低于约 0.25，色相落在该区扇区（曙光港区暖橙调靛蓝 220–250°、系统中枢青绿偏琥珀 155–200°、暗潮深渊品红偏紫 275–330°），tests/game/test_visual_colorcode.py 据此核对导出值。色彩锚点是 aissop-lowpoly 的 colorAnchor：一块满幅高饱和的自发光牌面（billboard 的 anchor 形态，design.solid 画色块与暗色斜纹，不轮播）加一盏同色点光源——物理光照下 0.5–1 cd 只够添一分色，要压过半球光与主光才看得见泼色，默认 5 cd / 距离 8（曙光港区与系统中枢经三区共用的套件 LP.anchorKit 放置锚点并把泼色灯提到 6 cd，暗潮深渊 10 cd / 距离 16）——并登记进区域的 waterLights（倒影光带另记温和的强度，不跟坎德拉走；waterLights、colorAnchors、anchorLights 盏数与 waterLevel 由 LP.regionExports 汇总成区域交给投影层的公开结果，云的漂移是 LP.driftClouds，三区不再各写一份）；区域只绑自己的色板与支架形态，避开地标广场、标签与视线上的遮挡，并把 colorAnchors 交给投影层写在画布 data-billboard-points 上（与 data-cloud-points 同一布局像素空间），测试据此采样牌面与四边。HDR 倍率仍受上限 3 约束，但 ACES 的输入矩阵把约三分之一的绿通道折进红通道：橙与品红在 2 倍下仍饱和，青绿越高越白，所以中枢的牌面只推到刚过泛光阈值（1.1）。底色提亮只动近黑材质（道路 0x2a3448 配 roadMaterial、崖面与台地侧面约 0x2e3848、坑底岩面），建筑墙体色板与状态发光件的熄灭态底色不动；深渊坑底的暗是受光不足（凹地被环境光遮蔽压暗、又被系统中枢的云影罩住），反照率已与墙体同级、再提就分不开地面与建筑，靠锚点的光与一层极低的地形自发光垫底。等距投影里靠前的建筑在屏幕上落在后方地标的下方（z 更靠前、y 更高的栈桥盖住泵房牌下的墙），要采样牌的四周，先从牌心扫出牌面盒子再看四边，不要写死「正下方」。

地图节点的对位由三维投影驱动（aissop-game.js 的 startThreeMap）：标签、异常信号入口与星尘彩蛋的位置来自 Vector3.project(camera)，公开结果是标签上的 data-anchor-x/y 与轮廓环 .zg-focus-ring[data-ring-level]（每帧跟随镜头，只在形状变化时写 DOM）。浏览器测试核对「标签在建筑上方、可点击、不被面板遮挡」时用 tests/conftest.py 的 assert_projected_label_is_operable 等助手读这些结果，不写死像素；WebGL 不可用时退回手工绘制的等距插画（docs/javascripts/aissop-map-illustration.js：三大区域各一个 `<g>`、十二处地标各一条剪影路径，viewBox 1468×620 与地图区域内容盒同尺寸，标签仍贴在剪影顶部的 data-anchor-x/y 锚点上，tests/conftest.py 的对位助手照常可用，tests/game/test_visual_fallback.py 核对），窄屏没有投影，仍用网格位置。点「建筑本身」用 building_click_point：前排建筑与前排标签会盖住后排地标的固定比例位置，助手在轮廓环内按候选比例用真实点击逐点核实，取打开该地标自己详情的点。三个投影元素（.zg-node、.zg-anomaly-entry、.zg-stardust）与区域视图条（.zg-region-button）的位置只来自投影 transform 或各自样式表，它们建元素时统一带标记类 .zg-world，aissop-ui.css 的描边按钮重置只用 :not(.zg-world) 把它们整体排除（区域视图条是保留切角的世界层控件，样式在同一文件里自成一体）——一旦有按钮规则给它们加上 position / transform，悬停就会把元素甩离指针并在两处之间每帧振荡，鼠标点不中（tests/game/test_visual_projection.py 核对异常入口静止、悬停、按压时 position 与 transform 不变）。

界面几何按层分离（ADR-0004，V3-T04）。终端层——主菜单、面板、对话框、按钮、补给站、荣耀殿堂、冒险档案、设置、实验室、裂隙与试炼——是直角加 1px 细描边的工业终端：半透明炭黑底，不模糊、不投影（模糊只在模态遮罩上），四角的 L 形角标三角、十字定位标与右上短条都是背景图层（aissop-ui.css 的 --zg-marks；自定义属性在声明它的元素上求值，要随 --zg-corner 一起换色的元素得自己再声明一份），全部外观只在 aissop-ui.css；aissop-game.css 里被它覆盖的旧规则已删，.zg-root button 只再给世界层的三个投影元素供描边、圆角与过渡。世界层——地图上的地标标签、轮廓环、区域视图条——保留各自的切角或圆角（区域视图条是 clip-path 切角、地标标签是 10px 圆角渐变标签、轮廓环是贴着建筑轮廓的 polygon），不随终端层直角化，并保留自己的悬停反馈（标签描边转青、区域条扫描线），「地图总览」的按下态与键盘焦点环也改成青色：当前视图属于「选中」，琥珀只留给奖励。一色一职：青色只表示选中、下一目标、可交互（试炼选项、裂隙芯片、实验模式的选中态都是青色），琥珀黄只表示奖励、金币、成就、星尘（HUD 金币、补给站价格、结算的金币行、奖励类面板的描边与角标），黄黑斜纹只出现在不可逆的确认按钮上（.zg-danger 与裂隙的「放弃裂隙」，一屏最多一两处），其余警示只用文字与描边。装饰性编号（地图视口的区域码与节点码、实验室卡片与关卡记录的编号）用 ::before / ::after 的 attr() 生成，必须带空的替代文本（content: "…" / ""）——不带替代文本的生成内容会被 Chromium 并入可访问名称，get_by_role(..., exact=True) 就找不到按钮了。面板内部用分舱式版面（规格 #86 §11）：节点详情的名称之下是带标签的字段行（.zg-field：状态、章节、历史最高、裂隙状态），行间一条细线，说明性文字压成 13px 的小数据（.zg-node-note）；真标签取文案自带的那一段（「历史最高 」带着后面的空格，拆成两段拼回去与原文一字不差），状态 / 章节 / 裂隙的标签由 CSS 按行的 data-field 生成（同样带空的替代文本）——新加字段行走 Game.prototype.appendDetailField，不改文案。tests/game/test_visual_terminal.py 核对以上各条。

键盘与焦点（V3-T05，工单 #91）各有规律，改世界层按钮或弹层前先读。区域视图条的切角由 clip-path 裁出，outline 会随之整个裁掉——计算样式仍报 solid，屏幕上却什么都没有。区域视图条在 T04 之前就是切角（切角与内侧焦点环都来自当时通用的描边按钮规则），T04 重写区域条样式时丢了原有的 inset 焦点环，T05 补回：焦点提示改画在盒子内侧（描边与两条切角斜线转青，再嵌 3px 青环），规则写成 :focus-visible:not(:disabled) 与悬停 / 按下态同一特异性（0,4,0）且排在它们之后，指针恰好停着时也不被盖掉；tests/game/test_visual_keyboard.py 不读计算样式，而是截元素四周的画框数聚焦前后青色像素的增加量。弹层的 aria-modal 只约束辅助技术，键盘的 Tab 仍会走到弹层之外的界面甚至浏览器工具栏：aissop-game.js 的 trapTabInModal 在弹层打开期间让 Tab / Shift+Tab 只在对话框内循环，焦点已在弹层之外时拉回。补给站购买或激活后整屏重绘，焦点会丢回文档开头：refocusItem 把它留在同一张道具卡的第一个可用控件上（这张卡没有可用控件时顺延到后面的卡，全都没有则交给顶栏「返回地图」）。旧档案可能没有 settings 字段（动态效果、音频与渲染档位都是后来加的），ensureArchiveShape 补上默认值，否则设置对话框里改任何一项都会在 state.settings[key] 赋值时抛出未处理错误。减少动态效果下 T04 的动效全部关闭：150ms 的过渡与 200ms 的切入动画由 .zg-reduced-motion 的全局 animation: none / transition: none 兜底，按压的 1px 位移与区域视图条的悬停扫描线另由 aissop-ui.css 末尾的规则撤掉（黑白反转、描边转青、色条、aria-pressed、状态行、选中描边与点亮的星都是状态反馈，保留；终端层按钮的悬停 / 按压规则特异性 0,3,1——:where(:not(:disabled)) 不计特异性，刚好压过变体按钮的 0,3,0，再往下压就会被变体盖掉——压过它的规则须高于它：.zg-reduced-motion 版多一个类，系统级媒体查询版保持同样写法并排在它之后），系统级 prefers-reduced-motion 同样处理；tests/game/test_visual_motion.py 核对以上各条。

地图的镜头与区域：地图区域带区域视图条（曙光港区 / 系统中枢 / 暗潮深渊 / 地图总览），当前视图写在 .zg-map-field 的 data-view 上（overview / 区域名 / focus，聚焦时另有 data-focus-level 指向锚定地标）；拖拽平移、滚轮以指针为锚缩放，任一输入立即中断运镜，减少动态效果下运镜退化为直接切换（tests/game/test_visual_region.py 只通过标签锚点核对这些行为）。三条聚焦运镜都以地标标签中心为锚推近：进入地图时聚焦下一可玩地标（.zg-node.is-next，约 1.08 倍），解锁新地标后回到地图从总览飞越地形到它（约 1.8 秒），点击地标时再推近（相对当前取景至少 1.12 倍，约 0.45 秒；同一地标只推一次）。倍率只是上限：任何地标标签将越出视口或钻到详情面板下面时就逐级减小倍率，全部标签始终完整可见——大量用例在进入地图后直接点击远处地标，靠的就是这条约束。推近以 aissop-game.js 的 computeFocusView / computeAnchoredZoom / keepsLabelsInView 实现，倍率与时长是文件顶部的常量。曙光港区的几何、环境与动态物在 aissop-region-dawn.js，系统中枢（含支线自动化工坊）在 aissop-region-system.js，暗潮深渊（含旧世界档案石碑与其迷雾穹罩）在 aissop-region-abyss.js；三区共用 aissop-lowpoly.js 的倒角挤出、车削、几何合并、顶点色材质与护栏 / 台阶 / 窗格 / 状态发光件等地标装配件（楔形坡道 wedge 与台体 frustum 的面按从外侧看逆时针绕序）；杆件、管线、警示条纹、灯泡、流体管道、雾片、广告牌与旗这些区域小件同样住在 lowpoly，区域模块只绑定自己的色板与支架形态，不要再在区域里复制一份。区域模块的 build 收到 { tier, reduced, archiveUnlocked }：渲染档位、减少动态效果与档案解锁状态，暗潮深渊据此决定迷雾穹罩是静止笼罩、散开还是直接散尽；减少动态效果下区域与地标的 update(0) 反复调用，动画件据此直接呈现终态。另注意本游戏的 SAO pass 会把顶点色 MeshBasicMaterial 的细发光线放大约四倍（另两区的发光线因此偏白），必须保持本色的发光线用单色 MeshBasicMaterial 单独建网格。区域模块只产出一个区域（build）与若干地标（buildLandmark，可带 update / applyState 钩子供地图的动画循环与 DOM 对表调用），地标本身仍由 startThreeMap 组装进投影与拾取层；三大区域自此全部重建，buildIsland 只是区域模块缺席时的图元兜底。

本地检出缺失 LFS 附件时，新建 worktree 用 `GIT_LFS_SKIP_SMUDGE=1`，避免 smudge 被杀毒软件拦截。

本地预览用 junction 静态托管（Git Bash 后台热重载不可靠，site_url 带 `/courses-wiki/` 子路径）：

```bash
mklink /J D:\workspace\pyserv-8000\courses-wiki D:\workspace\courses-wiki\site
python -m http.server 8000 -d D:\workspace\pyserv-8000   # http://127.0.0.1:8000/courses-wiki/
```

push 到 `master`（或 `main`）触发 CI：uv sync → sed 重写 `/img/`、`/assets/` 前缀 → `mkdocs gh-deploy --force`。线上生效有最长 10 分钟 CDN 缓存。

## 目录

```
docs/
├── python.md                        # Python V2 主页
├── python/v2/m0.md … m7.md          # 8 个模块页（要点+运行场+小测+互链）
├── python/v2/slides/w01–w16.html    # 16 周高交互课件（slides.js 框架）
├── python/v2/extensions.md          # 拓展自学长廊（汇总各周拓展章节）
├── python/v2/notes/ + notes-index.md  # 88 篇经典笔记
├── python/demos/                    # 4 个全屏交互演示（interpreter/objects/base64/rag.html）
├── aissop.md + aissop/              # 智能系统安全运维与实践
├── javascripts/                     # pyv2-loader.js（懒加载组件）+ pyv2/ + vendor/（本地 GSAP/Three/Pyodide）
├── stylesheets/pyv2.css             # V2 设计系统
└── assets/reveal/                   # reveal.js（复制自 material/，供旧课件 symlink 用）
```

两套课件并存，勿混：**新版** `docs/python/v2/slides/wXX.html`（slides.js 自研）；**旧版**各 `docs/<课程>/章目录/` 下 `slide.txt` + `slideshow.html` symlink → 根 `material/slideshow.html`。本地 Windows 检出 symlink 为纯文本属正常——Linux CI 上 mkdocs 跟随 symlink 复制播放器并改写资源前缀，旧课件只能在线上验证。

## 关键约定（改之前读）

### Git 与 LFS
本地缺失的 LFS 附件（.exe/.zip/.whl/.mp4）在 `git status` 里呈现为「幽灵删除」。暂存改动时**逐个列文件名**（不要用 `git add <目录>/`），提交前 `git diff --cached --name-only --diff-filter=D` 应为空（除非有意删除）。误删后恢复：`git reset HEAD~1 -- <路径>` + `git commit --amend`。功能在 `feature/python-v2-ai-native` 上做，`--no-ff` 合并回 `master` 后两边都推。

### 周↔章节映射
`week-map.json` 是周↔模块↔经典章节的单一事实源（ADR-0001）。改映射只改它，然后跑 `uv run python sync-week-map.py` 同步五处消费点（主页周卡片 / wXX 顶栏对照按钮 / 模块页页脚 / 经典播放器反向映射 / 《蟒蛇远征》`campaign.js` 的关卡表元数据区）；`--check` 校验漂移。五处消费点由 WEEKMAP marker 圈定，marker 间内容勿手改。

### MkDocs 链接
markdown 链接会被重写，**原生 HTML `<a href>` 不会**——HTML 块里的链接必须手写最终 URL。`use_directory_urls` 下页面 URL 比源文件多一层目录：`docs/python.md` → `/python/`，`docs/python/v2/m0.md` → `/python/v2/m0/`，`docs/python/v2/slides/w01.html` → `/python/v2/slides/w01.html`。改完链接跑 `linkcheck.py`。

### Python V2 交互组件（loader 懒加载）
- **运行场**：`<div class="py-playground" data-py-title="…"><textarea>代码</textarea></div>`（HTML 转义 `<`，textarea 里不放 `<script>`）。
- **小测**：`<div class="pyv2-quiz"><script type="application/json" class="quiz-data">{"title":..,"questions":[{q,opts,a,explain}]}</script></div>`；题干与解析是纯文本（不支持 HTML 标签）。
- **知识图谱**：`#pyv2-kgraph` canvas + `#pyv2-kgraph-data` JSON（modules/lessons/links/crosslinks）。
- **AI 学伴**：页含 `<div data-pyv2-ai hidden></div>` 出现浮窗（OpenAI 兼容接口，密钥存 localStorage）。
- 组件脚本加载带 `?v=N`——改动 `docs/javascripts/pyv2/` 下任何组件后，把 `pyv2-loader.js` 里的 `VER` 递增。

### 课件框架（slides.js）
- 结构：`body.sl-page` > `header.sl-top`（顶栏：周次/链接）+ `div.pyv2-slides` > 若干 `section.slide`（封面加 `.cover`）。
- 分步：内容元素加 `class="frag"`，按 → 逐条展开。
- 翻页：键盘 ←→/空格、右下角按钮、触摸滑动、深链 `#/n`。
- 每份课件第二页放「今日课表（100 分钟）」表格；嵌演示用 `<div class="demo-frame"><iframe src="../../demos/X.html" loading="lazy"></iframe></div>`。
- 视觉对齐参考 `D:\workspace\AI4teacher\工作坊-自定义SKILL\index.html`：浅色纸面卡片、圆角 16px、悬停上浮、h2 左竖条。

### 内容原则
- 文案用专业教师口吻：说「AI 结对编程/开发」「答辩三问」「延伸阅读」等。
- 课程安排以课堂说明为准：页面不写成绩构成、评分比例与考核方式（由教师线下口述）。
- 生产资料（微课源稿、字幕、录像）放 `D:\workspace\python-course`，本仓库只放发布内容。

## Agent skills

### Issue tracker

Issues are tracked as GitHub issues on `anjingcuc/courses-wiki`, via the `gh` CLI. See `docs/agents/issue-tracker.md`.

### Triage labels

The five canonical triage roles use their default label strings (`needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`). See `docs/agents/triage-labels.md`.

### Domain docs

Single-context layout: `GLOSSARY.md` and `docs/adr/` at the repo root (created lazily by `/domain-modeling`). See `docs/agents/domain.md`.
