/* ============================================================
 * map3d.js — PyQuestMap3D：Three.js 真实 3D 大陆（高度图地形 + 卡通光照 + 阴影 + 雾 + 天空 / 云 / 生命感；SVG 大陆为回退）
 *
 * ------------------------------------------------------------
 * 接缝（#66 道具 / #68 后续工单只依赖这里公开的东西）
 * ------------------------------------------------------------
 * 挂载
 *   hooks.after('showMap')：在 map.js 建好 .pq-map 之后运行。WebGL 可用就把 <canvas class="pq-map__canvas">
 *   插到 .pq-map__viewport 的第一个子元素——绘制在 SVG 大陆（.pq-map__world）与节点叠层（.pq-map__nodes）之下；
 *   section 加 is-webgl 类（map3d.css 让 SVG 大陆 visibility:hidden，节点照旧由 map.js 定位）。
 *   不可用（WebGL 缺失 / three 加载失败 / 上下文丢失）→ 什么都不做或干净地拆掉画布，SVG 大陆留在原地。
 *
 * 动效减弱 = 静态 3D，不是 SVG（GDD §6 / ADR-0004）
 *   系统偏好 prefers-reduced-motion 或设置里的「动效减弱」开关（Game#applyMotion 维护的根类 pq-reduced-motion）
 *   只改变场景的动效模式，不换渲染器：PyQuestMap3D.active 照常为 true，state().reduced 为 true。
 *   静态模式冻结动画时钟（云 / 水 / 河 / 炊烟 / 火苗 / 窗灯 / 光池停在当前姿态，旗面与浮沉道具回到静止姿态），
 *   不画鸟与萤火，指针视差关闭，地区光色 / 俯角 / 手绘材质淡入全部即时落位；没有连续 requestAnimationFrame 循环：
 *   挂载画一帧，之后只在视图变化（data-pq-view）/ 尺寸变化 / 贴图到位 / setLayer / setReduced 时按需重绘，
 *   每次重绘后照旧 Map.syncNodes 让 DOM 节点跟上相机。运行中切换（设置开关 / 系统偏好变化）在原地动画 ↔ 静态，
 *   不拆场景（setReduced）。镜头移动由 map.js 在动效减弱下即时落位（进图不飞、点节点直接开面板）。
 *
 * 坐标契约（与 map.js / campaign.js 共用，不另立一套）
 *   大陆坐标 (wx, wy)：2560×4320，原点左上、y 向下（南）。舞台像素 = ((wx − x)·scale, (wy − y)·scale)。
 *   场景坐标（Three.js，y 向上）：x = wx，y = 高度（0–400，海面 0 以下），z = wy / sin(俯角)。
 *   节点永远由 map.js 定位，本模块绝不改节点；它负责的是：把「地形上出现在大陆坐标 (wx, wy) 处」的表面点
 *   （anchorAt）经当前相机投影成舞台像素（project），map.js 每帧拿这个像素摆节点——节点踩在脚下的据点上。
 *
 * 投影：真实透视（Spec c1，ADR-0004）
 *   相机是 PerspectiveCamera(35°) 的机架：沿视轴的推拉距离由 FOV 反推（dolly = 舞台半高 / (scale·tan(FOV/2))，
 *   焦点平面上 1 大陆单位 = scale 舞台像素）、俯角随缩放在 38°（细节）/ 55°（总览）间插值、指针绕焦点 ±3° 偏航 / 俯仰，
 *   进图 1.2 s 飞行。投影矩阵就是这台相机自己的（不再覆盖成正交截面）：近大远小——画面下缘的地形与道具更大、
 *   向北收敛，地面上等距的两点在近处的像素间距大于远处。视口 {x, y, scale}（data-pq-view）仍是地面平面的卷动 / 缩放契约：
 *   视图中心的大陆坐标 = 相机焦点（投影到舞台正中），scale = 焦点平面上的舞台像素 / 大陆单位；map.js 在 WebGL 模式下
 *   用 project(anchorAt(wx, wy)) 摆节点（每帧，Map.syncNodes），SVG 模式回到仿射公式。
 *   state().camera.projection = 'perspective'。
 *
 * 公开接口 window.PyQuestMap3D
 *   active                       是否有场景挂在当前地图上
 *   state()                      诊断快照 { active, reduced（静态模式：动效减弱下场景冻结、按需重绘）, view,
 *                                camera: { x, y, scale, tilt, fov, dolly, projection,
 *                                aspect, near, far, flying, zScale, parallax: { yaw, pitch } }, canvas: { width, height, cssWidth,
 *                                cssHeight, pixelRatio }, paused, frames（动画帧数；静态模式下空闲不增长）, fps, firstFrameMs（导航开始 → 第一帧地形，毫秒）, drawCalls,
 *                                textures: { count, bytes, detail: { status: 'procedural'|'loading'|'handpainted'|'fallback',
 *                                files, mix }, sky: { status: 'procedural'|'loading'|'painted'|'fallback', size } }
 *                                （bytes = 解码后显存，含 mipmap ×4/3 与云层）,
 *                                shadowMap, tier: { name, source, pixelRatio, shadowMap }, layers,
 *                                props: { total, shared, landmarks, landmarkKinds, animatedLandmarks, animations, pads,
 *                                counts: { 种类: 实例数 }, regionProps: { 地区: 专属小道具种数 }, bridges } | null,
 *                                time（动画时钟，驱动火苗 / 旗面 / 炊烟 / 窗灯 / 浮沉 / 云 / 鸟）, baseTexture,
 *                                light: { region, mix, tint, target, sun, fog, glow, dusk },
 *                                sky: { dome, skyClouds, texture: { status, size }, clouds: { count, offset, drift },
 *                                       shadow: { offset, light, strength } },
 *                                life: { birds: { flocks, count, centers }, fireflies, smoke },
 *                                water: { waves, foam, fresnel, riverStreaks, bridgeFoam },
 *                                unlock: unlock() }；未挂载时 { active: false }
 *   heightAt(wx, wy)             高度图采样（大陆坐标 → 高度，单位 0–400，海上为负）。纯数据，无 WebGL 也可用
 *   anchorAt(wx, wy)             「出现在大陆坐标 (wx, wy) 处」的地形表面点的场景坐标 { x, y, z }（按当前俯角；
 *                                未挂载时按细节俯角）。道具要踩在某个 DOM 节点脚下就用它
 *   project({ x, y, z })         场景坐标 → 舞台像素 { x, y }（当前透视相机的真实投影；未挂载时 null）——
 *                                map.js 的节点 / 化身 / 解锁横幅与测试都从这里拿像素
 *   fitOverview(view) → view    透视总览取景：把仿射总览 { x, y, scale } 沿南北平移 / 微缩到大陆轮廓与 16 个节点徽章
 *                                都在舞台内（map.js 的 overviewTarget 用；未挂载原样返回）
 *   pin(object, wx, wy) / unpin(object)   把一个 Object3D 钉在大陆坐标上：每帧按当前俯角重算位置
 *   setLayer(name, on) → bool    开关动态层：'water' | 'clouds' | 'particles' | 'flags' | 'parallax' | 'sky' | 'birds'；
 *                                设置跨进图记忆；未知名字返回 false（'particles' 含炊烟，'flags' 含节点旗，
 *                                'clouds' 含云影，'sky' = 渐变穹顶与地平线上的云）。静态模式下照旧生效（鸟 / 萤火本就不画），
 *                                并按需重绘一帧
 *   setReduced(on) → bool       原地切换动效模式（true = 静态 3D，false = 动画），不拆场景；没有场景时返回 false。
 *                                设置开关与系统偏好的变化由本模块自己监听（watchMotion），一般不用手调
 *   setFlags([{ x, y, color? }]) 自定义旗帜锚点（世界坐标 = 旗杆脚）；null 回到缺省的 8 面地区旗
 *   setSmokePoints([[x, y], …])  自定义炊烟源；null 回到缺省的 3 处（营地篝火 / 铁匠铺 / 工匠镇民居的烟囱口）
 *   playUnlock(levelId) → bool   解锁演出（#68）：地图正在显示就立刻演出；否则武装下一次进图。
 *                                演出 = 镜头飞到该关（复用 PyQuestMap.focusLevel，动效减弱时瞬时）+
 *                                button.pq-node[data-pq-level] 加 is-unlocking（~1.6 s，不改节点结构）+
 *                                节点旁的羊皮纸横幅「新关卡解锁 · Wxx」（.pq-map__nodes 内，跟着节点走）
 *   unlock() → { pending, active, banner, reduced, flying }   演出状态：待演出的关卡 / 正在演出的关卡 / 横幅在不在 /
 *                                是否动效减弱 / 视口是否在飞（WebGL 与 SVG 地图、有无动效减弱都可读）
 *   destroy()                    立即拆掉场景并落回 SVG
 *   loadThree() → Promise<THREE>  站点唯一一份 three（r185 ES Modules，import map 解析到本地 vendor/three/）的加载 Promise
 *                                （模块级缓存，同页只请求一次；resolve 模块命名空间，调用方按 THREE.XXX 取用）；
 *                                其它模块（#83 原生演示）要用 THREE 时走这里，不要再起第二份导入
 *
 * 解锁演出怎么触发（#68，模块级，WebGL / SVG 都生效）
 *   PyQuestTrial.onResult({ game, id, result })：result.firstAttempt 且下一关已因主线解锁开放 → 武装
 *   { game, id: 下一关 }；hooks.after('showMap') 时消费。进图本身（map.js enter）就飞向前沿 = 刚解锁的关卡，
 *   所以新进图不重复起飞（1.1 s 的进图飞行即「飞到新关卡」）；地图已显示时（playUnlock 手动触发）
 *   走 PyQuestMap.focusLevel 的 600 ms 飞行。PyQuestRift.onSettle 也订阅了，但裂隙不影响主线解锁
 *   （GDD §9），裂隙结算不武装演出。动效减弱：不飞（map.js 瞬时落位），横幅与 is-unlocking 照样出现。
 *
 * 天空 / 云 / 光色 / 生命感（#68，GDD §6）
 *   穹顶：一块锁在相机上的远景渐变背板（地平线色 = 雾色，向上过渡到暖色天顶，dawn-to-dusk）。相机朝北俯视
 *   （俯角 ≥ 38°、垂直 FOV 35°：画面上缘仍在水平线以下 ≥ 20°），看不到真正的地平线——而海面在北缘（y → 0）
 *   按世界 y 淡出，露出穹顶 = 北方的「远景海」（凯旋门的背景）。穹顶上的手绘云随视口平移做 4% 的慢视差 + 慢漂移。
 *   云层：一张 AI 手绘云图（docs/pyquest/assets/sky/clouds.webp，2048×1024 带 alpha，make_sky.py 生成；缺失时
 *   程序化噪声云兜底，state().sky.texture.status = 'fallback'）铺在 CLOUD_HEIGHT 高度的一整层四边形上，
 *   覆盖视口矩形、自西向东慢漂；与地形不同深度 → 俯角 / 指针视差下的真视差。云影 = 同一张云图沿光线方向
 *   偏移后在地形着色器里采样（与云层逐帧同步，state().sky.shadow.offset = clouds.offset + light）。
 *   手绘材质与云层都在地形首帧之后才异步加载。低配档：云图减半（256×128）、穹顶不画云、没有鸟。
 *   地区光色：镜头焦点（视图中心）所在地区的 LIGHT_MOODS（太阳 / 雾 / 天顶 / 发光色 + 黄昏程度），总览回中性；
 *   以 TINT_TAU 的时间常数指数过渡（≈1 s 到位）。窗灯 / 火苗 / 熔岩的发光色与炊烟跟着光色走（黄昏地区更亮），
 *   萤火在黄昏地区更亮。鸟群：高配档 5 群 3–7 只沿 seeded 直线路径（mulberry32(20261203)）飞过大陆，
 *   全部在顶点着色器里按 uTime 算（1 个 draw call），墨色剪影。河：顺流条纹（河道折线在顶点着色器里求流向），
 *   桥墩四角各一圈泡沫（地面光池批次）。
 *
 * 高度图（手工 authored 的地区高度规格 + 固定种子噪声，运行时派生，无资产）
 *   257×433 网格（10 单位一格）：岛形复用 map.js SVG 大陆的轮廓点，北 / 东侧山脊、凯旋门崖顶台地、
 *   港口在海平面、要塞踞山脊、魔导塔孤峰（400）、龙巢两道山脊夹峡谷、一条河从东北山中流经港口入海、
 *   16 个节点脚下各有一块台地、节点之间的道路被局部整平。AO / 法线 / 河道 / 海岸距离一并烘焙进两张
 *   RGBA8 DataTexture（≈0.9 MB）。规格以「显示位置」书写：高 h 的地形要显示在 (x, y)，实际放在
 *   (x, y + h·cos 38°)——参考斜俯视下表面点出现在其大陆坐标以北 h·cos 俯角 处；anchorAt 按同一几何求出
 *   「显示在该大陆坐标处」的表面点，真实透视下再经相机投影（近处的落点略偏南、远处略偏北），DOM 节点跟着投影走。
 *   #66 放道具：散布的树石按地面坐标站（heightAt）；authoring 的地标 / 小道具按「显示位置」锚定
 *   （anchorHeightAt，细节俯角）——凯旋门才会立在崖顶台地而不是海里。
  *
 * 材质与道具（#66，GDD §6 / §14）
 *   手绘材质 docs/pyquest/assets/terrain/（草 / 岩 / 沙 / 雪 / 木 / 石 / 水，1024² WebP + manifest.json，由
 *   scripts/pyquest/make_materials.py 生成）在地形首帧之后才按清单懒加载：任何一步失败都静默留在程序化
 *   顶点色上（state().textures.detail.status = 'fallback'），场景永远能渲染。地形按高度 / 坡度 / 到海岸距离泼溅
 *   （草地打底，沙地贴着海岸，陡坡岩壁，高坡悬崖，北境山脊雪原），地区色随后乘上；石 / 木桶的道具贴同一套材质。
 *   道具 = 程序化低多边形原型（顶点色 + 三段色阶 + 每面微抖动）→ 按材质分三个合并桶（solid / stone / wood），
 *   每顶点带大陆坐标锚点与动画参数；8 座地标各有动画，每地区 3–6 种专属小道具，16 个节点底垫由 pin() 锚定。
 *   draw call：地形 2 + 海 1 + 穹顶 1 + 道具桶 3 + 底垫 / 旗 2 + 接触阴影 / 光池 2 + 云层 / 萤火 / 炊烟 / 鸟 4 + 描边 ≈ 25。
 *
 * 资源纪律
 *   只懒加载站点唯一的一份 three（r185 ES Modules：import map 把 "three" 解析到本地 javascripts/vendor/three/，
 *   与智域守望共用；动态 import 取回模块命名空间，不挂全局），
 *   Promise 缓存在模块级：同页反复进地图只请求一次；Three 模块脚本本身只执行一次。
 *   销毁：取消动画帧、断开全部 observer、移除监听、dispose 几何体 / 材质 / 贴图 / 渲染目标、
 *   renderer.dispose()、renderer.forceContextLoss()、移除画布。
 *   document.hidden 或舞台离屏（IntersectionObserver）时暂停渲染，回来再继续。
 *   降配：?pq-tier=low|high 查询串，否则 ≤700px 或低 GPU 档（WEBGL_debug_renderer_info / 核数 / 内存）
 *   → pixelRatio 1、阴影贴图 1024、粒子减半、云层 1 层（云图减半、穹顶不画云）、没有鸟。
 * ============================================================ */
