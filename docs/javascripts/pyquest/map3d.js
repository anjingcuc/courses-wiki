/* ============================================================
 * map3d.js — PyQuestMap3D：Three.js 正交 2.5D 大陆（SVG 大陆之上的动态层 + WebGL 回退）
 *
 * ------------------------------------------------------------
 * 接缝（#52 美术工单与后续工单只依赖这里公开的东西）
 * ------------------------------------------------------------
 * 挂载
 *   hooks.after('showMap')：在 map.js 建好 .pq-map 之后运行。WebGL 可用且未开启动效减弱时，
 *   把 <canvas class="pq-map__canvas"> 插到 .pq-map__viewport 的第一个子元素——绘制在
 *   SVG 大陆（.pq-map__world）与节点叠层（.pq-map__nodes）之下；section 加 is-webgl 类
 *   （map3d.css 让 SVG 大陆 visibility:hidden，节点照旧由 map.js 定位）。
 *   任何原因不可用（WebGL 缺失 / 动效减弱 / three 加载失败 / 上下文丢失）→ 什么都不做或
 *   干净地拆掉画布，SVG 大陆留在原地：两种模式下节点屏幕位置完全一致。
 *
 * 坐标契约（与 map.js / campaign.js 共用，不另立一套）
 *   世界坐标 = 大陆底图像素坐标（2560×4320，原点左上、y 向下）。
 *   每帧读 PyQuestMap.view(game) 的精确视口 { x, y, scale }，把正交相机对成
 *   舞台像素 = ((wx − x)·scale, (wy − y)·scale)——与 map.js 投影节点的公式逐字相同。
 *   场景内部用 y 向上的 Three.js 坐标：sceneY = 4320 − wy；只在本文件内换算。
 *   节点永远由 map.js 定位，本模块只移动 3D 场景去对齐，绝不改节点。
 *
 * 公开接口 window.PyQuestMap3D
 *   active                       是否有场景挂在当前地图上（离开地图 / 即时导航销毁后为 false）
 *   state()                      诊断快照 { active, view, camera: { x, y, zoom }, canvas: { width, height,
 *                                cssWidth, cssHeight, pixelRatio }, paused, frames, layers, baseTexture,
 *                                parallax: { x, y }（舞台像素） }；未挂载时 { active: false }
 *                                baseTexture ∈ 'svg'（程序化大陆栅格，占位 / 兜底）| 'art'（#52 手绘底图）
 *                                | 'custom'（setBaseTexture 的其它图）
 *   setBaseTexture(url) → Promise<bool>   换底图。url 是 PyQuestArt.baseMapUrl 时视为「默认底图到位」
 *                                （每次进地图都会再用它，#52 的 hooks.after('showMap') 自动报）；
 *                                其它 URL 是程序化覆盖：跨进图记忆、优先于手绘底图，直到 resetBaseTexture。
 *                                加载失败 reject 并回滚，当前底图不变；返回是否已套用到当前场景
 *   resetBaseTexture() → Promise<bool>    清掉程序化覆盖，回到手绘底图（没有则回到 SVG 栅格）
 *   setLayer(name, on) → bool    开关动态层：'water' | 'clouds' | 'particles' | 'flags' | 'parallax'；
 *                                设置跨进图记忆；未知名字返回 false
 *   setFlags([{ x, y, color? }]) 自定义旗帜锚点（世界坐标 = 旗杆脚，旗面中心在脚上方 57px）；
 *                                null 回到当前底图的缺省锚点。未知底图（custom）缺省没有旗帜
 *   setSmokePoints([[x, y], …])  自定义炊烟源（烟囱口 / 火焰顶）；null 回到缺省锚点
 *   destroy()                    立即拆掉场景并落回 SVG
 *
 * 钉在底图上的装饰（旗帜 / 炊烟）按底图分锚点套（见 ANCHORS）：SVG 程序化大陆一套、#52 手绘大陆一套
 * （从 continent.webp 量得）；换底图时自动重建；未知的自定义底图不带这两种装饰，直到显式给出锚点。
 *
 * 资源纪律
 *   只懒加载站点唯一的一份 javascripts/vendor/three.min.js（r149，全局 THREE），
 *   Promise 缓存在模块级：同页反复进地图只请求一次；Three 模块脚本本身只执行一次。
 *   销毁：取消动画帧、断开全部 observer、移除监听、dispose 几何体 / 材质 / 贴图、
 *   renderer.dispose()、renderer.forceContextLoss()、移除画布。
 *   document.hidden 或舞台离屏（IntersectionObserver）时暂停渲染，回来再继续。
 * ============================================================ */