(function () {
  "use strict";

  var Core = window.PyQuestCore;
  var Campaign = window.PyQuestCampaign;
  var Map = window.PyQuestMap;
  if (!Core || !Campaign || !Map) { console.error("[pyquest] core.js / campaign.js / map.js 未加载"); return; }

  var WORLD = Campaign.WORLD;
  var STAGE = { width: 1600, height: 900 };   // GDD §4：舞台逻辑坐标
  var FOV = 35;                                // GDD §6：透视 FOV 35°（决定推拉距离）
  var TILT_DETAIL = 38, TILT_OVERVIEW = 55;    // 俯角：细节 38°、总览 55°
  var PARALLAX_DEG = 3;                        // 指针视差：±3° 偏航 / 俯仰
  var FLY_SECONDS = 1.2;                       // 进图相机飞行时长
  var MAX_PIXEL_RATIO = 1.5;
  // 灯强（r185 物理光照）：r149 的灯强 1.0 / 0.55 是「传统光照」口径（着色器里给灯色乘 π），r155 起默认物理单位。
  // 道具 / 底垫是 MeshToonMaterial，线性空间里做光照再 sRGB 输出，同一数值会暗一截：以迁移前的 r149 截图为基线
  // （细节 / 魔导塔 / 底垫 / 总览四个机位，静态档逐像素比对），在 ×π 的基础上扫描灯强，MSE 最优的一族是
  // 平行光 ≈ 2π、半球光 ≈ 0.4π（整幅 MSE：细节 3.6 / 魔导塔 4.9 / 底垫 6.5 / 总览 0.6；×π 不调时 20 / 24 / 35 / 2.8）
  var LIGHT_SUN = Math.PI * 2.0, LIGHT_FILL = Math.PI * 0.4;
  var HEIGHT_MIN = -32, HEIGHT_SPAN = 448;     // 高度图 8 位编码：h = r·448 − 32（覆盖海 −24 … 峰 400）
  var SEA_DEPTH = -24;
  var LIGHT_COLOR = [1.0, 0.94, 0.84], INK = 0x1f1a17;
  // 地平线色 = 雾色 / 穹顶地平线 / 首帧前的清屏色：单一来源是 base.css .pq-root 上的 --pq-horizon（map3d.css 的视口底色也用它），
  // 首次用到时读一次；样式表缺席时退回同值的字面量
  var HORIZON_FALLBACK = 0xbfe0ea, horizonCache = null;
  function horizonColor() {
    if (horizonCache !== null) return horizonCache;
    var value = HORIZON_FALLBACK;
    try {
      var root = document.querySelector(".pq-root");
      var css = root ? window.getComputedStyle(root).getPropertyValue("--pq-horizon").trim() : "";
      var m = /^#([0-9a-f]{6})$/i.exec(css);
      if (m) value = parseInt(m[1], 16);
    } catch (error) { /* 读不到 token：用兜底值 */ }
    horizonCache = value;
    return value;
  }
  var LAYER_NAMES = ["water", "clouds", "particles", "flags", "parallax", "sky", "birds"];

  // 岛形：与 map.js SVG 大陆同一组轮廓点（两半边海岸线一致；map.js 改轮廓时同步这里）
  var ISLAND = [
    [1280, 150], [1900, 220], [2300, 600], [2380, 1100], [2250, 1600], [2400, 2100], [2300, 2600], [2380, 3100],
    [2150, 3500], [2200, 3900], [1700, 4180], [1100, 4100], [600, 4200], [200, 3800], [150, 3200], [300, 2700],
    [120, 2200], [250, 1700], [100, 1200], [300, 700], [700, 250],
  ];
  // 地区色带（与 map.js 的 REGION_BAND_TOPS 相同）：y 大于上缘属于该地区
  var REGION_BANDS = [["triumph", 140], ["lair", 370], ["spire", 810], ["fort", 1880], ["harbor", 2140], ["crown", 2730], ["forge", 3520], ["camp", 3800]];
  // 地区光色微调（GDD §6：魔导塔偏冷、龙巢偏红、凯旋门金色）：乘在地形基色上
  var REGION_TINTS = {
    camp: [1.08, 0.98, 0.84], forge: [1.06, 0.95, 0.86], crown: [0.97, 0.93, 1.05], harbor: [0.92, 1.0, 1.06],
    fort: [0.9, 0.94, 0.98], spire: [0.86, 1.0, 1.0], lair: [0.78, 0.66, 0.68], triumph: [1.1, 1.04, 0.84],
  };
  // 地区光色（#68，GDD §6：魔导塔偏冷、龙巢偏红、凯旋门金色，其余中性暖）：镜头焦点落在某地区时，
  // 太阳 / 雾 / 天顶 / 发光在 ~1 s 内过渡到该地区的情绪。sun / fog / sky 是对基础色（LIGHT_COLOR / 地平线色 horizonColor）
  // 的乘数；glow = 窗灯 / 火苗 / 熔岩 / 萤火的发光色乘数；dusk 0..1 = 黄昏程度（发光与萤火随之增亮）
  var LIGHT_MOODS = {
    camp: { sun: [1.00, 0.96, 0.88], fog: [1.00, 0.98, 0.96], sky: [1.18, 1.10, 0.98], glow: [1.10, 0.90, 0.70], dusk: 0.6 },
    forge: { sun: [1.06, 0.94, 0.80], fog: [1.02, 0.96, 0.92], sky: [1.20, 1.08, 0.94], glow: [1.15, 0.90, 0.70], dusk: 0.5 },
    crown: { sun: [0.98, 0.96, 1.00], fog: [0.98, 0.97, 1.02], sky: [1.12, 1.08, 1.06], glow: [1.05, 0.95, 1.05], dusk: 0.55 },
    harbor: { sun: [0.96, 0.99, 1.02], fog: [0.96, 1.00, 1.04], sky: [1.14, 1.10, 1.04], glow: [1.00, 0.98, 0.90], dusk: 0.5 },
    fort: { sun: [0.94, 0.96, 0.99], fog: [0.94, 0.96, 0.99], sky: [1.08, 1.06, 1.04], glow: [1.05, 0.95, 0.85], dusk: 0.5 },
    spire: { sun: [0.80, 0.98, 1.10], fog: [0.90, 1.02, 1.04], sky: [1.02, 1.08, 1.10], glow: [0.85, 1.05, 1.10], dusk: 0.45 },
    lair: { sun: [1.14, 0.80, 0.68], fog: [0.86, 0.64, 0.64], sky: [1.10, 0.78, 0.74], glow: [1.25, 0.80, 0.62], dusk: 1.0 },
    triumph: { sun: [1.14, 1.00, 0.76], fog: [1.08, 0.98, 0.82], sky: [1.22, 1.06, 0.84], glow: [1.15, 1.00, 0.75], dusk: 0.7 },
  };
  var NEUTRAL_MOOD = { sun: [1, 1, 1], fog: [1, 1, 1], sky: [1.16, 1.08, 0.98], glow: [1, 1, 1], dusk: 0.4 }; // 总览：中性暖
  var MOOD_KEYS = ["sun", "fog", "sky", "glow"];
  var TINT_TAU = 0.2;                           // 光色过渡的时间常数（≈1 s 内到位）
  var CLOUD_HEIGHT = 360;                       // 云层高度：与地形不同深度 → 俯角 / 指针视差下的真视差
  var CLOUD_TILE = 2048;                        // 一张云图覆盖的大陆单位（2048×1024 像素 ↔ 2048×1024 单位）
  var CLOUD_DRIFT = [9, 1.5];                   // 云层漂移（单位 / 秒）：自西向东、略向南
  var CLOUD_SHADOW = 0.16;                      // 云影压暗强度
  var SKY_URL = "pyquest/assets/sky/";          // 手绘云层 + 清单（scripts/pyquest/make_sky.py 生成）
  var BIRD_HEIGHT = 430;                        // 鸟群飞行高度
  var HORIZON_FADE = [-30, 260];                // 海面在北缘按世界 y 淡出（露出穹顶 = 地平线）

  // 高度规格以「显示位置」给出（斜俯视下高 h 的表面点出现在其大陆坐标以北 h·cos 俯角 处）：
  // 要显示在 (x, y)、高 h 的地形，实际放在 (x, y + h·C0)，C0 = cos 38°（细节俯角为参考）。
  // 「目标高度」是绝对高度，按轮廓权重与基底混合。
  var C0 = Math.cos(deg(TILT_DETAIL));
  var RIDGES = [ // 线段 (x1,y1)-(x2,y2)（显示位置），半径 r，目标高度 h：脊顶 0.35r 内平，向外降到基底
    { x1: 600, y1: 330, x2: 950, y2: 330, r: 110, h: 300 },     // 北侧山脊西段
    { x1: 1450, y1: 330, x2: 1900, y2: 330, r: 110, h: 300 },   // 北侧山脊东段 = 龙巢北脊（刀脊），东端接凯旋门台地
    { x1: 700, y1: 800, x2: 2000, y2: 800, r: 120, h: 330 },    // 龙巢南脊
    { x1: 2150, y1: 600, x2: 2200, y2: 1900, r: 230, h: 340 },  // 东侧山脊（岛东缘之内）
    { x1: 380, y1: 1920, x2: 1300, y2: 2040, r: 200, h: 260 },  // 要塞山脊
  ];
  var CANYON = { x1: 700, y1: 600, x2: 2000, y2: 600, r: 110, h: 60 };  // 龙巢峡谷底部（两脊之间）
  var TERRACES = [{ x: 1980, y: 260, flat: 110, r: 170, h: 320 }];     // 凯旋门崖顶台地（W16 脚下；显示位置在东北海岸，身后是远景海）
  var BUMPS = [
    { x: 1420, y: 1420, r: 520, h: 400, power: 1.3 },  // 魔导塔孤峰
    { x: 1760, y: 3120, r: 320, h: 150, power: 1 },    // 王城山丘
    { x: 760, y: 2450, r: 420, h: 3, inner: 220 },     // 港口低地（海平面）
  ];
  // 16 个节点脚下的台地高度（GDD §2 地貌：营地 / 工匠镇低地、王城山丘、港口海平面、要塞山脊、
  // 魔导塔山坡、龙巢谷底与北脊南坡、凯旋门台地）：取视线在该显示位置的自然落点高度并整平，
  // 徽章不会悬在崖壁上，台地也不与周围地形打架
  var NODE_HEIGHTS = { w01: 30, w02: 40, w03: 90, w04: 70, w05: 70, w06: 3, w07: 8, w08: 260, w09: 150, w10: 240, w11: 200, w12: 130, w13: 120, w14: 80, w15: 190, w16: 320 };
  var ANCHOR_TOP = 412; // 视线扫描起点（高于最高峰）
  // 河：从东北山中流经港口入海；河床沿弧长从 90 降到 0
  var RIVER_PATH = [[2150, 1150], [1950, 1500], [1600, 1800], [1380, 2050], [1300, 2350], [1100, 2500], [900, 2570], [650, 2620], [400, 2650], [200, 2680]];
  var ROAD_SUBDIV = 4; // 道路：相邻节点间 Catmull-Rom 再细分 4 段

  var threePromise = null;   // 模块级：同一页面只请求一次 three（r185 ES Modules）
  var webglProbe = null;     // null = 未探测；{ ok, isWebGL2, maxTextureSize, vertexUnits, gpu }
  var fieldCache = null;     // 高度图数据（纯数据，跨进图复用）
  var current = null;        // 当前挂载的场景
  var mountToken = 0;        // 异步挂载的过期令牌
  var customFlags = null;    // setFlags 显式指定的旗帜
  var customSmoke = null;    // setSmokePoints 显式指定的炊烟源
  var layerToggles = {};     // setLayer 的跨进图记忆（缺省全开）
  var pinned = [];           // pin() 钉住的 Object3D

  function layerOn(name) { return layerToggles[name] !== false; }
  // 动效减弱的判定与 Game#applyMotion / PyQuestMotion.reduced() 同一口径：系统偏好 或 用户开关（无档案时看开局前的临时设置）
  function motionReduced(game) {
    if (game.state) return Core.isReducedMotion(game.state);
    return !!(game.guestSettings && game.guestSettings.reducedMotion) || Core.prefersReducedMotion();
  }
  var motionQuery = window.matchMedia ? window.matchMedia("(prefers-reduced-motion: reduce)") : null; // 系统偏好运行中变化时原地切静态 / 动画
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function lerp(a, b, t) { return a + (b - a) * t; }
  function smoothstep(a, b, v) { var t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); }
  function deg(d) { return d * Math.PI / 180; }

  // 固定种子的装饰随机：外观可复现，不消耗玩家档案的 rngState（同 map.js）
  function mulberry32(seed) {
    return function () {
      seed = (seed + 0x6D2B79F5) >>> 0;
      var t = seed;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  var hashSeed = (function () { var r = mulberry32(20261202), i, table = new Float32Array(512); for (i = 0; i < 512; i++) table[i] = r(); return table; })();
  function hash2(ix, iy) { return hashSeed[((ix * 73856093) ^ (iy * 19349663)) & 511]; }
  function noise2(x, y) { // 值噪声（双线性 + smoothstep）
    var ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy;
    fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy);
    return lerp(lerp(hash2(ix, iy), hash2(ix + 1, iy), fx), lerp(hash2(ix, iy + 1), hash2(ix + 1, iy + 1), fx), fy);
  }
  function fbm(x, y) { return noise2(x, y) * 0.65 + noise2(x * 2.1 + 17, y * 2.1 + 9) * 0.35; }

  /* ============================================================
   * 高度图（纯数据）
   * ============================================================ */

  var GRID = { nx: 257, ny: 433, cell: 10 };
  var FIELD_W = GRID.nx * GRID.cell + GRID.cell, FIELD_H = GRID.ny * GRID.cell + GRID.cell; // 纹理 uv 换算：(p + cell/2) / FIELD

  function segmentDistance(px, py, x1, y1, x2, y2) { // 点到线段距离 + 弧长参数 t
    var dx = x2 - x1, dy = y2 - y1, len2 = dx * dx + dy * dy;
    var t = len2 ? clamp(((px - x1) * dx + (py - y1) * dy) / len2, 0, 1) : 0;
    var qx = x1 + dx * t - px, qy = y1 + dy * t - py;
    return { d: Math.sqrt(qx * qx + qy * qy), t: t, len: Math.sqrt(len2) };
  }

  function islandDistance(x, y) { // 正 = 岛内（到轮廓的近似距离）
    var inside = false, best = Infinity, i, j;
    for (i = 0, j = ISLAND.length - 1; i < ISLAND.length; j = i++) {
      var a = ISLAND[i], b = ISLAND[j];
      if ((a[1] > y) !== (b[1] > y) && x < (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1]) + a[0]) inside = !inside;
      best = Math.min(best, segmentDistance(x, y, a[0], a[1], b[0], b[1]).d);
    }
    return inside ? best : -best;
  }

  function baseHeight(x, y) {
    var land = smoothstep(-30, 45, islandDistance(x, y));
    var base = 30 + 80 * smoothstep(0, 1, (4000 - y) / 3700); // 由南向北缓升 30 → 110
    var h = base + (fbm(x * 0.004, y * 0.004) - 0.5) * 2 * 11 + (fbm(x * 0.021 + 3, y * 0.021 + 5) - 0.5) * 2 * 3;
    var i, f, d, w;
    for (i = 0; i < RIDGES.length; i++) { // 显示位置的线段按其高度南移 h·C0
      f = RIDGES[i]; d = segmentDistance(x, y, f.x1, f.y1 + f.h * C0, f.x2, f.y2 + f.h * C0).d;
      w = 1 - smoothstep(f.r * 0.35, f.r, d); h = lerp(h, f.h, w);
    }
    for (i = 0; i < BUMPS.length; i++) {
      f = BUMPS[i]; d = Math.sqrt((x - f.x) * (x - f.x) + (y - f.y - f.h * C0) * (y - f.y - f.h * C0));
      w = 1 - smoothstep(f.inner || 0, f.r, d); if (f.power) w = Math.pow(w, f.power);
      h = lerp(h, f.h, w);
    }
    // 峡谷先于台地：凯旋门台地南侧的陡崖直接落到谷底，台地顶不被峡谷削掉
    f = CANYON; w = 1 - smoothstep(f.r * 0.5, f.r, segmentDistance(x, y, f.x1, f.y1 + f.h * C0, f.x2, f.y2 + f.h * C0).d); h = lerp(h, f.h, w);
    for (i = 0; i < TERRACES.length; i++) {
      f = TERRACES[i]; d = Math.sqrt((x - f.x) * (x - f.x) + (y - f.y - f.h * C0) * (y - f.y - f.h * C0));
      w = 1 - smoothstep(f.flat, f.r, d); h = lerp(h, f.h, w);
    }
    // 节点台地：显示位置的视线落点是一块平地（50 单位内平，110 单位外归基底）
    for (i = 0; i < PADS.length; i++) {
      f = PADS[i]; d = Math.sqrt((x - f.x) * (x - f.x) + (y - f.y) * (y - f.y));
      w = 1 - smoothstep(50, 110, d); h = lerp(h, f.h, w);
    }
    return lerp(SEA_DEPTH, h, land);
  }
  // 节点台地（大陆坐标 = 节点显示位置南移 h·C0）
  var PADS = Campaign.LEVELS.map(function (level) { var h = NODE_HEIGHTS[level.id]; return { id: level.id, x: level.coordinate[0], y: level.coordinate[1] + h * C0, h: h }; });

  // Catmull-Rom 过 16 个节点：相邻节点间细分 ROAD_SUBDIV 段（道路整平与着色共用同一组点）
  function roadPoints() {
    var pts = [], levels = Campaign.LEVELS, i, k;
    for (i = 0; i < levels.length - 1; i++) {
      var p0 = levels[Math.max(0, i - 1)].coordinate, p1 = levels[i].coordinate, p2 = levels[i + 1].coordinate, p3 = levels[Math.min(levels.length - 1, i + 2)].coordinate;
      for (k = 0; k < ROAD_SUBDIV; k++) {
        var t = k / ROAD_SUBDIV, t2 = t * t, t3 = t2 * t;
        pts.push([
          0.5 * ((2 * p1[0]) + (-p0[0] + p2[0]) * t + (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 + (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3),
          0.5 * ((2 * p1[1]) + (-p0[1] + p2[1]) * t + (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 + (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3),
        ]);
      }
    }
    pts.push(levels[levels.length - 1].coordinate.slice());
    return pts;
  }

  function polylineQuery(pts, x, y) { // 最近距离 + 弧长参数（0..1）
    var best = Infinity, bestLen = 0, acc = 0, i, q;
    for (i = 0; i < pts.length - 1; i++) {
      q = segmentDistance(x, y, pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1]);
      if (q.d < best) { best = q.d; bestLen = acc + q.t * q.len; }
      acc += q.len;
    }
    return { d: best, t: acc ? bestLen / acc : 0 };
  }

  function buildField() {
    var nx = GRID.nx, ny = GRID.ny, cell = GRID.cell, n = nx * ny;
    var height = new Float32Array(n), ao = new Float32Array(n), river = new Float32Array(n), coast = new Float32Array(n), normal = new Float32Array(n * 3), region = new Uint8Array(n);
    var i, j, k, x, y;
    // 先登记带高度数组的半成品：下面的视线锚点求解要通过 heightAt 读到正在构建的高度
    fieldCache = { nx: nx, ny: ny, cell: cell, height: height, ao: ao, river: river, coast: coast, normal: normal, region: region };
    for (j = 0; j < ny; j++) for (i = 0; i < nx; i++) height[j * nx + i] = baseHeight(i * cell, j * cell);

    // 河：显示位置的折线按河床高度南移；河床沿弧长下降，26 单位内为河、70 单位外为岸
    var riverSurface = RIVER_PATH.map(function (p, idx) { var bed = 90 * (1 - Math.pow(idx / (RIVER_PATH.length - 1), 0.8)); return [p[0], p[1] + bed * C0]; });
    for (j = 0; j < ny; j++) for (i = 0; i < nx; i++) {
      k = j * nx + i; x = i * cell; y = j * cell;
      var q = polylineQuery(riverSurface, x, y);
      if (q.d < 70) {
        var bed = 90 * (1 - Math.pow(q.t, 0.8));
        var w = 1 - smoothstep(26, 70, q.d);
        height[k] = lerp(height[k], Math.min(height[k], bed), w);
        river[k] = 1 - smoothstep(18, 30, q.d);
      }
    }
    // 道路：沿显示位置的折线取视线锚点（地表上的真实落点），沿线高度做宽窗平滑后在落点附近整平；
    // 节点 70 单位内不整平（台地保持原高）
    var road = roadPoints(), roadH = road.map(function (p) { return anchorHeightAt(p[0], p[1], C0); });
    var roadSurface = road.map(function (p, idx) { return [p[0], p[1] + roadH[idx] * C0]; });
    for (var pass = 0; pass < 3; pass++) roadH = roadH.map(function (_, idx) { var s = 0, c = 0; for (var m = -3; m <= 3; m++) { var q2 = idx + m; if (roadH[q2] !== undefined) { s += roadH[q2]; c++; } } return s / c; });
    for (k = 0; k < n; k++) {
      x = (k % nx) * cell; y = Math.floor(k / nx) * cell;
      var rq = polylineQuery(roadSurface, x, y);
      if (rq.d < 45 && !nearNode(x, y, 70)) {
        var fidx = rq.t * (road.length - 1), i0 = Math.floor(fidx), i1 = Math.min(road.length - 1, i0 + 1);
        var target = lerp(roadH[i0], roadH[i1], fidx - i0);
        height[k] = lerp(height[k], target, (1 - smoothstep(14, 45, rq.d)) * 0.5);
      }
    }
    // 法线（中央差分，未拉伸的大陆坐标空间）
    for (j = 0; j < ny; j++) for (i = 0; i < nx; i++) {
      k = j * nx + i;
      var hx = (height[j * nx + Math.min(nx - 1, i + 1)] - height[j * nx + Math.max(0, i - 1)]) / (2 * cell);
      var hy = (height[Math.min(ny - 1, j + 1) * nx + i] - height[Math.max(0, j - 1) * nx + i]) / (2 * cell);
      var inv = 1 / Math.sqrt(hx * hx + hy * hy + 1);
      normal[k * 3] = -hx * inv; normal[k * 3 + 1] = inv; normal[k * 3 + 2] = -hy * inv;
    }
    // 烘焙 AO：8 个方向各 8 步（180 单位）的地平线角 + 曲率（凹处更暗）
    var dirs = [[1, 0], [-1, 0], [0, 1], [0, -1], [0.707, 0.707], [-0.707, 0.707], [0.707, -0.707], [-0.707, -0.707]];
    for (j = 0; j < ny; j++) for (i = 0; i < nx; i++) {
      k = j * nx + i; var h0 = height[k], sum = 0;
      for (var d = 0; d < 8; d++) {
        var horizon = 0;
        for (var s = 1; s <= 8; s++) {
          var sx = i + dirs[d][0] * s * 2.25, sy = j + dirs[d][1] * s * 2.25;
          var ii = clamp(Math.round(sx), 0, nx - 1), jj = clamp(Math.round(sy), 0, ny - 1);
          horizon = Math.max(horizon, (height[jj * nx + ii] - h0) / (s * 22.5));
        }
        sum += 1 - clamp(horizon * 1.2, 0, 1);
      }
      var aoV = sum / 8;
      var lap = (height[j * nx + Math.min(nx - 1, i + 1)] + height[j * nx + Math.max(0, i - 1)] + height[Math.min(ny - 1, j + 1) * nx + i] + height[Math.max(0, j - 1) * nx + i] - 4 * h0) / cell;
      aoV = clamp(0.4 + 0.6 * aoV - 0.08 * clamp(lap, 0, 3), 0.35, 1);
      ao[k] = h0 < SEA_DEPTH + 2 ? 1 : aoV;
    }
    // 海岸有符号距离（陆地正、海负，单位；3-4 chamfer 两遍）
    var dist = new Float32Array(n);
    for (k = 0; k < n; k++) dist[k] = height[k] > 0 ? 1e9 : 0;
    for (j = 0; j < ny; j++) for (i = 0; i < nx; i++) {
      k = j * nx + i; if (dist[k] === 0) continue;
      var m = dist[k];
      if (i > 0) m = Math.min(m, dist[k - 1] + 3); if (j > 0) m = Math.min(m, dist[k - nx] + 3);
      if (i > 0 && j > 0) m = Math.min(m, dist[k - nx - 1] + 4); if (i < nx - 1 && j > 0) m = Math.min(m, dist[k - nx + 1] + 4);
      dist[k] = m;
    }
    for (j = ny - 1; j >= 0; j--) for (i = nx - 1; i >= 0; i--) {
      k = j * nx + i; if (dist[k] === 0) continue;
      var m2 = dist[k];
      if (i < nx - 1) m2 = Math.min(m2, dist[k + 1] + 3); if (j < ny - 1) m2 = Math.min(m2, dist[k + nx] + 3);
      if (i < nx - 1 && j < ny - 1) m2 = Math.min(m2, dist[k + nx + 1] + 4); if (i > 0 && j < ny - 1) m2 = Math.min(m2, dist[k + nx - 1] + 4);
      dist[k] = m2;
    }
    // 海一侧：从海岸线向外数（对海格做同样的距离变换）
    var sea = new Float32Array(n);
    for (k = 0; k < n; k++) sea[k] = height[k] > 0 ? 0 : 1e9;
    for (j = 1; j < ny; j++) for (i = 1; i < nx; i++) { k = j * nx + i; if (sea[k] === 0) continue; var m3 = sea[k]; m3 = Math.min(m3, sea[k - 1] + 3, sea[k - nx] + 3, sea[k - nx - 1] + 4); if (i < nx - 1) m3 = Math.min(m3, sea[k - nx + 1] + 4); sea[k] = m3; }
    for (j = ny - 2; j >= 0; j--) for (i = nx - 2; i >= 0; i--) { k = j * nx + i; if (sea[k] === 0) continue; var m4 = sea[k]; m4 = Math.min(m4, sea[k + 1] + 3, sea[k + nx] + 3, sea[k + nx + 1] + 4); if (i > 0) m4 = Math.min(m4, sea[k + nx - 1] + 4); sea[k] = m4; }
    for (k = 0; k < n; k++) coast[k] = clamp((height[k] > 0 ? dist[k] : -sea[k]) / 3 * cell, -120, 120);
    for (j = 0; j < ny; j++) for (i = 0; i < nx; i++) {
      y = j * cell; var id = 0;
      for (var b = REGION_BANDS.length - 1; b >= 0; b--) if (y >= REGION_BANDS[b][1]) { id = b; break; }
      region[j * nx + i] = id;
    }
    // 两张 RGBA8 DataTexture 的字节：R 高度 / G AO / B 河 / A 海岸距离；RGB 法线 / A 地区
    var fieldBytes = new Uint8Array(n * 4), normalBytes = new Uint8Array(n * 4), total = 0;
    for (k = 0; k < n; k++) {
      fieldBytes[k * 4] = Math.round(clamp((height[k] - HEIGHT_MIN) / HEIGHT_SPAN, 0, 1) * 255);
      fieldBytes[k * 4 + 1] = Math.round(ao[k] * 255);
      fieldBytes[k * 4 + 2] = Math.round(river[k] * 255);
      fieldBytes[k * 4 + 3] = Math.round((coast[k] / 120 + 1) / 2 * 255);
      normalBytes[k * 4] = Math.round((normal[k * 3] * 0.5 + 0.5) * 255);
      normalBytes[k * 4 + 1] = Math.round((normal[k * 3 + 1] * 0.5 + 0.5) * 255);
      normalBytes[k * 4 + 2] = Math.round((normal[k * 3 + 2] * 0.5 + 0.5) * 255);
      normalBytes[k * 4 + 3] = region[k];
      total += height[k];
    }
    fieldCache.fieldBytes = fieldBytes; fieldCache.normalBytes = normalBytes; fieldCache.road = road; fieldCache.meanHeight = total / n;
    return fieldCache;
  }

  function field() { if (!fieldCache) fieldCache = buildField(); return fieldCache; } // 构建中途登记的半成品也可读（heightAt 供锚点求解用）

  // 离任一节点台地（大陆坐标）是否近于 r
  function nearNode(x, y, r) {
    for (var i = 0; i < PADS.length; i++) { var p = PADS[i]; if (Math.abs(p.x - x) < r && Math.abs(p.y - y) < r && Math.sqrt((p.x - x) * (p.x - x) + (p.y - y) * (p.y - y)) < r) return true; }
    return false;
  }

  // 高度图双线性采样（大陆坐标）；画布之外一律是海
  function heightAt(wx, wy) {
    var f = field(), gx = wx / f.cell, gy = wy / f.cell;
    if (gx < 0 || gy < 0 || gx > f.nx - 1 || gy > f.ny - 1) return SEA_DEPTH;
    var i = Math.min(f.nx - 2, Math.floor(gx)), j = Math.min(f.ny - 2, Math.floor(gy)), fx = gx - i, fy = gy - j, h = f.height, k = j * f.nx + i;
    return lerp(lerp(h[k], h[k + 1], fx), lerp(h[k + f.nx], h[k + f.nx + 1], fx), fy);
  }

  // 「出现在大陆坐标 (wx, wy) 处」的地表点高度：沿视线从最高处向下扫描，射线第一次钻进地表的高度
  // 即相机面向的地表点（崖壁前缘也稳，不会像定点迭代那样在陡坡上来回跳）；两段间二分求精
  function anchorHeightAt(wx, wy, cosTilt) {
    var step = 4, prev = ANCHOR_TOP, h;
    for (var i = 1; i * step <= ANCHOR_TOP; i++) {
      h = ANCHOR_TOP - i * step;
      if (heightAt(wx, wy + h * cosTilt) >= h) {
        var lo = h, hi = prev;
        for (var b = 0; b < 7; b++) { var mid = (lo + hi) / 2; if (heightAt(wx, wy + mid * cosTilt) >= mid) lo = mid; else hi = mid; }
        return (lo + hi) / 2;
      }
      prev = h;
    }
    return 0; // 视线落在海面
  }
  function anchorAtTilt(wx, wy, tiltDeg) {
    var cos = Math.cos(deg(tiltDeg)), h = anchorHeightAt(wx, wy, cos);
    return { x: wx, y: h, z: (wy + h * cos) / Math.sin(deg(tiltDeg)) };
  }
  function currentTilt() { return current ? current.tilt : TILT_DETAIL; }

  // 大陆坐标 → 节点叠层的舞台像素：场景挂着时取透视投影（与 map.js 摆节点同一口径：脚下点 = anchorAt 的投影），
  // 否则回地面平面的仿射公式。解锁横幅在两种地图上都用它跟着节点走
  function stagePixel(game, wx, wy) {
    if (current) return api.project(anchorAtTilt(wx, wy, current.tilt));
    var v = Map.view(game);
    return v ? { x: (wx - v.x) * v.scale, y: (wy - v.y) * v.scale } : null;
  }

  // 相机位姿：焦点 = 「显示在 (cx, cy) 处」的地形锚点 T；相机从 T 沿视轴（南向上方 (0, sin, cos)，绕焦点偏航 / 俯仰）退 dolly
  function placeCamera(camera, THREE, cx, cy, tilt, yaw, pitch, dolly) {
    var a = anchorAtTilt(cx, cy, tilt), T = new THREE.Vector3(a.x, a.y, a.z);
    var axis = new THREE.Vector3(0, Math.sin(deg(tilt)), Math.cos(deg(tilt)));
    axis.applyAxisAngle(new THREE.Vector3(0, 1, 0), deg(yaw || 0));
    axis.applyAxisAngle(new THREE.Vector3(1, 0, 0), deg(pitch || 0));
    camera.position.copy(T).addScaledVector(axis, dolly);
    camera.up.set(0, 1, 0);
    camera.lookAt(T);
    camera.updateMatrixWorld(true);
    camera.matrixWorldInverse.copy(camera.matrixWorld).invert();
    return axis;
  }

  // 透视总览取景：仿射总览（整块大陆恰好铺满舞台）在透视下近端放大、远端压缩，南端会出画（W01 的徽章压到下缘外）。
  // 沿南北向平移焦点，直到大陆轮廓（留 6px）与 16 个节点锚点（留徽章半径 34px）都落在舞台内；两头都装不下才略缩小。
  // 只用一台草稿相机算投影，不动场景；未挂载时原样返回（SVG 模式用仿射总览）
  function fitOverview(view, width, height) {
    var s = current;
    if (!s) return view;
    var THREE = s.THREE, out = { x: view.x, y: view.y, scale: view.scale };
    var scratch = new THREE.PerspectiveCamera(FOV, width / height, 1, 20000), v = new THREE.Vector3();
    var pts = ISLAND.map(function (c) { return { x: c[0], y: c[1], m: 6 }; })
      .concat(Campaign.LEVELS.map(function (l) { return { x: l.coordinate[0], y: l.coordinate[1], m: 34 }; }));
    for (var k = 0; k < 8; k++) {
      var tilt = tiltForScale(out.scale, out.scale), cx = out.x + width / (2 * out.scale), cy = out.y + height / (2 * out.scale);
      placeCamera(scratch, THREE, cx, cy, tilt, 0, 0, (height / 2) / (out.scale * Math.tan(deg(FOV) / 2)));
      var overBottom = 0, overTop = 0, a, py;
      for (var i = 0; i < pts.length; i++) {
        a = anchorAtTilt(pts[i].x, pts[i].y, tilt);
        v.set(a.x, a.y, a.z).project(scratch);
        py = (1 - v.y) * height / 2;
        overBottom = Math.max(overBottom, py + pts[i].m - height);
        overTop = Math.max(overTop, pts[i].m - py);
      }
      if (overBottom <= 0 && overTop <= 0) break;
      if (overBottom > 0 && overTop <= 0) { out.y += overBottom / out.scale * 0.9; continue; } // 南端出画：焦点南移
      if (overTop > 0 && overBottom <= 0) { out.y -= overTop / out.scale * 0.9; continue; }    // 北端出画：焦点北移
      out.scale *= 1 - Math.max(overBottom, overTop) / height * 1.1;                           // 两头都出画：缩小
    }
    return out;
  }

  function tiltForScale(scale, overviewScale) {
    var t = clamp((1 - scale) / Math.max(1e-6, 1 - overviewScale), 0, 1);
    return TILT_DETAIL + (TILT_OVERVIEW - TILT_DETAIL) * t;
  }

  /* ---------- WebGL 探测：先于下载 three，省掉无 WebGL 用户的 600 KB ---------- */

  function probeWebGL() {
    if (webglProbe) return webglProbe.ok;
    var probe = { ok: false, isWebGL2: false, maxTextureSize: 0, vertexUnits: 0, gpu: "unknown" };
    try {
      var canvas = document.createElement("canvas");
      var gl = canvas.getContext("webgl2") || canvas.getContext("webgl");
      if (gl) {
        probe.ok = true;
        probe.isWebGL2 = typeof WebGL2RenderingContext !== "undefined" && gl instanceof WebGL2RenderingContext;
        probe.maxTextureSize = gl.getParameter(gl.MAX_TEXTURE_SIZE) || 0;
        probe.vertexUnits = gl.getParameter(gl.MAX_VERTEX_TEXTURE_IMAGE_UNITS) || 0;
        try {
          var ext = gl.getExtension("WEBGL_debug_renderer_info");
          var name = ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) || "") : "";
          if (/swiftshader|software|llvmpipe|softpipe|basic render/i.test(name)) probe.gpu = "low";
          else if (/^intel/i.test(name) && !/arc|iris xe/i.test(name)) probe.gpu = "low"; // 集成 HD/UHD 核显
          else if (/nvidia|geforce|rtx|radeon|apple m|adreno|mali|powervr/i.test(name)) probe.gpu = "high";
        } catch (error) { /* 拿不到显卡名就走核数 / 内存的启发式 */ }
        var lose = gl.getExtension("WEBGL_lose_context");
        if (lose) lose.loseContext(); // 探测用的上下文立刻归还，不占浏览器的上下文配额
      }
    } catch (error) { /* getContext 抛错等价于不可用 */ }
    if (probe.ok && probe.vertexUnits < 2) probe.ok = false; // 顶点着色器不能采样高度图就无法位移地形
    webglProbe = probe;
    return probe.ok;
  }

  // 降配档：查询串 > 窄窗（≤700px）> GPU / 核数 / 内存启发式
  function detectTier() {
    var q = /[?&]pq-tier=(low|high)\b/.exec(window.location.search || "");
    if (q) return { name: q[1], source: "query" };
    var narrow = window.innerWidth <= (Core.NARROW_MAX || 700);
    var cores = navigator.hardwareConcurrency || 8, memory = navigator.deviceMemory || 8;
    if (narrow || webglProbe.gpu === "low" || cores <= 4 || memory <= 4) return { name: "low", source: "heuristic" };
    return { name: "high", source: "heuristic" };
  }

  /* ---------- 懒加载唯一的 three（r185 ES Modules，与智域守望共用） ---------- */

  // 裸模块名 "three" 由主题层 import map（overrides/main.html）解析到站点本地的 javascripts/vendor/three/three.module.min.js；
  // 经典脚本里用动态 import 取回模块命名空间（不挂 window.THREE 全局）。模块级缓存：同一页面反复进图、对象空间演示
  // 都复用同一个 Promise，模块只请求一次；加载失败 reject 并清掉缓存，下一次调用重新尝试。
  function loadThree() {
    if (threePromise) return threePromise;
    threePromise = import("three").then(function (THREE) {
      if (THREE && typeof THREE.WebGLRenderer === "function") return THREE;
      throw new Error("three 模块没有导出 WebGLRenderer");
    }).catch(function (error) {
      threePromise = null;
      throw new Error("three 加载失败：" + (error && error.message ? error.message : error));
    });
    return threePromise;
  }

  /* ---------- 释放 ---------- */

  function disposeTexture(texture) { if (texture) texture.dispose(); }

  // 递归释放：几何体 / 材质 / 贴图各 dispose 一次（共享对象用 Set 去重）；keep 里的贴图仍被树外对象共用，跳过
  function disposeTree(root, keep) {
    var geometries = new Set(), materials = new Set(), textures = new Set();
    function textureOf(material) {
      if (material.map) textures.add(material.map);
      if (material.uniforms) Object.keys(material.uniforms).forEach(function (key) { var v = material.uniforms[key].value; if (v && v.isTexture) textures.add(v); });
    }
    root.traverse(function (node) {
      if (node.geometry && !node.isSprite) geometries.add(node.geometry);
      var mat = node.material;
      if (node.customDepthMaterial) { materials.add(node.customDepthMaterial); textureOf(node.customDepthMaterial); }
      if (!mat) return;
      (Array.isArray(mat) ? mat : [mat]).forEach(function (m) { materials.add(m); textureOf(m); });
    });
    geometries.forEach(function (g) { g.dispose(); });
    materials.forEach(function (m) { m.dispose(); });
    textures.forEach(function (t) { if (!keep || !keep.has(t)) t.dispose(); });
  }

  /* ---------- GLSL 公共片段 ---------- */

  var GLSL_NOISE = [
    "float pqHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }",
    "float pqNoise(vec2 p) { vec2 i = floor(p); vec2 f = fract(p); f = f * f * (3.0 - 2.0 * f);",
    "  return mix(mix(pqHash(i), pqHash(i + vec2(1.0, 0.0)), f.x), mix(pqHash(i + vec2(0.0, 1.0)), pqHash(i + vec2(1.0, 1.0)), f.x), f.y); }",
  ].join("\n");
  var FIELD_UV = "(pqMap + " + (GRID.cell / 2).toFixed(1) + ") / vec2(" + FIELD_W.toFixed(1) + ", " + FIELD_H.toFixed(1) + ")";
  var DECODE_HEIGHT = ".r * " + HEIGHT_SPAN.toFixed(1) + " - " + (-HEIGHT_MIN).toFixed(1);
  // project_vertex 替换（实例化道具）：实例平移的 z 按 1/sinθ 拉伸，实例自身形状不变
  var GLSL_INSTANCED_PROJECT = [
    "vec4 mvPosition = vec4( transformed, 1.0 );",
    "#ifdef USE_INSTANCING",
    "  mat4 pqIm = instanceMatrix; pqIm[3].z *= uKz; mvPosition = pqIm * mvPosition;",
    "#endif",
    "mvPosition = modelViewMatrix * mvPosition;",
    "gl_Position = projectionMatrix * mvPosition;",
  ].join("\n");
  // 地形位移（顶点着色器）：position.xy 是网格参数 -1..1；高度 / 法线 / AO 采样自高度图纹理
  var GLSL_DISPLACE = [
    "vec2 pqMap = uRect.xy + (position.xy + 1.0) * 0.5 * uRect.zw;",
    "vec4 pqField = texture2D(uField, " + FIELD_UV + ");",
    "float pqH = pqField" + DECODE_HEIGHT + ";",
    "vec3 transformed = vec3(pqMap.x, pqH, pqMap.y * uKz);",
  ].join("\n");

  var TERRAIN_VERT = [
    "#include <common>",
    "#include <fog_pars_vertex>",
    "#include <shadowmap_pars_vertex>",
    "uniform sampler2D uField; uniform sampler2D uNormalTex;",
    "uniform vec4 uRect; uniform float uKz;",
    "uniform vec2 uRoad[" + (16 * ROAD_SUBDIV - ROAD_SUBDIV + 1) + "];",
    "uniform vec2 uRiver[" + RIVER_PATH.length + "];",
    "uniform vec3 uTints[8];",
    "varying vec3 vWorld; varying vec3 vNormal; varying vec4 vField; varying vec3 vTint; varying vec2 vRoad;",
    "varying vec2 vFlow; varying float vArc;",
    "void main() {",
    GLSL_DISPLACE,
    "  vec3 pqN = texture2D(uNormalTex, " + FIELD_UV + ").xyz * 2.0 - 1.0;",
    "  vNormal = normalize(vec3(pqN.x, pqN.y, pqN.z / uKz));",
    "  vWorld = transformed; vField = pqField;",
    "  float region = floor(texture2D(uNormalTex, " + FIELD_UV + ").a * 255.0 + 0.5);",
    "  int ri = int(clamp(region, 0.0, 7.0) + 0.5); vTint = uTints[ri];",
    "  float best = 1e9; float bestLen = 0.0; float acc = 0.0;",
    "  for (int i = 0; i < " + (16 * ROAD_SUBDIV - ROAD_SUBDIV) + "; i++) {",
    "    vec2 a = uRoad[i]; vec2 ab = uRoad[i + 1] - a; float len = length(ab);",
    "    float tt = clamp(dot(pqMap - a, ab) / max(len * len, 1e-6), 0.0, 1.0);",
    "    float d = length(pqMap - (a + ab * tt));",
    "    if (d < best) { best = d; bestLen = acc + tt * len; } acc += len;",
    "  }",
    "  vRoad = vec2(best, acc > 0.0 ? bestLen / acc : 0.0);",
    // 河（#68 流向）：最近河段的下游方向 + 该处弧长（顺流条纹沿弧长 advect）
    "  best = 1e9; acc = 0.0; float arc = 0.0; vec2 flow = vec2(1.0, 0.0);",
    "  for (int i = 0; i < " + (RIVER_PATH.length - 1) + "; i++) {",
    "    vec2 a = uRiver[i]; vec2 ab = uRiver[i + 1] - a; float len = length(ab);",
    "    float tt = clamp(dot(pqMap - a, ab) / max(len * len, 1e-6), 0.0, 1.0);",
    "    float d = length(pqMap - (a + ab * tt));",
    "    if (d < best) { best = d; flow = ab / max(len, 1e-6); arc = acc + tt * len; } acc += len;",
    "  }",
    "  vFlow = flow; vArc = arc;",
    "  vec4 worldPosition = vec4(transformed, 1.0);",
    "  vec3 transformedNormal = (viewMatrix * vec4(vNormal, 0.0)).xyz;",
    "  vec4 mvPosition = viewMatrix * worldPosition;",
    "  gl_Position = projectionMatrix * mvPosition;",
    "  #include <shadowmap_vertex>",
    "  #include <fog_vertex>",
    "}",
  ].join("\n");

  var TERRAIN_FRAG = [
    "uniform bool receiveShadow;",
    "#include <common>",
    "#include <packing>",
    "#include <fog_pars_fragment>",
    "#include <shadowmap_pars_fragment>",
    "#include <shadowmask_pars_fragment>",
    GLSL_NOISE,
    "uniform vec3 uLightDir; uniform vec3 uLightColor; uniform float uTime; uniform float uKz;",
    "uniform sampler2D uGrass; uniform sampler2D uRock; uniform sampler2D uSand; uniform sampler2D uSnow; uniform float uTexMix;",
    "uniform sampler2D uSky; uniform float uPainted; uniform vec2 uCloudOffset; uniform vec2 uCloudShadow; uniform float uCloudShadowStrength;",
    "varying vec3 vWorld; varying vec3 vNormal; varying vec4 vField; varying vec3 vTint; varying vec2 vRoad;",
    "varying vec2 vFlow; varying float vArc;",
    // 云的覆盖：程序化噪声云（兜底）或手绘云图（uPainted = 1）；云层四边形与地形云影共用同一函数、同一套 uv
    "float pqCloud(vec2 uv) {",
    "  float n = pqNoise(uv * 7.0) * 0.6 + pqNoise(uv * 17.0 + 3.0) * 0.4;",
    "  return mix(smoothstep(0.52, 0.74, n), texture2D(uSky, uv).a, uPainted);",
    "}",
    "void main() {",
    "  vec3 N = normalize(vNormal);",
    "  vec2 pqMap = vec2(vWorld.x, vWorld.z / uKz);",
    "  float h = vWorld.y; float slope = 1.0 - N.y;",
    "  if (h < -1.0) discard;",                                                              // 海面以下是海着色器的事：水底网格不再透出来（海面在北缘是半透明的）
    "  float n1 = pqNoise(pqMap * 0.012); float n2 = pqNoise(pqMap * 0.0035 + 7.0); float clump = pqNoise(pqMap * 0.045 + 3.0);",
    "  vec3 color = mix(vec3(0.37, 0.64, 0.20), vec3(0.62, 0.84, 0.35), smoothstep(0.35, 0.65, n1));",   // 草地亮 / 中
    "  color = mix(color, vec3(0.72, 0.88, 0.42), step(0.64, clump) * 0.55);",                         // 硬边浅色草丛
    "  color = mix(color, vec3(0.25, 0.49, 0.15), smoothstep(0.55, 0.75, n2) * 0.7);",                 // 深林斑块
    // 手绘材质（#66）：地形首帧之后异步到位；uTexMix 0 = 程序化底色（兜底），1 = 手绘贴图，中间为淡入。
    // 按高度 / 坡度泼溅：草地打底，低地沙地、陡坡岩壁、高坡悬崖、北境山脊雪原；地区色随后乘上
    "  vec3 texGrass = texture2D(uGrass, pqMap / 180.0).rgb; vec3 texRock = texture2D(uRock, pqMap / 140.0).rgb;",
    "  vec3 texSand = texture2D(uSand, pqMap / 120.0).rgb; vec3 texSnow = texture2D(uSnow, pqMap / 160.0).rgb;",
    "  color = mix(color, texGrass, uTexMix * 0.85);",
    "  float coastDist = (vField.a * 2.0 - 1.0) * 120.0;",                                                     // 到海岸的有符号距离（陆地为正）
    "  float sandMask = max(1.0 - smoothstep(1.0, 3.5, h), (1.0 - smoothstep(30.0, 70.0, coastDist)) * (1.0 - smoothstep(12.0, 40.0, h)));", // 沙地贴着海岸走，低地内部仍是草地
    "  color = mix(color, mix(vec3(0.90, 0.81, 0.56), texSand, uTexMix), sandMask);",
    "  color = mix(color, mix(vec3(0.54, 0.56, 0.60), texRock, uTexMix), smoothstep(0.30, 0.46, slope));",       // 岩
    "  color = mix(color, mix(vec3(0.63, 0.41, 0.24), texRock * vec3(1.30, 0.85, 0.52), uTexMix), smoothstep(0.42, 0.6, slope) * (1.0 - smoothstep(270.0, 320.0, h)));", // 悬崖立面
    // 雪 = 北境山脊雪原（GDD §6）：雪线随纬度抬升——北部（y → 0）约 295 起雪、到魔导塔纬度（y ≈ 1400）已高于任何山峰，
    // 孤峰无雪（固定 335–355 雪线时全大陆只有魔导塔峰顶够高：那枚圆滑的雪帽经冷色光色染成一枚盖住地标的淡青圆盘）；
    // 雪线再叠一层高频噪声抖动（±20 单位），边缘参差
    "  float snowLine = mix(295.0, 430.0, smoothstep(500.0, 1400.0, pqMap.y));",
    "  float snowMask = smoothstep(snowLine, snowLine + 25.0, h + (pqNoise(pqMap * 0.035 + 11.0) - 0.5) * 40.0) * (1.0 - smoothstep(0.35, 0.5, slope));",
    "  color = mix(color, mix(vec3(0.96, 0.97, 0.98), texSnow, uTexMix), snowMask);",
    "  color *= vTint;",                                                                     // 地区光色微调
    // 道路：土黄路面 + 深色路缘 + 橙色脚印点串
    "  float road = 1.0 - smoothstep(15.0, 26.0, vRoad.x);",
    "  color = mix(color, vec3(0.85, 0.70, 0.42), road);",
    "  color *= 1.0 - 0.28 * smoothstep(24.0, 28.0, vRoad.x) * (1.0 - smoothstep(30.0, 36.0, vRoad.x));",
    "  float dots = step(0.62, fract(vRoad.y * 110.0)) * (1.0 - smoothstep(0.0, 9.0, vRoad.x));",
    "  color = mix(color, vec3(0.88, 0.48, 0.18), dots * 0.85 * road);",
    // 河：青蓝 + 流动高光 + 顺流条纹（沿流向 advect 的拉长噪声，顺流而下）+ 深色河岸
    "  float riverMask = vField.b;",
    "  float flow = sin(pqMap.y * 0.05 + pqMap.x * 0.02 - uTime * 1.6) * sin(pqMap.x * 0.03 - pqMap.y * 0.02 + uTime * 1.1);",
    "  float streak = smoothstep(0.58, 0.76, pqNoise(vec2(vArc * 0.045 - uTime * 1.1, dot(pqMap, vec2(-vFlow.y, vFlow.x)) * 0.16))) * smoothstep(0.2, 0.9, riverMask);",
    "  vec3 riverColor = vec3(0.23, 0.65, 0.72) + smoothstep(0.3, 1.0, flow) * 0.10 + streak * 0.24;",
    "  color = mix(color, riverColor, riverMask);",
    "  color *= 1.0 - 0.35 * smoothstep(0.05, 0.3, riverMask) * (1.0 - smoothstep(0.3, 0.6, riverMask));",
    // 海岸墨线（陆地一侧 0–3.5 单位）
    "  color *= 1.0 - 0.55 * (1.0 - smoothstep(0.6, 3.5, h));",
    // 3 段卡通光照：暖色平行光；阴影面偏冷
    "  float ndl = dot(N, uLightDir);",
    "  vec3 lit = color * uLightColor;",
    "  vec3 mid = color * mix(uLightColor, vec3(0.80, 0.87, 0.98), 0.35) * 0.84;",
    "  vec3 dark = color * vec3(0.78, 0.85, 0.97) * 0.66;",
    "  vec3 shade = mix(dark, mid, smoothstep(0.10, 0.16, ndl));",
    "  shade = mix(shade, lit, smoothstep(0.58, 0.64, ndl));",
    "  float shadowMask = getShadowMask();",
    "  shade = mix(shade * vec3(0.84, 0.87, 0.94), shade, shadowMask);",
    "  shade *= mix(0.64, 1.0, vField.g);",                                                  // 烘焙 AO
    // 云影（#68）：云图沿光线方向偏移后采在地面——与头顶的云层四边形逐帧同步
    "  vec2 pqCloudUv = pqMap / " + CLOUD_TILE.toFixed(1) + " + uCloudOffset;",
    "  float cloud = pqCloud(pqCloudUv + uCloudShadow);",
    "  shade *= 1.0 - uCloudShadowStrength * smoothstep(0.25, 0.8, cloud);",
    "  vec3 viewDir = normalize(cameraPosition - vWorld);",
    "  shade *= 1.0 - 0.22 * (1.0 - smoothstep(0.05, 0.35, dot(N, viewDir)));",              // 掠射角压暗（描边感）
    "  gl_FragColor = vec4(shade, 1.0);",
    "  #include <fog_fragment>",
    "}",
  ].join("\n");

  var SEA_VERT = [
    "#include <common>",
    "#include <fog_pars_vertex>",
    "uniform vec4 uRect; uniform float uKz;",
    "varying vec2 vMap; varying vec3 vWorld;",
    "void main() {",
    "  vec2 pqMap = uRect.xy + (position.xy + 1.0) * 0.5 * uRect.zw;",
    "  vMap = pqMap;",
    "  vWorld = vec3(pqMap.x, -0.3, pqMap.y * uKz);",
    "  vec4 mvPosition = viewMatrix * vec4(vWorld, 1.0);",
    "  gl_Position = projectionMatrix * mvPosition;",
    "  #include <fog_vertex>",
    "}",
  ].join("\n");
  var SEA_FRAG = [
    "#include <common>",
    "#include <fog_pars_fragment>",
    "uniform sampler2D uField; uniform float uTime; uniform sampler2D uWater; uniform float uTexMix;",
    "varying vec2 vMap; varying vec3 vWorld;",
    GLSL_NOISE,
    "void main() {",
    "  vec4 f = texture2D(uField, (vMap + " + (GRID.cell / 2).toFixed(1) + ") / vec2(" + FIELD_W.toFixed(1) + ", " + FIELD_H.toFixed(1) + "));",
    "  float terrainH = f" + DECODE_HEIGHT + ";",
    "  float coastDist = (f.a * 2.0 - 1.0) * 120.0;",
    "  float depth = max(0.0, -terrainH);",
    "  vec3 color = mix(vec3(0.49, 0.78, 0.89), vec3(0.25, 0.56, 0.72), smoothstep(2.0, 22.0, depth));", // 浅滩 → 深海
    "  float wl = dot(texture2D(uWater, vMap / 220.0).rgb, vec3(0.30, 0.59, 0.11));",                         // 手绘水面（均值 0.5 → ×1）
    "  color *= mix(1.0, 0.70 + wl * 0.60, uTexMix * 0.6);",
    "  float w = sin(vMap.x * 0.045 + uTime * 0.8) * sin(vMap.y * 0.035 - uTime * 0.6) * 0.5 + sin((vMap.x * 0.6 - vMap.y) * 0.02 + uTime * 1.1) * 0.5;",
    "  color += w * 0.03;",
    "  float sparkle = smoothstep(0.80, 0.95, sin(vMap.x * 0.09 + uTime * 1.6) * sin(vMap.y * 0.08 - uTime * 1.3) * 0.5 + 0.5) * smoothstep(0.35, 0.75, pqNoise(vMap * 0.02 + uTime * 0.05));",
    "  color += sparkle * 0.07;",
    // 菲涅尔（GDD §6）：掠射角反射——视线越平（朝地平线的远处）天空倒下的光越多，海面亮起来融进地平线色（= 雾色）；
    // 俯视越陡反射越少。三次方 + 0.7：细节视图上缘 ≈ 19%，焦点处 ≈ 4%，总览（俯角 55°）几乎为零——只在斜视时可见
    "  vec3 V = normalize(cameraPosition - vWorld);",
    "  float fresnel = pow(1.0 - clamp(V.y, 0.0, 1.0), 3.0) * 0.7;",
    "#ifdef USE_FOG",
    "  vec3 skyRef = min(fogColor * 1.08 + 0.04, vec3(1.0));",
    "#else",
    "  vec3 skyRef = vec3(0.80, 0.91, 0.95);",
    "#endif",
    "  color = mix(color, skyRef, fresnel);",
    // 岸边泡沫：海一侧 0 … edge 的白带（随时间呼吸）+ 更外侧一道细线
    "  float seaDist = -coastDist;",
    "  float edge = 16.0 + 6.0 * sin(uTime * 1.3 + vMap.x * 0.01 + vMap.y * 0.013);",
    "  float foam = (1.0 - smoothstep(edge - 9.0, edge, seaDist)) * step(0.0, seaDist);",
    "  float line2 = 1.0 - smoothstep(1.5, 3.5, abs(seaDist - (edge + 20.0 + 5.0 * sin(uTime * 0.9 + vMap.x * 0.007))));",
    "  color = mix(color, vec3(0.92, 0.97, 0.98), max(foam, line2 * 0.7) * 0.85);",
    "  color *= 1.0 - 0.25 * (1.0 - smoothstep(0.0, 3.0, depth));",  // 岸线暗边
    // 北缘淡出到穹顶（#68）：相机的远方 = 北，海面在 y → 0 处溶进地平线（雾色 = 穹顶的地平线色，无缝）
    "  gl_FragColor = vec4(color, smoothstep(" + HORIZON_FADE[0].toFixed(1) + ", " + HORIZON_FADE[1].toFixed(1) + ", vMap.y));",
    "  #include <fog_fragment>",
    "}",
  ].join("\n");

  // 接触阴影 / 旗帜：按节点大陆坐标在顶点着色器里解出「投影对齐」的地表锚点
  // （与 anchorHeightAt 同一算法：沿视线自高向低扫描，首次钻进地表处为相机面向的落点，再二分求精）
  var GLSL_ANCHOR = [
    "attribute vec2 aNode;",
    "uniform sampler2D uField; uniform float uKz; uniform float uCosTilt;",
    "float pqTerrainH(vec2 m) { return texture2D(uField, (m + " + (GRID.cell / 2).toFixed(1) + ") / vec2(" + FIELD_W.toFixed(1) + ", " + FIELD_H.toFixed(1) + "))" + DECODE_HEIGHT + "; }",
    "vec3 pqAnchor(vec2 node) {",
    "  float prev = 416.0; float h = 0.0;",
    "  for (int i = 1; i <= 52; i++) {",
    "    float hh = 416.0 - float(i) * 8.0;",
    "    if (pqTerrainH(node + vec2(0.0, hh * uCosTilt)) >= hh) {",
    "      float lo = hh; float hi = prev;",
    "      for (int b = 0; b < 5; b++) { float mid = (lo + hi) * 0.5; if (pqTerrainH(node + vec2(0.0, mid * uCosTilt)) >= mid) lo = mid; else hi = mid; }",
    "      h = (lo + hi) * 0.5; break;",
    "    }",
    "    prev = hh;",
    "  }",
    "  vec2 m = node + vec2(0.0, h * uCosTilt);",
    "  return vec3(m.x, h, m.y * uKz);",
    "}",
  ].join("\n");
  var CONTACT_VERT = [
    GLSL_ANCHOR,
    "varying vec2 vUv;",
    "void main() { vUv = uv; vec3 c = pqAnchor(aNode) + vec3(0.0, 0.8, 0.0);",
    "  gl_Position = projectionMatrix * viewMatrix * vec4(c + vec3(position.x * 36.0, 0.0, position.y * 27.0 * uKz), 1.0); }",
  ].join("\n");
  var CONTACT_FRAG = "varying vec2 vUv; void main() { float d = length(vUv * 2.0 - 1.0); gl_FragColor = vec4(0.12, 0.10, 0.09, (1.0 - smoothstep(0.3, 1.0, d)) * 0.42); }";

  // 地区旗：旗面沿法线起伏（uTime）；uAnim = 0（静态模式，动效减弱）时位移归零 = 旗面摊平的静止姿态
  var FLAG_VERT = [
    GLSL_ANCHOR,
    "attribute vec3 aColor; attribute float aPhase;",
    "uniform float uTime; uniform float uAnim;",
    "varying vec3 vColor; varying float vShade;",
    "void main() {",
    "  vec3 c = pqAnchor(aNode);",
    "  vec3 p = position;",
    "  float u = clamp(p.x / 44.0, 0.0, 1.0);",
    "  float wave = u * 6.0 - uTime * 5.0 + aPhase;",
    "  p.y += sin(wave) * 3.0 * u * uAnim;",
    "  p.x -= (1.0 - cos(wave)) * 1.5 * u * uAnim;",
    "  vColor = aColor; vShade = 0.86 + 0.14 * mix(1.0, cos(wave), uAnim);",
    "  gl_Position = projectionMatrix * viewMatrix * vec4(c + vec3(p.x, p.y, p.z * uKz), 1.0);",
    "}",
  ].join("\n");
  var FLAG_FRAG = "varying vec3 vColor; varying float vShade; void main() { gl_FragColor = vec4(vColor * vShade, 1.0); }";

  // 云层（#68）：一整层四边形铺在 CLOUD_HEIGHT 高度、覆盖 uCloudRect；uv = 大陆坐标 / 云图尺寸 + 漂移偏移，
  // 与地形的云影同一套 uv。手绘云图未到位时 uPainted = 0 → 程序化噪声云（同一函数，云影照样对得上）
  var CLOUD_VERT = [
    "uniform vec4 uCloudRect; uniform float uKz; uniform vec2 uCloudOffset;",
    "varying vec2 vCloud;",
    "void main() {",
    "  vec2 pqMap = uCloudRect.xy + (position.xy + 1.0) * 0.5 * uCloudRect.zw;",
    "  vCloud = pqMap / " + CLOUD_TILE.toFixed(1) + " + uCloudOffset;",
    "  gl_Position = projectionMatrix * viewMatrix * vec4(pqMap.x, " + CLOUD_HEIGHT.toFixed(1) + ", pqMap.y * uKz, 1.0);",
    "}",
  ].join("\n");
  var CLOUD_FRAG = [
    "uniform sampler2D uSky; uniform float uPainted; uniform float uAlpha; uniform vec3 uSun;",
    "varying vec2 vCloud;",
    GLSL_NOISE,
    "void main() {",
    "  vec4 tex = texture2D(uSky, vCloud);",
    "  float n = pqNoise(vCloud * 7.0) * 0.6 + pqNoise(vCloud * 17.0 + 3.0) * 0.4;",
    "  float a = mix(smoothstep(0.52, 0.74, n), tex.a, uPainted);",
    "  vec3 c = mix(vec3(1.0, 0.99, 0.97), tex.rgb * 1.08, uPainted) * mix(vec3(1.0), uSun, 0.25);",
    "  gl_FragColor = vec4(c, a * uAlpha);",
    "}",
  ].join("\n");

  // 渐变穹顶（#68）：锁在相机上的远景背板（见文件头「天空」）。梯度按屏幕纵向（对这个相机 = 海拔）：
  // 下方是地平线色（= 雾色，海面在北缘淡出后无缝接上），向上过渡到暖色天顶；地平线带里铺手绘云
  // （视口平移 × 4% 的慢视差 + 慢漂移）。真实透视下画面上缘露出的地平线带是 vScreen.y ≈ 0.42–0.77 这一段，
  // 云图纵向取 (1 − t) × 1.3：横向 u 跨 0.89 张云图、纵向同比例（≈ 1.1 纹素 / 舞台像素），这一带落在云图最下面
  // 一排云上——整朵的云（略扁，像贴着地平线的远云），不是竖向拉长的切片。低配档不画云（uCloudAlpha = 0）
  var SKY_VERT = "varying vec2 vScreen; void main() { gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); vScreen = gl_Position.xy / gl_Position.w; }";
  var SKY_FRAG = [
    "uniform vec3 uHorizon; uniform vec3 uZenith; uniform sampler2D uSky; uniform float uPainted; uniform float uCloudAlpha;",
    "uniform vec2 uSkyOffset; uniform float uAspect;",
    "varying vec2 vScreen;",
    "void main() {",
    "  float t = clamp((vScreen.y + 1.0) * 0.5, 0.0, 1.0);",
    "  vec3 col = mix(uHorizon, uZenith, pow(smoothstep(0.62, 1.0, t), 1.4));",
    "  vec2 uv = vec2(vScreen.x * uAspect * 0.5 + uSkyOffset.x, (1.0 - t) * 1.3 + uSkyOffset.y);",
    "  vec4 tex = texture2D(uSky, uv);",
    "  float band = smoothstep(0.55, 0.95, t) * uPainted * uCloudAlpha;",
    "  col = mix(col, mix(vec3(1.0), tex.rgb, uPainted) * mix(vec3(1.0), uZenith, 0.2), tex.a * band);",
    "  gl_FragColor = vec4(col, 1.0);",
    "}",
  ].join("\n");

  // 描边后处理：法线缓冲 Sobel → 墨线；同一通道顺带画暗角
  var INK_VERT = "varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }";
  // 描边 pass 的 project_vertex：实例化道具（底垫 / 旗）拉伸实例位置，合并道具（树石 / 地标）拉伸 aAnchor；
  // 两类都走 begin_vertex 的旗面 / 浮沉 / 火苗位移，墨线跟着动。没有这些属性的网格（地区旗）读到 0，不受影响
  var GLSL_INK_PROJECT = [
    "vec4 mvPosition = vec4(transformed, 1.0);",
    "#ifdef USE_INSTANCING",
    "  mat4 pqIm = instanceMatrix; pqIm[3].z *= uKz; mvPosition = pqIm * mvPosition;",
    "#else",
    "  mvPosition.xyz += vec3(aAnchor.x, aAnchor.y, aAnchor.z * uKz);",
    "#endif",
    "mvPosition = modelViewMatrix * mvPosition;",
    "gl_Position = projectionMatrix * mvPosition;",
  ].join("\n");
  var GLSL_INK_PARS = "attribute vec3 aAnchor; attribute vec4 aAnim; uniform float uKz; uniform float uTime; uniform float uAnim; varying float vGlow;\n";
  var INK_FRAG = [
    "uniform sampler2D tInk; uniform vec2 uTexel; uniform float uInkOn;",
    "varying vec2 vUv;",
    "vec3 n(vec2 o) { return texture2D(tInk, vUv + o * uTexel).rgb * 2.0 - 1.0; }",
    "void main() {",
    "  vec3 l = n(vec2(-1.0, 0.0)), r = n(vec2(1.0, 0.0)), u = n(vec2(0.0, -1.0)), d = n(vec2(0.0, 1.0));",
    "  float edge = max(length(r - l), length(d - u));",
    "  float ink = smoothstep(0.28, 0.65, edge) * uInkOn * 0.85;",
    "  vec2 q = vUv * 2.0 - 1.0;",
    "  float vignette = smoothstep(0.75, 1.9, length(q * vec2(0.85, 1.0))) * 0.26;",
    "  gl_FragColor = vec4(0.12, 0.10, 0.09, max(ink, vignette));",
    "}",
  ].join("\n");

  /* ============================================================
   * 场景
   * ============================================================ */

  function Scene(game, section, THREE, probe, tier) {
    this.game = game;
    this.section = section;
    this.THREE = THREE;
    this.probe = probe;
    this.tier = tier;
    this.reduced = motionReduced(game); // 静态模式（动效减弱）：去掉的是动效，不是渲染器
    this.destroyed = false;
    this.paused = false;
    this.inView = true;
    this.raf = 0;                   // 动效模式 = 连续循环的下一帧；静态模式 = 按需重绘的那一帧（合并同一帧内的多个请求）
    this.frames = 0;
    this.time = 0;
    this.lastTime = 0;
    this.fps = 0;
    this.fpsTime = 0;
    this.fpsFrames = 0;
    this.view = null;
    this.width = 0;
    this.height = 0;
    this.tilt = TILT_OVERVIEW;      // 进图先从总览俯角开始，再飞到细节俯角（静态模式直接落在目标俯角）
    this.flyTime = 0;               // 进图飞行计时（< FLY_SECONDS 为飞行中）
    this.flying = true;
    this.entryFly = false;          // 诊断：进图飞行（总览俯角 → 细节俯角）确实发生过
    this.parallax = { yaw: 0, pitch: 0, tYaw: 0, tPitch: 0 };
    this.layers = {};
    this.drawCalls = 0;
    this.textureBytes = 0;
    this.onFrame = this.frame.bind(this);
    this.onVisibility = this.updateRunning.bind(this);
    this.onPointerMove = this.pointerMove.bind(this);
    this.onPointerLeave = this.pointerLeave.bind(this);
    this.onContextLost = this.contextLost.bind(this);
    // 多个材质共享的每帧 uniform；uAnim 1 = 动画，0 = 静态（旗面 / 浮沉 / 火苗的位移归零 = 静止姿态）
    this.shared = { uKz: { value: 1 }, uCosTilt: { value: Math.cos(deg(TILT_OVERVIEW)) }, uTime: { value: 0 }, uAnim: { value: 1 }, uRect: { value: new THREE.Vector4(0, 0, 1, 1) } };
    // #68 生命感：云层偏移 / 云影偏移 / 手绘云到位 / 太阳色（炊烟 / 云顶）/ 发光色（窗灯 / 火苗 / 熔岩）/ 黄昏程度 / 云层矩形
    this.shared.uCloudOffset = { value: new THREE.Vector2() };
    this.shared.uCloudShadow = { value: new THREE.Vector2() };
    this.shared.uCloudRect = { value: new THREE.Vector4(0, 0, 1, 1) };
    this.shared.uPainted = { value: 0 };
    this.shared.uSun = { value: new THREE.Vector3(LIGHT_COLOR[0], LIGHT_COLOR[1], LIGHT_COLOR[2]) };
    this.shared.uGlow = { value: new THREE.Vector3(1, 1, 1) };
    this.shared.uDusk = { value: NEUTRAL_MOOD.dusk };
    this.mood = { region: "neutral", mix: 0, current: copyMood(NEUTRAL_MOOD), target: copyMood(NEUTRAL_MOOD) }; // 地区光色状态（#68；平行光对象是 this.light）
    this.skyStatus = "procedural";
    this.skySize = [0, 0];
    this.birdFlocks = [];
    this.bridgeFoam = 0;
  }

  function copyMood(mood) { var out = { dusk: mood.dusk }; MOOD_KEYS.forEach(function (k) { out[k] = mood[k].slice(); }); return out; }

  Scene.prototype.mount = function () {
    var self = this, THREE = this.THREE, section = this.section, low = this.tier.name === "low";
    var viewport = section.querySelector(".pq-map__viewport");
    var data = field();

    var canvas = document.createElement("canvas");
    canvas.className = "pq-map__canvas";
    canvas.setAttribute("role", "img");
    canvas.setAttribute("aria-label", "奇幻大陆三维渲染：起伏的地形、卡通光影、云影与水面");
    viewport.insertBefore(canvas, viewport.firstChild);
    this.canvas = canvas;

    var renderer;
    try {
      renderer = new THREE.WebGLRenderer({ canvas: canvas, antialias: !low, alpha: false, powerPreference: "low-power" });
    } catch (error) {
      canvas.remove(); // 探测通过但真正建上下文仍可能失败（配额耗尽等）：不留孤儿画布
      throw error;
    }
    this.pixelRatio = low ? 1 : Math.min(window.devicePixelRatio || 1, MAX_PIXEL_RATIO);
    renderer.setPixelRatio(this.pixelRatio);
    renderer.setClearColor(horizonColor(), 1);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap; // r185：PCFSoftShadowMap 已并入 PCFShadowMap（软 PCF；旧值会警告并自动降级）
    renderer.shadowMap.autoUpdate = false; // 只在视图 / 俯角变化时重绘阴影贴图
    renderer.shadowMap.needsUpdate = true;
    renderer.info.autoReset = false;       // 一帧含多个 pass：手动清零，state() 读到的是整帧总数
    this.renderer = renderer;
    this.shadowSize = low ? 1024 : 2048;

    var scene = new THREE.Scene();
    scene.fog = new THREE.Fog(horizonColor(), 1, 2);
    this.scene = scene;
    this.camera = new THREE.PerspectiveCamera(FOV, STAGE.width / STAGE.height, 1, 10000);

    // 高度图纹理（两张 RGBA8 DataTexture；高度 / AO / 法线 / 河道都是数据，保持 NoColorSpace，不按 sRGB 解码）
    var fieldTex = new THREE.DataTexture(data.fieldBytes, GRID.nx, GRID.ny, THREE.RGBAFormat, THREE.UnsignedByteType);
    var normalTex = new THREE.DataTexture(data.normalBytes, GRID.nx, GRID.ny, THREE.RGBAFormat, THREE.UnsignedByteType);
    [fieldTex, normalTex].forEach(function (t) { t.minFilter = THREE.LinearFilter; t.magFilter = THREE.LinearFilter; t.generateMipmaps = false; t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping; t.flipY = false; t.needsUpdate = true; });
    this.textures = [fieldTex, normalTex];
    this.fieldTex = fieldTex;

    this.buildTerrain(fieldTex, normalTex, low);
    this.buildSea(low);
    this.buildLight();
    this.buildContactShadows();
    this.buildFlags();
    this.buildSky(low);   // 渐变穹顶 + 一整层云（云影在地形着色器里采同一张云图）
    this.buildParticles(low);
    this.buildProps(low);
    this.buildBirds(low);
    this.buildInk();

    canvas.addEventListener("webglcontextlost", this.onContextLost);
    document.addEventListener("visibilitychange", this.onVisibility);
    viewport.addEventListener("pointermove", this.onPointerMove);
    viewport.addEventListener("pointerleave", this.onPointerLeave);
    this.viewport = viewport;

    this.intersection = new IntersectionObserver(function (entries) {
      self.inView = entries[entries.length - 1].isIntersecting;
      self.updateRunning();
    });
    this.intersection.observe(section);
    this.resize = new ResizeObserver(function () { if (!self.destroyed) self.layout(); });
    this.resize.observe(section);
    // 任何换屏 / 即时导航都会清空屏幕宿主：地图区域脱离文档即拆场景
    this.detach = new MutationObserver(function () { if (self.section.isConnected === false) self.destroy(); });
    this.detach.observe(this.game.screen, { childList: true });
    // 视图变化（拖拽 / 滚轮 / 总览 / 飞行，map.js 每次 applyView 都写 data-pq-view）→ 按需重绘。
    // 动效模式的连续循环在跑时这是空操作；静态模式靠它在下一帧追上视口并重摆 DOM 节点（微任务，赶在绘制之前）
    this.viewObserver = new MutationObserver(function () { self.requestRender(); });
    this.viewObserver.observe(section, { attributes: true, attributeFilter: ["data-pq-view"] });

    this.layout();
    this.applyLayers(); // 首帧之前就按图层 / 动效模式定好可见性：静态模式第一帧起就没有鸟与萤火
    this.renderer.render(scene, this.camera);
    this.firstFrameAt = performance.now(); // 首帧地形：合并清单「首屏时间」从这里读（performance.now() 的原点 = 导航开始）
    section.classList.add("is-webgl");
    current = this;
    this.updateRunning();
    this.scheduleTextures(); // 地形已经画出第一帧：手绘材质在此之后才异步加载（GDD §6 先地形后道具 / 材质）
    return this;
  };

  // 贴图显存：按解码后的 w×h×4 计，带 mipmap 的再乘 4/3（诚实口径，不按文件大小）
  Scene.prototype.textureBytesNow = function () {
    return this.textures.reduce(function (sum, t) { return sum + (t.image ? (t.image.width || 0) * (t.image.height || 0) * 4 * (t.generateMipmaps ? 4 / 3 : 1) : 0); }, 0);
  };
  // 手绘材质异步加载（GDD §6 / §14）：地形首帧之后才读清单（manifest.json），再逐张取图；任何一步失败都静默留在
  // 程序化底色上（state().textures.detail.status = 'fallback'）。贴图按清单的 gpuSize 缩小后上传（低配档再减半）
  Scene.prototype.scheduleTextures = function () {
    var self = this;
    this.texStatus = "procedural"; this.texLoaded = 0; this.texMix = 0; this.texTarget = 0;
    this.texU.uTexMix.value = 0;
    var base = (Core.siteRoot || "") + "pyquest/assets/terrain/";
    var begin = function () {
      self.texIdle = 0;
      if (self.destroyed) return;
      self.texStatus = "loading";
      self.loadSky(); // 云层与材质同一时刻（首帧之后）才开始请求
      fetch(base + "manifest.json").then(function (response) { return response.ok ? response.json() : null; })
        .then(function (manifest) { if (self.destroyed) return; if (manifest && manifest.files) self.loadTextures(base, manifest); else self.texStatus = "fallback"; })
        .catch(function () { self.texStatus = "fallback"; });
    };
    if (window.requestIdleCallback) this.texIdle = window.requestIdleCallback(begin, { timeout: 1500 }); else this.texIdle = setTimeout(begin, 120);
  };
  Scene.prototype.makeWhiteTexture = function () {
    var t = new this.THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1, this.THREE.RGBAFormat); t.needsUpdate = true; this.textures.push(t); return t;
  };
  Scene.prototype.loadTextures = function (base, manifest) {
    var self = this, THREE = this.THREE, names = Object.keys(manifest.files), low = this.tier.name === "low", done = 0, ok = 0;
    var finish = function () { if (done !== names.length || self.destroyed) return; self.texStatus = ok ? "handpainted" : "fallback"; };
    names.forEach(function (name) {
      var meta = manifest.files[name], img = new Image();
      img.onload = function () {
        done++;
        if (self.destroyed) return;
        var size = Math.max(1, Math.round((meta.gpuSize || 256) / (low ? 2 : 1))), canvas = document.createElement("canvas");
        canvas.width = canvas.height = size;
        canvas.getContext("2d").drawImage(img, 0, 0, size, size);
        var texture = new THREE.CanvasTexture(canvas);
        // 色彩空间按用途标注（r185 默认 sRGB 输出）：石 / 木贴到道具的 MeshToonMaterial.map，走内置色彩管线，须按 sRGB 解码，
        // 否则整张图被当成线性值再编码、发白；草 / 岩 / 沙 / 雪与水面只在自写着色器里直接采样输出，不解码（数据贴图口径）
        texture.colorSpace = (name === "stone" || name === "wood") ? THREE.SRGBColorSpace : THREE.NoColorSpace;
        texture.wrapS = texture.wrapT = THREE.RepeatWrapping; texture.minFilter = THREE.LinearMipmapLinearFilter; texture.magFilter = THREE.LinearFilter; texture.generateMipmaps = true;
        self.textures.push(texture);
        self.applyTexture(name, texture);
        ok++; self.texLoaded = ok; if (ok === 1) self.texTarget = 1; // 第一张到位就开始淡入
        self.requestRender(); // 静态模式：贴图到位按需重绘（淡入在 animate 里即时落位）
        finish();
      };
      img.onerror = function () { done++; finish(); };
      img.src = base + meta.file;
    });
  };
  Scene.prototype.applyTexture = function (name, texture) {
    var slot = { grass: "uGrass", rock: "uRock", sand: "uSand", snow: "uSnow" }[name];
    if (slot) this.texU[slot].value = texture;
    else if (name === "water") { if (this.seaMaterial) this.seaMaterial.uniforms.uWater.value = texture; }
    else this.textured.forEach(function (holder) { if (holder.name === name) holder.material.map = texture; });
  };

  // 手绘云层（#68）：读清单 → 取图 → 按清单 gpuSize 缩小后上传（低配档再减半：512×256 = 0.5 MB 显存，含 7 张材质仍 ≤ 6 MB）。
  // 任何一步失败都静默留在程序化噪声云上（state().sky.texture.status = 'fallback'），穹顶 / 云层 / 云影照常渲染
  Scene.prototype.loadSky = function () {
    var self = this, THREE = this.THREE, low = this.tier.name === "low", base = (Core.siteRoot || "") + SKY_URL;
    this.skyStatus = "loading";
    var fail = function () { if (!self.destroyed) self.skyStatus = "fallback"; };
    fetch(base + "manifest.json").then(function (response) { return response.ok ? response.json() : null; })
      .then(function (manifest) {
        if (self.destroyed) return;
        if (!manifest || !manifest.file) { fail(); return; }
        var img = new Image();
        img.onload = function () {
          if (self.destroyed) return;
          try {
            var size = Array.isArray(manifest.gpuSize) ? manifest.gpuSize : [512, 256], k = low ? 2 : 1;
            var w = Math.max(1, Math.round(size[0] / k)), h = Math.max(1, Math.round(size[1] / k));
            var canvas = document.createElement("canvas");
            canvas.width = w; canvas.height = h;
            canvas.getContext("2d").drawImage(img, 0, 0, w, h);
            var texture = new THREE.CanvasTexture(canvas);
            texture.colorSpace = THREE.NoColorSpace; // 云图只被自写着色器（云层 / 穹顶 / 地形云影）直接采样，不按 sRGB 解码
            texture.wrapS = texture.wrapT = THREE.RepeatWrapping; texture.minFilter = THREE.LinearFilter; texture.magFilter = THREE.LinearFilter; texture.generateMipmaps = false;
            self.textures.push(texture);
            self.skyTexture = texture; self.skySize = [w, h];
            self.texU.uSky.value = texture;
            self.skyUsers.forEach(function (u) { u.uSky.value = texture; });
            self.shared.uPainted.value = 1;
            self.skyStatus = "painted";
            self.requestRender(); // 静态模式：云图到位按需重绘
          } catch (error) { fail(); }
        };
        img.onerror = fail;
        img.src = base + manifest.file;
      })
      .catch(fail);
  };

  Scene.prototype.layout = function () {
    if (this.destroyed) return;
    var width = this.section.clientWidth, height = this.section.clientHeight;
    if (!width || !height) return;
    this.width = width;
    this.height = height;
    this.renderer.setSize(width, height, false); // 画布由 CSS 铺满视口，不写内联宽高
    // r185 起 setSize 把画布像素向下取整、把 GL 视口四舍五入：逻辑尺寸 × 像素比带小数时视口会比绘图缓冲宽 1px，画面被微拉伸。
    // 把视口钉回画布的像素尺寸（与对象空间演示 native-objects.js 同一处理）
    this.renderer.setViewport(0, 0, this.renderer.domElement.width / this.pixelRatio, this.renderer.domElement.height / this.pixelRatio);
    if (this.inkTarget) this.inkTarget.setSize(Math.max(1, Math.round(width * this.pixelRatio / 2)), Math.max(1, Math.round(height * this.pixelRatio / 2)));
    this.overviewScale = Math.min(width / WORLD.width, height / WORLD.height);
    this.syncView(true);
  };

  /* ---------- 相机机架：view → 焦点 / 推拉 / 俯角 / 投影 ---------- */

  Scene.prototype.syncView = function (force, dt, lightDt) {
    var v = Map.view(this.game);
    if (!v) { this.destroy(); return; }
    var last = this.view, THREE = this.THREE, self = this;
    var animating = this.section.hasAttribute("data-pq-anim");
    var changed = !last || last.x !== v.x || last.y !== v.y || last.scale !== v.scale;
    this.view = { x: v.x, y: v.y, scale: v.scale };

    // 俯角：进图 1.2 s 飞行（缓入缓出），之后随缩放目标做指数平滑；静态模式（动效减弱）直接落在目标俯角，没有飞行
    var target = tiltForScale(v.scale, this.overviewScale || 900 / WORLD.height);
    if (this.reduced) {
      this.tilt = target; this.flyTime = FLY_SECONDS;
    } else if (dt !== undefined) {
      if (this.flyTime < FLY_SECONDS) {
        this.flyTime += dt;
        var t = clamp(this.flyTime / FLY_SECONDS, 0, 1);
        var from = this.flyFrom === undefined ? (this.flyFrom = TILT_OVERVIEW) : this.flyFrom;
        var e = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
        this.tilt = lerp(from, target, e);
      } else {
        var k = 1 - Math.exp(-dt / 0.3);
        this.tilt += (target - this.tilt) * k;
        if (Math.abs(target - this.tilt) < 0.02) this.tilt = target;
      }
    }
    this.flying = animating || this.flyTime < FLY_SECONDS || Math.abs(target - this.tilt) > 0.05;
    if (!this.entryFly && this.flyTime < FLY_SECONDS && this.tilt < TILT_OVERVIEW - 8) this.entryFly = true;

    // 指针视差：平滑趋近目标（静态模式关闭：指针不再牵动相机）
    var p = this.parallax, kp = dt ? Math.min(1, dt * 6) : 1;
    if (this.reduced) { p.tYaw = 0; p.tPitch = 0; }
    p.yaw += (p.tYaw - p.yaw) * kp; p.pitch += (p.tPitch - p.pitch) * kp;
    if (!layerOn("parallax")) { p.tYaw = 0; p.tPitch = 0; }

    var s = v.scale, tiltRad = deg(this.tilt), sinT = Math.sin(tiltRad), cosT = Math.cos(tiltRad), kz = 1 / sinT;
    var cx = v.x + this.width / (2 * s), cy = v.y + this.height / (2 * s);
    var dolly = (this.height / 2) / (s * Math.tan(deg(FOV) / 2)); // FOV 35° 在焦点平面铺满舞台的推拉距离
    // 视轴：南向上方 (0, sin, cos)，绕焦点偏航 ±3°、俯仰 ±3°；返回视轴（穹顶背板沿它挂在相机前方）
    var axis = placeCamera(this.camera, THREE, cx, cy, this.tilt, this.parallax.yaw, this.parallax.pitch, dolly);
    // 真实透视（Spec c1）：投影矩阵就是 PerspectiveCamera 自己的——焦点平面上 1 大陆单位 = s 舞台像素（dolly 已按 FOV 反推），
    // 焦点之外近大远小。near 随推拉走（地平面上下缘的落点、云层都可在 dolly/3 以内），far 覆盖到雾的尽头之外
    var hw = this.width / (2 * s), hh = this.height / (2 * s);
    var depthExtent = (this.height / s) * (cosT / sinT);
    this.camera.aspect = this.width / this.height;
    this.camera.near = Math.max(1, dolly * 0.1);
    this.camera.far = dolly + depthExtent * 1.6 + 1200;
    this.camera.updateProjectionMatrix();
    this.dolly = dolly;

    // 共享 uniform：地形 / 海面 / 云 / 接触阴影 / 旗帜 / 道具
    this.shared.uKz.value = kz;
    this.shared.uCosTilt.value = cosT;
    this.rect = this.viewRect(v);
    this.shared.uRect.value.set(this.rect.x, this.rect.y, this.rect.w, this.rect.h);
    if (this.seaRectUniform) this.seaRectUniform.value.set(this.seaRect.x, this.seaRect.y, this.seaRect.w, this.seaRect.h);
    this.scene.fog.near = dolly + depthExtent * 0.1;
    this.scene.fog.far = dolly + depthExtent * 1.2;

    // 云层（#68）：覆盖视口矩形（云在 CLOUD_HEIGHT 高度，向南要补回被俯角抬走的余量），自西向东慢漂；
    // 细节视图里云团会盖住地形，随缩放淡出。云影 = 云图沿光线方向在地面的落点，与云层同一套偏移
    var farT = clamp((1 - s) / Math.max(1e-6, 1 - (this.overviewScale || 0.2)), 0, 1);
    this.shared.uCloudRect.value.set(this.rect.x - 200, this.rect.y - 200, this.rect.w + 400, this.rect.h + 400 + CLOUD_HEIGHT * cosT);
    var cloudOffset = this.shared.uCloudOffset.value, t = this.time;
    cloudOffset.set((CLOUD_DRIFT[0] * t) / CLOUD_TILE, (CLOUD_DRIFT[1] * t) / CLOUD_TILE);
    if (!this.cloudShadowInit) { // 云影相对云层的落点 = 云高 × 光线的水平方向 ÷ 光线的竖直分量（与视口无关，只算一次）
      var Ld = this.LIGHT_DIR, nrm = Math.sqrt(Ld[0] * Ld[0] + Ld[1] * Ld[1] + Ld[2] * Ld[2]), drop = CLOUD_HEIGHT * nrm / Ld[1];
      this.cloudShadowLight = [-Ld[0] * drop, -Ld[2] * drop];
      this.cloudShadowInit = true;
    }
    this.shared.uCloudShadow.value.set(cloudOffset.x + this.cloudShadowLight[0] / CLOUD_TILE, cloudOffset.y + this.cloudShadowLight[1] / CLOUD_TILE);
    if (this.cloudAlpha) this.cloudAlpha.value = layerOn("clouds") ? lerp(0.5, 0.78, farT) : 0;
    if (this.texU) this.texU.uCloudShadowStrength.value = layerOn("clouds") ? CLOUD_SHADOW : 0;

    // 穹顶：锁在相机上的远景背板（深度在焦点之前，永远不被裁掉；深度测试关闭、最先画）。
    // 背板挂在相机前方 dolly/2 处：透视下那里的可见范围只有焦点平面的一半（半高 hh/2），缩到 0.65× 才与
    // 原设计同一露出比例（画面内 vScreen ∈ ±0.77），地平线色 → 天顶色的渐变与云带的位置不变
    if (this.skyDome) {
      this.skyDome.position.copy(this.camera.position).addScaledVector(axis, -dolly * 0.5);
      this.skyDome.quaternion.copy(this.camera.quaternion);
      this.skyDome.scale.set(hw * 0.65, hh * 0.65, 1);
    }
    // 平行光阴影相机跟着视图走（阴影分辨率不随缩放变）
    var ext = Math.sqrt(this.rect.w * this.rect.w + (this.rect.h * kz) * (this.rect.h * kz)) / 2;
    var sun = this.light, sc = sun.shadow.camera;
    sun.position.set(cx + this.LIGHT_DIR[0] * (ext + 600), (ext + 600) * this.LIGHT_DIR[1], cy * kz + this.LIGHT_DIR[2] * (ext + 600));
    sun.target.position.set(cx, 0, cy * kz);
    sun.target.updateMatrixWorld();
    sc.left = -ext; sc.right = ext; sc.top = ext; sc.bottom = -ext; sc.near = 10; sc.far = (ext + 600) * 2 + 600; sc.updateProjectionMatrix();
    if (changed || this.parallaxMoving() || this.flying) this.renderer.shadowMap.needsUpdate = true;
    this.updateLight(cx, cy, s, lightDt === undefined ? dt : lightDt);
  };

  // 地区光色（#68）：焦点所在地区的情绪 × 细节权重（总览回中性），以 TINT_TAU 指数过渡；再把当前光色写到雾 / 平行光 /
  // 补光 / 穹顶 / 发光 / 炊烟上。dt 用真实经过时间（不随帧率上限截断）：低帧率下 1.5 s 内也要到位
  Scene.prototype.updateLight = function (cx, cy, s, dt) {
    var moodState = this.mood, band = 0, i;
    for (i = REGION_BANDS.length - 1; i >= 0; i--) if (cy >= REGION_BANDS[i][1]) { band = i; break; } // 地区色带自北向南，取最后一个上缘 ≤ y 的
    var region = REGION_BANDS[band][0], w = smoothstep(0.3, 0.7, s), mood = LIGHT_MOODS[region], target = moodState.target;
    for (i = 0; i < MOOD_KEYS.length; i++) {
      var key = MOOD_KEYS[i];
      for (var c = 0; c < 3; c++) target[key][c] = lerp(NEUTRAL_MOOD[key][c], mood[key][c], w);
    }
    target.dusk = lerp(NEUTRAL_MOOD.dusk, mood.dusk, w);
    moodState.region = w >= 0.5 ? region : "neutral";
    moodState.mix = w;
    var cur = moodState.current, k = dt === undefined ? 1 : 1 - Math.exp(-Math.min(1, dt) / TINT_TAU);
    for (i = 0; i < MOOD_KEYS.length; i++) for (var c2 = 0; c2 < 3; c2++) cur[MOOD_KEYS[i]][c2] += (target[MOOD_KEYS[i]][c2] - cur[MOOD_KEYS[i]][c2]) * k;
    cur.dusk += (target.dusk - cur.dusk) * k;
    this.applyLight();
  };
  Scene.prototype.applyLight = function () {
    var cur = this.mood.current, fog = this.scene.fog.color, sun = this.shared.uSun.value;
    var HZ = horizonColor(), H = [((HZ >> 16) & 255) / 255, ((HZ >> 8) & 255) / 255, (HZ & 255) / 255];
    // r185：渲染器把雾色按「输出色彩空间」（sRGB）换算后再上传 fogColor，内置材质在 sRGB 编码之后才混雾；地形 / 海是自写
    // 着色器，在原始数值上混雾、不做输出编码。所以这里按 sRGB 数值给雾色（setRGB 的第 4 个参数）：渲染器换算回来的
    // uniform 正是 r149 时的原值，两套着色器看到的雾色一致，远景海 / 北岸不再发白
    fog.setRGB(H[0] * cur.fog[0], H[1] * cur.fog[1], H[2] * cur.fog[2], this.THREE.SRGBColorSpace);
    this.renderer.setClearColor(fog, 1);
    sun.set(LIGHT_COLOR[0] * cur.sun[0], LIGHT_COLOR[1] * cur.sun[1], LIGHT_COLOR[2] * cur.sun[2]);
    if (this.light && this.light.isDirectionalLight) this.light.color.setRGB(sun.x, sun.y, sun.z);
    if (this.texU) this.texU.uLightColor.value.copy(sun);
    if (this.fill) { this.fill.color.setRGB(fog.r * 1.1, fog.g * 1.08, Math.min(1, fog.b * 1.1)); this.fill.groundColor.setRGB(0.54 * cur.sun[0], 0.48 * cur.sun[1], 0.35 * cur.sun[2]); }
    var boost = 0.7 + 0.6 * cur.dusk; // 黄昏地区：窗灯 / 火苗 / 熔岩 / 萤火更亮
    this.shared.uGlow.value.set(cur.glow[0] * boost, cur.glow[1] * boost, cur.glow[2] * boost);
    this.shared.uDusk.value = cur.dusk;
    if (this.skyUniforms) {
      this.skyUniforms.uHorizon.value.setRGB(H[0] * cur.fog[0], H[1] * cur.fog[1], H[2] * cur.fog[2]);
      this.skyUniforms.uZenith.value.setRGB(H[0] * cur.sky[0], H[1] * cur.sky[1], H[2] * cur.sky[2]);
    }
  };


  Scene.prototype.parallaxMoving = function () { var p = this.parallax; return Math.abs(p.tYaw - p.yaw) > 0.01 || Math.abs(p.tPitch - p.pitch) > 0.01; };

  // 网格覆盖的大陆矩形：视图 + 视差余量 + 北侧高山余量（高峰会从视图上缘探进来）。
  // 真实透视下画面上缘比焦点平面看得更远（朝地平线方向）、左右也更宽：四角射线与地面平面的交点把矩形扩到可见的地面。
  // 两张网格用同一套 (position.xy ∈ −1..1)：地形只铺到岛外一圈（岛外全是海，水下地形会被着色器丢弃），
  // 海面铺满整个可见范围（松松地夹在世界 ±6000 以内，防无穷大）
  Scene.prototype.viewRect = function (v) {
    var s = v.scale, w = this.width / s, h = this.height / s;
    var mx = 160 + w * 0.08, mn = 360 + h * 0.08, ms = 120 + h * 0.08;
    var x0 = v.x - mx, y0 = v.y - mn, x1 = v.x + w + mx, y1 = v.y + h + ms;
    var cam = this.camera, sinT = Math.sin(deg(this.tilt));
    if (cam) {
      var corners = [[-1, -1], [1, -1], [-1, 1], [1, 1]], d = new this.THREE.Vector3(), i, t;
      for (i = 0; i < 4; i++) {
        d.set(corners[i][0], corners[i][1], 0.5).unproject(cam).sub(cam.position);
        if (d.y >= -1e-6) continue; // 仰视的角不会出现（俯角 > FOV/2），保险起见跳过
        t = -cam.position.y / d.y;
        x0 = Math.min(x0, cam.position.x + d.x * t); y0 = Math.min(y0, (cam.position.z + d.z * t) * sinT);
        x1 = Math.max(x1, cam.position.x + d.x * t); y1 = Math.max(y1, (cam.position.z + d.z * t) * sinT);
      }
    }
    var far = 6000;
    this.seaRect = { x: Math.max(-far, x0), y: Math.max(-far, y0), w: Math.min(WORLD.width + far, x1) - Math.max(-far, x0), h: Math.min(WORLD.height + far, y1) - Math.max(-far, y0) };
    var ix0 = -600, iy0 = -120, ix1 = WORLD.width + 600, iy1 = WORLD.height + 200;
    return { x: Math.max(ix0, x0), y: Math.max(iy0, y0), w: Math.min(ix1, x1) - Math.max(ix0, x0), h: Math.min(iy1, y1) - Math.max(iy0, y0) };
  };

  /* ---------- 地形 ---------- */

  Scene.prototype.buildTerrain = function (fieldTex, normalTex, low) {
    var THREE = this.THREE, sx = low ? 120 : 180, sy = low ? 68 : 100;
    // 网格参数 -1..1，中心密、边缘疏（三次混合：中心格 0.42×，边缘 2.16×）
    var positions = new Float32Array((sx + 1) * (sy + 1) * 3), uvs = new Float32Array((sx + 1) * (sy + 1) * 2), idx = [];
    function warp(t) { return 0.42 * t + 0.58 * t * t * t; }
    for (var j = 0; j <= sy; j++) for (var i = 0; i <= sx; i++) {
      var k = j * (sx + 1) + i;
      positions[k * 3] = warp(i / sx * 2 - 1); positions[k * 3 + 1] = warp(j / sy * 2 - 1); positions[k * 3 + 2] = 0;
      uvs[k * 2] = i / sx; uvs[k * 2 + 1] = j / sy;
    }
    for (var y = 0; y < sy; y++) for (var x = 0; x < sx; x++) {
      var a = y * (sx + 1) + x, b = a + 1, c = a + sx + 1, d = c + 1;
      idx.push(a, c, b, b, c, d);
    }
    var geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
    geometry.setIndex(idx);
    this.gridGeometry = geometry;

    var road = field().road, roadVec = road.map(function (p) { return new THREE.Vector2(p[0], p[1]); });
    // 河道折线（真实地面位置，按下游顺序）：顶点着色器据此求流向与弧长（#68 顺流条纹）
    var riverVec = RIVER_PATH.map(function (p, idx) { var bed = 90 * (1 - Math.pow(idx / (RIVER_PATH.length - 1), 0.8)); return new THREE.Vector2(p[0], p[1] + bed * C0); }).reverse();
    var tints = REGION_BANDS.map(function (b) { var t = REGION_TINTS[b[0]]; return new THREE.Vector3(t[0], t[1], t[2]); });
    var uniforms = THREE.UniformsUtils.merge([THREE.UniformsLib.lights, THREE.UniformsLib.fog, {
      uField: { value: null }, uNormalTex: { value: null }, uRect: { value: new THREE.Vector4() }, uKz: { value: 1 },
      uRoad: { value: roadVec }, uRiver: { value: riverVec }, uTints: { value: tints }, uLightDir: { value: new THREE.Vector3() }, uLightColor: { value: new THREE.Vector3() }, uTime: { value: 0 },
      receiveShadow: { value: true },
    }]);
    uniforms.uField.value = fieldTex; uniforms.uNormalTex.value = normalTex; uniforms.uRect = this.shared.uRect; uniforms.uKz = this.shared.uKz; uniforms.uTime = this.shared.uTime;
    // 手绘材质采样器先挂 1×1 白贴图（uTexMix = 0 时采样结果不参与），到位后逐张替换
    var white = this.whiteTexture || (this.whiteTexture = this.makeWhiteTexture());
    ["uGrass", "uRock", "uSand", "uSnow"].forEach(function (key) { uniforms[key] = { value: white }; });
    uniforms.uTexMix = { value: 0 };
    // 云层 / 云影（#68）：采样器先挂白贴图，uPainted = 0 时走程序化噪声云；偏移与强度挂共享 uniform
    uniforms.uSky = { value: white };
    uniforms.uPainted = this.shared.uPainted; uniforms.uCloudOffset = this.shared.uCloudOffset; uniforms.uCloudShadow = this.shared.uCloudShadow;
    uniforms.uCloudShadowStrength = { value: CLOUD_SHADOW };
    this.texU = uniforms;
    // 平行光：西偏南、仰角 ≈ 38°——影子朝东北（画面右侧）拉开，树影不被树冠自身遮住；西南向的崖面仍受光
    this.LIGHT_DIR = [-0.7, 0.62, 0.35]; var L = this.LIGHT_DIR, inv = 1 / Math.sqrt(L[0] * L[0] + L[1] * L[1] + L[2] * L[2]);
    uniforms.uLightDir.value.set(L[0] * inv, L[1] * inv, L[2] * inv);
    uniforms.uLightColor.value.set(LIGHT_COLOR[0], LIGHT_COLOR[1], LIGHT_COLOR[2]);
    this.terrainMaterial = new THREE.ShaderMaterial({ uniforms: uniforms, vertexShader: TERRAIN_VERT, fragmentShader: TERRAIN_FRAG, lights: true, fog: true });
    // three 的阴影 pass 默认用「背面」画深度贴图（shadowSide 映射，防闭合网格自阴影痤疮）；高度图是单面开口曲面，
    // 背面朝光照时整片地形都会被剔除、阴影贴图里空无一物——所以地形按正面进阴影贴图
    this.terrainMaterial.shadowSide = THREE.FrontSide;
    var mesh = new THREE.Mesh(geometry, this.terrainMaterial);
    mesh.frustumCulled = false; // 顶点位置在着色器里才算出来
    mesh.receiveShadow = true;
    mesh.castShadow = true;
    // 阴影深度 pass 用同一套位移：地形在阴影贴图里才是真实形状
    var depth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
    depth.onBeforeCompile = function (shader) {
      shader.uniforms.uField = uniforms.uField; shader.uniforms.uRect = uniforms.uRect; shader.uniforms.uKz = uniforms.uKz;
      shader.vertexShader = "uniform sampler2D uField; uniform vec4 uRect; uniform float uKz;\n" + shader.vertexShader.replace("#include <begin_vertex>", GLSL_DISPLACE);
    };
    mesh.customDepthMaterial = depth;
    this.customDepth = depth;
    this.terrain = mesh;
    this.scene.add(mesh);
  };

  /* ---------- 海面 ---------- */

  Scene.prototype.buildSea = function (low) {
    var THREE = this.THREE;
    // 海面有自己的矩形（uRect 同名、独立 uniform）：铺满透视下整个可见地面，比只铺岛外一圈的地形网格大
    var uniforms = THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { uField: { value: null }, uRect: { value: new THREE.Vector4() }, uKz: { value: 1 }, uTime: { value: 0 } }]);
    uniforms.uField.value = this.fieldTex; uniforms.uKz = this.shared.uKz; uniforms.uTime = this.shared.uTime;
    this.seaRectUniform = uniforms.uRect;
    uniforms.uWater = { value: this.whiteTexture || (this.whiteTexture = this.makeWhiteTexture()) }; uniforms.uTexMix = this.texU.uTexMix; // 与地形共用同一个淡入值
    // 海面透明（北缘淡出到穹顶）：透明通道里按 renderOrder 最先画，之后才是接触阴影 / 云 / 炊烟
    this.seaMaterial = new THREE.ShaderMaterial({ uniforms: uniforms, vertexShader: SEA_VERT, fragmentShader: SEA_FRAG, fog: true, transparent: true });
    this.sea = new THREE.Mesh(this.gridGeometry, this.seaMaterial);
    this.sea.frustumCulled = false;
    this.sea.renderOrder = -1;
    this.scene.add(this.sea);
  };

  /* ---------- 平行光（暖色 + 软阴影） ---------- */

  // 灯强按 r185 物理光照重标定（见文件头 LIGHT_SUN / LIGHT_FILL）：r149 的「传统光照」在着色器里给灯色乘 π，r155 起默认
  // 物理单位，同一数值会暗 π 倍。这两盏灯只照道具 / 底垫（MeshToonMaterial）；地形、海、天空是自写着色器，不吃它们
  Scene.prototype.buildLight = function () {
    var THREE = this.THREE;
    var light = new THREE.DirectionalLight(0xfff0d8, LIGHT_SUN);
    light.castShadow = true;
    light.shadow.mapSize.set(this.shadowSize, this.shadowSize);
    light.shadow.bias = -0.0004;
    light.shadow.normalBias = 1.5;
    light.shadow.radius = 1; // r185 的 PCFShadowMap 把 radius 用作采样半径（r149 的 PCFSoftShadowMap 不读它）：保持 1 才与原来的软边宽度一致（2 时相对基线 MSE 翻倍）
    this.light = light;
    this.scene.add(light);
    this.scene.add(light.target);
    // 天光补光：场景只有一盏平行光时，落在阴影里的道具面会漆黑一团（卡通道具没有环境光项）；半球光给阴影面留一层冷 / 暖底色
    this.fill = new THREE.HemisphereLight(0xe6f0ff, 0x8a7a5a, LIGHT_FILL);
    this.scene.add(this.fill);
  };

  /* ---------- 接触阴影（节点脚下） / 旗帜 ---------- */

  Scene.prototype.buildContactShadows = function () {
    var THREE = this.THREE, levels = Campaign.LEVELS;
    var positions = new Float32Array(levels.length * 4 * 3), uvs = new Float32Array(levels.length * 4 * 2), nodes = new Float32Array(levels.length * 4 * 2), idx = [];
    levels.forEach(function (level, n) {
      var c = [[-1, -1], [1, -1], [-1, 1], [1, 1]];
      c.forEach(function (corner, k) {
        var v = n * 4 + k;
        positions[v * 3] = corner[0]; positions[v * 3 + 1] = corner[1]; positions[v * 3 + 2] = 0;
        uvs[v * 2] = (corner[0] + 1) / 2; uvs[v * 2 + 1] = (corner[1] + 1) / 2;
        nodes[v * 2] = level.coordinate[0]; nodes[v * 2 + 1] = level.coordinate[1];
      });
      idx.push(n * 4, n * 4 + 1, n * 4 + 2, n * 4 + 2, n * 4 + 1, n * 4 + 3);
    });
    var geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
    geometry.setAttribute("aNode", new THREE.BufferAttribute(nodes, 2));
    geometry.setIndex(idx);
    var uniforms = THREE.UniformsUtils.merge([{ uField: { value: null }, uKz: { value: 1 }, uCosTilt: { value: 1 } }]);
    uniforms.uField.value = this.fieldTex; uniforms.uKz = this.shared.uKz; uniforms.uCosTilt = this.shared.uCosTilt;
    var material = new THREE.ShaderMaterial({ uniforms: uniforms, vertexShader: CONTACT_VERT, fragmentShader: CONTACT_FRAG, transparent: true, depthWrite: false });
    this.contactMesh = new THREE.Mesh(geometry, material);
    this.contactMesh.frustumCulled = false;
    this.contactMesh.renderOrder = 10;
    this.scene.add(this.contactMesh);
  };

  Scene.prototype.buildFlags = function () {
    var THREE = this.THREE, self = this;
    if (this.flagMesh) { this.scene.remove(this.flagMesh); disposeTree(this.flagMesh); this.flagMesh = null; }
    var specs = customFlags || Campaign.REGION_ORDER.map(function (key) { var r = Campaign.REGIONS[key]; return { x: r.center[0], y: r.center[1], color: r.accent }; });
    var pos = [], col = [], phase = [], node = [], uv = [];
    function push(x, y, z, c, ph, n, u) { pos.push(x, y, z); col.push(c[0], c[1], c[2]); phase.push(ph); node.push(n[0], n[1]); uv.push(u, 0.5); }
    function quad(a, b, c, d, color, ph, n) { // 两个三角形
      [a, b, c, a, c, d].forEach(function (p) { push(p[0], p[1], p[2], color, ph, n, 0); });
    }
    specs.forEach(function (spec, index) {
      var n = [spec.x, spec.y], flag = srgbColor(THREE, spec.color || "#e3a33b"), rgb = [flag.r, flag.g, flag.b], dark = [0.14, 0.11, 0.09], ph = index * 1.3;
      // 旗杆（两片交叉的细长方片，正面永远可见）
      quad([-1.5, 0, 0], [1.5, 0, 0], [1.5, 64, 0], [-1.5, 64, 0], dark, 0, n);
      quad([0, 0, -1.5], [0, 0, 1.5], [0, 64, 1.5], [0, 64, -1.5], dark, 0, n);
      // 三角旗（细分 12×4 以便摆动），旗杆侧在 x=0，尖端在 x=44
      var W = 44, H = 30, NX = 12, NY = 4, grid = [];
      for (var j = 0; j <= NY; j++) { grid[j] = []; for (var i = 0; i <= NX; i++) { var u = i / NX; grid[j][i] = [u * W, 64 - H / 2 + (j / NY - 0.5) * H * (1 - u), 0]; } }
      for (var y = 0; y < NY; y++) for (var x = 0; x < NX; x++) quad(grid[y][x], grid[y][x + 1], grid[y + 1][x + 1], grid[y + 1][x], rgb, ph, n);
    });
    if (!pos.length) return;
    var geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    geometry.setAttribute("aColor", new THREE.Float32BufferAttribute(col, 3));
    geometry.setAttribute("aPhase", new THREE.Float32BufferAttribute(phase, 1));
    geometry.setAttribute("aNode", new THREE.Float32BufferAttribute(node, 2));
    var uniforms = THREE.UniformsUtils.merge([{ uField: { value: null }, uKz: { value: 1 }, uCosTilt: { value: 1 }, uTime: { value: 0 } }]);
    uniforms.uField.value = this.fieldTex; uniforms.uKz = this.shared.uKz; uniforms.uCosTilt = this.shared.uCosTilt; uniforms.uTime = this.shared.uTime; uniforms.uAnim = this.shared.uAnim;
    this.flagMaterial = new THREE.ShaderMaterial({ uniforms: uniforms, vertexShader: FLAG_VERT, fragmentShader: FLAG_FRAG, side: THREE.DoubleSide });
    this.flagMesh = new THREE.Mesh(geometry, this.flagMaterial);
    this.flagMesh.frustumCulled = false;
    this.flagMesh.renderOrder = 5;
    this.scene.add(this.flagMesh);
  };

  /* ---------- 天空（#68）：渐变穹顶 + 一整层云（自西向东漂；云影在地形着色器里采同一张云图） ---------- */

  Scene.prototype.buildSky = function (low) {
    var THREE = this.THREE, sh = this.shared;
    var white = this.whiteTexture || (this.whiteTexture = this.makeWhiteTexture());
    this.skyUniforms = {
      uHorizon: { value: new THREE.Color(horizonColor()) }, uZenith: { value: new THREE.Color(horizonColor()) },
      uSky: { value: white }, uPainted: sh.uPainted, uCloudAlpha: { value: low ? 0 : 0.8 },
      uSkyOffset: { value: new THREE.Vector2() }, uAspect: { value: STAGE.width / STAGE.height },
    };
    this.skyDome = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({ uniforms: this.skyUniforms, vertexShader: SKY_VERT, fragmentShader: SKY_FRAG, depthTest: false, depthWrite: false }));
    this.skyDome.frustumCulled = false;
    this.skyDome.renderOrder = -10; // 不透明通道里最先画：整屏铺地平线渐变，地形 / 海面随后盖上来
    this.scene.add(this.skyDome);

    var uniforms = { uTime: sh.uTime, uKz: sh.uKz, uCloudRect: sh.uCloudRect, uCloudOffset: sh.uCloudOffset, uSky: { value: white }, uPainted: sh.uPainted, uAlpha: { value: 0.42 }, uSun: sh.uSun };
    this.cloudAlpha = uniforms.uAlpha; // 细节视图里世界尺寸的云团会盖住地形：随缩放淡出（syncView 每帧写）
    this.cloudMaterial = new THREE.ShaderMaterial({ uniforms: uniforms, vertexShader: CLOUD_VERT, fragmentShader: CLOUD_FRAG, transparent: true, depthWrite: false });
    this.cloudMesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.cloudMaterial);
    this.cloudMesh.frustumCulled = false;
    this.cloudMesh.renderOrder = 13;
    this.scene.add(this.cloudMesh);
    this.skyUsers = [uniforms, this.skyUniforms]; // 手绘云图到位后逐个换上
  };

  /* ---------- 萤火（点精灵）/ 炊烟（软点精灵） ---------- */

  Scene.prototype.softTexture = function (draw, size) {
    var THREE = this.THREE, canvas = document.createElement("canvas");
    canvas.width = canvas.height = size;
    draw(canvas.getContext("2d"), size);
    var texture = new THREE.CanvasTexture(canvas);
    texture.minFilter = THREE.LinearFilter;
    texture.generateMipmaps = false;
    this.textures.push(texture);
    return texture;
  };

  function drawDot(ctx, size) {
    var g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    g.addColorStop(0, "rgba(255,255,255,1)"); g.addColorStop(0.35, "rgba(255,255,255,0.85)"); g.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = g; ctx.fillRect(0, 0, size, size);
  }

  Scene.prototype.buildParticles = function (low) {
    var THREE = this.THREE, rnd = mulberry32(7), i, x, y;
    var count = low ? 36 : 70;
    var positions = new Float32Array(count * 3), colors = new Float32Array(count * 3);
    this.fireflies = [];
    for (i = 0; i < count; i++) {
      do { x = 200 + rnd() * 2160; y = 300 + rnd() * 3800; } while (heightAt(x, y) < 6);
      this.fireflies.push({ x: x, y: y, h: heightAt(x, y) + 28, phase: rnd() * Math.PI * 2, speed: 0.8 + rnd() * 1.2 });
    }
    var geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
    this.dotTexture = this.softTexture(drawDot, 64);
    this.fireflyMaterial = new THREE.PointsMaterial({ map: this.dotTexture, size: 16, sizeAttenuation: false, transparent: true, depthWrite: false, depthTest: true, vertexColors: true, blending: THREE.AdditiveBlending });
    this.firefliesMesh = new THREE.Points(geometry, this.fireflyMaterial);
    this.firefliesMesh.frustumCulled = false;
    this.firefliesMesh.renderOrder = 12;
    this.particleGroup = new THREE.Group();
    this.particleGroup.add(this.firefliesMesh);
    this.scene.add(this.particleGroup);
    this.buildSmoke();
  };

  // 炊烟：全部烟团合成一个四边形批次，位置 / 大小 / 透明度都在顶点着色器里按 uTime 算（#65 的逐帧 Sprite 更新 → 1 个 draw call）
  var SMOKE_VERT = [
    "attribute vec3 aCenter; attribute vec2 aParam; attribute float aSize;",
    "uniform float uTime; uniform float uKz;",
    "varying vec2 vUv; varying float vAlpha;",
    "void main() {",
    "  float p = fract(uTime * 0.22 + aParam.x);",
    "  vec3 c = vec3(aCenter.x + p * 26.0, aCenter.y + p * aParam.y, aCenter.z * uKz);",
    "  float s = aSize * (1.0 + p * 2.2);",
    "  vUv = uv; vAlpha = p < 0.1 ? p * 5.0 * 0.62 : (1.0 - p) / 0.9 * 0.62;",
    "  gl_Position = projectionMatrix * viewMatrix * vec4(c + vec3(position.x * s, position.y * s, 0.0), 1.0);",
    "}",
  ].join("\n");
  var SMOKE_FRAG = [
    "uniform sampler2D uMap; uniform vec3 uTint; varying vec2 vUv; varying float vAlpha;",
    // 炊烟跟着地区光色走（#68）：龙巢的黄昏里烟是暖红的，魔导塔下带一点冷青
    "void main() { gl_FragColor = vec4(mix(vec3(0.96, 0.95, 0.92), uTint * 0.98, 0.5), texture2D(uMap, vUv).a * vAlpha); }",
  ].join("\n");

  // 缺省烟源 = 三个地标烟囱口（营地篝火 / 工匠镇铁匠铺 / 工匠镇民居）：地标表里按局部偏移登记，
  // 这里换算成大陆坐标 [wx, 地面 map y, 烟囱口高度, 上升高度, 基础尺寸]
  function defaultSmoke() {
    return LANDMARKS.filter(function (l) { return l.smoke; }).map(function (l) {
      var s = l.smoke, k = l.scale || 1.3, rot = l.rot || 0, cos = Math.cos(rot), sin = Math.sin(rot), a = displayAnchor(l.x, l.y);
      return [l.x + s[0] * k * cos + s[2] * k * sin, a.mapY - s[0] * k * sin + s[2] * k * cos, a.h + s[1] * k, s[3], s[4]];
    });
  }

  Scene.prototype.buildSmoke = function () {
    var THREE = this.THREE, self = this;
    var points = customSmoke ? customSmoke.map(function (p) { var a = displayAnchor(p[0], p[1]); return [p[0], a.mapY, a.h + 50, 110, 26, 0]; }) : defaultSmoke();
    if (this.smokeMesh) { this.scene.remove(this.smokeMesh); disposeTree(this.smokeMesh); this.smokeMesh = null; }
    var pos = [], uv = [], center = [], param = [], size = [], idx = [], n = 0;
    points.forEach(function (p) {
      // p = [wx, wy, 烟囱口高度, 上升高度, 基础尺寸, 相位偏移]（显式烟源只有前两项，其余缺省）
      for (var k = 0; k < 3; k++) {
        [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(function (c) {
          pos.push(c[0], c[1], 0); uv.push((c[0] + 1) / 2, (c[1] + 1) / 2);
          center.push(p[0], p[2], p[1]); param.push(k / 3 + (p[5] || 0), p[3]); size.push(p[4]);
        });
        idx.push(n, n + 1, n + 2, n + 2, n + 1, n + 3); n += 4;
      }
    });
    if (!n) return;
    var geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
    geometry.setAttribute("aCenter", new THREE.Float32BufferAttribute(center, 3));
    geometry.setAttribute("aParam", new THREE.Float32BufferAttribute(param, 2));
    geometry.setAttribute("aSize", new THREE.Float32BufferAttribute(size, 1));
    geometry.setIndex(idx);
    var uniforms = { uTime: this.shared.uTime, uKz: this.shared.uKz, uMap: { value: this.dotTexture }, uTint: this.shared.uSun };
    this.smokeMesh = new THREE.Mesh(geometry, new THREE.ShaderMaterial({ uniforms: uniforms, vertexShader: SMOKE_VERT, fragmentShader: SMOKE_FRAG, transparent: true, depthWrite: false }));
    this.smokeMesh.frustumCulled = false;
    this.smokeMesh.renderOrder = 12;
    this.scene.add(this.smokeMesh);
    this.smokeCount = points.length;
  };

  /* ---------- 鸟群（#68）：高配档 5 群 3–7 只，沿 seeded 直线路径飞过大陆；全部在顶点着色器里按 uTime 算 ---------- */

  var BIRD_VERT = [
    "attribute vec4 aFlock; attribute vec4 aParam; attribute vec4 aBird; attribute vec4 aLocal;",
    "uniform float uTime; uniform float uKz;",
    "void main() {",
    "  float s = mod(aParam.z + uTime * aParam.x, aParam.y) - aParam.y * 0.5;", // 沿路径的位置：周期回绕
    "  vec2 dir = aFlock.zw, right = vec2(-dir.y, dir.x);",
    "  vec2 pq = aFlock.xy + dir * (s + aBird.x + aLocal.x * aParam.w) + right * (aBird.y + aLocal.y * aParam.w);",
    "  float lift = aLocal.z * sin(uTime * aBird.w + aBird.z) * aParam.w * 0.45;", // 翼尖扇动
    "  gl_Position = projectionMatrix * viewMatrix * vec4(pq.x, " + BIRD_HEIGHT.toFixed(1) + " + lift, pq.y * uKz, 1.0);",
    "}",
  ].join("\n");
  var BIRD_FRAG = "void main() { gl_FragColor = vec4(0.12, 0.10, 0.09, 0.82); }"; // 墨色剪影

  Scene.prototype.buildBirds = function (low) {
    this.birdFlocks = [];
    if (low) return; // 低配档没有鸟
    var THREE = this.THREE, rnd = mulberry32(20261203), flocks = this.birdFlocks;
    var flock = [], param = [], bird = [], local = [], idx = [], n = 0;
    for (var f = 0; f < 5; f++) {
      var ang = (rnd() - 0.5) * 0.9, dir = rnd() < 0.5 ? -1 : 1;
      var spec = { ox: 200 + rnd() * 2160, oy: 400 + rnd() * 3500, dx: dir * Math.cos(ang), dy: Math.sin(ang), speed: 110 + rnd() * 60, span: 4800, phase: rnd() * 4800, size: 15 + rnd() * 9, count: 3 + Math.floor(rnd() * 5), birds: [] };
      for (var b = 0; b < spec.count; b++) {
        var one = { along: -b * 14, perp: (b % 2 ? -1 : 1) * Math.ceil(b / 2) * 11, phase: rnd() * 6.28, flap: 7 + rnd() * 3 }; // 人字形：领飞在前，其余左右错开
        spec.birds.push(one);
        // 每只鸟 = 两片三角翼（身体 → 翼尖 → 翼后缘），局部坐标以翼展为单位：(前向, 右向, 是否翼尖)
        [[-1], [1]].forEach(function (wing) {
          [[0, 0, 0], [-0.22, wing[0], 1], [-0.5, wing[0] * 0.32, 0]].forEach(function (v) {
            flock.push(spec.ox, spec.oy, spec.dx, spec.dy); param.push(spec.speed, spec.span, spec.phase, spec.size);
            bird.push(one.along, one.perp, one.phase, one.flap); local.push(v[0], v[1], v[2], wing[0]);
          });
          idx.push(n, n + 1, n + 2); n += 3;
        });
      }
      flocks.push(spec);
    }
    var geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(new Float32Array(n * 3), 3));
    geometry.setAttribute("aFlock", new THREE.Float32BufferAttribute(flock, 4));
    geometry.setAttribute("aParam", new THREE.Float32BufferAttribute(param, 4));
    geometry.setAttribute("aBird", new THREE.Float32BufferAttribute(bird, 4));
    geometry.setAttribute("aLocal", new THREE.Float32BufferAttribute(local, 4));
    geometry.setIndex(idx);
    this.birdMesh = new THREE.Mesh(geometry, new THREE.ShaderMaterial({ uniforms: { uTime: this.shared.uTime, uKz: this.shared.uKz }, vertexShader: BIRD_VERT, fragmentShader: BIRD_FRAG, transparent: true, depthWrite: false, side: THREE.DoubleSide }));
    this.birdMesh.frustumCulled = false;
    this.birdMesh.renderOrder = 14;
    this.scene.add(this.birdMesh);
  };
  // 诊断：各鸟群此刻的中心（与顶点着色器同一公式），state().life.birds.centers
  Scene.prototype.birdCenters = function () {
    var t = this.time;
    return this.birdFlocks.map(function (f) { var s = ((f.phase + t * f.speed) % f.span) - f.span / 2; return [Math.round((f.ox + f.dx * s) * 10) / 10, Math.round((f.oy + f.dy * s) * 10) / 10]; });
  };

  /* ============================================================
   * 道具（#66）：程序化低多边形 + 顶点色，按材质分桶合并 + 节点底垫实例化
   * ============================================================
   * 原型（局部坐标、底面 y=0、单位 = 大陆单位）按 (旋转 / 缩放 / 色调) 展开进三个合并桶 solid / stone / wood
   * （stone / wood 桶贴石 / 木手绘材质；材质未到位时是 1×1 白贴图 = 纯顶点色）。每个顶点带：
   *   aAnchor = (wx, 地面高度, wy)        大陆坐标锚点；顶点着色器只拉伸锚点的 z（1/sinθ），局部偏移不拉伸——
   *                                       与 #65 实例化道具的落点语义一致，但整片大陆的树石只要 3 个 draw call
   *   aAnim   = (类型, 相位, 振幅, 参数)   0 静止 / 1 旗面波动 / 2 浮沉 / 3 火苗 / 4 发光脉冲 / 5 浮沉 + 发光
   * 放置规则：散布的树石按地面坐标站（heightAt）；authoring 的地标 / 小道具按「显示位置」锚定
   * （anchorHeightAt，细节俯角）——与节点台地 / 山脊同一套写法，凯旋门才会立在崖顶台地而不是海里。
   * 接触阴影 / 地面光池：软四边形批次（描边 pass 隐藏），与节点脚下的接触阴影同一套观感。
   * 节点底垫：16 个被 pin() 钉住的锚对象，每帧把锚点写进两个 InstancedMesh（石座 + 地区色三角旗）。
   */

  var PROP_BUCKETS = ["solid", "stone", "wood"];
  var ANIM_WAVE = 1, ANIM_BOB = 2, ANIM_FLAME = 3, ANIM_GLOW = 4, ANIM_BOB_GLOW = 5;
  var ANIM_NAMES = ["static", "wave", "bob", "flame", "glow", "bobGlow"];
  // 调色（refs/README §3 从参考图取样的调色板）
  var C = {
    greenLit: 0x9ed65a, green: 0x5fa338, greenDark: 0x3f7d26, forest: 0x2c5a1b,
    sand: 0xd9b26a, cliff: 0xb4834a, rockLit: 0x9aa0a8, rock: 0x6b6f78, rockDark: 0x464a52,
    snow: 0xf4f7fb, snowShade: 0xc9d6e6, foam: 0xeaf7fb,
    wastes: 0x5c4f63, wastesDark: 0x3a3142, lava: 0xff6a1a, lavaLit: 0xffb14a,
    gold: 0xf2c33d, brass: 0xb8831f, wood: 0xc98a3a, woodDark: 0x3a2a1c, trunk: 0x6b4a2c,
    steel: 0x8a9099, iron: 0x3b4048, ink: 0x1f1a17, plaster: 0xe8dcc0, ivory: 0xf3e7c9,
    roofCamp: 0xc25a2c, roofCrown: 0x6b3fa0, roofCrownLit: 0x8a5cc4, roofHarbor: 0x2b7bbf, roofFort: 0x5a6b7a, roofSpire: 0x19b3b3, red: 0xb23a3a,
    wallLight: 0xd8d0c4, wall: 0xcfc6b8, wallDark: 0xbfb5a6, window: 0xffe08a,
  };
  var ROOF_BY_REGION = { camp: C.roofCamp, forge: C.roofCamp, crown: C.roofCrown, harbor: C.roofHarbor, fort: C.roofFort, spire: C.roofSpire, lair: C.wastesDark, triumph: C.gold };
  function accentColor(THREE, region) { return new THREE.Color(Campaign.REGIONS[region].accent); }
  // 旗 / 接触阴影 / 地面光池是自写着色器：直接输出顶点色，不经 r185 的 sRGB 输出编码。THREE.Color 从色值构造时已由
  // ColorManagement 转到线性工作色彩空间，这里取回 sRGB 数值（= r149 时的原值），这些自绘元素才与迁移前同色
  // （线性值直接输出会把接触阴影压成近黑、旗色变暗发闷）。道具顶点色走 MeshToonMaterial，不在此列
  function srgbColor(THREE, value) { return new THREE.Color(value).getRGB({ r: 0, g: 0, b: 0 }, THREE.SRGBColorSpace); }

  // ---------- 几何工具 ----------
  function mat(THREE, x, y, z, rx, ry, rz, sx, sy, sz) {
    var m = new THREE.Matrix4();
    m.compose(new THREE.Vector3(x || 0, y || 0, z || 0), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx || 0, ry || 0, rz || 0)), new THREE.Vector3(sx || 1, sy || 1, sz || 1));
    return m;
  }
  function gBox(THREE, w, h, d) { var g = new THREE.BoxGeometry(w, h, d); g.translate(0, h / 2, 0); return g; }
  function gCyl(THREE, rt, rb, h, seg) { var g = new THREE.CylinderGeometry(rt, rb, h, seg || 6); g.translate(0, h / 2, 0); return g; }
  function gCone(THREE, r, h, seg) { var g = new THREE.ConeGeometry(r, h, seg || 6); g.translate(0, h / 2, 0); return g; }
  function gIco(THREE, r, det) { return new THREE.IcosahedronGeometry(r, det || 0); }
  function gOcta(THREE, r) { return new THREE.OctahedronGeometry(r, 0); }
  function gDisc(THREE, r, seg) { var g = new THREE.CircleGeometry(r, seg || 8); g.rotateX(-Math.PI / 2); return g; }
  function gTorus(THREE, R, r, arc, seg) { return new THREE.TorusGeometry(R, r, 5, seg || 10, arc); }
  function gSphere(THREE, r, ws, hs) { return new THREE.SphereGeometry(r, ws || 8, hs || 6); }
  // 岩石：顶点按固定种子抖动的二十面体（先抖再拆面，面才共顶点）
  function gRock(THREE, r, seed) {
    var g = new THREE.IcosahedronGeometry(r, 0), p = g.attributes.position, v = new THREE.Vector3();
    for (var i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i); var k = 0.78 + hash2(i * 13 + seed, seed * 7 + 3) * 0.5;
      p.setXYZ(i, v.x * k, v.y * k * 0.72, v.z * k);
    }
    return g;
  }
  // 人字屋顶：屋脊沿 x，底面 y=0，占地 w(x)×d(z)，脊高 h
  function gWedge(THREE, w, d, h) {
    var hw = w / 2, hd = d / 2, pos = [
      -hw, 0, hd, hw, 0, hd, hw, h, 0, -hw, 0, hd, hw, h, 0, -hw, h, 0,
      hw, 0, -hd, -hw, 0, -hd, -hw, h, 0, hw, 0, -hd, -hw, h, 0, hw, h, 0,
      hw, 0, hd, hw, 0, -hd, hw, h, 0, -hw, 0, -hd, -hw, 0, hd, -hw, h, 0,
      -hw, 0, -hd, hw, 0, -hd, hw, 0, hd, -hw, 0, -hd, hw, 0, hd, -hw, 0, hd,
    ];
    var g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); return g;
  }
  // 旗面：局部 XY 平面网格（x 0..w、y 0..h，法线朝 +z 即朝南对镜头），uv.x = 离旗杆的距离（波动用），尖端收窄
  function gBanner(THREE, w, h, nx, ny) {
    nx = nx || 10; ny = ny || 3;
    var pos = [], uv = [], idx = [], i, j, u;
    for (j = 0; j <= ny; j++) for (i = 0; i <= nx; i++) { u = i / nx; pos.push(u * w, j / ny * h * (1 - u * 0.45), 0); uv.push(u, j / ny); }
    for (j = 0; j < ny; j++) for (i = 0; i < nx; i++) { var a = j * (nx + 1) + i, b = a + 1, c = a + nx + 1, d = c + 1; idx.push(a, b, c, b, d, c); }
    var g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx);
    return g;
  }

  // 原型：局部坐标的顶点片段列表；place() 再展开进场景桶
  function Proto() { this.parts = []; this.animated = false; }
  var ZERO4 = [0, 0, 0, 0];
  // opts: { anim:[类型,相位,振幅,参数], under: 朝下面覆盖色, jitter: 每面色调抖动, relief: 法线明暗幅度, uvTile: 三平面贴图尺度,
  //         face: (局部法线) → 该面覆盖色 | null, gradient: (局部 y) → 色调倍率, brightness }
  Proto.prototype.add = function (THREE, bucket, geometry, matrix, color, opts) {
    opts = opts || {};
    var g = geometry.index ? geometry.toNonIndexed() : geometry;
    g.computeVertexNormals(); // 非索引几何：每面一个法线 → 低多边形的面
    var p = g.attributes.position, n = g.attributes.normal, nm = new THREE.Matrix3().getNormalMatrix(matrix);
    var flip = matrix.determinant() < 0; // 镜像矩阵会反转绕序：交换后两个顶点并翻转法线，内表面才朝向镜头（岩洞壳）
    var v = new THREE.Vector3(), lv = new THREE.Vector3(), w = new THREE.Vector3(), c = new THREE.Color(color), base = new THREE.Color(), face = new THREE.Vector3();
    var pos = [], nrm = [], col = [], uv = [], anim = [], tris = p.count / 3, f, k, i, tone, faceColor;
    var seed = opts.seed || 0, jitter = opts.jitter === undefined ? 0.07 : opts.jitter, relief = opts.relief === undefined ? 0.2 : opts.relief;
    var order = flip ? [0, 2, 1] : [0, 1, 2];
    for (f = 0; f < tris; f++) {
      var jitterTone = 1 + (hash2(f * 7 + 13, seed * 31 + 1) - 0.5) * jitter;
      faceColor = null;
      if (opts.face) { face.set(0, 0, 0); for (k = 0; k < 3; k++) { w.fromBufferAttribute(n, f * 3 + k); face.add(w); } face.normalize(); faceColor = opts.face(face); }
      for (var o = 0; o < 3; o++) {
        k = order[o]; i = f * 3 + k;
        lv.fromBufferAttribute(p, i); v.copy(lv).applyMatrix4(matrix); w.fromBufferAttribute(n, i).applyMatrix3(nm).normalize(); if (flip) w.negate();
        tone = jitterTone * (1 + relief * clamp(w.y, -1, 1));
        if (opts.gradient) tone *= opts.gradient(v.y);
        base.copy(c); if (faceColor !== null) base.set(faceColor); else if (opts.under && w.y < -0.35) base.set(opts.under);
        base.multiplyScalar(tone * (opts.brightness || 1));
        pos.push(v.x, v.y, v.z); nrm.push(w.x, w.y, w.z); col.push(base.r, base.g, base.b);
        if (opts.uvTile) { // 三平面：按局部法线选投影面，尺度 = 1 贴图 / uvTile 单位
          var an = [Math.abs(w.x), Math.abs(w.y), Math.abs(w.z)], t = opts.uvTile;
          if (an[1] >= an[0] && an[1] >= an[2]) uv.push(lv.x / t, lv.z / t); else if (an[0] >= an[2]) uv.push(lv.z / t, lv.y / t); else uv.push(lv.x / t, lv.y / t);
        } else uv.push(0, 0);
        var a = opts.anim || ZERO4; anim.push(a[0], a[1], a[2], a[3]);
      }
    }
    if (opts.anim) this.animated = true;
    this.parts.push({ bucket: bucket, pos: pos, nrm: nrm, col: col, uv: uv, anim: anim, count: pos.length / 3 });
    return this;
  };
  // 把原型展开进场景桶：rot 绕 y、scale、tint（乘色）、phase（动画相位偏移）、anchor（大陆坐标 + 地面高度）
  function place(buckets, proto, anchor, opts) {
    opts = opts || {};
    var rot = opts.rot || 0, s = opts.scale === undefined ? 1 : opts.scale, cos = Math.cos(rot), sin = Math.sin(rot);
    var tr = 1, tg = 1, tb = 1, phase = opts.phase || 0;
    if (opts.tint) { tr = opts.tint[0]; tg = opts.tint[1]; tb = opts.tint[2]; }
    proto.parts.forEach(function (part) {
      var b = buckets[part.bucket], i;
      for (i = 0; i < part.count; i++) {
        var x = part.pos[i * 3], y = part.pos[i * 3 + 1], z = part.pos[i * 3 + 2], nx = part.nrm[i * 3], ny = part.nrm[i * 3 + 1], nz = part.nrm[i * 3 + 2];
        b.pos.push((x * cos + z * sin) * s, y * s, (-x * sin + z * cos) * s);
        b.nrm.push(nx * cos + nz * sin, ny, -nx * sin + nz * cos);
        b.col.push(part.col[i * 3] * tr, part.col[i * 3 + 1] * tg, part.col[i * 3 + 2] * tb);
        b.uv.push(part.uv[i * 2], part.uv[i * 2 + 1]);
        b.anchor.push(anchor[0], anchor[1], anchor[2]);
        b.anim.push(part.anim[i * 4], part.anim[i * 4 + 1] + phase, part.anim[i * 4 + 2], part.anim[i * 4 + 3]);
        b.count++;
      }
    });
  }
  function protoToGeometry(THREE, proto) { // 实例化用：单个原型 → BufferGeometry（无锚点）
    var one = { pos: [], nrm: [], col: [], uv: [], anchor: [], anim: [], count: 0 }, buckets = {};
    proto.parts.forEach(function (part) { buckets[part.bucket] = one; });
    place(buckets, proto, [0, 0, 0], {});
    var b = one, g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(b.pos, 3));
    g.setAttribute("normal", new THREE.Float32BufferAttribute(b.nrm, 3));
    g.setAttribute("color", new THREE.Float32BufferAttribute(b.col, 3));
    g.setAttribute("uv", new THREE.Float32BufferAttribute(b.uv, 2));
    g.setAttribute("aAnim", new THREE.Float32BufferAttribute(b.anim, 4));
    return g;
  }

  /* ---------- 原型库：共享树石 ---------- */

  var PROTOS = {
    roundTree: function (P) { // 圆冠树：主干 + 五团圆冠（大团 80 面、小团 20 面），底面压暗成「暗部」
      var T = P.T;
      P.add("solid", gCyl(T, 3.5, 5, 20, 5), mat(T), C.trunk);
      P.add("solid", gIco(T, 17, 1), mat(T, 0, 36, 0), C.green, { under: C.forest, jitter: 0.1, relief: 0.3 });
      [[12, 31, 4, 12], [-11, 32, -3, 12], [1, 30, -12, 11], [-2, 32, 11, 11]].forEach(function (l, i) {
        P.add("solid", gIco(T, l[3], 0), mat(T, l[0], l[1], l[2], 0, i * 1.3, 0), C.green, { under: C.forest, jitter: 0.12, relief: 0.3 });
      });
    },
    pine: function (P) { // 三层松：下两层中绿、顶层亮绿
      var T = P.T;
      P.add("solid", gCyl(T, 3, 4.5, 14, 5), mat(T), C.trunk);
      P.add("solid", gCone(T, 20, 26, 7), mat(T, 0, 6, 0), C.green, { jitter: 0.08 });
      P.add("solid", gCone(T, 16, 24, 7), mat(T, 0, 22, 0), C.green, { jitter: 0.08 });
      P.add("solid", gCone(T, 11, 22, 7), mat(T, 0, 38, 0), C.greenLit, { jitter: 0.08 });
    },
    snowyPine: function (P) { // 雪松：每层顶上压一顶白帽
      var T = P.T;
      PROTOS.pine(P);
      [[15, 12, 20], [12, 12, 36], [8, 13, 50]].forEach(function (s) { P.add("solid", gCone(T, s[0], s[1], 7), mat(T, 0, s[2], 0), C.snow, { under: C.snowShade, jitter: 0.05, relief: 0.12 }); });
    },
    deadTree: function (P) { // 枯树：黑荒原的扭曲枝干
      var T = P.T;
      P.add("solid", gCyl(T, 2.5, 5, 34, 5), mat(T, 0, 0, 0, 0, 0, 0.12), C.wastes);
      P.add("solid", gCyl(T, 1, 2.2, 20, 4), mat(T, 3, 18, 0, 0, 0, -0.9), C.wastesDark);
      P.add("solid", gCyl(T, 0.8, 1.8, 16, 4), mat(T, -2, 24, 2, 0.5, 0, 0.8), C.wastesDark);
      P.add("solid", gCyl(T, 0.6, 1.4, 12, 4), mat(T, 0, 30, -2, -0.6, 0, 0.2), C.wastesDark);
    },
    rock: function (P) { var T = P.T; P.add("solid", gRock(T, 14, 3), mat(T, 0, 6, 0), C.rock, { under: C.rockDark, jitter: 0.14, relief: 0.3, seed: 3 }); },
    bush: function (P) { // 灌木：两小团
      var T = P.T;
      P.add("solid", gIco(T, 10, 0), mat(T, 0, 6, 0, 0, 0, 0, 1, 0.75, 1), C.green, { under: C.forest, jitter: 0.14 });
      P.add("solid", gIco(T, 6, 0), mat(T, 7, 5, 3), C.greenLit, { jitter: 0.14 });
    },
    laurelTree: function (P) { // 凯旋门的金叶树
      var T = P.T;
      P.add("solid", gCyl(T, 3, 4, 18, 5), mat(T), C.trunk);
      P.add("solid", gIco(T, 15, 1), mat(T, 0, 32, 0), C.gold, { under: C.brass, jitter: 0.12, relief: 0.3 });
      P.add("solid", gIco(T, 9, 0), mat(T, 10, 27, 5), C.gold, { under: C.brass, jitter: 0.12 });
    },

    /* ---------- 营地 ---------- */

    campfire: function (P) { // 篝火：石圈 + 架柴 + 两层火苗（火苗动画 + 地面光池）
      var T = P.T, i, a;
      for (i = 0; i < 7; i++) { a = i / 7 * Math.PI * 2; P.add("solid", gIco(T, 3.2, 0), mat(T, Math.cos(a) * 11, 1, Math.sin(a) * 11, 0, a, 0), C.rock, { jitter: 0.2, seed: 5 }); }
      for (i = 0; i < 3; i++) P.add("solid", gCyl(T, 2.2, 2.6, 15, 5), mat(T, 0, 3, 0, 0, i * 2.1, Math.PI / 2 - 0.3), C.trunk);
      P.add("solid", gCone(T, 9, 26, 5), mat(T), C.lava, { anim: [ANIM_FLAME, 0, 0.14, 0.8], jitter: 0.15, relief: 0.1 });
      P.add("solid", gCone(T, 5, 17, 5), mat(T), C.lavaLit, { anim: [ANIM_FLAME, 1.3, 0.18, 1.0], jitter: 0.15, relief: 0.1 });
      P.pool = [40, C.lavaLit, 2.2, 0.4];
    },
    tent: function (P) { // 帐篷：六棱锥篷布，朝南（局部 30° 面）是深色门帘，顶上一根撑杆
      var T = P.T;
      P.add("solid", gCone(T, 16, 22, 6), mat(T, 0, 0, 0, 0, -Math.PI / 6, 0), C.plaster, { jitter: 0.06, face: function (n) { return Math.abs(Math.atan2(n.x, n.z) - Math.PI / 6) < 0.3 ? C.woodDark : null; } });
      P.add("solid", gCyl(T, 0.8, 0.8, 27, 4), mat(T), C.woodDark);
    },
    logs: function (P) { var T = P.T; P.add("solid", gCyl(T, 4, 4.5, 22, 6), mat(T, -5, 0, -5, 0, 0, Math.PI / 2), C.trunk); P.add("solid", gCyl(T, 4, 4.5, 22, 6), mat(T, 5, 0, 5, 0, 0, Math.PI / 2), C.trunk); P.add("solid", gCyl(T, 4, 4, 20, 6), mat(T, 0, 7, 0, 0, 0, Math.PI / 2), C.wood); },
    signpost: function (P) { // 启程路牌
      var T = P.T;
      P.add("solid", gCyl(T, 1.5, 2, 32, 4), mat(T), C.trunk);
      P.add("wood", gBox(T, 20, 7, 2), mat(T, 2, 22, 0, 0, 0.35, 0), C.wood, { uvTile: 16 });
      P.add("wood", gBox(T, 18, 6, 2), mat(T, -2, 13, 0, 0, -0.6, 0), C.wood, { uvTile: 16 });
    },
    barrel: function (P) { var T = P.T; P.add("wood", gCyl(T, 6, 6, 12, 8), mat(T), C.trunk, { uvTile: 14 }); P.add("solid", gCyl(T, 6.4, 6.4, 1.2, 8), mat(T, 0, 3, 0), C.iron); P.add("solid", gCyl(T, 6.4, 6.4, 1.2, 8), mat(T, 0, 9, 0), C.iron); },
    cart: function (P) { // 手推车
      var T = P.T;
      P.add("wood", gBox(T, 22, 5, 11), mat(T, 0, 6, 0), C.wood, { uvTile: 16 });
      P.add("solid", gCyl(T, 7, 7, 2, 8), mat(T, 2, 7, 6.5, Math.PI / 2, 0, 0), C.woodDark);
      P.add("solid", gCyl(T, 7, 7, 2, 8), mat(T, 2, 7, -6.5, Math.PI / 2, 0, 0), C.woodDark);
      P.add("wood", gCyl(T, 1, 1, 18, 4), mat(T, -18, 8, 4, 0, 0, Math.PI / 2 + 0.3), C.woodDark);
      P.add("wood", gCyl(T, 1, 1, 18, 4), mat(T, -18, 8, -4, 0, 0, Math.PI / 2 + 0.3), C.woodDark);
    },

    /* ---------- 工匠镇 ---------- */

    smithy: function (P) { // 铁匠铺：石屋 + 烟囱 + 炉口火光 + 招旗
      var T = P.T;
      P.add("stone", gBox(T, 44, 26, 32), mat(T), 0x9a8f80, { uvTile: 28 });
      P.add("wood", gWedge(T, 50, 38, 20), mat(T, 0, 26, 0), C.roofCamp, { uvTile: 24 });
      P.add("stone", gBox(T, 8, 32, 8), mat(T, 12, 18, -8), 0x8a8072, { uvTile: 12 });
      P.add("solid", gBox(T, 14, 12, 2), mat(T, -8, 0, 16.5), C.ink);
      P.add("solid", gBox(T, 10, 7, 1), mat(T, -8, 1, 17.3), C.lava, { anim: [ANIM_GLOW, 0.4, 1.4, 0.9], relief: 0 });
      P.add("wood", gBox(T, 10, 16, 2), mat(T, 10, 0, 16.5), C.woodDark);
      P.add("solid", gCyl(T, 0.8, 0.8, 14, 4), mat(T, 24, 46, 16), C.iron);
      P.add("solid", gBanner(T, 12, 7, 8, 2), mat(T, 24, 52, 16), accentColor(T, "forge"), { anim: [ANIM_WAVE, 0, 2.4, 0] });
    },
    house: function (P, region) { // 民居：石墙 + 地区色人字顶 + 窗灯 + 烟囱
      var T = P.T;
      P.add("stone", gBox(T, 30, 20, 24), mat(T), 0xd8cdb8, { uvTile: 24 });
      P.add("wood", gWedge(T, 36, 30, 16), mat(T, 0, 20, 0), ROOF_BY_REGION[region] || C.roofCamp, { uvTile: 20 });
      P.add("wood", gBox(T, 8, 12, 1.5), mat(T, -7, 0, 12.5), C.woodDark);
      P.add("solid", gBox(T, 7, 7, 1), mat(T, 7, 8, 12.6), C.window, { anim: [ANIM_GLOW, 0, 1.0, 1.1], relief: 0 });
      P.add("stone", gBox(T, 6, 22, 6), mat(T, 9, 12, -6), 0x8a8072, { uvTile: 10 });
    },
    anvil: function (P) { var T = P.T; P.add("wood", gCyl(T, 4, 4.5, 8, 6), mat(T), C.trunk, { uvTile: 10 }); P.add("solid", gBox(T, 12, 6, 5), mat(T, 0, 8, 0), C.iron, { relief: 0.3 }); P.add("solid", gCone(T, 3, 5, 4), mat(T, 8, 10, 0, 0, 0, -Math.PI / 2), C.iron); },
    toolRack: function (P) { // 工具墙
      var T = P.T;
      P.add("wood", gCyl(T, 1, 1.2, 26, 4), mat(T, -10, 0, 0), C.trunk);
      P.add("wood", gCyl(T, 1, 1.2, 26, 4), mat(T, 10, 0, 0), C.trunk);
      P.add("wood", gCyl(T, 1, 1, 24, 4), mat(T, 0, 24, 0, 0, 0, Math.PI / 2), C.trunk);
      [-6, 0, 6].forEach(function (x, i) { P.add("wood", gBox(T, 1.6, 10, 1.6), mat(T, x, 12, 0), C.woodDark); P.add("solid", gBox(T, 5, 3, 1.6), mat(T, x, 10, 0), C.steel, { relief: 0.3 }); });
    },

    /* ---------- 王城 ---------- */

    castle: function (P) { // 三塔城堡：主楼 + 两翼塔 + 后塔（紫顶、旗）、窗灯、两段城墙 + 城门
      var T = P.T, A = accentColor(T, "crown");
      P.add("stone", gCyl(T, 22, 24, 54, 8), mat(T), C.wall, { uvTile: 30 });
      P.add("wood", gCone(T, 26, 24, 8), mat(T, 0, 54, 0), C.roofCrown, { uvTile: 20 });
      [[-32, 0, 30, C.roofCrown], [32, 0, 30, C.roofCrown], [0, -28, 48, C.roofCrownLit]].forEach(function (t, i) {
        P.add("stone", gCyl(T, 9, 11, t[2], 7), mat(T, t[0], 0, t[1]), C.wallLight, { uvTile: 20 });
        P.add("wood", gCone(T, 12, 20, 7), mat(T, t[0], t[2], t[1]), t[3], { uvTile: 16 });
        P.add("solid", gCyl(T, 0.6, 0.6, 14, 4), mat(T, t[0], t[2] + 20, t[1]), C.iron);
        P.add("solid", gBanner(T, 12, 7, 8, 2), mat(T, t[0], t[2] + 27, t[1], 0, 0.6, 0), A, { anim: [ANIM_WAVE, i * 2.1, 2.4, 0] });
      });
      [[0, 30, 24.5], [-14, 38, 18], [14, 38, 18], [0, 46, -25]].forEach(function (w, i) { P.add("solid", gBox(T, 5, 8, 1), mat(T, w[0], w[1], w[2], 0, w[0] < 0 ? 0.5 : w[0] > 0 ? -0.5 : 0, 0), C.window, { anim: [ANIM_GLOW, i * 1.7, 1.0, 0.9], relief: 0 }); });
      [[-46, 10, 0.1], [46, 10, -0.1]].forEach(function (s) {
        P.add("stone", gBox(T, 30, 16, 8), mat(T, s[0], 0, s[1], 0, s[2], 0), C.wallDark, { uvTile: 20 });
        for (var i = 0; i < 4; i++) P.add("stone", gBox(T, 5, 4, 8), mat(T, s[0] - 12 + i * 8, 16, s[1], 0, s[2], 0), C.wallDark, { uvTile: 20 });
      });
      P.add("wood", gBox(T, 12, 18, 3), mat(T, 0, 0, 25), C.woodDark);
    },
    cityWall: function (P) { // 王城外墙段
      var T = P.T;
      P.add("stone", gBox(T, 40, 18, 8), mat(T), C.wallDark, { uvTile: 22 });
      for (var i = 0; i < 5; i++) P.add("stone", gBox(T, 5, 4, 8), mat(T, -16 + i * 8, 18, 0), C.wallDark, { uvTile: 22 });
    },
    lampPost: function (P) { // 广场灯柱
      var T = P.T;
      P.add("solid", gCyl(T, 1, 1.6, 28, 4), mat(T), C.iron);
      P.add("solid", gBox(T, 6, 7, 6), mat(T, 0, 28, 0), C.window, { anim: [ANIM_GLOW, 0, 1.0, 1.3], relief: 0 });
      P.add("solid", gCone(T, 5, 4, 4), mat(T, 0, 35, 0), C.iron);
      P.pool = [26, C.window, 1.3, 0.22];
    },
    plazaStone: function (P) { var T = P.T; P.add("stone", gCyl(T, 13, 14, 2.5, 8), mat(T), 0xb9b2a6, { uvTile: 20, jitter: 0.05 }); },

    /* ---------- 港口 ---------- */

    lighthouse: function (P) { // 灯塔：红白相间 + 灯室（发光脉冲）+ 基座礁石
      var T = P.T;
      P.add("solid", gRock(T, 20, 9), mat(T, 0, 4, 0), C.rockDark, { jitter: 0.15, seed: 9 });
      P.add("stone", gCyl(T, 8, 10, 22, 8), mat(T, 0, 6, 0), C.plaster, { uvTile: 20 });
      P.add("stone", gCyl(T, 7.2, 8, 18, 8), mat(T, 0, 28, 0), C.red, { uvTile: 20 });
      P.add("stone", gCyl(T, 6.5, 7.2, 18, 8), mat(T, 0, 46, 0), C.plaster, { uvTile: 20 });
      P.add("stone", gCyl(T, 9.5, 9.5, 4, 8), mat(T, 0, 64, 0), C.iron, { uvTile: 12 });
      P.add("solid", gCyl(T, 6, 6, 10, 8), mat(T, 0, 68, 0), C.foam, { anim: [ANIM_GLOW, 0, 1.6, 1.0], relief: 0 });
      P.add("wood", gCone(T, 9, 10, 8), mat(T, 0, 78, 0), C.red, { uvTile: 10 });
      // 塔基拍岸浪：两道白色泡沫环交替呼吸
      P.add("solid", gTorus(T, 30, 2.2, Math.PI * 2, 14), mat(T, 0, 1.5, 0, Math.PI / 2, 0, 0), C.foam, { anim: [ANIM_GLOW, 0, 1.4, 0.9], relief: 0 });
      P.add("solid", gTorus(T, 38, 1.8, Math.PI * 2, 14), mat(T, 0, 1.5, 0, Math.PI / 2, 0, 0), C.foam, { anim: [ANIM_GLOW, 2.2, 1.4, 0.8], relief: 0 });
      P.pool = [40, C.foam, 1.0, 0.25];
    },
    dock: function (P) { // 木码头：木板贴着水面 + 桩子打进水里
      var T = P.T, i;
      P.add("wood", gBox(T, 70, 3, 16), mat(T, 0, 7, 0), C.wood, { uvTile: 18 });
      for (i = 0; i < 4; i++) { P.add("wood", gCyl(T, 2, 2.4, 18, 5), mat(T, -30 + i * 20, -9, 6), C.woodDark); P.add("wood", gCyl(T, 2, 2.4, 18, 5), mat(T, -30 + i * 20, -9, -6), C.woodDark); }
      [[-9.5], [9.5]].forEach(function (z) { for (i = 0; i < 4; i++) P.add("wood", gBox(T, 2, 9, 2), mat(T, -30 + i * 20, 10, z[0]), C.woodDark); P.add("wood", gBox(T, 70, 2, 2), mat(T, 0, 18, z[0]), C.wood, { uvTile: 12 }); });
    },
    sailboat: function (P) { // 帆船：船体 + 桅 + 帆（波动），整体浮沉
      var T = P.T, bob = [ANIM_BOB, 0, 1.6, 1.3];
      P.add("wood", gBox(T, 28, 7, 10), mat(T, 0, 0, 0), C.wood, { uvTile: 14, anim: bob });
      P.add("wood", gCone(T, 5, 9, 4), mat(T, 18, 3.5, 0, 0, 0, -Math.PI / 2), C.wood, { uvTile: 10, anim: bob });
      P.add("wood", gCyl(T, 0.9, 1.1, 30, 4), mat(T, 0, 7, 0), C.woodDark, { anim: bob });
      P.add("solid", gBanner(T, 16, 18, 8, 3), mat(T, 1, 16, 0), C.plaster, { anim: [ANIM_WAVE, 0, 1.8, 0] });
      P.add("solid", gCyl(T, 0.6, 0.6, 16, 4), mat(T, 14, 7, 0, 0, 0, Math.PI / 2), C.woodDark, { anim: bob });
    },
    crate: function (P) { var T = P.T; P.add("wood", gBox(T, 10, 10, 10), mat(T), 0xe0b070, { uvTile: 10, jitter: 0.04 }); },
    net: function (P) { // 晾渔网
      var T = P.T;
      P.add("wood", gCyl(T, 1, 1.3, 24, 4), mat(T, -12, 0, 0), C.trunk);
      P.add("wood", gCyl(T, 1, 1.3, 24, 4), mat(T, 12, 0, 0), C.trunk);
      P.add("wood", gCyl(T, 0.8, 0.8, 24, 4), mat(T, 0, 23, 0, 0, 0, Math.PI / 2), C.trunk);
      P.add("solid", gBanner(T, 22, 16, 10, 4), mat(T, -11, 6, 0), 0x4a5a66, { anim: [ANIM_WAVE, 1.0, 1.2, 0] });
    },
    buoy: function (P) { var T = P.T; P.add("solid", gIco(T, 3.5, 1), mat(T, 0, 2, 0), C.red, { anim: [ANIM_BOB, 0.5, 1.2, 1.6] }); },

    /* ---------- 要塞 ---------- */

    wall: function (P) { // 要塞城墙：铁灰石墙 + 垛口
      var T = P.T;
      P.add("stone", gBox(T, 44, 22, 10), mat(T), 0x8e969e, { uvTile: 24 });
      for (var i = 0; i < 5; i++) P.add("stone", gBox(T, 5, 5, 10), mat(T, -18 + i * 9, 22, 0), 0x8e969e, { uvTile: 24 });
    },
    gate: function (P) { // 闸门：门楼 + 拱形门洞 + 铁闸 + 两支火把
      var T = P.T, A = accentColor(T, "fort");
      P.add("stone", gBox(T, 34, 36, 14), mat(T), 0x9aa2aa, { uvTile: 24 });
      P.add("solid", gBox(T, 14, 22, 15), mat(T, 0, 0, 0), C.ink);
      for (var i = 0; i < 4; i++) P.add("solid", gCyl(T, 0.5, 0.5, 22, 3), mat(T, -5 + i * 3.3, 0, 7.6), C.iron);
      for (i = 0; i < 5; i++) P.add("stone", gBox(T, 4, 4, 14), mat(T, -14 + i * 7, 36, 0), 0x9aa2aa, { uvTile: 24 });
      [[-16, 0.9], [16, -0.9]].forEach(function (s, i) {
        P.add("solid", gCyl(T, 0.8, 1, 30, 4), mat(T, s[0], 14, 8), C.iron);
        P.add("solid", gCone(T, 5, 13, 5), mat(T, s[0], 44, 8), C.lava, { anim: [ANIM_FLAME, i * 1.7, 0.2, 0.9], relief: 0.1 });
        P.add("solid", gBanner(T, 12, 7, 8, 2), mat(T, s[0], 36, 8, 0, s[1], 0), A, { anim: [ANIM_WAVE, i * 2.0, 2.2, 0] });
      });
      P.pool = [30, C.lavaLit, 2.0, 0.2];
    },
    watchtower: function (P) { // 哨塔
      var T = P.T;
      P.add("stone", gCyl(T, 9, 12, 46, 6), mat(T), 0x9aa2aa, { uvTile: 22 });
      P.add("stone", gCyl(T, 14, 14, 4, 6), mat(T, 0, 46, 0), 0x7e868e, { uvTile: 16 });
      for (var i = 0; i < 6; i++) { var a = i / 6 * Math.PI * 2 + Math.PI / 6; P.add("stone", gBox(T, 4, 5, 3), mat(T, Math.cos(a) * 13, 50, Math.sin(a) * 13, 0, -a, 0), 0x7e868e, { uvTile: 12 }); }
      P.add("wood", gCone(T, 13, 14, 6), mat(T, 0, 50, 0), C.roofFort, { uvTile: 14 });
      P.add("solid", gBox(T, 4, 6, 1), mat(T, 0, 30, 10.5), C.window, { anim: [ANIM_GLOW, 0.6, 1.0, 1.2], relief: 0 });
    },
    torchPost: function (P) { var T = P.T; P.add("wood", gCyl(T, 1, 1.6, 24, 4), mat(T), C.woodDark); P.add("solid", gCyl(T, 2.5, 2, 3, 6), mat(T, 0, 24, 0), C.iron); P.add("solid", gCone(T, 5, 14, 5), mat(T, 0, 27, 0), C.lava, { anim: [ANIM_FLAME, 0.3, 0.2, 0.9], relief: 0.1 }); P.pool = [28, C.lavaLit, 2.4, 0.3]; },

    /* ---------- 魔导塔 ---------- */

    runeTower: function (P) { // 符文高塔：石塔身 + 三道符文环（发光）+ 灯室（窗灯）+ 顶部浮空水晶
      var T = P.T, A = accentColor(T, "spire");
      P.add("stone", gCyl(T, 18, 22, 14, 8), mat(T), 0x8f9fb0, { uvTile: 24 });
      P.add("stone", gCyl(T, 11, 16, 96, 8), mat(T, 0, 14, 0), 0x9fadc0, { uvTile: 28 });
      [34, 62, 84].forEach(function (y, i) { P.add("solid", gCyl(T, 13.5 - y * 0.045, 13.5 - y * 0.045, 3, 8), mat(T, 0, y, 0), A, { anim: [ANIM_GLOW, i * 2.1, 1.0, 0.9], relief: 0 }); });
      P.add("stone", gCyl(T, 14, 12, 4, 8), mat(T, 0, 110, 0), 0x7e8ea0, { uvTile: 16 });
      P.add("stone", gCyl(T, 11, 11, 18, 8), mat(T, 0, 114, 0), C.plaster, { uvTile: 20 });
      [[0, 14], [10, 14], [-10, 14], [7, -7], [-7, -7]].forEach(function (w, i) { var a = Math.atan2(w[1], w[0]); P.add("solid", gBox(T, 5, 9, 1), mat(T, Math.cos(a) * 11, 119, Math.sin(a) * 11, 0, -a + Math.PI / 2, 0), A, { anim: [ANIM_GLOW, i * 1.3, 1.1, 1.1], relief: 0 }); });
      P.add("wood", gCone(T, 14, 18, 8), mat(T, 0, 132, 0), C.roofSpire, { uvTile: 14 });
      P.add("solid", gOcta(T, 7), mat(T, 0, 158, 0), 0x9ff2f2, { anim: [ANIM_BOB_GLOW, 0, 4, 1.0], relief: 0.3 });
      P.add("solid", gCyl(T, 0.5, 0.5, 10, 4), mat(T, 0, 150, 0), C.iron);
      P.pool = [44, 0x19b3b3, 1.1, 0.25];
    },
    smallTower: function (P) { var T = P.T; P.add("stone", gCyl(T, 6, 8, 36, 6), mat(T), 0x9fadc0, { uvTile: 18 }); P.add("wood", gCone(T, 9, 14, 6), mat(T, 0, 36, 0), C.roofSpire, { uvTile: 12 }); P.add("solid", gBox(T, 4, 6, 1), mat(T, 0, 18, 7.6), 0x9ff2f2, { anim: [ANIM_GLOW, 0.8, 1.0, 1.0], relief: 0 }); },
    astrolabe: function (P) { // 星象仪：三脚架 + 两环 + 中央发光球
      var T = P.T;
      for (var i = 0; i < 3; i++) { var a = i / 3 * Math.PI * 2; P.add("wood", gCyl(T, 0.9, 1.2, 22, 4), mat(T, Math.cos(a) * 6, 0, Math.sin(a) * 6, 0.3 * Math.sin(a), 0, -0.3 * Math.cos(a)), C.woodDark); }
      P.add("solid", gTorus(T, 12, 1.1, Math.PI * 2, 14), mat(T, 0, 30, 0, 0, 0.4, 0), C.brass, { relief: 0.3 });
      P.add("solid", gTorus(T, 9, 0.9, Math.PI * 2, 12), mat(T, 0, 30, 0, Math.PI / 2, 0.4, 0), C.gold, { relief: 0.3 });
      P.add("solid", gIco(T, 4, 1), mat(T, 0, 30, 0), 0x9ff2f2, { anim: [ANIM_GLOW, 0, 1.0, 0.8], relief: 0 });
    },
    runeStone: function (P) { // 符文石：立石 + 刻痕发光
      var T = P.T;
      P.add("stone", gBox(T, 10, 22, 6), mat(T, 0, 0, 0, 0, 0, 0.12), 0x8f9fb0, { uvTile: 14 });
      [[0, 6], [-2, 12], [2, 16]].forEach(function (r, i) { P.add("solid", gBox(T, 2, 3, 1), mat(T, r[0], r[1], 3.2, 0, 0, 0.12), 0x9ff2f2, { anim: [ANIM_GLOW, i * 1.5, 1.0, 0.7], relief: 0 }); });
    },
    crystalShard: function (P) { var T = P.T; P.add("solid", gOcta(T, 6), mat(T, 0, 10, 0, 0.2, 0, 0.1, 0.8, 1.8, 0.8), 0x7fe0e0, { anim: [ANIM_GLOW, 0, 0.9, 0.8], relief: 0.3, jitter: 0.1 }); },

    /* ---------- 龙巢 ---------- */

    caveMouth: function (P) { // 岩洞口：黑荒原的圆岩丘 + 朝南的黑色洞口 + 洞底红光（发光脉冲 + 地面光池）
      var T = P.T;
      P.add("solid", gSphere(T, 30, 10, 7), mat(T, 0, 8, 0, 0, 0, 0, 1.35, 0.95, 1), C.wastes, { under: C.wastesDark, jitter: 0.16, relief: 0.25, seed: 4 });
      P.add("solid", gIco(T, 19, 1), mat(T, 0, 17, 27, 0, 0, 0, 1.05, 1.15, 0.35), C.ink, { relief: 0, jitter: 0.04 });
      P.add("solid", gBox(T, 24, 12, 1), mat(T, 0, 2, 33), C.lava, { anim: [ANIM_GLOW, 0, 0.9, 0.8], relief: 0 });
      P.add("solid", gRock(T, 12, 6), mat(T, -44, 2, 10), C.wastesDark, { jitter: 0.15, seed: 6 });
      P.add("solid", gRock(T, 10, 8), mat(T, 42, 2, 12), C.wastesDark, { jitter: 0.15, seed: 8 });
      P.pool = [52, C.lava, 0.7, 0.34];
    },
    dragonArch: function (P) { // 龙骨拱门：两道弧形肋骨 + 顶端龙首（眼窝透红光）
      var T = P.T;
      P.add("solid", gTorus(T, 36, 4.5, Math.PI, 12), mat(T, 0, 0, 0), C.ivory, { under: 0xc9b896, jitter: 0.06, relief: 0.3 });
      P.add("solid", gTorus(T, 36, 4.5, Math.PI, 12), mat(T, 0, 0, -18), C.ivory, { under: 0xc9b896, jitter: 0.06, relief: 0.3 });
      P.add("solid", gBox(T, 20, 13, 15), mat(T, 0, 30, -9), C.ivory, { relief: 0.3 });
      P.add("solid", gCone(T, 3, 13, 4), mat(T, -8, 43, -9, 0, 0, 0.5), C.ivory);
      P.add("solid", gCone(T, 3, 13, 4), mat(T, 8, 43, -9, 0, 0, -0.5), C.ivory);
      P.add("solid", gCone(T, 4, 14, 4), mat(T, 0, 30, 0, Math.PI / 2, 0, 0), C.ivory); // 龙吻
      [[-5, 38], [5, 38]].forEach(function (e) { P.add("solid", gBox(T, 4, 4, 2), mat(T, e[0], e[1], 0.5), C.lava, { anim: [ANIM_GLOW, e[0], 1.2, 0.7], relief: 0 }); });
    },
    lavaCrack: function (P) { // 地面熔岩裂缝：暗壳 + 发光的缝
      var T = P.T;
      P.add("solid", gDisc(T, 22, 7), mat(T, 0, 0.4, 0, 0, 0, 0, 1, 1, 0.55), C.wastesDark, { relief: 0 });
      P.add("solid", gDisc(T, 14, 7), mat(T, 0, 0.9, 0, 0, 0, 0, 1, 1, 0.45), C.lava, { anim: [ANIM_GLOW, 0, 1.6, 1.5], relief: 0 });
      P.pool = [34, C.lava, 1.5, 0.32];
    },
    bonePile: function (P) { var T = P.T; P.add("solid", gTorus(T, 9, 1.4, Math.PI, 8), mat(T, -4, 1, 0, 0, 0.5, 0), C.ivory, { under: 0xc9b896 }); P.add("solid", gTorus(T, 7, 1.2, Math.PI, 8), mat(T, 5, 1, 3, 0, -0.8, 0), C.ivory, { under: 0xc9b896 }); P.add("solid", gIco(T, 5, 0), mat(T, 2, 2, -5), C.ivory, { relief: 0.3 }); },
    obsidianSpike: function (P) { var T = P.T; P.add("solid", gCone(T, 6, 24, 5), mat(T, 0, 0, 0, 0.1, 0, 0.15), C.wastesDark, { under: C.ink, jitter: 0.1, relief: 0.35 }); },

    /* ---------- 凯旋门 ---------- */

    triumphArch: function (P) { // 凯旋门：双柱 + 拱顶 + 金饰 + 两侧旗帜
      var T = P.T, A = accentColor(T, "triumph");
      [[-40, 0], [40, 0]].forEach(function (s) {
        P.add("stone", gBox(T, 18, 56, 18), mat(T, s[0], 0, 0), C.wallLight, { uvTile: 20 });
        P.add("stone", gBox(T, 24, 4, 24), mat(T, s[0], 0, 0), C.wallDark, { uvTile: 20 });
        P.add("solid", gBox(T, 20, 2, 20), mat(T, s[0], 56, 0), C.gold, { relief: 0.3 });
        P.add("solid", gCyl(T, 0.8, 0.8, 26, 4), mat(T, s[0] + (s[0] < 0 ? -12 : 12), 56, 6), C.iron);
        P.add("solid", gBanner(T, 14, 9, 8, 2), mat(T, s[0] + (s[0] < 0 ? -12 : 12), 72, 6, 0, s[0] < 0 ? 0.5 : -0.5, 0), A, { anim: [ANIM_WAVE, s[0], 2.6, 0] });
      });
      P.add("stone", gBox(T, 60, 16, 18), mat(T, 0, 58, 0), C.wallLight, { uvTile: 22 });
      P.add("solid", gTorus(T, 24, 5, Math.PI, 12), mat(T, 0, 58, 0), C.wallDark, { relief: 0.2 });
      P.add("solid", gBox(T, 8, 10, 20), mat(T, 0, 66, 0), C.gold, { relief: 0.3 });
      for (var i = 0; i < 4; i++) P.add("solid", gBox(T, 4, 4, 4), mat(T, -24 + i * 16, 74, 0), C.gold, { relief: 0.3 });
    },
    colonnade: function (P) { // 柱廊
      var T = P.T;
      for (var i = 0; i < 3; i++) P.add("stone", gCyl(T, 5, 5.5, 30, 8), mat(T, -20 + i * 20, 0, 0), C.wallLight, { uvTile: 16 });
      P.add("stone", gBox(T, 56, 5, 10), mat(T, 0, 30, 0), C.wallDark, { uvTile: 20 });
    },
    statue: function (P) { // 纪念像：基座 + 金像
      var T = P.T;
      P.add("stone", gBox(T, 14, 10, 14), mat(T), C.wallDark, { uvTile: 12 });
      P.add("solid", gCone(T, 7, 20, 6), mat(T, 0, 10, 0), C.gold, { relief: 0.3 });
      P.add("solid", gIco(T, 4, 1), mat(T, 0, 32, 0), C.gold, { relief: 0.3 });
    },
    banner: function (P, region) { var T = P.T; P.add("solid", gCyl(T, 1, 1.6, 44, 4), mat(T), C.iron); P.add("solid", gCone(T, 3, 5, 4), mat(T, 0, 44, 0), C.gold); P.add("solid", gBanner(T, 22, 30, 12, 4), mat(T, 1, 12, 0), accentColor(T, region || "triumph"), { anim: [ANIM_WAVE, 0, 2.4, 0] }); },
    bridge: function (P) { // 木桥：桥板沿 x、两侧栏杆、桥桩
      var T = P.T, i;
      P.add("wood", gBox(T, 76, 3, 20), mat(T, 0, 10, 0), C.wood, { uvTile: 16 });
      for (i = 0; i < 4; i++) { P.add("wood", gCyl(T, 2, 2.5, 14, 5), mat(T, -28 + i * 19, -4, 6), C.woodDark); P.add("wood", gCyl(T, 2, 2.5, 14, 5), mat(T, -28 + i * 19, -4, -6), C.woodDark); }
      [[-9.5], [9.5]].forEach(function (z) { for (i = 0; i < 5; i++) P.add("wood", gBox(T, 2, 10, 2), mat(T, -34 + i * 17, 13, z[0]), C.woodDark); P.add("wood", gBox(T, 76, 2, 2), mat(T, 0, 22, z[0]), C.wood, { uvTile: 12 }); });
    },
  };

  /* ---------- 放置表 ----------
   * 地标按显示位置锚定（anchorHeightAt）；smoke = [dx, 烟囱口高, dz, 上升高度, 基础尺寸]（相对地标局部坐标，旋转后换算）
   */
  var LANDMARKS = [
    { region: "camp", kind: "campfire", x: 640, y: 3900, smoke: [0, 36, 0, 64, 18] },
    { region: "forge", kind: "smithy", x: 1240, y: 3720, rot: -0.15, smoke: [12, 52, -8, 110, 24] },
    { region: "crown", kind: "castle", x: 1340, y: 3100, rot: 0.1 },
    { region: "harbor", kind: "lighthouse", x: 330, y: 2520 },
    { region: "fort", kind: "gate", x: 670, y: 1925, rot: 0.13 },
    { region: "spire", kind: "runeTower", x: 1420, y: 1600 },
    { region: "lair", kind: "caveMouth", x: 1250, y: 500, rot: 0.2 },
    { region: "triumph", kind: "triumphArch", x: 1980, y: 250 },
  ];
  // 每地区 3–6 种专属小道具（decor = 低配档减半的装饰件；rot 弧度；tint 乘色）
  var REGION_PROPS = [
    ["camp", "tent", 720, 3860, 0.4, [1, 0.55, 0.25], 1], ["camp", "tent", 700, 3960, -0.3, null, 1], ["camp", "tent", 580, 3960, 0.9, [1, 0.55, 0.25], 1],
    ["camp", "logs", 560, 3840, 0.5], ["camp", "signpost", 770, 3960, 2.2], ["camp", "cart", 520, 3990, -0.4, null, 1], ["camp", "barrel", 690, 3800, 0, null, 1],
    ["forge", "anvil", 1200, 3680, 0.6], ["forge", "toolRack", 1300, 3660, -0.2], ["forge", "house", 1160, 3800, 0.3, null, 0, "forge"],
    ["forge", "house", 1340, 3800, -0.4, null, 1, "forge"], ["forge", "barrel", 1270, 3660, 0, null, 1], ["forge", "cart", 1130, 3720, 1.2, null, 1],
    ["crown", "house", 1220, 3020, 0.2, null, 0, "crown"], ["crown", "house", 1480, 3000, -0.5, null, 1, "crown"], ["crown", "house", 1270, 3230, 0.6, null, 1, "crown"],
    ["crown", "cityWall", 1250, 3100, 1.5], ["crown", "cityWall", 1430, 3100, -1.5], ["crown", "lampPost", 1420, 3200], ["crown", "lampPost", 1260, 3160],
    ["crown", "plazaStone", 1380, 3180], ["crown", "plazaStone", 1300, 3180], ["crown", "plazaStone", 1340, 3220],
    ["harbor", "dock", 230, 2555, 0, null, 0, null, 0], ["harbor", "sailboat", 170, 2440, 0.5, null, 1, null, 0], ["harbor", "sailboat", 130, 2520, -0.4, null, 1, null, 0], ["harbor", "sailboat", 150, 2620, 0.2, null, 1, null, 0],
    ["harbor", "crate", 370, 2610, 0.3, null, 1], ["harbor", "crate", 390, 2630, -0.2, null, 1], ["harbor", "crate", 355, 2590, 0.8, null, 1],
    ["harbor", "barrel", 350, 2570], ["harbor", "barrel", 400, 2560, 0, null, 1], ["harbor", "net", 400, 2500, -0.3], ["harbor", "buoy", 110, 2470, 0, null, 1, null, 0], ["harbor", "buoy", 90, 2570, 0, null, 1, null, 0],
    ["fort", "wall", 580, 1930, 0.1], ["fort", "wall", 770, 1938, 0.08, null, 1], ["fort", "wall", 870, 1940, 0.05, null, 1],
    ["fort", "watchtower", 500, 1905, 0], ["fort", "watchtower", 950, 1945, 0, null, 1], ["fort", "torchPost", 760, 2030], ["fort", "torchPost", 590, 2040, 0, null, 1], ["fort", "barrel", 620, 2000, 0, null, 1],
    ["spire", "smallTower", 1300, 1680, 0.2], ["spire", "smallTower", 1560, 1660, -0.3, null, 1], ["spire", "astrolabe", 1360, 1540, 0.3],
    ["spire", "runeStone", 1480, 1700, 0.5], ["spire", "runeStone", 1330, 1760, -0.4, null, 1], ["spire", "crystalShard", 1500, 1660], ["spire", "crystalShard", 1340, 1620, 0, null, 1], ["spire", "crystalShard", 1400, 1740, 0, null, 1],
    ["lair", "dragonArch", 1150, 560, 0.3], ["lair", "lavaCrack", 1330, 560], ["lair", "lavaCrack", 1180, 620, 0.5, null, 1], ["lair", "lavaCrack", 1400, 620, 1.0, null, 1], ["lair", "lavaCrack", 1280, 470, 2.0, null, 1],
    ["lair", "bonePile", 1060, 600], ["lair", "bonePile", 1350, 660, 0.7, null, 1], ["lair", "obsidianSpike", 1240, 700], ["lair", "obsidianSpike", 1340, 700, 0, null, 1], ["lair", "obsidianSpike", 1120, 680, 0, null, 1],
    // 龙巢峡谷底的枯树林（黑荒原的意象靠散布密度不够稳，authoring 一片）
    ["lair", "deadTree", 1090, 660, 0.3], ["lair", "deadTree", 1330, 690, 1.1, null, 1], ["lair", "deadTree", 1230, 715, 2.0], ["lair", "deadTree", 1400, 600, 0.6, null, 1], ["lair", "deadTree", 1180, 580, 1.5], ["lair", "deadTree", 1450, 640, 2.4, null, 1],
    ["triumph", "colonnade", 1900, 300, 0], ["triumph", "colonnade", 2060, 300, 0, null, 1], ["triumph", "statue", 1900, 215], ["triumph", "statue", 2060, 215, 0, null, 1],
    ["triumph", "banner", 1935, 180, 0], ["triumph", "banner", 2025, 180, 0, null, 1], ["triumph", "banner", 1915, 260, 0, null, 1], ["triumph", "banner", 2045, 260, 0, null, 1],
    ["triumph", "laurelTree", 1880, 340], ["triumph", "laurelTree", 2085, 345, 0, null, 1],
    // 北境山脊南坡的雪松林（凯旋门台地两侧）
    ["triumph", "snowyPine", 1860, 400, 0.3], ["triumph", "snowyPine", 1920, 390, 1.1, null, 1], ["triumph", "snowyPine", 1760, 360, 2.0], ["triumph", "snowyPine", 1700, 300, 0.6, null, 1], ["triumph", "snowyPine", 2000, 420, 1.5], ["triumph", "snowyPine", 1960, 400, 2.4, null, 1], ["triumph", "snowyPine", 1820, 300, 0.9],
  ];
  // 海上的物件（帆船 / 浮标）固定在海平面；码头板面固定在离水面 h
  var SEA_LEVEL_PROPS = { sailboat: 0, buoy: 0 };

  function protoCache() {
    if (!protoCache.map) {
      protoCache.map = {};
      Object.keys(PROTOS).forEach(function (kind) { protoCache.map[kind] = {}; });
    }
    return protoCache.map;
  }
  function getProto(THREE, kind, variant) {
    var cache = protoCache()[kind];
    if (!cache[variant || ""]) {
      var proto = new Proto(), P = { T: THREE, add: function (bucket, geometry, matrix, color, opts) { return proto.add(THREE, bucket, geometry, matrix, color, opts); } };
      PROTOS[kind](P, variant);
      cache[variant || ""] = proto;
    }
    return cache[variant || ""];
  }

  // 显示位置锚定：返回该大陆坐标处地表的 { y: 高度, mapY: 实际地面的大陆 y }
  function displayAnchor(wx, wy) { var h = anchorHeightAt(wx, wy, C0); return { h: h, mapY: wy + h * C0 }; }

  /* ---------- 放置：散布树石 + 地标 + 地区小道具 + 过河桥 → 三个合并桶 ---------- */

  Scene.prototype.buildProps = function (low) {
    var THREE = this.THREE, self = this, rnd = mulberry32(99);
    var buckets = {}; PROP_BUCKETS.forEach(function (b) { buckets[b] = { pos: [], nrm: [], col: [], uv: [], anchor: [], anim: [], count: 0 }; });
    var counts = {}, anims = {}, regionProps = {}, pools = [], contacts = [];
    function bump(kind) { counts[kind] = (counts[kind] || 0) + 1; }
    function put(kind, wx, wy, opts) {
      opts = opts || {};
      var proto = getProto(THREE, kind, opts.variant), region = opts.region, anchor;
      if (opts.sea !== undefined) anchor = [wx, opts.sea, wy]; else if (opts.fixed !== undefined) anchor = [wx, opts.fixed, displayAnchor(wx, wy).mapY]; else if (opts.display) { var a = displayAnchor(wx, wy); anchor = [wx, a.h, a.mapY]; } else anchor = [wx, heightAt(wx, wy), wy];
      place(buckets, proto, anchor, opts);
      bump(kind); if (region) regionProps[region] = (regionProps[region] || 0) + 1;
      proto.parts.forEach(function (part) { if (part.anim[0]) anims[part.anim[0]] = true; });
      if (proto.pool) pools.push({ x: anchor[0], y: anchor[1], z: anchor[2], r: proto.pool[0], color: proto.pool[1], rate: proto.pool[2], amp: proto.pool[3], phase: (opts.phase || 0) });
      else if (!opts.noShadow) contacts.push({ x: anchor[0], y: anchor[1], z: anchor[2], r: opts.contact || CONTACT[kind] || 26 });
      return anchor;
    }
    var CONTACT = { roundTree: 26, pine: 20, snowyPine: 20, deadTree: 14, rock: 16, bush: 13, laurelTree: 24 };

    // 共享树石：地区密度（#65）+ 北部高地雪松、龙巢枯树、要塞 / 魔导塔松树、低地灌木
    var target = low ? 175 : 350, attempts = 0, placed = 0;
    while (placed < target && attempts++ < 9000) {
      var x = 150 + rnd() * 2260, y = 150 + rnd() * 4020, h = heightAt(x, y);
      var k = Math.round(y / GRID.cell) * GRID.nx + Math.round(x / GRID.cell), n = field().normal, slope = 1 - n[k * 3 + 1];
      var nearNode = Campaign.LEVELS.some(function (l) { return Math.abs(l.coordinate[0] - x) < 95 && Math.abs(l.coordinate[1] - y) < 95; });
      var nearCenter = Campaign.REGION_ORDER.some(function (key) { var c = Campaign.REGIONS[key].center; return Math.abs(c[0] - x) < 130 && Math.abs(c[1] - y) < 130; });
      var nearLandmark = LANDMARKS.some(function (l) { return Math.abs(l.x - x) < 110 && Math.abs(l.y - y) < 110; }) || REGION_PROPS.some(function (p) { return Math.abs(p[2] - x) < 70 && Math.abs(p[3] - y) < 70; });
      if (nearNode || nearCenter || nearLandmark || field().river[k] > 0.05 || polylineQuery(field().road, x, y).d < 42) continue;
      var region = REGION_BANDS[field().region[k]][0], density = { lair: 0.22, triumph: 0.35, camp: 0.7, forge: 0.8, harbor: 0.7 }[region] || 1;
      var kind = null;
      if (h > 8 && h < 300 && slope < 0.3 && rnd() < density) {
        kind = region === "lair" ? (rnd() < 0.7 ? "deadTree" : "rock")
          : (region === "triumph" || h > 280) ? "snowyPine"
          : (region === "fort" || region === "spire") ? (rnd() < 0.6 ? "pine" : "roundTree")
          : h > 200 ? (rnd() < 0.5 ? "pine" : "snowyPine")
          : (rnd() < 0.2 ? "bush" : "roundTree");
      } else if (((slope > 0.18 && slope < 0.6 && h > 5) || h > 300) && rnd() < 0.5) kind = "rock";
      if (!kind) continue;
      put(kind, x, y, { scale: 0.8 + rnd() * 0.6, rot: rnd() * 6.28, phase: rnd() * 6.28 }); placed++;
    }
    var shared = placed;
    // 地标：按显示位置锚定；每座地标至少一种动画（火苗 / 发光 / 旗面 / 浮沉，或地面光池）
    var animated = 0;
    LANDMARKS.forEach(function (l) {
      var proto = getProto(THREE, l.kind);
      put(l.kind, l.x, l.y, { display: true, rot: l.rot || 0, phase: l.x * 0.01, scale: l.scale || 1.3 }); // 地标比树大一圈才有据点的体量
      if (proto.animated || proto.pool) animated++;
    });
    // 地区小道具：低配档只保留非装饰件 + 一半装饰件
    var regionKinds = {};
    REGION_PROPS.forEach(function (p, i) {
      var region = p[0], kind = p[1], x = p[2], y = p[3], rot = p[4], tint = p[5], decor = p[6], variant = p[7], fixed = p[8];
      if (low && decor && i % 2) return;
      var opts = { display: true, rot: rot || 0, region: region, variant: variant || undefined, phase: i * 0.7 };
      if (tint) opts.tint = tint;
      if (fixed !== undefined) opts.fixed = fixed;
      if (SEA_LEVEL_PROPS[kind] !== undefined && fixed === undefined) opts.sea = SEA_LEVEL_PROPS[kind];
      put(kind, x, y, opts);
      regionKinds[region] = regionKinds[region] || {}; regionKinds[region][kind] = true;
    });
    // 过河的桥：道路折线与河道的交点
    var bridges = findBridges();
    var bridgeFoam = 0;
    bridges.forEach(function (b) {
      var a = put("bridge", b.x, b.y, { display: true, rot: b.rot, contact: 44 });
      // 桥墩四角的泡沫（#68）：贴着水面软软呼吸（地面光池批次，加色混合）
      var cos = Math.cos(b.rot), sin = Math.sin(b.rot);
      [[-28, -6], [-9, 6], [9, -6], [28, 6]].forEach(function (p, i) {
        pools.push({ x: a[0] + p[0] * cos + p[1] * sin, y: a[1] + 0.6, z: a[2] - p[0] * sin + p[1] * cos, r: 15, color: C.foam, rate: 1.1 + i * 0.15, amp: 0.3, phase: i * 1.7 });
        bridgeFoam++;
      });
    });
    this.bridgeFoam = bridgeFoam;

    // 合并桶 → 三个 Mesh（solid 顶点色；stone / wood 另贴手绘材质，材质未到位时是白贴图）
    this.textured = [];
    this.propMeshes = [];
    PROP_BUCKETS.forEach(function (name) {
      var b = buckets[name]; if (!b.count) return;
      var geometry = new THREE.BufferGeometry();
      geometry.setAttribute("position", new THREE.Float32BufferAttribute(b.pos, 3));
      geometry.setAttribute("normal", new THREE.Float32BufferAttribute(b.nrm, 3));
      geometry.setAttribute("color", new THREE.Float32BufferAttribute(b.col, 3));
      geometry.setAttribute("uv", new THREE.Float32BufferAttribute(b.uv, 2));
      geometry.setAttribute("aAnchor", new THREE.Float32BufferAttribute(b.anchor, 3));
      geometry.setAttribute("aAnim", new THREE.Float32BufferAttribute(b.anim, 4));
      var material = new THREE.MeshToonMaterial({ vertexColors: true, gradientMap: self.toonGradient() });
      if (name !== "solid") { material.map = self.whiteTexture || (self.whiteTexture = self.makeWhiteTexture()); self.textured.push({ name: name, material: material }); } // 石 / 木桶贴手绘材质
      material.onBeforeCompile = function (shader) { patchPropMaterial(shader, self.shared); };
      var mesh = new THREE.Mesh(geometry, material);
      mesh.castShadow = true; mesh.receiveShadow = true; mesh.frustumCulled = false;
      mesh.customDepthMaterial = self.propDepthMaterial();
      self.scene.add(mesh); self.propMeshes.push(mesh);
    });
    this.buildPropOverlays(contacts, pools);
    this.buildPads();
    var total = 0; Object.keys(counts).forEach(function (k) { total += counts[k]; });
    var regionProps = {}; Object.keys(regionKinds).forEach(function (r) { regionProps[r] = Object.keys(regionKinds[r]).length; });
    var animTypes = Object.keys(anims).map(function (name) { return ANIM_NAMES[name]; });
    if (this.smokeMesh) animTypes.push("smoke");
    this.propSummary = {
      total: total, shared: shared, landmarks: LANDMARKS.length, landmarkKinds: LANDMARKS.map(function (l) { return l.region; }),
      animatedLandmarks: animated, animations: animTypes.filter(function (v, i, a) { return v && a.indexOf(v) === i; }),
      pads: Campaign.LEVELS.length, counts: counts, regionProps: regionProps, bridges: bridges.length,
    };
  };

  // 道路折线与河道的交点（显示坐标）：桥沿道路方向
  function findBridges() {
    var road = field().road, river = RIVER_PATH, out = [], i, j, a, b, c, d, p;
    for (i = 0; i < road.length - 1 && out.length < 4; i++) {
      a = road[i]; b = road[i + 1];
      for (j = 0; j < river.length - 1; j++) {
        c = river[j]; d = river[j + 1];
        p = segmentCross(a, b, c, d);
        if (p && !out.some(function (o) { return Math.abs(o.x - p[0]) + Math.abs(o.y - p[1]) < 80; })) out.push({ x: p[0], y: p[1], rot: Math.atan2(-(b[1] - a[1]), b[0] - a[0]) });
      }
    }
    return out;
  }
  function segmentCross(a, b, c, d) {
    var r = [b[0] - a[0], b[1] - a[1]], s = [d[0] - c[0], d[1] - c[1]], den = r[0] * s[1] - r[1] * s[0];
    if (Math.abs(den) < 1e-9) return null;
    var t = ((c[0] - a[0]) * s[1] - (c[1] - a[1]) * s[0]) / den, u = ((c[0] - a[0]) * r[1] - (c[1] - a[1]) * r[0]) / den;
    return t > 0.05 && t < 0.95 && u > 0 && u < 1 ? [a[0] + t * r[0], a[1] + t * r[1]] : null;
  }

  Scene.prototype.toonGradient = function () {
    if (!this.gradientTexture) {
      var g = new this.THREE.DataTexture(new Uint8Array([90, 90, 90, 255, 170, 170, 170, 255, 255, 255, 255, 255]), 3, 1, this.THREE.RGBAFormat);
      g.minFilter = g.magFilter = this.THREE.NearestFilter; g.needsUpdate = true; this.textures.push(g); this.gradientTexture = g;
    }
    return this.gradientTexture;
  };

  /* ---------- 接触阴影 / 地面光池（软四边形批次）+ 节点底垫（实例化、pin() 锚定） ---------- */

  var OVERLAY_VERT = [
    "attribute vec3 aAnchor; attribute float aSize; attribute vec3 aColor; attribute vec4 aAnim;",
    "uniform float uKz; uniform float uTime;",
    "varying vec2 vUv; varying vec3 vColor; varying float vAlpha;",
    "void main() {",
    "  vUv = uv; vColor = aColor;",
    "  float pulse = aAnim.x > 0.5 ? (0.6 + 0.4 * sin(uTime * aAnim.z + aAnim.y)) : 1.0;",
    "  vAlpha = aAnim.w * pulse;",
    "  vec3 c = vec3(aAnchor.x, aAnchor.y + 0.8, aAnchor.z * uKz);",
    "  gl_Position = projectionMatrix * viewMatrix * vec4(c + vec3(position.x * aSize, 0.0, position.y * aSize * uKz), 1.0);",
    "}",
  ].join("\n");
  var OVERLAY_FRAG = [
    "varying vec2 vUv; varying vec3 vColor; varying float vAlpha;",
    "void main() { float d = length(vUv * 2.0 - 1.0); gl_FragColor = vec4(vColor, (1.0 - smoothstep(0.25, 1.0, d)) * vAlpha); }",
  ].join("\n");

  Scene.prototype.buildPropOverlays = function (contacts, pools) {
    var THREE = this.THREE, self = this;
    function batch(list, blending) {
      var pos = [], uv = [], anchor = [], size = [], color = [], anim = [], idx = [], n = 0;
      list.forEach(function (c) {
        [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(function (q) {
          pos.push(q[0], q[1], 0); uv.push((q[0] + 1) / 2, (q[1] + 1) / 2);
          anchor.push(c.x, c.y, c.z); size.push(c.r);
          var col = srgbColor(THREE, c.color === undefined ? 0x1f1a17 : c.color); color.push(col.r, col.g, col.b);
          anim.push(c.rate ? 1 : 0, c.phase || 0, c.rate || 0, c.amp === undefined ? 0.42 : c.amp);
        });
        idx.push(n, n + 1, n + 2, n + 2, n + 1, n + 3); n += 4;
      });
      if (!n) return null;
      var geometry = new THREE.BufferGeometry();
      geometry.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
      geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
      geometry.setAttribute("aAnchor", new THREE.Float32BufferAttribute(anchor, 3));
      geometry.setAttribute("aSize", new THREE.Float32BufferAttribute(size, 1));
      geometry.setAttribute("aColor", new THREE.Float32BufferAttribute(color, 3));
      geometry.setAttribute("aAnim", new THREE.Float32BufferAttribute(anim, 4));
      geometry.setIndex(idx);
      var material = new THREE.ShaderMaterial({ uniforms: { uKz: this.shared.uKz, uTime: this.shared.uTime }, vertexShader: OVERLAY_VERT, fragmentShader: OVERLAY_FRAG, transparent: true, depthWrite: false, blending: blending });
      var mesh = new THREE.Mesh(geometry, material); mesh.frustumCulled = false; mesh.renderOrder = 10;
      this.scene.add(mesh);
      return mesh;
    }
    this.propContacts = batch.call(this, contacts, THREE.NormalBlending);
    this.propPools = batch.call(this, pools, THREE.AdditiveBlending);
  };

  // 节点底垫：八角石座 + 黄铜环 + 地区色三角旗；16 个锚对象被 pin() 钉住，每帧写进实例矩阵。
  // 石座取暖石 / 羊皮纸色（GDD §14 的 羊皮纸 #e8d5a8 一族）：原先的冷灰 0xd8d2c6 顶面经卡通光照最亮档后是纯白圆盘，
  // 在草地上像一枚白灯；压暗并加暖后读作徽章脚下的一块旗石（test_34 按像素钉住）。
  Scene.prototype.buildPads = function () {
    var THREE = this.THREE, self = this;
    var padProto = new Proto();
    padProto.add(THREE, "solid", gCyl(THREE, 36, 42, 8, 8), mat(THREE), 0x5e564c, { jitter: 0.05 });
    padProto.add(THREE, "solid", gCyl(THREE, 31, 31, 1.5, 8), mat(THREE, 0, 8, 0), 0x827670, { jitter: 0.04 });
    padProto.add(THREE, "solid", gTorus(THREE, 31, 1.6, Math.PI * 2, 16), mat(THREE, 0, 9.5, 0, Math.PI / 2, 0, 0), C.brass, { relief: 0.3 });
    var penProto = new Proto();
    penProto.add(THREE, "solid", gCyl(THREE, 1.2, 1.8, 48, 4), mat(THREE, 32, 0, -16), C.iron);
    penProto.add(THREE, "solid", gCone(THREE, 3, 5, 4), mat(THREE, 32, 48, -16), C.gold);
    penProto.add(THREE, "solid", gBanner(THREE, 26, 15, 10, 3), mat(THREE, 33, 32, -16), 0xffffff, { anim: [ANIM_WAVE, 0, 2.2, 0] });
    var material = new THREE.MeshToonMaterial({ vertexColors: true, gradientMap: this.toonGradient() });
    material.onBeforeCompile = function (shader) { patchPropMaterial(shader, self.shared, true); };
    var levels = Campaign.LEVELS, n = levels.length;
    this.padMesh = new THREE.InstancedMesh(protoToGeometry(THREE, padProto), material.clone(), n);
    this.penMesh = new THREE.InstancedMesh(protoToGeometry(THREE, penProto), material, n);
    this.padMesh.material.onBeforeCompile = material.onBeforeCompile;
    var color = new THREE.Color();
    this.padAnchors = levels.map(function (level, i) {
      var o = new THREE.Object3D();
      api.pin(o, level.coordinate[0], level.coordinate[1]);
      color.set(Campaign.REGIONS[level.region].accent); self.penMesh.setColorAt(i, color);
      return o;
    });
    this.penMesh.instanceColor.needsUpdate = true;
    [this.padMesh, this.penMesh].forEach(function (mesh) { self.finishProps(mesh); mesh.receiveShadow = false; }); // 薄石座会被自己的顶沿阴影 acne 吃黑：不接收阴影
    this.penMesh.renderOrder = 5;
  };

  // 合并 / 实例化道具共用的顶点着色器补丁：aAnim 驱动旗面 / 浮沉 / 火苗 / 发光（uAnim = 0 时归零 = 静止姿态）；aAnchor 只拉伸锚点
  function patchPropMaterial(shader, shared, instanced) {
    shader.uniforms.uKz = shared.uKz; shader.uniforms.uTime = shared.uTime; shader.uniforms.uAnim = shared.uAnim; shader.uniforms.uGlow = shared.uGlow;
    shader.vertexShader = GLSL_PROP_PARS_VERTEX + shader.vertexShader
      .replace("#include <begin_vertex>", GLSL_PROP_BEGIN_VERTEX)
      .replace("#include <project_vertex>", instanced ? GLSL_INSTANCED_PROJECT : GLSL_PROP_PROJECT)
      .replace("#include <worldpos_vertex>", instanced ? "#include <worldpos_vertex>" : GLSL_PROP_WORLDPOS);
    shader.fragmentShader = GLSL_PROP_PARS_FRAGMENT + shader.fragmentShader.replace("#include <emissivemap_fragment>", "#include <emissivemap_fragment>\n" + GLSL_PROP_EMISSIVE);
  }
  Scene.prototype.propDepthMaterial = function () {
    if (!this.propDepth) {
      var self = this;
      this.propDepth = new this.THREE.MeshDepthMaterial({ depthPacking: this.THREE.RGBADepthPacking });
      this.propDepth.onBeforeCompile = function (shader) { patchPropDepth(shader, self.shared, false); };
    }
    return this.propDepth;
  };
  function patchPropDepth(shader, shared, instanced) {
    shader.uniforms.uKz = shared.uKz; shader.uniforms.uTime = shared.uTime; shader.uniforms.uAnim = shared.uAnim;
    shader.vertexShader = GLSL_PROP_PARS_VERTEX + shader.vertexShader
      .replace("#include <begin_vertex>", GLSL_PROP_BEGIN_VERTEX)
      .replace("#include <project_vertex>", instanced ? GLSL_INSTANCED_PROJECT : GLSL_PROP_PROJECT);
  }

  // 实例化道具（节点底垫 / 旗）收尾：投影 / 阴影 / 描边 pass 都按 1/sinθ 拉伸实例位置
  Scene.prototype.finishProps = function (mesh) {
    var THREE = this.THREE, self = this;
    mesh.castShadow = true; mesh.receiveShadow = true; mesh.frustumCulled = false;
    if (!this.instDepth) {
      this.instDepth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
      this.instDepth.onBeforeCompile = function (shader) { patchPropDepth(shader, self.shared, true); };
    }
    mesh.customDepthMaterial = this.instDepth;
    this.scene.add(mesh);
    if (!this.propMeshes) this.propMeshes = [];
    this.propMeshes.push(mesh);
  };

  /* ---------- GLSL：合并道具的顶点补丁 ---------- */
  // uAnim：1 = 动画；0 = 静态模式（动效减弱）——旗面 / 浮沉 / 火苗的位移归零，道具回到静止姿态（发光随冻结的时钟停在常量）
  var GLSL_PROP_PARS_VERTEX = "attribute vec3 aAnchor; attribute vec4 aAnim;\nuniform float uKz; uniform float uTime; uniform float uAnim; varying float vGlow;\n";
  var GLSL_PROP_PARS_FRAGMENT = "uniform vec3 uGlow; varying float vGlow;\n";
  // 发光色随地区光色 / 黄昏程度（#68），按 r149 的口径在 sRGB 数值空间里相乘（顶点色 × 忽明忽暗 × 地区光色 × 1.6），
  // 再转回线性交给内置管线的输出编码：r185 的 vColor 已是线性值，直接相乘会让亮黄的窗灯发橙、火苗发暗
  var GLSL_PROP_EMISSIVE = [
    "#ifdef USE_COLOR",
    "  totalEmissiveRadiance += sRGBTransferEOTF(vec4(sRGBTransferOETF(vec4(vColor.rgb, 1.0)).rgb * vGlow * uGlow * 1.6, 1.0)).rgb;",
    "#endif",
  ].join("\n");
  var GLSL_PROP_BEGIN_VERTEX = [
    "vec3 transformed = vec3(position);",
    "float pqType = aAnim.x;",
    "if (pqType > 0.5 && pqType < 1.5) { transformed += normal * (sin(uv.x * 6.2832 - uTime * 5.0 + aAnim.y) * aAnim.z * uv.x * uAnim); }", // 旗面（沿法线起伏；深度 pass 里没有 objectNormal）
    "else if (pqType > 1.5 && pqType < 2.5) { transformed.y += sin(uTime * aAnim.w + aAnim.y) * aAnim.z * uAnim; }",                          // 浮沉
    "else if (pqType > 2.5 && pqType < 3.5) { transformed.y *= 1.0 + (sin(uTime * 9.0 + aAnim.y + uv.y * 4.0) * 0.6 + sin(uTime * 13.7 + aAnim.y * 2.3 + uv.y * 7.0) * 0.4) * aAnim.z * uAnim; }", // 火苗：两个频率的闪烁
    "else if (pqType > 4.5) { transformed.y += sin(uTime * 1.1 + aAnim.y) * aAnim.z * uAnim; }",                                              // 浮沉 + 发光
    "vGlow = 0.0;",
    "if (pqType > 2.5 && pqType < 3.5) vGlow = aAnim.w * mix(1.0, 0.7 + 0.2 * sin(uTime * 11.0 + aAnim.y * 3.0) + 0.1 * sin(uTime * 23.0 + aAnim.y), uAnim);", // 火光忽明忽暗（静态：常亮）
    "else if (pqType > 3.5 && pqType < 4.5) vGlow = aAnim.z * mix(1.0, 0.55 + 0.45 * sin(uTime * aAnim.w + aAnim.y), uAnim);",
    "else if (pqType > 4.5) vGlow = aAnim.w * mix(1.0, 0.6 + 0.4 * sin(uTime * 1.3 + aAnim.y), uAnim);",
  ].join("\n");
  var GLSL_PROP_PROJECT = [
    "vec4 mvPosition = vec4(transformed, 1.0);",
    "mvPosition.xyz += vec3(aAnchor.x, aAnchor.y, aAnchor.z * uKz);",
    "mvPosition = modelViewMatrix * mvPosition;",
    "gl_Position = projectionMatrix * mvPosition;",
  ].join("\n");
  var GLSL_PROP_WORLDPOS = [
    "#if defined( USE_ENVMAP ) || defined( DISTANCE ) || defined ( USE_SHADOWMAP ) || defined ( USE_TRANSMISSION )",
    "  vec4 worldPosition = vec4(transformed, 1.0);",
    "  worldPosition.xyz += vec3(aAnchor.x, aAnchor.y, aAnchor.z * uKz);",
    "  worldPosition = modelMatrix * worldPosition;",
    "#endif",
  ].join("\n");

  /* ---------- 描边后处理 ---------- */

  Scene.prototype.buildInk = function () {
    var THREE = this.THREE;
    this.inkTarget = new THREE.WebGLRenderTarget(1, 1, { depthBuffer: true });
    this.inkMaterial = new THREE.MeshNormalMaterial();
    var self = this;
    this.inkMaterial.onBeforeCompile = function (shader) {
      shader.uniforms.uKz = self.shared.uKz; shader.uniforms.uTime = self.shared.uTime; shader.uniforms.uAnim = self.shared.uAnim;
      shader.vertexShader = GLSL_INK_PARS + shader.vertexShader.replace("#include <begin_vertex>", GLSL_PROP_BEGIN_VERTEX).replace("#include <project_vertex>", GLSL_INK_PROJECT);
    };
    this.inkScene = new THREE.Scene();
    this.inkQuad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
      uniforms: { tInk: { value: this.inkTarget.texture }, uTexel: { value: new THREE.Vector2(1 / 800, 1 / 450) }, uInkOn: { value: 1 } },
      vertexShader: INK_VERT, fragmentShader: INK_FRAG, transparent: true, depthTest: false, depthWrite: false,
    }));
    this.inkQuad.frustumCulled = false;
    this.inkScene.add(this.inkQuad);
  };

  Scene.prototype.renderFrame = function () {
    var renderer = this.renderer, scene = this.scene;
    renderer.info.reset();
    renderer.render(scene, this.camera);
    // 描边：道具与旗帜画进半分辨率法线缓冲（地形 / 海 / 穹顶 / 云 / 粒子 / 烟 / 鸟隐藏），再用全屏四边形叠墨线 + 暗角
    if (this.inkTarget) {
      var others = [this.terrain, this.sea, this.skyDome, this.contactMesh, this.propContacts, this.propPools, this.cloudMesh, this.particleGroup, this.smokeMesh, this.birdMesh].filter(Boolean);
      var visibility = others.map(function (o) { return o.visible; });
      others.forEach(function (o) { o.visible = false; });
      scene.overrideMaterial = this.inkMaterial;
      renderer.setRenderTarget(this.inkTarget);
      var clear = renderer.getClearColor(new this.THREE.Color()), alpha = renderer.getClearAlpha();
      // 背景 = 朝向相机的法线（0, 0, 1 → 0x8080ff）：正对相机的面与背景无梯度，不生假边。r185 的 setClearColor 会把颜色换算到
      // 「当前输出色彩空间」再清除，画进渲染目标时那是线性工作空间——十六进制色值先被当成 sRGB 解码，R / G 落到 55，
      // 背景法线不再朝向相机、轮廓处处饱和，墨线粗一倍。所以按线性工作空间直接给 0.5 / 0.5 / 1，法线缓冲里存的正是 0x8080ff
      renderer.setClearColor(this.inkClear || (this.inkClear = new this.THREE.Color().setRGB(0.5, 0.5, 1)), 1);
      renderer.clear();
      renderer.render(scene, this.camera);
      scene.overrideMaterial = null;
      renderer.setClearColor(clear, alpha);
      renderer.setRenderTarget(null);
      others.forEach(function (o, i) { o.visible = visibility[i]; });
      this.inkQuad.material.uniforms.uTexel.value.set(1 / this.inkTarget.width, 1 / this.inkTarget.height);
      var autoClear = renderer.autoClear; renderer.autoClear = false;
      renderer.render(this.inkScene, this.camera);
      renderer.autoClear = autoClear;
    }
    this.drawCalls = renderer.info.render.calls;
  };

  /* ---------- 每帧 ---------- */

  Scene.prototype.animate = function (dt) {
    var time = this.time, i, kz = this.shared.uKz.value;
    this.shared.uTime.value = time;
    // 穹顶上的云：视口平移 × 4% 的慢视差 + 慢漂移（与地形不同深度）
    if (this.skyUniforms) this.skyUniforms.uSkyOffset.value.set(this.view.x * 0.04 / CLOUD_TILE + time * 0.0035, this.view.y * 0.04 / CLOUD_TILE + time * 0.0005);
    // 手绘材质到位后 0.6 s 内淡入（缺失则永远停在经济着色上）；静态模式即时到位
    if (this.texMix < this.texTarget) { this.texMix = this.reduced ? this.texTarget : Math.min(this.texTarget, this.texMix + dt / 0.6); this.texU.uTexMix.value = this.texMix; }
    // 节点底垫 / 旗：被 pin() 钉住的锚对象 → 实例矩阵（石座贴地、旗立在石座东北角）。
    // pin() 给的是已拉伸的场景 z，而实例着色器会再乘 1/sinθ，所以这里写回未拉伸的大陆 z
    if (this.padAnchors) {
      var m = this.padMatrix || (this.padMatrix = new this.THREE.Matrix4()), kzInv = 1 / kz;
      for (i = 0; i < this.padAnchors.length; i++) {
        var o = this.padAnchors[i].position;
        m.makeTranslation(o.x, o.y + 1.5, o.z * kzInv); this.padMesh.setMatrixAt(i, m); this.penMesh.setMatrixAt(i, m);
      }
      this.padMesh.instanceMatrix.needsUpdate = true; this.penMesh.instanceMatrix.needsUpdate = true;
    }
    // 萤火的位置 / 亮度按动画时钟算：静态模式不画萤火，不必逐只重算
    if (this.particleGroup && !this.particleGroup.visible) { this.syncPins(kz); return; }
    var attr = this.firefliesMesh.geometry.attributes.position, col = this.firefliesMesh.geometry.attributes.color;
    var glowTint = this.shared.uGlow.value, duskK = 0.45 + 0.55 * this.shared.uDusk.value; // 黄昏地区萤火更亮（#68）
    for (i = 0; i < this.fireflies.length; i++) {
      var fly = this.fireflies[i], t = time * fly.speed + fly.phase;
      attr.array[i * 3] = fly.x + Math.sin(t * 0.31) * 24;
      attr.array[i * 3 + 1] = fly.h + Math.cos(t * 0.23) * 10;
      attr.array[i * 3 + 2] = fly.y * kz + Math.cos(t * 0.23) * 18;
      var glow = (0.35 + 0.65 * (0.5 + 0.5 * Math.sin(t * 2.1))) * duskK;
      col.array[i * 3] = 0.85 * glow * glowTint.x; col.array[i * 3 + 1] = 1.0 * glow * glowTint.y; col.array[i * 3 + 2] = 0.35 * glow * glowTint.z;
    }
    attr.needsUpdate = true; col.needsUpdate = true;
    this.syncPins(kz);
  };

  // 被 pin() 钉住的 Object3D 按当前俯角重新落位（视图 / 俯角变化后的每一帧都做，静态模式的按需重绘也一样）
  Scene.prototype.syncPins = function (kz) {
    for (var i = 0; i < pinned.length; i++) {
      var pin = pinned[i], a = anchorAtTilt(pin.wx, pin.wy, this.tilt);
      pin.object.position.set(a.x, a.y, a.z);
    }
  };

  /* ---------- 每帧：动效模式是连续循环，静态模式只在需要时画一帧 ---------- */

  // 按需重绘（静态模式的全部渲染都从这里来）：同一帧内的多个请求合并成一帧；暂停 / 已有一帧在排队时无事可做。
  // 动效模式的连续循环在跑时 raf 永远非零，这里天然是空操作
  Scene.prototype.requestRender = function () {
    if (this.destroyed || this.paused || this.raf) return;
    this.raf = requestAnimationFrame(this.onFrame);
  };

  Scene.prototype.frame = function (now) {
    this.raf = 0;
    if (this.destroyed) return;
    if (!this.section.isConnected) { this.destroy(); return; }
    var rawDt = this.lastTime ? (now - this.lastTime) / 1000 : 0, dt = Math.min(0.1, rawDt); // 动画时钟限步防跳；光色过渡用真实经过时间
    this.lastTime = now;
    var live = !this.reduced; // 静态模式：动画时钟不走、不统计 fps
    if (live) {
      this.time += dt;
      this.fpsTime += dt; this.fpsFrames++;
      if (this.fpsTime >= 0.5) { this.fps = this.fpsFrames / this.fpsTime; this.fpsTime = 0; this.fpsFrames = 0; }
    }
    // 静态模式不传 dt：俯角 / 指针视差 / 地区光色全部即时落位（没有缓动）
    this.syncView(false, live ? dt : undefined, live ? Math.min(1, rawDt) : undefined);
    if (this.destroyed) return;
    // 相机落定到本帧的位置后，让 map.js 把 DOM 节点 / 化身按透视投影重新摆一次（俯角缓动与指针视差不经过 map.js 的视口动画）
    if (typeof Map.syncNodes === "function") Map.syncNodes(this.game);
    this.animate(dt);
    this.renderFrame();
    this.frames++;
    if (live) this.raf = requestAnimationFrame(this.onFrame); // 连续渲染循环只在动效模式跑
  };

  Scene.prototype.pause = function () {
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.paused = true;
  };

  // 恢复：动效模式重新起连续循环；静态模式只补画一帧（视图 / 尺寸在暂停期间变了也在这一帧追上）
  Scene.prototype.resume = function () {
    if (this.destroyed || this.raf) return;
    this.paused = false;
    this.lastTime = 0;
    this.raf = requestAnimationFrame(this.onFrame);
  };

  Scene.prototype.updateRunning = function () {
    if (this.destroyed) return;
    if (document.hidden || !this.inView) this.pause(); else this.resume();
  };

  Scene.prototype.contextLost = function (event) {
    event.preventDefault();
    this.destroy(); // 上下文丢了不硬撑：拆画布落回 SVG，主线流程不受影响
  };

  /* ---------- 指针视差（相机绕焦点 ±3°，节点不动） ---------- */

  Scene.prototype.pointerMove = function (event) {
    if (this.reduced || !layerOn("parallax")) return; // 静态模式：指针不牵动相机
    var rect = this.section.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    this.parallax.tYaw = (((event.clientX - rect.left) / rect.width) * 2 - 1) * PARALLAX_DEG;
    this.parallax.tPitch = (((event.clientY - rect.top) / rect.height) * 2 - 1) * PARALLAX_DEG;
  };
  Scene.prototype.pointerLeave = function () { this.parallax.tYaw = 0; this.parallax.tPitch = 0; };

  /* ---------- 图层 / 动效模式 ---------- */

  // 图层开关（setLayer 的跨进图记忆）与静态模式（reduced）一起决定各层画不画；变化后按需重绘一帧
  Scene.prototype.applyLayers = function () {
    var self = this, reduced = this.reduced;
    LAYER_NAMES.forEach(function (name) { self.layers[name] = layerOn(name); });
    if (this.sea) this.sea.visible = this.layers.water;
    if (this.skyDome) this.skyDome.visible = this.layers.sky;
    if (this.cloudMesh) this.cloudMesh.visible = this.layers.clouds; // 静态模式云照画，只是不漂（时钟冻结）
    if (this.birdMesh) this.birdMesh.visible = this.layers.birds && !reduced; // 鸟是纯动态物：静态模式不画
    if (this.skyUniforms) this.skyUniforms.uCloudAlpha.value = this.layers.sky && this.layers.clouds ? (this.tier.name === "low" ? 0 : 0.8) : 0;
    if (this.particleGroup) this.particleGroup.visible = this.layers.particles && !reduced; // 萤火同理
    if (this.smokeMesh) this.smokeMesh.visible = this.layers.particles; // 炊烟停在当前姿态
    if (this.flagMesh) this.flagMesh.visible = this.layers.flags;
    if (this.penMesh) this.penMesh.visible = this.layers.flags; // 节点底垫上的地区旗随「旗帜」层开关
    if (!this.layers.parallax || reduced) { this.parallax.tYaw = 0; this.parallax.tPitch = 0; this.parallax.yaw = 0; this.parallax.pitch = 0; }
    this.shared.uAnim.value = reduced ? 0 : 1; // 旗面 / 浮沉 / 火苗的位移：静态模式归零 = 静止姿态
    if (this.renderer) this.renderer.shadowMap.needsUpdate = true;
    this.requestRender();
  };

  // 原地切换动效模式（设置开关 / 系统偏好变化）：动画 ↔ 静态，不拆场景。返回是否作用在挂着的场景上
  Scene.prototype.setReduced = function (reduced) {
    reduced = !!reduced;
    if (this.destroyed || this.reduced === reduced) return !this.destroyed;
    this.reduced = reduced;
    if (this.raf) cancelAnimationFrame(this.raf); // 排队中的那一帧作废：按新模式重新画（切到静态时也就此停掉连续循环）
    this.raf = 0;
    this.lastTime = 0;
    this.applyLayers();
    return true;
  };

  Scene.prototype.rebuildAnchors = function () {
    this.buildFlags();
    this.buildSmoke();
    this.applyLayers();
  };

  /* ---------- 销毁 ---------- */

  Scene.prototype.destroy = function () {
    if (this.destroyed) return;
    this.destroyed = true;
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = 0;
    if (this.resize) this.resize.disconnect();
    if (this.intersection) this.intersection.disconnect();
    if (this.detach) this.detach.disconnect();
    if (this.viewObserver) this.viewObserver.disconnect();
    document.removeEventListener("visibilitychange", this.onVisibility);
    if (this.viewport) {
      this.viewport.removeEventListener("pointermove", this.onPointerMove);
      this.viewport.removeEventListener("pointerleave", this.onPointerLeave);
    }
    if (this.canvas) this.canvas.removeEventListener("webglcontextlost", this.onContextLost);
    if (this.padAnchors) { this.padAnchors.forEach(function (o) { api.unpin(o); }); this.padAnchors = null; } // pin() 登记是模块级的：拆场景时注销
    // 还没开始的材质加载靠 destroyed 标志自行中止（scheduleTextures 的回调先查 destroyed）
    if (this.scene) disposeTree(this.scene);
    if (this.inkScene) disposeTree(this.inkScene);
    if (this.inkTarget) this.inkTarget.dispose();
    if (this.light && this.light.shadow && this.light.shadow.map) this.light.shadow.map.dispose();
    if (this.renderer) {
      this.renderer.dispose();
      this.renderer.forceContextLoss(); // 释放 WebGL 上下文本身：反复进图不占上下文配额
    }
    if (this.canvas && this.canvas.parentNode) this.canvas.parentNode.removeChild(this.canvas);
    this.section.classList.remove("is-webgl");
    if (current === this) current = null;
  };

  /* ============================================================
   * 解锁演出（#68，模块级：WebGL 与 SVG 两种地图、动效减弱与否都生效）
   * ============================================================ */
  var UNLOCK_MS = 1600;        // 横幅与揭幕类的停留时长（镜头落定后按可见的动画帧计）
  var UNLOCK_FREEZE_MS = 500;  // 两帧之间超过这个间隔 = 主线程被冻住（3D 场景挂载 / 切标签页）：这段不算演出时间
  var UNLOCK_CAP_MS = 8000;    // 兜底：页面隐藏 / 没有动画帧时也保证撤下（每次解冻重新计时）
  var pendingUnlock = null;    // { game, id }：下一次进图要演出的关卡（试炼结算武装）
  var cinematic = null;        // 正在演出：{ id, btn, banner, game, section, reduced, raf, timer, settledAt }
  var subscriptions = null;    // onResult / onSettle 的取消函数（整页只订阅一次；trial.js / rift.js 晚于本文件加载，首次进图时才订阅）

  function noteSettlement(ctx, fromTrial) {
    var game = ctx && ctx.game, id = ctx && ctx.id;
    if (!game || !id) return;
    // 只有「首次完成试炼」才是主线解锁时刻（GDD §9：裂隙不影响主线解锁，裂隙结算不武装演出）
    if (!fromTrial || !(ctx.result && ctx.result.firstAttempt)) return;
    var next = Campaign.nextLevel(id);
    if (!next || !Map.isUnlocked(game.state, next.id)) return;
    pendingUnlock = { game: game, id: next.id };
  }
  function ensureSubscriptions() {
    if (subscriptions) return;
    subscriptions = [];
    if (window.PyQuestTrial && typeof window.PyQuestTrial.onResult === "function") subscriptions.push(window.PyQuestTrial.onResult(function (ctx) { noteSettlement(ctx, true); }));
    if (window.PyQuestRift && typeof window.PyQuestRift.onSettle === "function") subscriptions.push(window.PyQuestRift.onSettle(function (ctx) { noteSettlement(ctx, false); }));
  }

  function endCinematic() {
    if (!cinematic) return;
    var c = cinematic; cinematic = null;
    clearTimeout(c.timer);
    cancelAnimationFrame(c.raf);
    c.btn.classList.remove("is-unlocking");
    c.section.classList.remove("is-unlocking");
    if (c.banner.parentNode) c.banner.parentNode.removeChild(c.banner);
  }

  // 演出：镜头飞到该关（fly = false 表示进图动画本身已飞向它；动效减弱时瞬时落位）+ 徽章揭幕类 + 羊皮纸横幅跟着节点走
  function playCinematic(game, id, fly) {
    var section = game.screen && game.screen.querySelector(".pq-map");
    var layer = section && section.querySelector(".pq-map__nodes");
    var btn = section && section.querySelector('.pq-node[data-pq-level="' + id + '"]');
    var level = Campaign.levelById(id);
    if (!layer || !btn || !level) return false;
    endCinematic();
    var reduced = motionReduced(game);
    if (fly || reduced) Map.focusLevel(game, id, { instant: reduced });
    btn.classList.add("is-unlocking"); // 只加类：节点结构（徽章 / 铭牌 / 裂隙角标）归 map.js
    var banner = document.createElement("div");
    banner.className = "pq-unlock-banner";
    banner.setAttribute("data-pq-unlock-banner", id);
    banner.setAttribute("role", "status");
    var card = document.createElement("span");
    card.className = "pq-unlock-banner__card";
    card.textContent = "新关卡解锁 · " + Campaign.weekLabel(level);
    banner.appendChild(card);
    layer.appendChild(banner);
    if (window.PyQuestAudio && typeof window.PyQuestAudio.play === "function") {
      try { window.PyQuestAudio.play("unlock"); } catch (error) { /* 音频缺席时静默 */ }
    }
    cinematic = { id: id, btn: btn, banner: banner, game: game, section: section, reduced: reduced, raf: 0, timer: 0, settledAt: 0, lastNow: 0 };
    cinematic.timer = setTimeout(endCinematic, UNLOCK_CAP_MS);
    // 停留时长按「可见的动画帧」计、从视口飞行落定起算：进图时主线程被场景挂载冻住的那几秒不算（用户根本没看到），
    // 解冻后仍有完整的 UNLOCK_MS；动效减弱 / 瞬时落位则从第一帧起算。CSS 动画也在落定时才挂上（section.is-unlocking），
    // 否则文档时间线在冻结期间照走，揭幕 / 横幅动画会在用户看到之前就播完；检测到冻结就重起一次动画
    var track = function (now) {
      if (!cinematic) return;
      var c = cinematic, coord = level.coordinate, at = stagePixel(game, coord[0], coord[1]);
      if (at && section.isConnected) c.banner.style.transform = "translate(" + at.x.toFixed(2) + "px," + at.y.toFixed(2) + "px)";
      if (!section.isConnected) { endCinematic(); return; }
      if (c.lastNow && now - c.lastNow > UNLOCK_FREEZE_MS) {
        if (c.settledAt) { c.settledAt += now - c.lastNow; section.classList.remove("is-unlocking"); void section.offsetWidth; section.classList.add("is-unlocking"); }
        clearTimeout(c.timer);
        c.timer = setTimeout(endCinematic, UNLOCK_CAP_MS);
      }
      c.lastNow = now;
      if (!c.settledAt) {
        if (!section.hasAttribute("data-pq-anim")) {
          c.settledAt = now;
          section.classList.add("is-unlocking");
          clearTimeout(c.timer);
          c.timer = setTimeout(endCinematic, UNLOCK_CAP_MS);
        }
      } else if (now - c.settledAt >= UNLOCK_MS) { endCinematic(); return; }
      c.raf = requestAnimationFrame(track);
    };
    cinematic.raf = requestAnimationFrame(track);
    return true;
  }

  function unlockState() {
    var c = cinematic, section = c && c.section;
    return {
      pending: pendingUnlock ? pendingUnlock.id : null,
      active: c ? c.id : null,
      banner: !!(c && c.banner.isConnected),
      reduced: c ? c.reduced : null,
      flying: !!(section && section.isConnected && section.hasAttribute("data-pq-anim")),
    };
  }

  /* ============================================================
   * 挂载入口
   * ============================================================ */

  var motionObserver = null; // 盯挂载根的 pq-reduced-motion 类：设置里开关动效减弱时场景原地切静态 / 动画
  var motionRoot = null;     // 即时导航回来后挂载根是新元素，观察者要跟着换
  var motionListening = false; // 系统偏好的 change 监听整页只挂一次

  function tryMount(game) {
    if (current) {
      if (current.game === game && current.section.isConnected) return;
      current.destroy();
    }
    var section = game.screen.querySelector(".pq-map");
    var viewport = section && section.querySelector(".pq-map__viewport");
    if (!viewport || !section.isConnected) return;
    if (!probeWebGL()) return; // 只有 WebGL 不可用才落回 SVG 浮雕；动效减弱只是静态 3D（Scene 构造时读 motionReduced）
    watchMotion(game);

    var token = ++mountToken;
    Promise.all([loadThree(), Promise.resolve().then(function () { return field(); })]).then(function (results) {
      if (token !== mountToken || !section.isConnected || !Map.view(game)) return null;
      var scene = new Scene(game, section, results[0], webglProbe, detectTier());
      scene.mount();
      scene.applyLayers();
      return scene;
    }).catch(function (error) {
      console.warn("[pyquest] 3D 地图不可用，已落回 SVG 大陆：", error.message);
    });
  }

  // 动效减弱的两个来源都在运行中生效、都不拆场景：设置开关 → Game#applyMotion 切根类；系统偏好 → matchMedia change
  function watchMotion(game) {
    var root = game.root;
    if (motionObserver && motionRoot === root) return;
    if (motionObserver) motionObserver.disconnect();
    motionRoot = root;
    motionObserver = new MutationObserver(function () {
      if (current && current.game.root === root) current.setReduced(motionReduced(current.game));
    });
    motionObserver.observe(root, { attributes: true, attributeFilter: ["class"] });
    if (motionListening || !motionQuery || typeof motionQuery.addEventListener !== "function") return;
    motionListening = true;
    motionQuery.addEventListener("change", function () {
      if (current) current.setReduced(motionReduced(current.game));
    });
  }

  Core.hooks.after("showMap", function (game) {
    ensureSubscriptions();
    tryMount(game);
    // 解锁演出（#68）：试炼结算武装的关卡在回到地图时演出。map.js 的 enter() 已把进图动画对准前沿
    // （= 刚解锁的关卡，1.1 s），不重复起飞；前沿不是它时才显式飞过去
    if (pendingUnlock && (pendingUnlock.game === game || pendingUnlock.game === null)) { // game 为空 = 武装时游戏还没挂上：下一次进图不论哪个实例都演
      var id = pendingUnlock.id;
      pendingUnlock = null;
      playCinematic(game, id, Map.frontier(game.state).id !== id);
    }
  });

  function round3(v) { return Math.round(v * 1000) / 1000; }
  function roundVec(v) { return [round3(v[0]), round3(v[1]), round3(v[2])]; }
  function snapshot() {
    var s = current, dpr = s.pixelRatio, cur = s.mood.current, tgt = s.mood.target, shared = s.shared, HZ = horizonColor(), H = [((HZ >> 16) & 255) / 255, ((HZ >> 8) & 255) / 255, (HZ & 255) / 255], i;
    var fogAbs = [0, 0, 0], sunAbs = [0, 0, 0];
    for (i = 0; i < 3; i++) { fogAbs[i] = H[i] * cur.fog[i]; sunAbs[i] = LIGHT_COLOR[i] * cur.sun[i]; }
    var cloudOffset = shared.uCloudOffset.value, shadow = shared.uCloudShadow.value, light = s.cloudShadowLight || [0, 0];
    var reduced = s.reduced, birds = s.birdMesh && s.birdMesh.visible ? s.birdFlocks || [] : []; // 静态模式不画鸟：报 0
    return {
      active: true,
      reduced: reduced, // 静态模式（动效减弱）：动画时钟冻结、无连续渲染循环、按需重绘
      view: s.view ? { x: s.view.x, y: s.view.y, scale: s.view.scale } : null,
      camera: {
        x: s.view ? s.view.x + s.width / (2 * s.view.scale) : 0, y: s.view ? s.view.y + s.height / (2 * s.view.scale) : 0,
        scale: s.view ? s.view.scale : 1, tilt: s.tilt, fov: FOV, dolly: s.dolly || 0, projection: "perspective",
        aspect: s.camera ? round3(s.camera.aspect) : 0, near: s.camera ? Math.round(s.camera.near) : 0, far: s.camera ? Math.round(s.camera.far) : 0,
        flying: s.flying, entryFly: s.entryFly, zScale: shared.uKz.value, parallax: { yaw: s.parallax.yaw, pitch: s.parallax.pitch },
      },
      canvas: { width: s.canvas.width, height: s.canvas.height, cssWidth: s.width, cssHeight: s.height, pixelRatio: dpr },
      paused: s.paused,
      frames: s.frames,
      fps: s.fps,
      firstFrameMs: s.firstFrameAt === undefined ? null : Math.round(s.firstFrameAt), // 导航开始 → 第一帧地形（performance.now()，毫秒）
      drawCalls: s.drawCalls,
      textures: {
        count: s.textures.length, bytes: s.textureBytesNow(),
        detail: s.texStatus ? { status: s.texStatus, files: s.texLoaded, mix: s.texMix === undefined ? 0 : Math.round(s.texMix * 100) / 100 } : null,
        sky: { status: s.skyStatus, size: s.skySize.slice() },
      },
      shadowMap: s.shadowSize,
      tier: { name: s.tier.name, source: s.tier.source, pixelRatio: dpr, shadowMap: s.shadowSize },
      layers: Object.assign({}, s.layers),
      props: s.propSummary || null,
      time: Math.round(s.time * 1000) / 1000,
      baseTexture: "terrain",
      // 地区光色（#68）：tint = 当前雾色乘数，target = 目标乘数；sun / fog = 绝对色；glow = 窗灯 / 火苗 / 熔岩的发光色
      light: {
        region: s.mood.region, mix: round3(s.mood.mix), tint: roundVec(cur.fog), target: roundVec(tgt.fog),
        sun: roundVec(sunAbs), fog: roundVec(fogAbs), glow: roundVec([shared.uGlow.value.x, shared.uGlow.value.y, shared.uGlow.value.z]), dusk: round3(cur.dusk),
      },
      // 天空（#68）：穹顶 / 云层 / 云影的当前偏移（大陆单位）与云图状态；静态模式 drift 报 0（偏移冻结）
      sky: {
        dome: !!s.skyDome, skyClouds: !!(s.skyUniforms && s.skyUniforms.uCloudAlpha.value > 0),
        texture: { status: s.skyStatus, size: s.skySize.slice() },
        clouds: { count: s.cloudMesh && s.cloudMesh.visible ? 1 : 0, offset: [round3(cloudOffset.x * CLOUD_TILE), round3(cloudOffset.y * CLOUD_TILE)], drift: reduced ? [0, 0] : CLOUD_DRIFT.slice() },
        shadow: { offset: [round3(shadow.x * CLOUD_TILE), round3(shadow.y * CLOUD_TILE)], light: [round3(light[0]), round3(light[1])], strength: round3(s.texU ? s.texU.uCloudShadowStrength.value : 0) },
        zenith: s.skyUniforms ? roundVec([s.skyUniforms.uZenith.value.r, s.skyUniforms.uZenith.value.g, s.skyUniforms.uZenith.value.b]) : null, horizon: roundVec(fogAbs),
      },
      life: {
        birds: { flocks: birds.length, count: birds.reduce(function (n, f) { return n + f.count; }, 0), centers: birds.length ? s.birdCenters() : [] },
        fireflies: s.particleGroup && s.particleGroup.visible ? s.fireflies.length : 0, smoke: s.smokeCount || 0,
      },
      water: { waves: true, foam: true, fresnel: true, riverStreaks: true, bridgeFoam: s.bridgeFoam },
      unlock: api.unlock(),
    };
  }

  var api = {
    state: function () { return current ? snapshot() : { active: false }; },
    heightAt: heightAt,
    anchorAt: function (wx, wy) { return anchorAtTilt(wx, wy, currentTilt()); },
    project: function (v) {
      if (!current) return null;
      var s = current, p = new s.THREE.Vector3(v.x, v.y, v.z).project(s.camera);
      return { x: (p.x + 1) * s.width / 2, y: (1 - p.y) * s.height / 2 };
    },
    // 把 Object3D 钉在大陆坐标上：每帧按当前俯角重算位置（道具要「出现在」某个大陆坐标处时用）
    pin: function (object, wx, wy) {
      if (!object || !isFinite(wx) || !isFinite(wy)) return false;
      api.unpin(object);
      pinned.push({ object: object, wx: wx, wy: wy });
      return true;
    },
    unpin: function (object) { var n = pinned.length; pinned = pinned.filter(function (p) { return p.object !== object; }); return pinned.length !== n; },
    // 透视总览取景（map.js overviewTarget 用）：把仿射总览平移 / 微缩到整块大陆与节点徽章都在舞台内；未挂载原样返回
    fitOverview: function (view) { return fitOverview(view, current ? current.width : STAGE.width, current ? current.height : STAGE.height); },
    // 真实 3D 大陆没有底图可换：#52 的 setBaseTexture / resetBaseTexture 垫片已随 continent.webp 一起删除（state().baseTexture 恒为 'terrain'）
    setLayer: function (name, on) {
      if (LAYER_NAMES.indexOf(name) < 0) return false;
      layerToggles[name] = !!on;
      if (current) current.applyLayers(); // 含按需重绘：静态模式下图层变化立刻上屏
      return true;
    },
    // 原地切换动效模式（静态 3D ↔ 动画），不拆场景；没有场景挂着时返回 false
    setReduced: function (on) {
      if (!current) return false;
      current.setReduced(!!on);
      return true;
    },
    // 显式旗帜锚点（旗杆脚的大陆坐标）；传非法值回到缺省的 8 面地区旗
    setFlags: function (list) {
      customFlags = Array.isArray(list) ? list.filter(function (f) { return f && isFinite(f.x) && isFinite(f.y); }) : null;
      if (current) current.rebuildAnchors();
      var fallback = Campaign.REGION_ORDER.length;
      return customFlags ? customFlags.length : fallback;
    },
    // 显式炊烟源 [x, y]；传非法值回到缺省的 3 处
    setSmokePoints: function (points) {
      customSmoke = Array.isArray(points) ? points.filter(function (p) { return p && isFinite(p[0]) && isFinite(p[1]); }) : null;
      if (current) current.rebuildAnchors();
      var fallback = 3;
      return customSmoke ? customSmoke.length : fallback;
    },
    // 解锁演出（#68）：地图正在显示就立刻演出；否则武装下一次进图。未知关卡返回 false
    playUnlock: function (id) {
      if (!Campaign.levelById(id)) return false;
      var active = window.PyQuestGame && window.PyQuestGame.active;
      var section = active && active.screen && active.screen.querySelector(".pq-map");
      if (section && section.querySelector('.pq-node[data-pq-level="' + id + '"]')) return playCinematic(active, id, true);
      pendingUnlock = { game: active || null, id: id };
      return true;
    },
    unlock: unlockState,
    destroy: function () { if (current) current.destroy(); },
    // 站点唯一的一份 three（r185 ES Modules）的加载 Promise（模块级缓存）：原生演示页（#83 native-objects.js）优先走这里，
    // 整页只请求一次 three、共用同一个模块命名空间（不挂 window.THREE 全局）；three 不可用时 reject
    loadThree: loadThree,
  };
  // active 是只读快照：用 getter 保持「离开地图即 false」的即时性
  Object.defineProperty(api, "active", { get: function () { return current !== null; }, enumerable: true });
  window.PyQuestMap3D = api;
})();