(function () {
  "use strict";

  var Core = window.PyQuestCore;
  var Campaign = window.PyQuestCampaign;
  var Map = window.PyQuestMap;
  if (!Core || !Campaign || !Map) { console.error("[pyquest] core.js / campaign.js / map.js 未加载"); return; }

  var WORLD = Campaign.WORLD;
  var THREE_URL = "javascripts/vendor/three.min.js";
  var MAX_PIXEL_RATIO = 1.5;
  var PARALLAX_PX = 12; // 指针视差：浮层最多偏移的舞台像素
  var LAYER_NAMES = ["water", "clouds", "particles", "flags", "parallax"];
  var SEA_COLOR = 0x8fcbd6; // 清屏色 = SVG 海色：首帧贴图上传前也不露白

  // 钉在底图上的装饰锚点（世界坐标），按底图分套：
  //   svg —— map.js 程序化大陆：镜像 castle / watchtower / spireTower / triumphArch 的 flag() 位置与烟囱口 / 火焰顶
  //   art —— #52 手绘大陆 continent.webp：按原图量得，旗杆脚按「旗面中心在脚上方 57px」反推
  // 旗帜 { x, y, color } 的 y 是旗杆脚；炊烟 [x, y] 是烟囱口 / 火焰顶。未知底图（custom）没有锚点：旗帜与炊烟
  // 隐藏，直到 setFlags / setSmokePoints 显式给出。
  var ANCHORS = {
    svg: {
      flags: [
        { x: 1792, y: 3084, color: "#6b3fa0" }, { x: 1968, y: 3084, color: "#e3a33b" },
        { x: 1750, y: 1716, color: "#5a6b7a" }, { x: 2280, y: 1042, color: "#19b3b3" },
        { x: 2216, y: 250, color: "#e3a33b" }, { x: 2384, y: 250, color: "#b23a3a" },
      ],
      smoke: [[880, 3972], [1350, 3416], [1487, 3666]],
    },
    art: {
      flags: [
        { x: 1785, y: 3033, color: "#6b3fa0" }, { x: 1962, y: 3039, color: "#6b3fa0" },
        { x: 1737, y: 1692, color: "#5a6b8a" }, { x: 2275, y: 1022, color: "#2aa8b8" },
        { x: 1882, y: 288, color: "#3d86cc" }, { x: 2005, y: 286, color: "#3d86cc" },
      ],
      smoke: [[892, 3865], [1357, 3300], [1512, 3555]],
    },
  };

  var threePromise = null;   // 模块级：同一页面只请求一次 three.min.js
  var webglProbe = null;     // null = 未探测；{ ok, isWebGL2, maxTextureSize }
  var current = null;        // 当前挂载的场景
  var mountToken = 0;        // 异步挂载的过期令牌
  var artUrl = null;         // #52 PyQuestArt 探测到的手绘底图（每次进地图都会再报一次；不算覆盖）
  var baseOverride = null;   // setBaseTexture 的程序化底图：跨进图记忆，优先于手绘底图，直到 resetBaseTexture
  var customFlags = null;    // setFlags 显式指定的旗帜（任何底图都沿用）
  var customSmoke = null;    // setSmokePoints 显式指定的炊烟源
  var layerToggles = {};     // setLayer 的跨进图记忆（缺省全开）

  function layerOn(name) { return layerToggles[name] !== false; }

  /* ---------- WebGL 探测：先于下载 three，省掉无 WebGL 用户的 600 KB ---------- */

  function probeWebGL() {
    if (webglProbe) return webglProbe.ok;
    var probe = { ok: false, isWebGL2: false, maxTextureSize: 0 };
    try {
      var canvas = document.createElement("canvas");
      var gl = canvas.getContext("webgl2") || canvas.getContext("webgl");
      if (gl) {
        probe.ok = true;
        probe.isWebGL2 = typeof WebGL2RenderingContext !== "undefined" && gl instanceof WebGL2RenderingContext;
        probe.maxTextureSize = gl.getParameter(gl.MAX_TEXTURE_SIZE) || 0;
        var lose = gl.getExtension("WEBGL_lose_context");
        if (lose) lose.loseContext(); // 探测用的上下文立刻归还，不占浏览器的上下文配额
      }
    } catch (error) { /* getContext 抛错等价于不可用 */ }
    webglProbe = probe;
    return probe.ok;
  }

  /* ---------- 懒加载唯一的 three.min.js ---------- */

  function loadThree() {
    if (threePromise) return threePromise;
    threePromise = new Promise(function (resolve, reject) {
      if (window.THREE && window.THREE.WebGLRenderer) { resolve(window.THREE); return; }
      var root = Core.siteRoot || "";
      if (!root) { reject(new Error("PyQuestCore.siteRoot 为空")); return; }
      var script = document.createElement("script");
      script.src = root + THREE_URL;
      script.onload = function () {
        script.remove();
        if (window.THREE && window.THREE.WebGLRenderer) resolve(window.THREE);
        else { threePromise = null; reject(new Error("three.min.js 没有暴露 THREE.WebGLRenderer")); }
      };
      script.onerror = function () { script.remove(); threePromise = null; reject(new Error("three.min.js 加载失败")); };
      document.head.appendChild(script);
    });
    return threePromise;
  }

  /* ---------- 贴图工具 ---------- */

  function filterTexture(THREE, texture, probe) {
    texture.magFilter = THREE.LinearFilter;
    // WebGL2 允许非 2 次幂贴图生成 mipmap（总览缩小时线条不发毛）；WebGL1 只能线性过滤
    if (probe.isWebGL2) { texture.minFilter = THREE.LinearMipmapLinearFilter; texture.generateMipmaps = true; }
    else { texture.minFilter = THREE.LinearFilter; texture.generateMipmaps = false; }
    texture.wrapS = texture.wrapT = THREE.ClampToEdgeWrapping;
    texture.needsUpdate = true;
    return texture;
  }

  function disposeTexture(texture) { if (texture) texture.dispose(); }

  // 递归释放：几何体 / 材质 / 贴图各 dispose 一次（共享对象用 Set 去重）；
  // keep 里的贴图仍被树外对象共用（软点 / 云团贴图），子树重建时跳过
  function disposeTree(root, keep) {
    var geometries = new Set(), materials = new Set(), textures = new Set();
    function textureOf(material) {
      if (material.map) textures.add(material.map);
      if (material.uniforms) {
        if (material.uniforms.map) textures.add(material.uniforms.map.value);
        if (material.uniforms.mask) textures.add(material.uniforms.mask.value);
      }
    }
    root.traverse(function (node) {
      // Sprite 共用 three 内部的一份几何体，不能替它 dispose
      if (node.geometry && !node.isSprite) geometries.add(node.geometry);
      var mat = node.material;
      if (!mat) return;
      (Array.isArray(mat) ? mat : [mat]).forEach(function (m) { materials.add(m); textureOf(m); });
    });
    geometries.forEach(function (g) { g.dispose(); });
    materials.forEach(function (m) { m.dispose(); });
    textures.forEach(function (t) { if (!keep || !keep.has(t)) t.dispose(); });
  }

  // 海面遮罩：buildContinentSvg 的岛屿轮廓之内涂黑（陆地，不起浪），之外留白。
  // 与节点共用同一坐标；1/4 分辨率足够（线性过滤自然羽化边缘）
  function buildIslandMask() {
    return new Promise(function (resolve) {
      var canvas = document.createElement("canvas");
      canvas.width = Math.round(WORLD.width / 4);
      canvas.height = Math.round(WORLD.height / 4);
      var ctx = canvas.getContext("2d");
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      try {
        var outline = Map.buildContinentSvg(document).querySelector("clipPath path");
        if (outline) {
          ctx.save();
          ctx.scale(0.25, 0.25);
          ctx.fillStyle = "#000000";
          ctx.fill(new Path2D(outline.getAttribute("d")));
          ctx.restore();
        }
      } catch (error) { /* 没拿到轮廓就只按颜色判定海面 */ }
      resolve(canvas);
    });
  }

  // 程序化大陆 → 离屏 SVG → <img> → 2D canvas → CanvasTexture（map.js 头注释约定的路径）。
  // 云层交给精灵层，贴图里不再烘焙静态云。
  function rasterizeContinent(scale) {
    return new Promise(function (resolve, reject) {
      var svg = Map.buildContinentSvg(document);
      var clouds = svg.querySelector(".pq-clouds");
      if (clouds) clouds.remove();
      var width = Math.round(WORLD.width * scale), height = Math.round(WORLD.height * scale);
      var xml = new XMLSerializer().serializeToString(svg);
      var blob = new Blob([xml], { type: "image/svg+xml;charset=utf-8" });
      var url = URL.createObjectURL(blob);
      var img = new Image();
      img.onload = function () {
        URL.revokeObjectURL(url);
        var canvas = document.createElement("canvas");
        canvas.width = width; canvas.height = height;
        var ctx = canvas.getContext("2d");
        ctx.drawImage(img, 0, 0, width, height);
        resolve(canvas);
      };
      img.onerror = function () { URL.revokeObjectURL(url); reject(new Error("SVG 大陆栅格化失败")); };
      img.src = url;
    });
  }

  function loadImage(url) {
    return new Promise(function (resolve, reject) {
      var img = new Image();
      img.crossOrigin = "anonymous"; // 同源无影响；跨域贴图必须 CORS 干净才能上传 GPU
      img.onload = function () { resolve(img); };
      img.onerror = function () { reject(new Error("底图加载失败: " + url)); };
      img.src = url;
    });
  }

  // 固定种子的装饰随机：动态层外观可复现，不消耗玩家档案的 rngState（同 map.js）
  function mulberry32(seed) {
    return function () {
      seed = (seed + 0x6D2B79F5) >>> 0;
      var t = seed;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // 软圆点 / 云团贴图：canvas 2D 径向渐变，无外部资源
  function softTexture(THREE, draw, size) {
    var canvas = document.createElement("canvas");
    canvas.width = canvas.height = size;
    draw(canvas.getContext("2d"), size);
    var texture = new THREE.CanvasTexture(canvas);
    texture.minFilter = THREE.LinearFilter;
    texture.generateMipmaps = false;
    return texture;
  }

  function drawDot(ctx, size) {
    var g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    g.addColorStop(0, "rgba(255,255,255,1)");
    g.addColorStop(0.35, "rgba(255,255,255,0.85)");
    g.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
  }

  function drawCloud(ctx, size) {
    // 几团重叠的软圆合成一朵云：中心实、边缘透
    var puffs = [[0.5, 0.55, 0.3], [0.32, 0.6, 0.22], [0.68, 0.62, 0.22], [0.42, 0.42, 0.2], [0.6, 0.44, 0.18]];
    puffs.forEach(function (p) {
      var g = ctx.createRadialGradient(p[0] * size, p[1] * size, 0, p[0] * size, p[1] * size, p[2] * size);
      g.addColorStop(0, "rgba(255,255,255,0.95)");
      g.addColorStop(0.6, "rgba(255,255,255,0.55)");
      g.addColorStop(1, "rgba(255,255,255,0)");
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, size, size);
    });
  }

  /* ============================================================
   * 场景
   * ============================================================ */

  // baseSource ∈ 'svg'（程序化大陆栅格）| 'art'（#52 手绘底图）| 'custom'（setBaseTexture 的其它图）；
  // baseImage 是对应的 <canvas> / <img>，maskCanvas 是海面遮罩
  function Scene(game, section, THREE, probe, baseSource, baseImage, maskCanvas) {
    this.game = game;
    this.section = section;
    this.THREE = THREE;
    this.probe = probe;
    this.destroyed = false;
    this.paused = false;
    this.inView = true;
    this.raf = 0;
    this.frames = 0;
    this.time = 0;
    this.lastTime = 0;
    this.view = null;
    this.width = 0;
    this.height = 0;
    this.baseSource = baseSource;
    this.parallax = { x: 0, y: 0, tx: 0, ty: 0 };
    this.layers = {};
    this.baseImage = baseImage;
    this.maskCanvas = maskCanvas;
    this.onLoop = this.loop.bind(this);
    this.onVisibility = this.updateRunning.bind(this);
    this.onPointerMove = this.pointerMove.bind(this);
    this.onPointerLeave = this.pointerLeave.bind(this);
    this.onContextLost = this.contextLost.bind(this);
  }

  Scene.prototype.mount = function () {
    var self = this, THREE = this.THREE, section = this.section;
    var viewport = section.querySelector(".pq-map__viewport");

    var canvas = document.createElement("canvas");
    canvas.className = "pq-map__canvas";
    canvas.setAttribute("role", "img");
    canvas.setAttribute("aria-label", "奇幻大陆三维渲染：云影漂移、水面流动、旗帜飘动");
    viewport.insertBefore(canvas, viewport.firstChild);
    this.canvas = canvas;

    var renderer;
    try {
      renderer = new THREE.WebGLRenderer({ canvas: canvas, antialias: false, alpha: false, powerPreference: "low-power" });
    } catch (error) {
      canvas.remove(); // 探测通过但真正建上下文仍可能失败（配额耗尽等）：不留孤儿画布
      throw error;
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, MAX_PIXEL_RATIO));
    renderer.setClearColor(SEA_COLOR, 1);
    this.renderer = renderer;

    var scene = new THREE.Scene();
    this.scene = scene;
    this.camera = new THREE.OrthographicCamera(1, 1, 1, 1, 1, 2000);
    this.camera.position.z = 500;
    this.baseGroup = new THREE.Group();      // 与 SVG 契约锁死的层：底图 + 水面 + 旗帜
    this.floatGroup = new THREE.Group();     // 浮层：云影 + 粒子——吃指针视差
    scene.add(this.baseGroup);
    scene.add(this.floatGroup);

    this.geometry = new THREE.PlaneGeometry(WORLD.width, WORLD.height);
    this.baseTexture = filterTexture(THREE, new THREE.Texture(this.baseImage), this.probe);
    this.baseMaterial = new THREE.MeshBasicMaterial({ map: this.baseTexture });
    this.baseMesh = new THREE.Mesh(this.geometry, this.baseMaterial);
    this.baseMesh.position.set(WORLD.width / 2, WORLD.height / 2, 0);
    this.baseGroup.add(this.baseMesh);
    this.buildLayers();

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

    this.layout();
    this.syncView(true);
    this.renderer.render(this.scene, this.camera);
    section.classList.add("is-webgl");
    current = this;
    this.updateRunning();
    return this;
  };

  Scene.prototype.layout = function () {
    if (this.destroyed) return;
    var width = this.section.clientWidth, height = this.section.clientHeight;
    if (!width || !height) return;
    this.width = width;
    this.height = height;
    this.renderer.setSize(width, height, false); // 画布由 CSS 铺满视口，不写内联宽高
    // 正交相机以视口中心为原点（left/right/top/bottom 关于 0 对称）：相机位置就是视口中心
    this.camera.left = -width / 2;
    this.camera.right = width / 2;
    this.camera.top = height / 2;
    this.camera.bottom = -height / 2;
    this.camera.updateProjectionMatrix();
    this.syncView(true);
  };

  // 把相机对成 map.js 的视口：舞台像素 = ((wx − x)·scale, (wy − y)·scale)。
  // 相机 zoom = scale，位置 = 视口中心的世界坐标（场景 y 向上：sceneY = 4320 − wy）
  Scene.prototype.syncView = function (force) {
    var v = Map.view(this.game);
    if (!v) { this.destroy(); return; }
    var last = this.view;
    if (!force && last && last.x === v.x && last.y === v.y && last.scale === v.scale) return;
    this.view = { x: v.x, y: v.y, scale: v.scale };
    this.camera.zoom = v.scale;
    this.camera.position.set(v.x + this.width / (2 * v.scale), WORLD.height - v.y - this.height / (2 * v.scale), 500);
    this.camera.updateProjectionMatrix();
  };

  /* ---------- 动态层：水面 shader / 云影精灵 / 萤火与炊烟 / 旗帜 ---------- */

  var WATER_VERT = "varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }";
  // 海面判定 = 岛屿轮廓之外（遮罩为白）∧ 偏青蓝的像素（b 高于 r）。只靠颜色会把手绘底图里蓝色的
  // 港口陆地也当成海，所以先按轮廓排除陆地；沙滩 / 浪花不偏蓝，自然不起浪。
  // 两组成对相乘的正弦做出缓慢游动的亮斑，time uniform 推进
  var WATER_FRAG = [
    "uniform sampler2D map; uniform sampler2D mask; uniform float time; varying vec2 vUv;",
    "void main() {",
    "  vec4 base = texture2D(map, vUv);",
    "  float sea = texture2D(mask, vUv).r * smoothstep(8.0, 24.0, (base.b - base.r) * 255.0);",
    "  float a = sin(vUv.x * 300.0 + vUv.y * 140.0 + time * 0.9) * sin(vUv.y * 180.0 - vUv.x * 90.0 - time * 0.7);",
    "  float b = sin((vUv.x * 0.6 - vUv.y) * 160.0 + time * 1.3);",
    "  float wave = smoothstep(0.55, 1.0, a * 0.5 + 0.5) * 0.6 + smoothstep(0.75, 1.0, b * 0.5 + 0.5) * 0.4;",
    "  gl_FragColor = vec4(0.93, 0.98, 1.0, wave * sea * 0.42);",
    "}",
  ].join("\n");

  // 旗帜：三角 Pennant（旗杆在 x=0，尖端在 x=FLAG_W）；顶点沿旗面上下摆动，离旗杆越远摆幅越大
  var FLAG_W = 50, FLAG_H = 32;
  var FLAG_VERT = [
    "uniform float time; uniform float offset; varying vec2 vPos;",
    "void main() {",
    "  float u = position.x / " + FLAG_W.toFixed(1) + ";",
    "  vPos = position.xy;",
    "  vec3 p = position;",
    "  p.y += sin(u * 6.0 - time * 5.0 + offset) * 3.0 * u;",
    "  p.x -= (1.0 - cos(u * 6.0 - time * 5.0 + offset)) * 1.5 * u;",
    "  gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);",
    "}",
  ].join("\n");
  var FLAG_FRAG = [
    "uniform vec3 color; uniform float time; uniform float offset; varying vec2 vPos;",
    "void main() {",
    "  float u = vPos.x / " + FLAG_W.toFixed(1) + ";",
    "  if (abs(vPos.y) > " + (FLAG_H / 2).toFixed(1) + " * (1.0 - u)) discard;", // 裁成三角旗
    "  float shade = 0.86 + 0.14 * cos(u * 6.0 - time * 5.0 + offset);",
    "  gl_FragColor = vec4(color * shade, 1.0);",
    "}",
  ].join("\n");

  Scene.prototype.buildLayers = function () {
    var THREE = this.THREE, rnd = mulberry32(20261202);
    var i, x, y;

    // 水面：与底图同一几何体贴一层，只在岛屿轮廓外的海色像素上叠流动亮斑
    this.maskTexture = new THREE.CanvasTexture(this.maskCanvas);
    this.maskTexture.minFilter = THREE.LinearFilter;
    this.maskTexture.generateMipmaps = false;
    this.waterMaterial = new THREE.ShaderMaterial({
      uniforms: { map: { value: this.baseTexture }, mask: { value: this.maskTexture }, time: { value: 0 } },
      vertexShader: WATER_VERT, fragmentShader: WATER_FRAG,
      transparent: true, depthWrite: false, depthTest: false,
    });
    this.waterMesh = new THREE.Mesh(this.geometry, this.waterMaterial);
    this.waterMesh.position.set(WORLD.width / 2, WORLD.height / 2, 1);
    this.baseGroup.add(this.waterMesh);

    // 云影：软云团贴图的精灵，自西向东慢漂，飘出大陆从另一侧回来
    this.cloudTexture = softTexture(THREE, drawCloud, 128);
    this.clouds = [];
    this.cloudGroup = new THREE.Group();
    for (i = 0; i < 10; i++) {
      var w = 520 + rnd() * 420;
      var sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.cloudTexture, transparent: true, opacity: 0.5 + rnd() * 0.3, depthWrite: false, depthTest: false }));
      sprite.scale.set(w, w * 0.5, 1);
      sprite.position.set(rnd() * WORLD.width, rnd() * WORLD.height, 40);
      sprite.userData.speed = 10 + rnd() * 14;
      this.clouds.push(sprite);
      this.cloudGroup.add(sprite);
    }
    this.floatGroup.add(this.cloudGroup);

    // 萤火：岛内随机散布的点精灵，各自呼吸明暗并绕小圈游走
    var count = 70;
    var positions = new Float32Array(count * 3), colors = new Float32Array(count * 3);
    this.fireflies = [];
    for (i = 0; i < count; i++) {
      do { x = 200 + rnd() * 2160; y = 300 + rnd() * 3800; } while (!inIsland(x, y));
      positions[i * 3] = x; positions[i * 3 + 1] = WORLD.height - y; positions[i * 3 + 2] = 30;
      this.fireflies.push({ x: x, y: WORLD.height - y, phase: rnd() * Math.PI * 2, speed: 0.8 + rnd() * 1.2 });
    }
    var pointsGeometry = new THREE.BufferGeometry();
    pointsGeometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    pointsGeometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
    this.dotTexture = softTexture(THREE, drawDot, 64);
    this.fireflyMaterial = new THREE.PointsMaterial({ map: this.dotTexture, size: 16, sizeAttenuation: true, transparent: true, depthWrite: false, depthTest: false, vertexColors: true, blending: THREE.AdditiveBlending });
    this.firefliesMesh = new THREE.Points(pointsGeometry, this.fireflyMaterial);
    this.particleGroup = new THREE.Group();
    this.particleGroup.add(this.firefliesMesh);
    this.floatGroup.add(this.particleGroup);

    this.buildSmoke();
    this.buildFlags();
  };

  // 当前底图对应的锚点套；custom（未知底图）没有锚点
  Scene.prototype.anchorSet = function () { return ANCHORS[this.baseSource] || null; };

  // 炊烟：每个烟源三缕，上升、放大、变淡后从头再来（烟源 = 当前底图的烟囱口 / 火焰顶，或 setSmokePoints）
  Scene.prototype.buildSmoke = function () {
    var THREE = this.THREE;
    var points = customSmoke || (this.anchorSet() ? this.anchorSet().smoke : []);
    this.smokeGroup = new THREE.Group();
    this.smoke = [];
    points.forEach(function (at) {
      for (var k = 0; k < 3; k++) {
        var puff = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.dotTexture, color: 0xe6e0d4, transparent: true, opacity: 0, depthWrite: false, depthTest: false }));
        puff.position.set(at[0], WORLD.height - at[1], 30);
        puff.userData = { x: at[0], y: WORLD.height - at[1], phase: k / 3 };
        this.smoke.push(puff);
        this.smokeGroup.add(puff);
      }
    }, this);
    this.floatGroup.add(this.smokeGroup);
  };

  // 旗帜：当前底图的旗杆脚（或 setFlags）
  Scene.prototype.buildFlags = function () {
    var THREE = this.THREE;
    var specs = customFlags || (this.anchorSet() ? this.anchorSet().flags : []);
    this.flagGroup = new THREE.Group();
    this.flagMaterials = [];
    specs.forEach(function (spec, index) {
      var geometry = new THREE.PlaneGeometry(FLAG_W, FLAG_H, 12, 4);
      geometry.translate(FLAG_W / 2, 0, 0); // 旗杆侧贴在 x=0
      var material = new THREE.ShaderMaterial({
        uniforms: { color: { value: new THREE.Color(spec.color || "#e3a33b") }, time: { value: 0 }, offset: { value: index * 1.3 } },
        vertexShader: FLAG_VERT, fragmentShader: FLAG_FRAG,
      });
      var mesh = new THREE.Mesh(geometry, material);
      // 世界坐标 (x, y) 是旗杆脚；旗面中心在杆顶上方 57 → y 向下的世界里是 y − 57
      mesh.position.set(spec.x, WORLD.height - spec.y + 57, 20);
      this.flagMaterials.push(material);
      this.flagGroup.add(mesh);
    }, this);
    this.baseGroup.add(this.flagGroup); // 旗帜钉在据点上：跟底图锁死，不吃视差
  };

  // 换底图 / 换锚点后重建钉在底图上的两层（软点贴图仍被萤火共用，跳过释放）
  Scene.prototype.rebuildAnchors = function () {
    var keep = new Set([this.dotTexture]);
    if (this.flagGroup) { disposeTree(this.flagGroup, keep); this.baseGroup.remove(this.flagGroup); this.flagGroup = null; }
    if (this.smokeGroup) { disposeTree(this.smokeGroup, keep); this.floatGroup.remove(this.smokeGroup); this.smokeGroup = null; this.smoke = []; }
    this.buildSmoke();
    this.buildFlags();
    this.applyLayers();
  };

  // 粗略的岛内判定（椭圆）：萤火只落在陆地上
  function inIsland(x, y) {
    var dx = (x - 1280) / 1050, dy = (y - 2200) / 1900;
    return dx * dx + dy * dy < 1;
  }

  Scene.prototype.animate = function (dt) {
    var time = this.time, i;
    this.waterMaterial.uniforms.time.value = time;
    for (i = 0; i < this.flagMaterials.length; i++) this.flagMaterials[i].uniforms.time.value = time;

    for (i = 0; i < this.clouds.length; i++) {
      var cloud = this.clouds[i], half = cloud.scale.x / 2;
      cloud.position.x += cloud.userData.speed * dt;
      if (cloud.position.x - half > WORLD.width) cloud.position.x -= WORLD.width + cloud.scale.x;
    }

    // 萤火：位置小幅游走 + 颜色呼吸（暖黄绿）
    var attr = this.firefliesMesh.geometry.attributes.position, col = this.firefliesMesh.geometry.attributes.color;
    for (i = 0; i < this.fireflies.length; i++) {
      var fly = this.fireflies[i], t = time * fly.speed + fly.phase;
      attr.array[i * 3] = fly.x + Math.sin(t * 0.31) * 24;
      attr.array[i * 3 + 1] = fly.y + Math.cos(t * 0.23) * 18;
      var glow = 0.35 + 0.65 * (0.5 + 0.5 * Math.sin(t * 2.1));
      col.array[i * 3] = 0.85 * glow; col.array[i * 3 + 1] = 1.0 * glow; col.array[i * 3 + 2] = 0.35 * glow;
    }
    attr.needsUpdate = true;
    col.needsUpdate = true;

    for (i = 0; i < this.smoke.length; i++) {
      var puff = this.smoke[i], u = puff.userData, p = (time * 0.22 + u.phase) % 1;
      puff.position.set(u.x + p * 26, u.y + p * 110, 30);
      puff.scale.set(40 + p * 90, 40 + p * 90, 1);
      puff.material.opacity = p < 0.1 ? p * 5 * 0.45 : (1 - p) / 0.9 * 0.45;
    }

    // 指针视差：浮层最多偏移 ±12 舞台像素（按当前缩放换算成世界单位），平滑跟随
    var p = this.parallax, k = Math.min(1, dt * 6);
    p.x += (p.tx - p.x) * k;
    p.y += (p.ty - p.y) * k;
    var scale = this.view ? this.view.scale : 1;
    this.floatGroup.position.set(p.x * PARALLAX_PX / scale, -p.y * PARALLAX_PX / scale, 0);
  };

  Scene.prototype.loop = function (now) {
    if (this.destroyed) return;
    if (!this.section.isConnected) { this.destroy(); return; }
    if (Core.isReducedMotion(this.game.state)) { this.destroy(); return; } // 中途开启动效减弱：落回 SVG
    this.raf = requestAnimationFrame(this.onLoop);
    var dt = this.lastTime ? Math.min(0.1, (now - this.lastTime) / 1000) : 0;
    this.lastTime = now;
    this.time += dt;
    this.syncView(false);
    this.animate(dt);
    this.renderer.render(this.scene, this.camera);
    this.frames++;
  };

  Scene.prototype.pause = function () {
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.paused = true;
  };

  Scene.prototype.resume = function () {
    if (this.destroyed || this.raf) return;
    this.paused = false;
    this.lastTime = 0;
    this.raf = requestAnimationFrame(this.onLoop);
  };

  Scene.prototype.updateRunning = function () {
    if (this.destroyed) return;
    if (document.hidden || !this.inView) this.pause(); else this.resume();
  };

  Scene.prototype.contextLost = function (event) {
    event.preventDefault();
    this.destroy(); // 上下文丢了不硬撑：拆画布落回 SVG，主线流程不受影响
  };

  /* ---------- 指针视差（只动浮层，不动底图，更不动节点） ---------- */

  Scene.prototype.pointerMove = function (event) {
    if (!layerOn("parallax")) return;
    var rect = this.section.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    this.parallax.tx = ((event.clientX - rect.left) / rect.width) * 2 - 1;
    this.parallax.ty = ((event.clientY - rect.top) / rect.height) * 2 - 1;
  };
  Scene.prototype.pointerLeave = function () { this.parallax.tx = 0; this.parallax.ty = 0; };

  /* ---------- 底图 / 图层 ---------- */

  Scene.prototype.applyBaseTexture = function (url) {
    var self = this, THREE = this.THREE;
    return loadImage(url).then(function (img) {
      if (self.destroyed) return false;
      self.swapBase(new THREE.Texture(img), baseKindFor(url));
      return true;
    });
  };

  // 底图换成程序化 SVG 大陆的栅格（resetBaseTexture 且没有手绘底图时）
  Scene.prototype.applySvgBase = function () {
    var self = this, THREE = this.THREE;
    var limit = self.probe.maxTextureSize || WORLD.height;
    return rasterizeContinent(Math.min(1, limit / WORLD.height, limit / WORLD.width)).then(function (canvas) {
      if (self.destroyed) return false;
      self.swapBase(new THREE.Texture(canvas), "svg");
      return true;
    });
  };

  Scene.prototype.swapBase = function (texture, kind) {
    filterTexture(this.THREE, texture, this.probe);
    this.baseMaterial.map = texture;
    this.baseMaterial.needsUpdate = true;
    this.waterMaterial.uniforms.map.value = texture;
    disposeTexture(this.baseTexture);
    this.baseTexture = texture;
    this.baseSource = kind;
    this.rebuildAnchors(); // 旗帜 / 炊烟跟着底图换锚点
    this.renderer.render(this.scene, this.camera);
  };

  Scene.prototype.applyLayers = function () {
    var self = this;
    LAYER_NAMES.forEach(function (name) { self.layers[name] = layerOn(name); });
    if (this.waterMesh) this.waterMesh.visible = this.layers.water;
    if (this.cloudGroup) this.cloudGroup.visible = this.layers.clouds;
    if (this.particleGroup) this.particleGroup.visible = this.layers.particles;
    if (this.smokeGroup) this.smokeGroup.visible = this.layers.particles;
    if (this.flagGroup) this.flagGroup.visible = this.layers.flags;
    if (!this.layers.parallax) { this.parallax.tx = 0; this.parallax.ty = 0; this.parallax.x = 0; this.parallax.y = 0; this.floatGroup.position.set(0, 0, 0); }
  };

  function baseKindFor(url) {
    return window.PyQuestArt && url === window.PyQuestArt.baseMapUrl ? "art" : "custom";
  }

  /* ---------- 销毁 ---------- */

  Scene.prototype.destroy = function () {
    if (this.destroyed) return;
    this.destroyed = true;
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = 0;
    if (this.resize) this.resize.disconnect();
    if (this.intersection) this.intersection.disconnect();
    if (this.detach) this.detach.disconnect();
    document.removeEventListener("visibilitychange", this.onVisibility);
    if (this.viewport) {
      this.viewport.removeEventListener("pointermove", this.onPointerMove);
      this.viewport.removeEventListener("pointerleave", this.onPointerLeave);
    }
    if (this.canvas) this.canvas.removeEventListener("webglcontextlost", this.onContextLost);
    if (this.scene) disposeTree(this.scene);
    if (this.renderer) {
      this.renderer.dispose();
      this.renderer.forceContextLoss(); // 释放 WebGL 上下文本身：反复进图不占上下文配额
    }
    if (this.canvas && this.canvas.parentNode) this.canvas.parentNode.removeChild(this.canvas);
    this.section.classList.remove("is-webgl");
    if (current === this) current = null;
  };

  /* ============================================================
   * 挂载入口
   * ============================================================ */

  var motionObserver = null; // 盯挂载根的 pq-reduced-motion 类：设置里开关动效减弱时原地换渲染方式
  var motionRoot = null;     // 即时导航回来后挂载根是新元素，观察者要跟着换

  function tryMount(game) {
    if (current) {
      if (current.game === game && current.section.isConnected) return;
      current.destroy();
    }
    var section = game.screen.querySelector(".pq-map");
    var viewport = section && section.querySelector(".pq-map__viewport");
    if (!viewport || !section.isConnected) return;
    if (Core.isReducedMotion(game.state)) return; // 系统偏好或用户开关：SVG 版
    if (!probeWebGL()) return;
    watchMotion(game);

    var token = ++mountToken;
    // 底图优先级：程序化覆盖 > #52 手绘底图 > 程序化 SVG 大陆栅格（占位 / 资产缺失时的兜底）
    function currentBaseUrl() { return baseOverride || artUrl || (window.PyQuestArt && window.PyQuestArt.baseMapUrl) || null; }
    Promise.all([loadThree(), buildIslandMask()]).then(function (results) {
      var THREE = results[0], mask = results[1];
      if (token !== mountToken || !section.isConnected) return null;
      // three 与遮罩就绪后再看一眼底图：#52 的探测（Image 加载）常在这一步途中完成
      var override = baseOverride, baseUrl = override || currentBaseUrl();
      return (baseUrl ? loadImage(baseUrl).catch(function () { return null; }) : Promise.resolve(null)).then(function (img) {
        if (token !== mountToken || !section.isConnected) return null;
        if (!img && override === baseOverride) baseOverride = null; // 覆盖图已不可达：别每次进图都去拉
        var source = img;
        if (!source) {
          // 贴图边长不得超过 GPU 上限：按需整体缩小（保持 2560:4320 比例）
          var limit = webglProbe.maxTextureSize || WORLD.height;
          source = rasterizeContinent(Math.min(1, limit / WORLD.height, limit / WORLD.width));
        }
        return Promise.resolve(source).then(function (image) {
          if (token !== mountToken || !section.isConnected || !Map.view(game)) return null;
          var scene = new Scene(game, section, THREE, webglProbe, img ? (override ? "custom" : "art") : "svg", image, mask);
          scene.mount();
          scene.applyLayers();
          return scene;
        });
      });
    }).then(function (scene) {
      // 探测在挂载途中才完成：setBaseTexture 当时没有场景可套，这里补一次
      var late = scene && scene.baseSource === "svg" ? currentBaseUrl() : null;
      if (late) scene.applyBaseTexture(late).catch(function (error) { console.warn("[pyquest] 3D 地图底图换图失败", error.message); });
    }).catch(function (error) {
      console.warn("[pyquest] 3D 地图不可用，已落回 SVG 大陆：", error.message);
    });
  }

  function watchMotion(game) {
    var root = game.root;
    if (motionObserver && motionRoot === root) return;
    if (motionObserver) motionObserver.disconnect();
    motionRoot = root;
    motionObserver = new MutationObserver(function () {
      if (root.classList.contains("pq-reduced-motion")) {
        mountToken++; // 作废还在路上的异步挂载
        if (current) current.destroy();
        return;
      }
      var active = window.PyQuestGame && window.PyQuestGame.active;
      if (active && active.current === "showMap") tryMount(active);
    });
    motionObserver.observe(root, { attributes: true, attributeFilter: ["class"] });
  }

  Core.hooks.after("showMap", function (game) { tryMount(game); });

  var api = {
    state: function () {
      if (!current) return { active: false };
      var s = current, dpr = s.renderer.getPixelRatio();
      return {
        active: true,
        view: s.view ? { x: s.view.x, y: s.view.y, scale: s.view.scale } : null,
        camera: { x: s.camera.position.x, y: s.camera.position.y, zoom: s.camera.zoom },
        canvas: { width: s.canvas.width, height: s.canvas.height, cssWidth: s.width, cssHeight: s.height, pixelRatio: dpr },
        paused: s.paused,
        frames: s.frames,
        layers: Object.assign({}, s.layers),
        baseTexture: s.baseSource,
        parallax: { x: s.parallax.x * PARALLAX_PX, y: s.parallax.y * PARALLAX_PX },
      };
    },
    setBaseTexture: function (url) {
      // 手绘底图（PyQuestArt.baseMapUrl）是「默认底图到位」，不算程序化覆盖；其它 URL 是覆盖：
      // 跨进图记忆、优先于手绘底图，直到 resetBaseTexture。加载失败回滚并 reject。
      var isDefault = !!(window.PyQuestArt && url === window.PyQuestArt.baseMapUrl);
      var previous = baseOverride;
      if (isDefault) artUrl = url; else baseOverride = url;
      var rollback = function (error) { if (!isDefault && baseOverride === url) baseOverride = previous; throw error; };
      if (!current) return loadImage(url).then(function () { return isDefault; }, rollback); // 未挂载：先验证可达
      if (isDefault && baseOverride) return Promise.resolve(false); // 程序化底图优先，默认图只记下
      return current.applyBaseTexture(url).catch(rollback);
    },
    resetBaseTexture: function () {
      baseOverride = null;
      if (!current) return true;
      var next = artUrl || (window.PyQuestArt && window.PyQuestArt.baseMapUrl);
      return next ? current.applyBaseTexture(next) : current.applySvgBase();
    },
    setLayer: function (name, on) {
      if (LAYER_NAMES.indexOf(name) < 0) return false;
      layerToggles[name] = !!on;
      if (current) current.applyLayers();
      return true;
    },
    // 显式旗帜锚点（任何底图都沿用）；传非法值回到当前底图的缺省锚点
    setFlags: function (list) {
      customFlags = Array.isArray(list) ? list.filter(function (f) { return f && isFinite(f.x) && isFinite(f.y); }) : null;
      if (current) current.rebuildAnchors();
      var fallback = current && current.anchorSet() ? current.anchorSet().flags.length : 0;
      return customFlags ? customFlags.length : fallback;
    },
    // 显式炊烟源 [x, y]（任何底图都沿用）；传非法值回到当前底图的缺省锚点
    setSmokePoints: function (points) {
      customSmoke = Array.isArray(points) ? points.filter(function (p) { return p && isFinite(p[0]) && isFinite(p[1]); }) : null;
      if (current) current.rebuildAnchors();
      var fallback = current && current.anchorSet() ? current.anchorSet().smoke.length : 0;
      return customSmoke ? customSmoke.length : fallback;
    },
    destroy: function () { if (current) current.destroy(); },
  };
  // active 是只读快照：用 getter 保持「离开地图即 false」的即时性
  Object.defineProperty(api, "active", { get: function () { return current !== null; }, enumerable: true });
  window.PyQuestMap3D = api;
})();
