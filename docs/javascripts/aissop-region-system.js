/* 《智域守望》系统中枢：工业平台地貌、四座主线地标的程序化工业建筑、支线自动化工坊与动态物。
   纯几何与环境模块，不接触游戏状态；由 aissop-game.js 的三维地图在挂载时构建：
   buildLandmark 产出一座地标（建筑、工业基座与状态发光件，可带 update / applyState 钩子），
   build 产出区域地形（架空平台、管廊、检修栈桥）、配角建筑、道路与管线、雾气与动态物，返回 group / update / dispose。
   与曙光港区共用 aissop-lowpoly.js 的倒角挤出、车削、几何合并、顶点色材质与护栏 / 台阶 / 窗格 / 状态发光件；
   地貌截然不同：这里是架在水上的钢板平台与密集管线网络，色调为青绿与琥珀。全部几何由代码生成，不加载任何外部模型文件。 */
(function () {
  "use strict";

  var LP = window.ZhiyuLowPoly;
  var LANDMARK_IDS = ["pipeline-foundry", "mirror-isle", "boot-gate", "process-tower", "automation-workshop"];

  /* ---------- 色板：钢板青灰、混凝土暖灰、锈色与安全黄；光色为线性高动态范围（可大于 1，进入泛光） ---------- */
  var P = {
    deck: 0x3a474b,
    deckDark: 0x1a2226,
    grate: 0x273135,
    steel: 0x7a858a,
    steelDark: 0x2b3438,
    rust: 0x8a4e2a,
    safety: 0xe3a82a,
    concrete: 0x5c5f58,
    concreteDark: 0x2a2d2a,
    brick: 0x6a5044,
    glass: 0x1a2c30,
    walls: [0x505c5e, 0x5e6258, 0x4a565e, 0x705c46, 0x4e6058, 0x6a5e52],
    tanks: [0x8d928c, 0x6f7b73, 0x9c8c6c, 0x7d7a70],
    containers: [0x3f7f6f, 0xb55a4a, 0x4a6fb5, 0xc9a227],
    amber: [2.0, 1.15, 0.42],
    molten: [2.8, 1.15, 0.28],
    mint: [0.5, 1.8, 1.35],
    lime: [1.5, 2.0, 0.5],
    pink: [2.0, 0.55, 1.0],
    teal: [0.4, 1.5, 1.4],
    white: [1.5, 1.5, 1.6],
    red: [2.4, 0.4, 0.3],
    dim: [0.14, 0.16, 0.17]
  };
  /* 高度：平台甲板 -0.6（架在水上，桩柱落到水下）；地标基座 0；检修栈桥 1.9。 */
  var T = { deck: -0.6, pad: 0, catwalk: 1.9, water: -3.0, floor: -3.8 };
  /* 雾色同时是天空底色（ADR-0003 色调基调）：取有明度的青绿灰，工业区的天际不是黑烟。 */
  var FOG_COLOR = 0x2a4a4c;

  var mix = LP.mix;
  var faces = LP.faces;

  /* ---------- 通用小件 ---------- */

  /* 两点之间的方截面杆件，登记为可直接 addPart 的零件。 */
  function strut(THREE, a, b, thickness, color) {
    var piece = LP.strut(THREE, a, b, thickness);
    return { geometry: piece.geometry, matrix: piece.matrix, color: color };
  }

  /* 沿 z 方向的短管（中心在原点）。 */
  function tubeZ(THREE, radius, length) {
    var geometry = LP.cylinder(THREE, radius, radius, length, 6);
    geometry.rotateX(Math.PI / 2);
    return geometry;
  }

  /* 工业基座：地标脚下的切角钢板台（顶面随进度状态着色），自甲板 -0.6 架到 0，南沿嵌警示条纹。 */
  function pad(THREE, level, options) {
    var settings = options || {};
    var w = settings.width || 5.0;
    var d = settings.depth || 3.6;
    var c = settings.chamfer || 0.5;
    var hw = w / 2;
    var hd = d / 2;
    var shape = LP.planShape(THREE, [[-hw + c, -hd], [hw - c, -hd], [hw, -hd + c], [hw, hd - c], [hw - c, hd], [-hw + c, hd], [-hw, hd - c], [-hw, -hd + c]]);
    var base = mix(THREE, P.concrete, level.scene.color, 0.1);
    var mesh = new THREE.Mesh(LP.extrude(THREE, shape, T.deck, T.pad, 0.05), new THREE.MeshStandardMaterial({
      color: base.clone(), emissive: new THREE.Color(level.scene.color).multiplyScalar(0.12), emissiveIntensity: 0.48, roughness: 0.9, metalness: 0.08, flatShading: true
    }));
    mesh.userData.baseColor = base;
    mesh.receiveShadow = true;
    mesh.position.set(0, 0, settings.offsetZ || 0);
    return mesh;
  }

  /* 警示条纹：沿 x 交替铺安全黄与深色小块。 */
  function hazardStrip(solid, THREE, y, z, fromX, toX) {
    for (var x = fromX; x < toX; x += 0.44) {
      solid.add(LP.box(THREE, 0.4, 0.02, 0.12), Math.round((x - fromX) / 0.44) % 2 ? P.steelDark : P.safety, x + 0.2, y, z);
    }
  }

  /* 阀门手轮：面向镜头的环形手轮、两根辐条与接入管线的阀杆。 */
  function handwheel(solid, THREE, x, y, z, color) {
    solid.add(new THREE.TorusGeometry(0.16, 0.025, 6, 12), color || P.safety, x, y, z);
    solid.add(LP.box(THREE, 0.3, 0.02, 0.02), P.steel, x, y, z);
    solid.add(LP.box(THREE, 0.02, 0.3, 0.02), P.steel, x, y, z);
    solid.add(tubeZ(THREE, 0.03, 0.16), P.steel, x, y, z - 0.08);
  }

  /* 可转动的手轮（独立网格，update 驱动旋转）。 */
  function liveWheel(THREE, x, y, z, speed) {
    var kit = LP.kit();
    kit.add(new THREE.TorusGeometry(0.18, 0.028, 6, 12), P.safety);
    kit.add(LP.box(THREE, 0.34, 0.022, 0.022), P.safety);
    kit.add(LP.box(THREE, 0.022, 0.34, 0.022), P.safety);
    var mesh = new THREE.Mesh(LP.kitGeometry(THREE, kit), LP.solidMaterial(THREE, { roughness: 0.5, metalness: 0.4 }));
    mesh.position.set(x, y, z);
    mesh.castShadow = true;
    mesh.userData.speed = speed;
    return mesh;
  }

  /* 沿 x 的侧梯：自 (x, z) 沿 towardX 从 yTop 降到 yBottom——最高一级在 x 处。 */
  function sideStairs(THREE, solid, glow, x, z, depth, yTop, yBottom, steps, stepW, towardX, options) {
    var settings = options || {};
    var rise = (yTop - yBottom) / steps;
    for (var index = 0; index < steps; index += 1) {
      solid.add(LP.box(THREE, stepW, yTop - yBottom - index * rise, depth), settings.concrete || P.concreteDark, x + towardX * (index + 0.5) * stepW, yBottom, z);
      glow.add(LP.box(THREE, 0.03, 0.02, depth * 0.9), settings.edge || P.amber, x + towardX * (index + 1) * stepW, yTop - index * rise - 0.01, z);
    }
  }

  /* 竖向拱形轮廓：两腿直立到 straight，顶部接半径 halfWidth 的半圆。 */
  function archPath(path, halfWidth, straight) {
    path.moveTo(-halfWidth, 0);
    path.lineTo(-halfWidth, straight);
    path.absarc(0, straight, halfWidth, Math.PI, 0, true);
    path.lineTo(halfWidth, 0);
    path.closePath();
    return path;
  }

  function archFrame(THREE, outer, inner, straight, depth, bevel) {
    var shape = archPath(new THREE.Shape(), outer, straight);
    shape.holes.push(archPath(new THREE.Path(), inner, straight));
    var geometry = new THREE.ExtrudeGeometry(shape, { depth: depth, bevelEnabled: !!bevel, bevelThickness: bevel || 0, bevelSize: bevel || 0, bevelSegments: 1, curveSegments: 10, steps: 1 });
    geometry.translate(0, 0, -(bevel || 0));
    return geometry;
  }

  /* 拱形实心面（全息屏），UV 归一化到 0–1 以贴画布贴图。 */
  function archScreen(THREE, halfWidth, straight) {
    var geometry = new THREE.ShapeGeometry(archPath(new THREE.Shape(), halfWidth, straight), 10);
    var uv = geometry.attributes.uv;
    for (var index = 0; index < uv.count; index += 1) uv.setXY(index, (uv.getX(index) + halfWidth) / (halfWidth * 2), uv.getY(index) / (straight + halfWidth));
    return geometry;
  }

  /* 静态管线（沿 Catmull-Rom 样条的管子）。 */
  function staticPipe(THREE, points, radius) {
    var curve = new THREE.CatmullRomCurve3(points.map(function (point) { return new THREE.Vector3(point[0], point[1], point[2]); }), false, "catmullrom", 0.2);
    return new THREE.TubeGeometry(curve, 24, radius || 0.05, 6, false);
  }

  /* 烟羽：一组半透明的压扁二十面体，自源点升起、膨胀并淡出，循环。只建网格，由调用方挂到场景。 */
  function plume(THREE, count, color, rise, spread, size) {
    var geometry = new THREE.IcosahedronGeometry(1, 1);
    var puffs = [];
    for (var index = 0; index < count; index += 1) {
      var puff = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color: color, roughness: 1, metalness: 0, transparent: true, opacity: 0.4, depthWrite: false, flatShading: true }));
      puff.userData.offset = index / count;
      puffs.push(puff);
    }
    return {
      puffs: puffs,
      update: function (source, t, speed) {
        puffs.forEach(function (mesh) {
          var age = (t * speed + mesh.userData.offset) % 1;
          mesh.position.set(source[0] + Math.sin(age * 6 + mesh.userData.offset * 9) * spread * age + age * 0.5, source[1] + age * rise, source[2] + Math.cos(age * 5 + mesh.userData.offset * 7) * spread * age);
          var scale = size * (0.5 + age * 1.1);
          mesh.scale.set(scale, scale * 0.8, scale);
          mesh.material.opacity = 0.5 * (1 - age) * Math.min(1, age * 4);
        });
      }
    };
  }

  function blinkBulb(THREE, color) {
    return new THREE.Mesh(LP.cylinder(THREE, 0.07, 0.07, 0.07, 6), new THREE.MeshBasicMaterial({ color: new THREE.Color(color) }));
  }

  function blink(bulb, color, t, phase) {
    bulb.material.color.setRGB(color[0], color[1], color[2]);
    if (Math.sin(t * 2.4 + phase) < 0.2) bulb.material.color.multiplyScalar(0.08);
  }

  /* ---------- 地标：管线铸厂 ---------- */

  /* 高炉（车削炉体、炉腰钢环与热光带、四条支腿）、烟囱与烟羽、浇铸平台、铁水包轨道与轨道车、炉口火星与充电斜桥。 */
  function buildFoundry(THREE, level, random) {
    var solid = LP.kit();
    var glow = LP.kit();
    var structures = [];
    var fx = [];
    var aoExclude = [];
    var textures = [];

    /* 高炉 */
    solid.addPart({ geometry: LP.lathe(THREE, [[0.9, 0], [1.0, 0.22], [0.92, 0.9], [0.76, 1.9], [0.7, 2.55], [0.84, 2.95], [0.58, 3.3], [0.42, 3.45], [0.42, 3.72], [0, 3.72]], 10), color: faces(THREE, 0x5c4b40, 0x3a2e28), matrix: LP.matrix(THREE, -1.1, 0, -0.3) });
    solid.add(LP.cylinder(THREE, 1.04, 1.04, 0.12, 10), P.steel, -1.1, 0.95, -0.3);
    solid.add(LP.cylinder(THREE, 0.88, 0.88, 0.1, 10), P.steel, -1.1, 2.2, -0.3);
    glow.add(LP.cylinder(THREE, 0.86, 0.86, 0.04, 10), P.molten, -1.1, 1.32, -0.3);
    glow.add(LP.cylinder(THREE, 0.84, 0.84, 0.04, 10), P.molten, -1.1, 1.62, -0.3);
    for (var leg = 0; leg < 4; leg += 1) {
      var angle = Math.PI / 4 + leg * Math.PI / 2;
      solid.addPart(strut(THREE, [-1.1 + Math.cos(angle) * 1.14, 0, -0.3 + Math.sin(angle) * 1.14], [-1.1 + Math.cos(angle) * 0.82, 2.2, -0.3 + Math.sin(angle) * 0.82], 0.13, P.steelDark));
    }
    /* 炉口与炉下铁水包 */
    solid.add(LP.box(THREE, 0.4, 0.32, 0.3), P.steelDark, -1.1, 0.12, 0.6);
    var tap = LP.stateGlow(THREE, level, LP.quad(THREE, 0.32, 0.22), { dark: 0x1a0a06 });
    tap.position.set(-1.1, 0.18, 0.76);
    structures.push(tap);
    solid.add(LP.lathe(THREE, [[0.18, 0], [0.26, 0.08], [0.28, 0.34], [0.24, 0.38], [0, 0.38]], 8), P.steelDark, -1.1, 0, 1.1);
    glow.add(LP.cylinder(THREE, 0.21, 0.21, 0.03, 8), P.molten, -1.1, 0.38, 1.1);
    /* 充电斜桥：自基座东南的料斗斜上到炉顶 */
    solid.addPart(strut(THREE, [1.7, 0.45, 1.3], [-0.8, 3.5, -0.1], 0.16, P.steel));
    solid.add(LP.lathe(THREE, [[0.26, 0], [0.3, 0.1], [0.3, 0.4], [0.22, 0.46], [0, 0.46]], 8), P.steelDark, 1.7, 0, 1.3);
    glow.add(LP.quad(THREE, 0.12, 0.12), P.amber, 1.7, 0.3, 1.61);

    /* 烟囱 */
    solid.add(LP.beveledBox(THREE, 0.86, 0.5, 0.86, 0.03, 0.06), P.concreteDark, 1.9, 0, -0.7);
    solid.add(LP.lathe(THREE, [[0.3, 0], [0.28, 0.3], [0.21, 3.6], [0.26, 3.7], [0.24, 3.9], [0, 3.9]], 10), P.brick, 1.9, 0.5, -0.7);
    solid.add(LP.cylinder(THREE, 0.275, 0.275, 0.08, 10), P.steel, 1.9, 1.6, -0.7);
    solid.add(LP.cylinder(THREE, 0.235, 0.235, 0.08, 10), P.steel, 1.9, 2.8, -0.7);
    solid.add(LP.cylinder(THREE, 0.225, 0.235, 0.3, 10), 0xd8d0c0, 1.9, 3.85, -0.7);
    glow.add(LP.cylinder(THREE, 0.07, 0.07, 0.08, 6), P.red, 1.9, 4.43, -0.7);
    var beacon = blinkBulb(THREE, P.red);
    beacon.position.set(1.9, 4.47, -0.7);

    /* 浇铸平台：四腿钢台、护栏、南侧台阶、三锭模与倾翻铁水包 */
    [[0.0, -0.5], [1.3, -0.5], [0.0, 0.5], [1.3, 0.5]].forEach(function (spot) {
      solid.add(LP.box(THREE, 0.08, 0.9, 0.08), P.steelDark, spot[0], 0, spot[1]);
    });
    solid.add(LP.beveledBox(THREE, 1.5, 0.14, 1.2, 0.02), P.steel, 0.65, 0.9, 0);
    LP.addStairs(THREE, solid, glow, 0.65, 0.6, 0.8, 0.9, 0, 5, 0.2, 1, { concrete: P.steelDark, edge: P.amber });
    LP.addRailing(THREE, solid, glow, [[-0.05, -0.58], [1.35, -0.58]], 1.04, { spacing: 0.6, lampEvery: 4, steel: P.safety, lamp: P.amber });
    LP.addRailing(THREE, solid, glow, [[-0.05, -0.58], [-0.05, 0.2]], 1.04, { spacing: 0.6, lampEvery: 3, steel: P.safety, lamp: P.amber });
    LP.addRailing(THREE, solid, glow, [[1.35, -0.58], [1.35, 0.2]], 1.04, { spacing: 0.6, lampEvery: 3, steel: P.safety, lamp: P.amber });
    [0.25, 0.65, 1.05].forEach(function (x) {
      solid.add(LP.beveledBox(THREE, 0.28, 0.26, 0.26, 0.02), 0x2a2622, x, 1.04, -0.3);
      glow.add(LP.box(THREE, 0.24, 0.02, 0.22), P.molten, x, 1.3, -0.3);
    });
    var ladle = LP.lathe(THREE, [[0.2, 0], [0.26, 0.08], [0.28, 0.32], [0.24, 0.36], [0, 0.36]], 8);
    ladle.rotateZ(0.35);
    solid.add(ladle, P.steelDark, 1.15, 1.05, 0.25);
    glow.add(LP.quad(THREE, 0.22, 0.1), P.molten, 1.1, 1.3, 0.51);

    /* 铁水包轨道：双轨、枕木与南侧轨道车（update 驱动往返） */
    [1.9, 2.18].forEach(function (z) { solid.add(LP.box(THREE, 2.6, 0.04, 0.05), P.steel, 0.6, 0.06, z); });
    for (var tie = 0; tie < 10; tie += 1) solid.add(LP.box(THREE, 0.06, 0.03, 0.4), P.steelDark, -0.6 + tie * 0.27, 0.015, 2.04);
    var carKit = LP.kit();
    carKit.add(LP.beveledBox(THREE, 0.56, 0.1, 0.4, 0.015), 0x3a4448);
    carKit.add(LP.lathe(THREE, [[0.16, 0], [0.22, 0.1], [0.24, 0.3], [0.2, 0.32], [0, 0.32]], 8), 0x3a3028, 0, 0.1, 0);
    [[-0.2, 0.16], [0.2, 0.16], [-0.2, -0.16], [0.2, -0.16]].forEach(function (wheel) {
      carKit.add(tubeZ(THREE, 0.07, 0.04), P.steelDark, wheel[0], 0.07, wheel[1]);
    });
    [-0.26, 0.26].forEach(function (x) { carKit.add(LP.box(THREE, 0.04, 0.42, 0.04), P.steel, x, 0.1, 0); });
    carKit.add(LP.box(THREE, 0.56, 0.04, 0.04), P.steel, 0, 0.5, 0);
    var car = new THREE.Group();
    var carBody = new THREE.Mesh(LP.kitGeometry(THREE, carKit), LP.solidMaterial(THREE, { roughness: 0.55, metalness: 0.5 }));
    carBody.castShadow = true;
    car.add(carBody);
    var carGlowKit = LP.kit();
    carGlowKit.add(LP.cylinder(THREE, 0.18, 0.18, 0.03, 8), P.molten, 0, 0.42, 0);
    car.add(new THREE.Mesh(LP.kitGeometry(THREE, carGlowKit), LP.glowMaterial(THREE, 1.2)));
    car.position.set(0.6, 0, 2.04);

    /* 基座东沿：滑跑灯（状态色）；南沿警示条纹 */
    var runway = LP.kit();
    for (var lamp = 0; lamp < 5; lamp += 1) runway.add(LP.box(THREE, 0.14, 0.03, 0.14), P.white, 2.2, 0.02, -1.0 + lamp * 0.7);
    structures.push(LP.stateGlow(THREE, level, LP.kitGeometry(THREE, runway), { dark: 0x14100c }));
    hazardStrip(solid, THREE, 0.01, 2.3, -2.1, 1.9);

    /* 火星：炉口上方升起、受重力回落并重生的加色粒子 */
    var sparkCount = 56;
    var sparkPositions = new Float32Array(sparkCount * 3);
    var sparkSeeds = [];
    for (var s = 0; s < sparkCount; s += 1) {
      sparkSeeds.push({ age: random(), vx: (random() - 0.5) * 1.4, vy: 1.6 + random() * 2.2, vz: (random() - 0.5) * 1.4 });
    }
    var sparkGeometry = new THREE.BufferGeometry();
    sparkGeometry.setAttribute("position", new THREE.BufferAttribute(sparkPositions, 3));
    var dot = LP.softDot(THREE);
    textures.push(dot);
    var sparks = new THREE.Points(sparkGeometry, new THREE.PointsMaterial({ map: dot, color: 0xffa050, size: 0.11, transparent: true, opacity: 0.95, depthWrite: false, blending: THREE.AdditiveBlending }));
    fx.push(sparks);
    aoExclude.push(sparks);

    var smoke = plume(THREE, 5, 0x5a5652, 3.0, 0.35, 0.42);
    fx = fx.concat(smoke.puffs);

    function update(now) {
      var t = now * 0.001;
      car.position.x = 0.6 + Math.sin(t * 0.35) * 1.0;
      for (var index = 0; index < sparkCount; index += 1) {
        var seed = sparkSeeds[index];
        var age = (t * 0.9 + seed.age) % 1;
        sparkPositions[index * 3] = -1.1 + seed.vx * age;
        sparkPositions[index * 3 + 1] = 0.35 + seed.vy * age - 2.6 * age * age;
        sparkPositions[index * 3 + 2] = 0.85 + seed.vz * age;
      }
      sparkGeometry.attributes.position.needsUpdate = true;
      smoke.update([1.9, 4.2, -0.7], t, 0.12);
      blink(beacon, P.red, t, 0.4);
    }

    return LP.finishLandmark(THREE, level, {
      solid: solid, glow: glow, apron: pad(THREE, level, { offsetZ: 0.6 }), structures: structures,
      extra: [car, beacon], fx: fx, aoExclude: aoExclude, update: update, ringRadius: 2.9, bottom: 0
    });
  }

  /* ---------- 地标：镜像浮岛 ---------- */

  /* 悬浮的八边形镜面平台（反射材质）、镜芯与八面体核心、四只向下推进器与中央能量束、上方光柱；甲板上是悬浮托架。 */
  function buildMirrorIsle(THREE, level, random) {
    var solid = LP.kit();
    var glow = LP.kit();
    var structures = [];
    var fx = [];
    var aoExclude = [];
    var levelColor = level.scene.color;
    var hover = new THREE.Group();

    function mirrorMaterial(emissiveScale) {
      var material = new THREE.MeshStandardMaterial({ color: 0x9fb0b4, roughness: 0.14, metalness: 0.92, emissive: new THREE.Color(levelColor).multiplyScalar(emissiveScale), emissiveIntensity: 0.48, flatShading: true });
      material.userData = null;
      return material;
    }
    function mirrored(geometry, emissiveScale) {
      var mesh = new THREE.Mesh(geometry, mirrorMaterial(emissiveScale));
      mesh.userData.baseColor = new THREE.Color(0x9fb0b4);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      structures.push(mesh);
      return mesh;
    }

    /* 托架：甲板上的八边形环，六枚状态发光发射块 */
    var cradleBase = mix(THREE, P.concreteDark, levelColor, 0.15);
    var cradle = new THREE.Mesh(LP.lathe(THREE, [[1.3, 0], [1.55, 0], [1.55, 0.08], [1.3, 0.08], [1.3, 0]], 8), new THREE.MeshStandardMaterial({
      color: cradleBase.clone(), emissive: new THREE.Color(levelColor).multiplyScalar(0.14), emissiveIntensity: 0.48, roughness: 0.85, metalness: 0.2, flatShading: true
    }));
    cradle.userData.baseColor = cradleBase;
    cradle.receiveShadow = true;
    cradle.position.set(0, T.deck, 1.4);
    var emitters = LP.kit();
    for (var e = 0; e < 6; e += 1) {
      var a = e * Math.PI / 3;
      emitters.add(LP.box(THREE, 0.22, 0.07, 0.16), P.white, Math.cos(a) * 1.42, T.deck + 0.1, 1.4 + Math.sin(a) * 1.42, -a);
    }
    structures.push(LP.stateGlow(THREE, level, LP.kitGeometry(THREE, emitters), { dark: 0x0c1414 }));

    /* 悬浮体：镜面平台、倒锥底、四只推进器、镜芯与背框、边缘光带 */
    var slab = mirrored(LP.lathe(THREE, [[0, 0], [1.5, 0], [1.72, 0.09], [1.72, 0.3], [1.52, 0.38], [0, 0.38]], 8), 0.2);
    slab.position.y = 1.0;
    hover.add(slab);

    var hoverSolid = LP.kit();
    hoverSolid.addPart({ geometry: LP.lathe(THREE, [[1.5, 0], [1.3, -0.22], [0.8, -0.45], [0.3, -0.6], [0, -0.6]], 8), color: faces(THREE, 0x3a464a, 0x1e2628), matrix: LP.matrix(THREE, 0, 1.0, 0) });
    for (var thruster = 0; thruster < 4; thruster += 1) {
      var angle = Math.PI / 4 + thruster * Math.PI / 2;
      hoverSolid.add(LP.lathe(THREE, [[0.2, 0], [0.12, 0.2], [0.1, 0.28]], 8), P.steelDark, Math.cos(angle) * 0.85, 0.5, Math.sin(angle) * 0.85);
    }
    var frame = LP.box(THREE, 0.58, 2.26, 0.06);
    frame.translate(0, 0, -0.09);
    hoverSolid.add(frame, P.steelDark, 0, 1.38, 0, 0.3);
    hoverSolid.add(LP.box(THREE, 0.5, 0.08, 0.5), P.steelDark, 0, 1.38, 0);
    var hoverMesh = new THREE.Mesh(LP.kitGeometry(THREE, hoverSolid), LP.solidMaterial(THREE, { roughness: 0.55, metalness: 0.5 }));
    hoverMesh.castShadow = true;
    hover.add(hoverMesh);

    var mirror = mirrored(LP.box(THREE, 0.5, 2.2, 0.14), 0.2);
    mirror.position.set(0, 1.38, 0);
    mirror.rotation.y = 0.3;
    hover.add(mirror);

    var core = mirrored(new THREE.OctahedronGeometry(0.34), 1.4);
    core.material.color.set(0xd8fff0);
    core.userData.baseColor.set(0xd8fff0);
    core.position.set(0, 3.95, 0);
    hover.add(core);

    var hoverGlow = LP.kit();
    hoverGlow.add(new THREE.TorusGeometry(1.6, 0.035, 6, 8), P.mint, 0, 1.38, 0);
    hoverGlow.add(LP.box(THREE, 0.06, 2.0, 0.04), P.mint, -0.24, 1.44, 0.1, 0.3);
    hoverGlow.add(LP.box(THREE, 0.06, 2.0, 0.04), P.mint, 0.24, 1.44, 0.1, 0.3);
    hover.add(new THREE.Mesh(LP.kitGeometry(THREE, hoverGlow), LP.glowMaterial(THREE, 1.3)));

    /* 推进器喷焰、下方能量束与上方光柱：不计入包围盒，环境光遮蔽时隐藏 */
    var exhausts = [];
    function beam(radiusTop, radiusBottom, height, y, opacity) {
      var cone = new THREE.Mesh(new THREE.CylinderGeometry(radiusTop, radiusBottom, height, 10, 1, true), new THREE.MeshBasicMaterial({ color: new THREE.Color(P.mint).multiplyScalar(0.75), transparent: true, opacity: opacity, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false }));
      cone.position.y = y;
      cone.renderOrder = 3;
      cone.userData.baseOpacity = opacity;
      hover.add(cone);
      fx.push(cone);
      aoExclude.push(cone);
      return cone;
    }
    for (var jet = 0; jet < 4; jet += 1) {
      var jetAngle = Math.PI / 4 + jet * Math.PI / 2;
      var exhaust = beam(0.17, 0.05, 1.3, 0.5 - 0.65, 0.22);
      exhaust.position.x = Math.cos(jetAngle) * 0.85;
      exhaust.position.z = Math.sin(jetAngle) * 0.85;
      exhausts.push(exhaust);
    }
    var underBeam = beam(0.9, 1.25, 3.4, 0.5 - 1.7, 0.05);
    var upperBeam = beam(0.5, 0.08, 4.2, 4.3 + 2.1, 0.07);

    function update(now) {
      var t = now * 0.001;
      hover.position.y = Math.sin(t * 0.6) * 0.12;
      hover.rotation.y = Math.sin(t * 0.25) * 0.05;
      core.rotation.y = t * 0.8;
      core.position.y = 3.95 + Math.sin(t * 1.3) * 0.06;
      exhausts.forEach(function (cone, index) { cone.material.opacity = 0.2 + 0.07 * Math.sin(t * 9 + index * 1.7); });
      underBeam.material.opacity = 0.045 + 0.02 * Math.sin(t * 1.1);
      upperBeam.material.opacity = 0.06 + 0.025 * Math.sin(t * 1.6 + 1);
    }

    return LP.finishLandmark(THREE, level, {
      solid: solid, glow: glow, apron: cradle, structures: structures, extra: [hover],
      fx: fx, aoExclude: aoExclude, update: update, ringRadius: 2.4, ringY: T.deck + 0.1, bottom: 0.5
    });
  }

  /* ---------- 地标：引导之门 ---------- */

  /* 巨大的拱形门框（主拱、前后肋、门洞内侧状态色发光衬边）、门内全息 BIOS 自检界面、两侧机房与沿拱管线、门前滑跑灯。 */
  function buildBootGate(THREE, level, random) {
    var solid = LP.kit();
    var glow = LP.kit();
    var structures = [];
    var fx = [];
    var aoExclude = [];
    var textures = [];

    solid.add(LP.beveledBox(THREE, 5.2, 0.25, 2.8, 0.03, 0.1), P.concreteDark, 0, 0, 0.4);
    solid.addPart({ geometry: archFrame(THREE, 1.6, 0.95, 2.5, 0.6, 0.04), color: faces(THREE, 0x74807f, 0x4a5654), matrix: LP.matrix(THREE, 0, 0.25, 0.0) });
    solid.addPart({ geometry: archFrame(THREE, 1.72, 1.56, 2.5, 0.14, 0.02), color: P.steelDark, matrix: LP.matrix(THREE, 0, 0.25, 0.66) });
    solid.addPart({ geometry: archFrame(THREE, 1.72, 1.56, 2.5, 0.14, 0.02), color: P.steelDark, matrix: LP.matrix(THREE, 0, 0.25, -0.16) });
    /* 拱面灯点：沿前肋外缘每隔一格一颗 */
    for (var dot = 0; dot <= 12; dot += 2) {
      var theta = Math.PI - dot * Math.PI / 12;
      glow.add(LP.box(THREE, 0.09, 0.09, 0.05), P.lime, Math.cos(theta) * 1.64, 2.75 + Math.sin(theta) * 1.64, 0.82);
    }
    [-1.64, 1.64].forEach(function (x) { for (var y = 0.8; y < 2.6; y += 0.8) glow.add(LP.box(THREE, 0.09, 0.09, 0.05), P.lime, x, y, 0.82); });
    /* 门洞内侧发光衬边与门槛（状态色） */
    var lining = LP.stateGlow(THREE, level, archFrame(THREE, 1.03, 0.95, 2.5, 0.64), { dark: 0x10160a });
    lining.position.set(0, 0.25, -0.02);
    structures.push(lining);
    var threshold = LP.stateGlow(THREE, level, LP.box(THREE, 1.9, 0.04, 0.16), { dark: 0x10160a });
    threshold.position.set(0, 0.27, 0.6);
    structures.push(threshold);
    var runway = LP.kit();
    for (var lamp = 0; lamp < 3; lamp += 1) {
      runway.add(LP.box(THREE, 0.12, 0.03, 0.3), P.white, -0.5, 0.02, 1.85 + lamp * 0.42);
      runway.add(LP.box(THREE, 0.12, 0.03, 0.3), P.white, 0.5, 0.02, 1.85 + lamp * 0.42);
    }
    structures.push(LP.stateGlow(THREE, level, LP.kitGeometry(THREE, runway), { dark: 0x10160a }));
    hazardStrip(solid, THREE, 0.01, 2.6, -2.1, 2.1);

    /* 两侧机房：百叶、门与门灯、屋顶空调、沿拱而上的管线 */
    [-2.1, 2.1].forEach(function (x) {
      var sign = x < 0 ? -1 : 1;
      solid.add(LP.beveledBox(THREE, 0.9, 1.5, 1.3, 0.03, 0.06), LP.pick(random, P.walls), x, 0.25, 0.3);
      for (var louver = 0; louver < 5; louver += 1) solid.add(LP.box(THREE, 0.62, 0.04, 0.03), 0x1a1e20, x, 0.55 + louver * 0.11, 0.96);
      solid.add(LP.box(THREE, 0.36, 0.6, 0.03), 0x1a1e20, x, 0.25, 0.96);
      glow.add(LP.quad(THREE, 0.08, 0.08), P.amber, x + sign * 0.26, 0.85, 0.98);
      solid.add(LP.beveledBox(THREE, 0.5, 0.24, 0.42, 0.02), P.steel, x, 1.75, 0.1);
      solid.add(LP.cylinder(THREE, 0.08, 0.08, 0.3, 6), P.steelDark, x, 1.99, 0.25);
      solid.addPart({ geometry: staticPipe(THREE, [[x, 1.75, 0.7], [sign * 1.95, 2.3, 0.75], [sign * 1.6, 2.95, 0.75], [sign * 1.05, 3.65, 0.75], [sign * 0.45, 4.0, 0.75], [0, 4.12, 0.75]], 0.05), color: P.steel });
    });
    /* 顶部标志与航标灯 */
    solid.add(LP.beveledBox(THREE, 1.0, 0.36, 0.14, 0.02), P.steelDark, 0, 4.42, 0.3);
    var signGlow = LP.stateGlow(THREE, level, LP.quad(THREE, 0.9, 0.26), { dark: 0x10160a });
    signGlow.position.set(0, 4.47, 0.38);
    structures.push(signGlow);
    var beacon = blinkBulb(THREE, P.lime);
    beacon.position.set(0, 4.9, 0.3);

    /* 全息 BIOS 自检界面：画布贴图，update 周期性重绘自检进度 */
    var canvas = document.createElement("canvas");
    canvas.width = 192;
    canvas.height = 320;
    var context = canvas.getContext("2d");
    var biosTexture = new THREE.CanvasTexture(canvas);
    biosTexture.colorSpace = THREE.SRGBColorSpace;
    textures.push(biosTexture);
    var accent = "#" + level.scene.color.toString(16).padStart(6, "0");
    function drawBios(index) {
      context.clearRect(0, 0, 192, 320);
      context.fillStyle = "rgba(6, 14, 8, 0.62)";
      context.fillRect(0, 0, 192, 320);
      context.font = '700 13px "Courier New", Consolas, monospace';
      context.textBaseline = "top";
      context.fillStyle = "#bfffb0";
      context.shadowColor = accent;
      context.shadowBlur = 6;
      context.fillText("ZHIYU BIOS  v4.0.1", 12, 16);
      context.shadowBlur = 0;
      context.font = '12px "Courier New", Consolas, monospace';
      context.fillStyle = "#8fe88a";
      context.fillText("POST  ..  BOOT GATE", 12, 40);
      context.fillText("Memory Test : " + [0, 8192, 32768, 65536, 131072, 262144, 262144][Math.min(6, index)] + "K OK", 12, 62);
      context.fillText(index < 1 ? "Detecting GATE ...    " : "Detecting GATE ...  OK", 12, 84);
      context.fillText(index < 2 ? "Loading kernel image  " : "Loading kernel image OK", 12, 106);
      context.fillText(index < 3 ? "Mounting /boot/system " : "Mounting /boot/system OK", 12, 128);
      context.fillText(index < 4 ? "Verifying signature .  " : "Verifying signature . OK", 12, 150);
      context.fillStyle = "#bfffb0";
      context.fillText(index < 5 ? "Booting sector 0x7C00 ." : "Booting sector 0x7C00 OK", 12, 172);
      context.fillStyle = "#2f4a2c";
      context.fillRect(12, 206, 168, 14);
      context.fillStyle = accent;
      context.fillRect(14, 208, 164 * Math.min(1, index / 6), 10);
      context.fillStyle = "rgba(0, 0, 0, 0.4)";
      for (var line = 0; line < 320; line += 4) context.fillRect(0, line, 192, 1.5);
      context.fillStyle = "#6fbf6a";
      context.font = '11px "Courier New", Consolas, monospace';
      context.fillText(index < 6 ? "Press DEL to enter SETUP" : "BOOT SEQUENCE COMPLETE", 12, 290);
      biosTexture.needsUpdate = true;
    }
    drawBios(0);
    var holo = new THREE.Mesh(archScreen(THREE, 0.95, 2.5), new THREE.MeshBasicMaterial({ map: biosTexture, transparent: true, opacity: 0.95, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, color: new THREE.Color(1.3, 1.5, 1.2) }));
    holo.position.set(0, 0.25, 0.3);
    holo.renderOrder = 3;
    fx.push(holo);
    aoExclude.push(holo);

    var frame = -1;
    var nextFlip = 0;
    function update(now) {
      var t = now * 0.001;
      if (t >= nextFlip) {
        frame = (frame + 1) % 8;
        nextFlip = t + 0.75;
        /* 首帧（减少动态效果下 update(0) 反复调用）停在第一幅。 */
        drawBios(frame === 0 && t === 0 ? 0 : Math.min(frame, 6));
      }
      blink(beacon, P.lime, t, 1.1);
    }

    return LP.finishLandmark(THREE, level, {
      solid: solid, glow: glow, apron: pad(THREE, level, { offsetZ: 0.9 }), structures: structures,
      extra: [beacon], fx: fx, aoExclude: aoExclude, update: update, ringRadius: 2.9, bottom: 0
    });
  }

  /* ---------- 地标：进程高塔 ---------- */

  /* 四级收分塔楼与窗格、六条进程线程般的竖向光带（数据包向上流动）、外露的格架电梯井与升降车、屋顶雷达与航标。 */
  function buildProcessTower(THREE, level, random) {
    var solid = LP.kit();
    var glow = LP.kit();
    var structures = [];
    var aoExclude = [];
    var textures = [];
    var levelColor = level.scene.color;

    solid.add(LP.beveledBox(THREE, 3.0, 0.3, 2.6, 0.03, 0.1), P.concreteDark, 0, 0, 0);
    var tiers = [[2.3, 2.0, 0x505c5e], [2.0, 1.75, 0x5a625e], [1.7, 1.5, 0x4e5a62], [1.4, 1.25, 0x5c5e56]];
    tiers.forEach(function (tier, index) {
      var y = 0.3 + index * 1.1;
      solid.add(LP.beveledBox(THREE, tier[0], 1.1, tier[1], 0.045, 0.16), tier[2], 0, y, 0);
      solid.add(LP.beveledBox(THREE, tier[0] + 0.16, 0.08, tier[1] + 0.16, 0.02, 0.14), P.steelDark, 0, y - 0.02, 0);
      LP.addWindows(THREE, random, glow, 0, y, 0, tier[0], 1.1, tier[1], { lit: 0.62, margin: 0.3, colors: [P.pink, P.white], dim: P.dim, stepX: 0.3 });
      solid.add(LP.beveledBox(THREE, 0.5, 0.26, 0.4, 0.02), P.steel, -tier[0] / 2 + 0.5, y + 1.1, -tier[1] / 2 + 0.4);
    });
    solid.add(LP.beveledBox(THREE, 1.1, 0.3, 1.0, 0.03, 0.1), P.steelDark, 0, 4.7, 0);
    var crownGlow = LP.stateGlow(THREE, level, LP.beveledBox(THREE, 1.14, 0.04, 1.04, 0.01), { dark: 0x160c12 });
    crownGlow.position.set(0, 4.98, 0);
    structures.push(crownGlow);

    /* 线程光带：合并为一件，发光贴图上的数据包向上流动 */
    var packet = LP.canvasTexture(THREE, 16, 128, function (ctx, width, height) {
      ctx.fillStyle = "#0a0a0a";
      ctx.fillRect(0, 0, width, height);
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 18, width, 16);
      ctx.fillRect(0, 86, width, 10);
    });
    packet.wrapS = THREE.RepeatWrapping;
    packet.wrapT = THREE.RepeatWrapping;
    packet.repeat.set(1, 3);
    textures.push(packet);
    var bands = LP.merge(THREE, [[-1.16, 1.02], [1.16, 1.02], [-0.45, 1.02], [0.45, 1.02], [1.16, -0.5], [1.16, 0.5]].map(function (spot) {
      return { geometry: LP.box(THREE, 0.07, 4.3, 0.07), matrix: LP.matrix(THREE, spot[0], 0.3, spot[1]), color: [1, 1, 1] };
    }));
    var bandMesh = new THREE.Mesh(bands, new THREE.MeshStandardMaterial({ color: 0x101418, emissive: new THREE.Color(levelColor).multiplyScalar(2.4), emissiveMap: packet, emissiveIntensity: 0.48, roughness: 0.4, metalness: 0.1, flatShading: true }));
    bandMesh.userData.baseColor = new THREE.Color(0x101418);
    structures.push(bandMesh);

    /* 外露电梯井：四根立柱、横撑与斜撑、背板、顶盖；升降车在井内上下 */
    [[1.22, -0.28], [1.66, -0.28], [1.22, 0.28], [1.66, 0.28]].forEach(function (post) {
      solid.add(LP.box(THREE, 0.07, 4.9, 0.07), P.steel, post[0], 0.3, post[1]);
    });
    solid.add(LP.box(THREE, 0.02, 4.9, 0.56), P.glass, 1.19, 0.3, 0);
    for (var brace = 0; brace < 5; brace += 1) {
      var by = 0.5 + brace * 1.0;
      solid.add(LP.box(THREE, 0.45, 0.035, 0.035), P.steel, 1.44, by, -0.28);
      solid.add(LP.box(THREE, 0.45, 0.035, 0.035), P.steel, 1.44, by, 0.28);
      solid.addPart(strut(THREE, [1.22, by, 0.28], [1.66, by + 1.0, 0.28], 0.03, P.steel));
      solid.addPart(strut(THREE, [1.66, by, -0.28], [1.22, by + 1.0, -0.28], 0.03, P.steel));
    }
    solid.add(LP.beveledBox(THREE, 0.78, 0.12, 0.74, 0.02), P.steelDark, 1.44, 5.2, 0);
    solid.add(LP.beveledBox(THREE, 0.6, 0.3, 0.6, 0.02), P.steelDark, 1.44, 0.3, 0);
    var carKit = LP.kit();
    carKit.add(LP.beveledBox(THREE, 0.36, 0.42, 0.4, 0.02), 0x3a4450);
    carKit.add(LP.box(THREE, 0.4, 0.04, 0.44), P.steel, 0, 0.42, 0);
    var car = new THREE.Group();
    var carBody = new THREE.Mesh(LP.kitGeometry(THREE, carKit), LP.solidMaterial(THREE, { roughness: 0.5, metalness: 0.5 }));
    carBody.castShadow = true;
    car.add(carBody);
    var carGlow = LP.kit();
    carGlow.add(LP.quad(THREE, 0.28, 0.3), P.pink, 0, 0.06, 0.21);
    carGlow.add(LP.quad(THREE, 0.3, 0.3), P.pink, 0.19, 0.06, 0, Math.PI / 2);
    car.add(new THREE.Mesh(LP.kitGeometry(THREE, carGlow), LP.glowMaterial(THREE, 1.3)));
    car.position.set(1.44, 0.9, 0);

    /* 屋顶：空调机组、旋转雷达、天线桅杆与航标灯 */
    [[-0.3, -0.2], [0.3, -0.25]].forEach(function (spot) { solid.add(LP.beveledBox(THREE, 0.4, 0.2, 0.3, 0.02), P.steel, spot[0], 5.0, spot[1]); });
    solid.add(LP.cylinder(THREE, 0.03, 0.04, 0.4, 5), P.steel, -0.2, 5.0, 0.22);
    var radar = new THREE.Group();
    var dish = LP.cylinder(THREE, 0.24, 0.05, 0.05, 10);
    dish.rotateZ(-0.9);
    dish.rotateY(0.6);
    var radarMesh = new THREE.Mesh(dish, new THREE.MeshStandardMaterial({ color: 0x9aa4a8, roughness: 0.5, metalness: 0.5 }));
    radarMesh.castShadow = true;
    radarMesh.position.y = 0.22;
    radar.add(radarMesh);
    radar.position.set(-0.2, 5.4, 0.22);
    solid.add(LP.cylinder(THREE, 0.03, 0.035, 0.7, 5), P.steel, 0.3, 5.0, -0.3);
    solid.add(LP.box(THREE, 0.34, 0.03, 0.03), P.steel, 0.3, 5.5, -0.3);
    var beacon = blinkBulb(THREE, P.red);
    beacon.position.set(0.3, 5.76, -0.3);
    glow.add(LP.quad(THREE, 0.08, 0.08), P.pink, -0.75, 2.4, 1.02);
    glow.add(LP.quad(THREE, 0.08, 0.08), P.pink, 0.75, 3.5, 1.02);

    /* 基座旁：控制舱与变压器 */
    solid.add(LP.beveledBox(THREE, 0.8, 0.7, 0.6, 0.03, 0.05), 0x4a545e, -1.9, 0, 1.0);
    glow.add(LP.quad(THREE, 0.56, 0.26), P.pink, -1.9, 0.3, 1.31);
    solid.add(LP.beveledBox(THREE, 0.5, 0.6, 0.42, 0.02), P.steelDark, 1.9, 0, 1.1);
    for (var insulator = 0; insulator < 3; insulator += 1) solid.add(LP.cylinder(THREE, 0.04, 0.05, 0.22, 6), 0xd8d0c0, 1.75 + insulator * 0.15, 0.6, 1.1);
    hazardStrip(solid, THREE, 0.01, 1.9, -2.1, 2.1);

    function update(now) {
      var t = now * 0.001;
      packet.offset.y = -t * 0.9;
      var phase = (t % 9) / 9;
      var travel = phase < 0.33 ? phase / 0.33 : phase < 0.5 ? 1 : phase < 0.83 ? 1 - (phase - 0.5) / 0.33 : 0;
      var eased = travel * travel * (3 - 2 * travel);
      car.position.y = 0.9 + eased * 3.6;
      radar.rotation.y = t * 1.4;
      blink(beacon, P.red, t, 0);
    }

    return LP.finishLandmark(THREE, level, {
      solid: solid, glow: glow, apron: pad(THREE, level, { offsetZ: 0.2 }), structures: structures,
      extra: [car, radar, beacon], aoExclude: aoExclude, update: update, ringRadius: 2.9, bottom: 0
    });
  }

  /* ---------- 支线地标：自动化工坊 ---------- */

  /* 装配车间：锯齿屋顶（南向天窗随进度状态发光）、开启的卷帘门与室内暖光、两台可动机械臂、滚筒传送带与物料、状态灯与招牌；
     北侧管口承接管廊桥。锁定时机械臂收拢、传送带停转、状态灯暗琥珀；开放后关节旋转、滚筒转动、物料前进，天窗与状态灯转为地标色。 */
  function buildWorkshop(THREE, level, random) {
    var solid = LP.kit();
    var glow = LP.kit();
    var structures = [];
    var textures = [];
    var levelColor = level.scene.color;
    var running = false;
    var lastState = null;

    /* 基座是支墩平台（支线车间悬在水上，由北侧管廊桥与系统中枢相连） */
    solid.add(LP.beveledBox(THREE, 3.6, 3.2, 2.6, 0.06, 0.2), P.deckDark, 0, T.floor, 0);
    [[-1.5, -1.0], [1.5, -1.0], [-1.5, 1.0], [1.5, 1.0]].forEach(function (spot) {
      solid.add(LP.cylinder(THREE, 0.16, 0.18, 3.0, 7), P.steelDark, spot[0], T.floor + 0.2, spot[1]);
    });
    hazardStrip(solid, THREE, 0.01, 1.55, -2.1, 2.1);

    /* 车间主体：墙身、底部钢带、南侧高窗带、卷帘门与侧门 */
    var hallX = -0.3;
    var hallZ = -0.3;
    solid.add(LP.beveledBox(THREE, 3.2, 1.5, 1.6, 0.04, 0.08), P.walls[0], hallX, 0, hallZ);
    solid.add(LP.beveledBox(THREE, 3.26, 0.24, 1.66, 0.02, 0.08), P.steelDark, hallX, 0, hallZ);
    solid.add(LP.box(THREE, 0.9, 1.05, 0.04), 0x0c1012, hallX + 0.5, 0, hallZ + 0.8 + 0.02);
    glow.add(LP.quad(THREE, 0.8, 0.7), [1.1, 0.85, 0.55], hallX + 0.5, 0.08, hallZ + 0.8 - 0.02);
    solid.add(LP.box(THREE, 0.94, 0.36, 0.03), P.steel, hallX + 0.5, 1.02, hallZ + 0.8 + 0.05);
    solid.add(LP.box(THREE, 0.4, 0.7, 0.03), 0x1a1e20, hallX - 1.2, 0, hallZ + 0.8 + 0.03);
    glow.add(LP.quad(THREE, 0.08, 0.08), P.amber, hallX - 0.95, 0.6, hallZ + 0.8 + 0.06);
    /* 锯齿屋顶：三片向南抬起的斜面，南向竖直天窗由状态驱动 */
    for (var tooth = 0; tooth < 3; tooth += 1) {
      solid.add(LP.wedge(THREE, 1.06, 1.6, 0.6), 0x3e474a, hallX - 1.6 + 0.53 + tooth * 1.07, 1.5, hallZ + 0.8, Math.PI);
      solid.add(LP.box(THREE, 0.03, 0.62, 1.6), P.steelDark, hallX - 1.6 + tooth * 1.07, 1.5, hallZ);
    }
    solid.add(LP.box(THREE, 3.2, 0.04, 0.06), P.steelDark, hallX, 2.08, hallZ + 0.8);
    /* 南向天窗与右侧高窗带都由进度状态驱动：锁定时只剩微光，开放后点亮 */
    var glazing = LP.kit();
    for (var pane = 0; pane < 3; pane += 1) glazing.add(LP.quad(THREE, 0.98, 0.52), P.white, hallX - 1.6 + 0.53 + pane * 1.07, 1.54, hallZ + 0.8 + 0.03);
    glazing.add(LP.quad(THREE, 0.3, 0.16), P.white, hallX + 1.05, 1.24, hallZ + 0.8 + 0.06);
    glazing.add(LP.quad(THREE, 0.3, 0.16), P.white, hallX + 1.35, 1.24, hallZ + 0.8 + 0.06);
    structures.push(LP.stateGlow(THREE, level, LP.kitGeometry(THREE, glazing), { dark: 0x140c12 }));
    /* 招牌：画布贴图，开放后点亮 */
    var signCanvas = document.createElement("canvas");
    signCanvas.width = 256;
    signCanvas.height = 48;
    var signContext = signCanvas.getContext("2d");
    var signTexture = new THREE.CanvasTexture(signCanvas);
    signTexture.colorSpace = THREE.SRGBColorSpace;
    textures.push(signTexture);
    function drawSign(active) {
      signContext.fillStyle = "rgba(10, 14, 16, 0.85)";
      signContext.fillRect(0, 0, 256, 48);
      signContext.strokeStyle = active ? accentColor() : "#6a5a2a";
      signContext.lineWidth = 3;
      signContext.strokeRect(4, 4, 248, 40);
      signContext.font = '700 22px "Microsoft YaHei", "PingFang SC", "Noto Sans SC", sans-serif';
      signContext.textAlign = "center";
      signContext.textBaseline = "middle";
      signContext.fillStyle = active ? "#fff0f8" : "#9a8a5a";
      signContext.fillText("装配车间 · ASSEMBLY", 128, 25);
      signTexture.needsUpdate = true;
    }
    function accentColor() { return "#" + levelColor.toString(16).padStart(6, "0"); }
    drawSign(false);
    solid.add(LP.box(THREE, 1.24, 0.28, 0.05), P.steelDark, hallX - 0.6, 1.16, hallZ + 0.8 + 0.01);
    var sign = new THREE.Mesh(new THREE.PlaneGeometry(1.2, 0.24), new THREE.MeshBasicMaterial({ map: signTexture, transparent: true, opacity: 0.95 }));
    sign.position.set(hallX - 0.6, 1.3, hallZ + 0.8 + 0.045);
    /* 状态灯 */
    var lamp = new THREE.Mesh(LP.cylinder(THREE, 0.08, 0.08, 0.12, 8), new THREE.MeshBasicMaterial({ color: 0x5a3a10 }));
    lamp.position.set(hallX - 1.3, 2.14, hallZ + 0.7);
    /* 屋顶通风管 */
    solid.add(LP.cylinder(THREE, 0.07, 0.09, 0.6, 6), P.steel, hallX + 1.2, 2.1, hallZ - 0.5);
    solid.add(LP.lathe(THREE, [[0.16, 0], [0.1, 0.08], [0, 0.1]], 6), P.steelDark, hallX + 1.2, 2.7, hallZ - 0.5);

    /* 控制舱与料箱、储罐 */
    solid.add(LP.beveledBox(THREE, 0.6, 0.9, 0.6, 0.03, 0.05), 0x4a545e, 1.75, 0, -0.6);
    glow.add(LP.quad(THREE, 0.42, 0.26), P.pink, 1.75, 0.5, -0.29);
    [[-1.95, 0.9, 0], [-1.95, 0.9, 0.26], [-1.7, 0.9, 0.13]].forEach(function (spot) {
      solid.add(LP.beveledBox(THREE, 0.24, 0.24, 0.24, 0.02), LP.pick(random, P.containers), spot[0], spot[2], spot[1]);
    });
    solid.add(LP.cylinder(THREE, 0.22, 0.22, 0.6, 8), P.tanks[0], 2.05, 0, 0.9);

    /* 北侧管口：承接管廊桥的管线；北侧台阶自管廊桥面 -0.6 上到基座 0 */
    [0.55, 0.8].forEach(function (x) { solid.add(tubeZ(THREE, 0.06, 0.7), P.steel, x, 0.28, -1.35); });
    LP.addStairs(THREE, solid, glow, 0.68, -1.7, 1.1, 0, T.deck, 3, 0.2, -1, { concrete: P.concreteDark, edge: P.amber });

    /* 机械臂：基座 → 偏航关节 → 肩关节 → 大臂 → 肘关节 → 小臂 → 腕 → 夹爪，各段独立网格以便旋转 */
    var armMaterial = LP.solidMaterial(THREE, { roughness: 0.45, metalness: 0.55 });
    var armGlowMaterial = LP.glowMaterial(THREE, 1.5);
    function jointDisc(kit, radius, width) {
      kit.add(tubeZ(THREE, radius, width), P.safety);
    }
    function segment(build) {
      var kit = LP.kit();
      var glowKit = LP.kit();
      build(kit, glowKit);
      var group = new THREE.Group();
      var body = new THREE.Mesh(LP.kitGeometry(THREE, kit), armMaterial);
      body.castShadow = true;
      group.add(body);
      group.add(new THREE.Mesh(LP.kitGeometry(THREE, glowKit), armGlowMaterial));
      return group;
    }
    function roboticArm(x, z, yaw) {
      var root = new THREE.Group();
      root.position.set(x, 0, z);
      root.rotation.y = yaw;
      root.add(segment(function (kit, glowKit) {
        kit.add(LP.cylinder(THREE, 0.22, 0.26, 0.1, 10), P.steelDark);
        kit.add(LP.cylinder(THREE, 0.15, 0.17, 0.2, 10), P.safety, 0, 0.1, 0);
        glowKit.add(LP.box(THREE, 0.3, 0.03, 0.03), P.pink, 0, 0.12, 0.19);
      }));
      var yawJoint = new THREE.Group();
      yawJoint.position.y = 0.3;
      root.add(yawJoint);
      yawJoint.add(segment(function (kit) {
        kit.add(LP.box(THREE, 0.16, 0.3, 0.16), 0x9aa4a8, 0, 0, -0.06);
        jointDisc(kit, 0.1, 0.22);
      }));
      var shoulder = new THREE.Group();
      shoulder.position.y = 0.28;
      yawJoint.add(shoulder);
      shoulder.add(segment(function (kit, glowKit) {
        kit.add(LP.box(THREE, 0.11, 0.72, 0.11), 0x9aa4a8, 0, 0, 0);
        glowKit.add(LP.box(THREE, 0.03, 0.56, 0.03), P.pink, 0.06, 0.08, 0);
      }));
      var elbow = new THREE.Group();
      elbow.position.y = 0.72;
      shoulder.add(elbow);
      elbow.add(segment(function (kit, glowKit) {
        jointDisc(kit, 0.09, 0.2);
        kit.add(LP.box(THREE, 0.09, 0.56, 0.09), 0x9aa4a8, 0, 0, 0);
        glowKit.add(LP.box(THREE, 0.03, 0.44, 0.03), P.pink, -0.05, 0.06, 0);
      }));
      var wrist = new THREE.Group();
      wrist.position.y = 0.56;
      elbow.add(wrist);
      wrist.add(segment(function (kit) {
        kit.add(LP.box(THREE, 0.07, 0.12, 0.07), P.steelDark, 0, 0.06, 0);
        kit.add(LP.box(THREE, 0.03, 0.16, 0.05), 0x9aa4a8, -0.055, 0.2, 0);
        kit.add(LP.box(THREE, 0.03, 0.16, 0.05), 0x9aa4a8, 0.055, 0.2, 0);
      }));
      return { root: root, yaw: yawJoint, shoulder: shoulder, elbow: elbow, wrist: wrist };
    }
    var arms = [roboticArm(0.35, 0.85, 0.4), roboticArm(-1.25, 0.9, -0.5)];
    var armPhase = [0, 1.7];
    function poseArm(arm, phase, t) {
      arm.yaw.rotation.y = running ? 0.6 * Math.sin(t * 0.7 + phase) : 0.6;
      arm.shoulder.rotation.z = running ? 0.5 + 0.35 * Math.sin(t * 1.6 + phase) : 0.1;
      arm.elbow.rotation.z = running ? -1.2 + 0.5 * Math.sin(t * 1.6 + phase + 1.2) : -0.25;
      arm.wrist.rotation.y = running ? t * 1.2 + phase : 0;
    }

    /* 传送带：边框、支腿、滚筒（转动）、带面（条纹流动）与物料（前进） */
    var beltZ = 1.35;
    [-0.28, 0.28].forEach(function (dz) { solid.add(LP.box(THREE, 2.6, 0.1, 0.05), P.safety, -0.1, 0.36, beltZ + dz); });
    [[-1.3, -0.2], [-1.3, 0.2], [1.1, -0.2], [1.1, 0.2]].forEach(function (spot) { solid.add(LP.box(THREE, 0.05, 0.36, 0.05), P.steelDark, -0.1 + spot[0], 0, beltZ + spot[1]); });
    var rollerMaterial = new THREE.MeshStandardMaterial({ color: 0x9aa4a8, roughness: 0.4, metalness: 0.7 });
    var rollers = [];
    for (var r = 0; r < 9; r += 1) {
      var roller = new THREE.Mesh(tubeZ(THREE, 0.06, 0.5), rollerMaterial);
      roller.position.set(-1.3 + r * 0.3, 0.4, beltZ);
      rollers.push(roller);
    }
    var beltTexture = LP.canvasTexture(THREE, 64, 8, function (ctx, width, height) {
      ctx.fillStyle = "#1a1c1e";
      ctx.fillRect(0, 0, width, height);
      ctx.fillStyle = "#3a3e42";
      ctx.fillRect(0, 0, 6, height);
      ctx.fillRect(32, 0, 6, height);
    });
    beltTexture.wrapS = THREE.RepeatWrapping;
    beltTexture.repeat.set(8, 1);
    textures.push(beltTexture);
    var belt = new THREE.Mesh(LP.box(THREE, 2.6, 0.02, 0.44), new THREE.MeshStandardMaterial({ map: beltTexture, roughness: 0.8, metalness: 0.2 }));
    belt.position.set(-0.1, 0.47, beltZ);
    belt.castShadow = true;
    var crateMaterials = [P.containers[1], P.containers[3], P.steel].map(function (color) { return new THREE.MeshStandardMaterial({ color: color, roughness: 0.7, metalness: 0.1, flatShading: true }); });
    var crates = [];
    for (var c = 0; c < 4; c += 1) {
      var crate = new THREE.Mesh(LP.beveledBox(THREE, 0.22, 0.16, 0.22, 0.02), crateMaterials[c % 3]);
      crate.castShadow = true;
      crates.push(crate);
    }
    function placeCrates(t) {
      crates.forEach(function (crate, index) {
        crate.position.set(-1.3 + ((t * 0.35 + index * 0.65) % 2.6), 0.48, beltZ);
      });
    }
    placeCrates(0);

    function applyState(state) {
      if (state === lastState) return;
      lastState = state;
      running = state !== "locked";
      var lampColor = !running ? [0.35, 0.22, 0.06] : state === "completed" || state === "mastered" ? [1.3, 2.2, 0.9] : [2.3, 0.75, 1.3];
      lamp.material.color.setRGB(lampColor[0], lampColor[1], lampColor[2]);
      /* 机械臂上的指示灯带随供电状态点亮：锁定时只剩微光。 */
      armGlowMaterial.color.setScalar(!running ? 0.3 : state === "mastered" ? 1.9 : 1.5);
      drawSign(running);
    }

    function update(now) {
      var t = now * 0.001;
      arms.forEach(function (arm, index) { poseArm(arm, armPhase[index], t); });
      rollers.forEach(function (roller) { roller.rotation.z = running ? t * 6 : 0; });
      beltTexture.offset.x = running ? -t * 0.5 : 0;
      if (running) placeCrates(t);
    }

    return LP.finishLandmark(THREE, level, {
      solid: solid, glow: glow, apron: pad(THREE, level, { width: 4.6, depth: 3.4, chamfer: 0.3 }), structures: structures,
      extra: [sign, lamp].concat(arms.map(function (arm) { return arm.root; })).concat(rollers).concat([belt]).concat(crates),
      update: update, applyState: applyState, ringRadius: 2.6, bottom: T.floor
    });
  }

  var BUILDERS = {
    "pipeline-foundry": buildFoundry,
    "mirror-isle": buildMirrorIsle,
    "boot-gate": buildBootGate,
    "process-tower": buildProcessTower,
    "automation-workshop": buildWorkshop
  };

  /* ---------- 区域：架空平台、管廊与检修栈桥、配角建筑、管线与阀门、雾气与动态物 ---------- */

  /* 平台轮廓（世界 x, z）：甲板沿曙光港区码头前缘的水道铺设，东北角为铸厂基座北凸；南沿在暗潮深渊之前收住。 */
  var DECK = [[-17.6, 3.2], [8.2, 3.2], [8.2, 0.4], [15.4, 0.4], [15.4, 9.2], [-17.6, 9.2]];
  /* 悬浮车导轨（沿 x 的直线）、两排管廊与检修栈桥 */
  var GUIDE = { z: 7.5, y: 0.95, from: -16.8, to: 14.8 };
  var RACK_A = 8.2;
  var RACK_B = 8.9;
  var CATWALK = { z: 8.55, from: -10.0, to: 3.0 };

  function build(THREE, options) {
    var settings = options || {};
    var low = settings.tier === "low";
    var random = LP.rng(0x5157);
    var group = new THREE.Group();
    var textures = [];
    var dynamics = { vehicles: [], flags: [], billboards: [], blinkers: [], clouds: [], valves: [] };
    var aoExclude = [];
    var solid = LP.kit();
    var glow = LP.kit();
    var rail = LP.kit();
    var railGlow = LP.kit();
    var blinkers = [];

    /* ---------- 甲板：架在水上的钢板平台，顶面亮、侧面暗，棱边倒角；南沿与东西两端的桩柱、横撑与边灯 ---------- */
    solid.addPart({ geometry: LP.extrude(THREE, LP.planShape(THREE, DECK), T.floor, T.deck, 0.08), color: faces(THREE, P.deck, P.deckDark) });
    solid.addPart({ geometry: LP.extrude(THREE, LP.planShape(THREE, [[-17.3, 3.5], [-8.6, 3.5], [-8.6, 7.8], [-17.3, 7.8]]), T.deck, T.deck + 0.02, 0), color: P.grate });
    solid.addPart({ geometry: LP.extrude(THREE, LP.planShape(THREE, [[8.4, 0.7], [15.1, 0.7], [15.1, 7.8], [8.4, 7.8]]), T.deck, T.deck + 0.02, 0), color: mix(THREE, P.concrete, P.deck, 0.35) });
    for (var px = -17.2; px <= 15.0; px += 2.4) solid.add(LP.cylinder(THREE, 0.16, 0.18, 3.0, 7), P.steelDark, px, T.floor + 0.4, 9.5);
    for (var brace = 0; brace < 13; brace += 1) {
      var bx = -17.2 + brace * 2.4;
      solid.addPart(strut(THREE, [bx, T.floor + 0.6, 9.5], [bx + 2.4, T.deck - 0.2, 9.5], 0.06, P.steelDark));
    }
    for (var ez = 1.2; ez <= 8.8; ez += 2.2) solid.add(LP.cylinder(THREE, 0.16, 0.18, 3.0, 7), P.steelDark, 15.7, T.floor + 0.4, ez);
    for (var wz = 3.8; wz <= 8.8; wz += 2.2) solid.add(LP.cylinder(THREE, 0.16, 0.18, 3.0, 7), P.steelDark, -17.9, T.floor + 0.4, wz);
    /* 边灯：南沿琥珀、东沿青绿，稀疏点缀（水道一侧由交界雾带承担） */
    for (var dash = -17.2; dash < 15.0; dash += 2.2) glow.add(LP.box(THREE, 0.5, 0.04, 0.05), P.amber, dash + 0.25, T.deck + 0.02, 9.14);
    for (var dash4 = 0.8; dash4 < 9.0; dash4 += 2.2) glow.add(LP.box(THREE, 0.05, 0.04, 0.5), P.teal, 15.34, T.deck + 0.02, dash4 + 0.25);

    /* ---------- 护栏：北沿水道、东西两端、南沿与铸厂院子北凸 ---------- */
    LP.addRailing(THREE, rail, railGlow, [[-17.4, 3.45], [7.9, 3.45]], T.deck, { lampEvery: 6, steel: P.steel, lamp: P.teal });
    LP.addRailing(THREE, rail, railGlow, [[8.45, 0.65], [15.15, 0.65]], T.deck, { lampEvery: 6, steel: P.steel, lamp: P.amber });
    LP.addRailing(THREE, rail, railGlow, [[15.15, 0.65], [15.15, 8.95]], T.deck, { lampEvery: 6, steel: P.steel, lamp: P.teal });
    LP.addRailing(THREE, rail, railGlow, [[-17.4, 3.45], [-17.4, 8.95]], T.deck, { lampEvery: 6, steel: P.steel, lamp: P.teal });
    LP.addRailing(THREE, rail, railGlow, [[-17.4, 8.95], [9.6, 8.95]], T.deck, { lampEvery: 7, steel: P.steel, lamp: P.amber });
    LP.addRailing(THREE, rail, railGlow, [[11.0, 8.95], [15.15, 8.95]], T.deck, { lampEvery: 7, steel: P.steel, lamp: P.amber });

    /* ---------- 检修栈桥（第三层）：架空步道、立柱、护栏、两端沿 x 的楼梯；下方管廊与阀组 ---------- */
    solid.add(LP.box(THREE, CATWALK.to - CATWALK.from, 0.06, 0.5), mix(THREE, P.grate, P.deck, 0.5), (CATWALK.from + CATWALK.to) / 2, T.catwalk, CATWALK.z);
    solid.add(LP.box(THREE, CATWALK.to - CATWALK.from, 0.05, 0.07), P.steelDark, (CATWALK.from + CATWALK.to) / 2, T.catwalk - 0.03, CATWALK.z - 0.25);
    solid.add(LP.box(THREE, CATWALK.to - CATWALK.from, 0.05, 0.07), P.steelDark, (CATWALK.from + CATWALK.to) / 2, T.catwalk - 0.03, CATWALK.z + 0.25);
    for (var post = CATWALK.from; post <= CATWALK.to + 0.01; post += 3.25) {
      solid.add(LP.box(THREE, 0.07, T.catwalk - T.deck, 0.07), P.steel, post, T.deck, CATWALK.z - 0.2);
      solid.add(LP.box(THREE, 0.07, T.catwalk - T.deck, 0.07), P.steel, post, T.deck, CATWALK.z + 0.2);
      solid.addPart(strut(THREE, [post, T.deck + 0.3, CATWALK.z + 0.2], [post, T.catwalk - 0.3, CATWALK.z - 0.2], 0.04, P.steel));
    }
    LP.addRailing(THREE, rail, railGlow, [[CATWALK.from, CATWALK.z - 0.22], [CATWALK.to, CATWALK.z - 0.22]], T.catwalk + 0.03, { spacing: 1.3, height: 0.36, lampEvery: 6, steel: P.steel, lamp: P.teal });
    LP.addRailing(THREE, rail, railGlow, [[CATWALK.from, CATWALK.z + 0.22], [CATWALK.to, CATWALK.z + 0.22]], T.catwalk + 0.03, { spacing: 1.3, height: 0.36, lampEvery: 6, steel: P.steel, lamp: P.amber });
    /* 两端楼梯：顶端接栈桥端头，向西 / 向东下到甲板；两侧斜扶手 */
    sideStairs(THREE, solid, glow, CATWALK.from, CATWALK.z, 0.6, T.catwalk, T.deck, 12, 0.25, -1, { concrete: P.grate, edge: P.teal });
    sideStairs(THREE, solid, glow, CATWALK.to, CATWALK.z, 0.6, T.catwalk, T.deck, 12, 0.25, 1, { concrete: P.grate, edge: P.amber });
    [[CATWALK.from - 3.0, CATWALK.from], [CATWALK.to, CATWALK.to + 3.0]].forEach(function (span) {
      [-0.3, 0.3].forEach(function (dz) {
        solid.addPart(strut(THREE, [span[0], T.deck + 0.45, CATWALK.z + dz], [span[1], T.catwalk + 0.45, CATWALK.z + dz], 0.04, P.steel));
      });
    });

    /* ---------- 管廊：两排管架、静态钢管、流动光管与支管；阀门手轮（部分转动） ---------- */
    function rack(x, z) {
      solid.add(LP.box(THREE, 0.07, 1.1, 0.07), P.steel, x, T.deck, z - 0.35);
      solid.add(LP.box(THREE, 0.07, 1.1, 0.07), P.steel, x, T.deck, z + 0.35);
      solid.add(LP.box(THREE, 0.06, 0.06, 0.8), P.steel, x, -0.05, z);
      solid.add(LP.box(THREE, 0.06, 0.06, 0.8), P.steel, x, 0.3, z);
    }
    for (var rx = -17.0; rx <= 15.0; rx += 2.5) { rack(rx, RACK_A); rack(rx, RACK_B); }
    solid.add(LP.tubeX(THREE, 0.1, 32.4, 6), P.steel, -1.0, 0.1, RACK_A + 0.22);
    solid.add(LP.tubeX(THREE, 0.1, 32.4, 6), P.steel, -1.0, 0.4, RACK_B - 0.2);
    solid.add(LP.tubeX(THREE, 0.08, 32.4, 6), P.rust, -1.0, 0.4, RACK_B + 0.2);
    handwheel(solid, THREE, -12.4, 0.55, RACK_A + 0.1, P.safety);
    handwheel(solid, THREE, -0.8, 0.55, RACK_A + 0.1, P.safety);
    handwheel(solid, THREE, 5.6, 0.55, RACK_A + 0.1, P.safety);
    handwheel(solid, THREE, 12.0, 0.55, RACK_B + 0.1, P.safety);

    var pulse = LP.canvasTexture(THREE, 256, 4, function (context, width, height) {
      context.fillStyle = "#1b2230";
      context.fillRect(0, 0, width, height);
      var band = context.createLinearGradient(0, 0, width, 0);
      band.addColorStop(0, "rgba(255,255,255,0)");
      band.addColorStop(0.3, "rgba(255,255,255,0.85)");
      band.addColorStop(0.5, "rgba(255,255,255,1)");
      band.addColorStop(0.7, "rgba(255,255,255,0.85)");
      band.addColorStop(1, "rgba(255,255,255,0)");
      context.fillStyle = band;
      context.fillRect(0, 0, width, height);
    });
    pulse.wrapS = THREE.RepeatWrapping;
    pulse.repeat.set(16, 1);
    textures.push(pulse);
    var flowMaterials = [];
    function flowPipe(points, color, radius) {
      var curve = new THREE.CatmullRomCurve3(points.map(function (point) { return new THREE.Vector3(point[0], point[1], point[2]); }), false, "catmullrom", 0.2);
      var material = new THREE.MeshStandardMaterial({
        color: 0x2a3434, map: pulse, emissive: new THREE.Color(color).multiplyScalar(1.3), emissiveMap: pulse, emissiveIntensity: 1.0, roughness: 0.45, metalness: 0.3, flatShading: true
      });
      var tube = new THREE.Mesh(new THREE.TubeGeometry(curve, 120, radius || 0.09, 6, false), material);
      tube.castShadow = true;
      group.add(tube);
      flowMaterials.push(material);
      return tube;
    }
    /* 主管：青绿（A 排）横贯甲板、琥珀热流（B 排）自铸厂向西 */
    flowPipe([[-17.2, 0.1, RACK_A - 0.22], [-4.0, 0.1, RACK_A - 0.22], [8.0, 0.1, RACK_A - 0.22], [15.0, 0.1, RACK_A - 0.22]], 0x4fe0c8, 0.1);
    flowPipe([[-12.0, 0.1, RACK_B], [0.0, 0.1, RACK_B], [9.5, 0.1, RACK_B], [15.0, 0.1, RACK_B]], 0xffb060, 0.09);
    /* 支管：自管廊分别升到四座基座与镜像托架。通向支线车间的管廊桥只铺静态钢管——车间开放前供料线应是停着的。 */
    flowPipe([[-11.2, 0.1, RACK_A], [-11.2, 0.1, 7.4], [-11.2, 0.3, 6.9], [-10.6, 0.3, 5.8]], 0xff7aa8, 0.08);
    flowPipe([[-3.5, 0.1, RACK_A], [-3.5, 0.1, 7.5], [-3.5, 0.3, 6.9], [-3.0, 0.3, 6.0]], 0xc8f060, 0.08);
    flowPipe([[4.6, 0.1, RACK_A], [4.6, 0.1, 7.2], [4.6, -0.3, 6.3], [4.6, -0.45, 5.5]], 0x7ff0c8, 0.08);
    flowPipe([[11.0, 0.1, RACK_A], [11.0, 0.1, 6.2], [11.0, 0.3, 5.3], [11.0, 0.3, 4.6]], 0xffb060, 0.08);
    [[-11.2, 0.42, 7.35, 0.5], [-3.5, 0.42, 7.45, -0.4], [4.6, 0.42, 7.1, 0.35], [11.0, 0.42, 6.3, -0.45]].forEach(function (spot) {
      solid.add(tubeZ(THREE, 0.03, 0.16), P.steel, spot[0], spot[1] - 0.2, spot[2] + 0.08);
      var wheel = liveWheel(THREE, spot[0], spot[1], spot[2], spot[3]);
      group.add(wheel);
      dynamics.valves.push(wheel);
    });

    /* ---------- 悬浮车导轨：轨排、枕横、支柱与顶部琥珀灯带 ---------- */
    solid.add(LP.beveledBox(THREE, GUIDE.to - GUIDE.from, 0.14, 0.3, 0.02), P.steelDark, (GUIDE.from + GUIDE.to) / 2, GUIDE.y - 0.07, GUIDE.z);
    for (var tie = GUIDE.from; tie <= GUIDE.to; tie += 1.6) solid.add(LP.box(THREE, 0.06, 0.05, 0.5), P.steel, tie, GUIDE.y - 0.1, GUIDE.z);
    for (var pylon = -15.5; pylon <= 14.5; pylon += 3.2) {
      solid.add(LP.box(THREE, 0.1, GUIDE.y - 0.14 - T.deck, 0.1), P.steel, pylon, T.deck, GUIDE.z);
      solid.add(LP.beveledBox(THREE, 0.4, 0.08, 0.4, 0.01), P.steelDark, pylon, GUIDE.y - 0.2, GUIDE.z);
    }
    for (var gl = GUIDE.from; gl < GUIDE.to; gl += 2.4) glow.add(LP.box(THREE, 0.4, 0.03, 0.05), P.amber, gl + 0.2, GUIDE.y + 0.01, GUIDE.z);

    /* ---------- 配角建筑群：冷却塔、变电站、筒仓、泵房、管堆、悬臂吊、罐区、换热器、镜控站、渣坑、修包间、龙门吊、小火囱、栈桥下泵房与阀组、火炬塔 ---------- */
    solid.add(LP.lathe(THREE, [[1.05, 0], [0.9, 0.45], [0.7, 1.35], [0.78, 2.05], [0.92, 2.5], [0.9, 2.62], [0.78, 2.55], [0.66, 2.05], [0.58, 1.35], [0, 0.6]], 10), faces(THREE, 0x9a9f9a, 0x6f766f), -15.8, T.deck, 5.0);
    glow.add(LP.cylinder(THREE, 0.95, 0.95, 0.05, 10), P.teal, -15.8, T.deck + 2.5, 5.0);
    [[-16.6, 7.1], [-15.7, 7.1]].forEach(function (spot) {
      solid.add(LP.beveledBox(THREE, 0.6, 0.7, 0.5, 0.02), P.tanks[1], spot[0], T.deck, spot[1]);
      for (var fin = 0; fin < 4; fin += 1) solid.add(LP.box(THREE, 0.04, 0.5, 0.4), P.steelDark, spot[0] - 0.26 + fin * 0.17, T.deck + 0.1, spot[1] + 0.28);
      for (var ins = 0; ins < 3; ins += 1) solid.add(LP.cylinder(THREE, 0.04, 0.05, 0.24, 6), 0xd8d0c0, spot[0] - 0.18 + ins * 0.18, T.deck + 0.7, spot[1]);
    });
    solid.add(LP.box(THREE, 1.4, 0.06, 0.06), P.steel, -16.15, T.deck + 1.1, 7.1);
    [[-16.5, 3.9], [-15.6, 3.9], [-16.05, 3.3]].forEach(function (spot) {
      solid.add(LP.cylinder(THREE, 0.34, 0.34, 1.4, 8), P.tanks[0], spot[0], T.deck + 0.25, spot[1]);
      solid.add(LP.lathe(THREE, [[0.34, 0], [0.26, 0.12], [0.12, 0.22], [0, 0.24]], 8), P.tanks[2], spot[0], T.deck + 1.65, spot[1]);
      for (var leg = 0; leg < 4; leg += 1) solid.add(LP.box(THREE, 0.06, 0.25, 0.06), P.steelDark, spot[0] + (leg & 1 ? 0.22 : -0.22), T.deck, spot[1] + (leg & 2 ? 0.22 : -0.22));
    });
    solid.add(LP.beveledBox(THREE, 1.4, 1.0, 1.1, 0.03, 0.06), P.walls[2], -7.3, T.deck, 4.6);
    LP.addWindows(THREE, random, glow, -7.3, T.deck, 4.6, 1.4, 1.0, 1.1, { lit: 0.5, margin: 0.3, colors: [P.amber, P.white], dim: P.dim, stepX: 0.32 });
    solid.add(LP.cylinder(THREE, 0.09, 0.09, 1.2, 6), P.steel, -7.9, T.deck + 0.9, 4.1);
    solid.add(LP.tubeX(THREE, 0.09, 1.2, 6), P.steel, -7.3, T.deck + 2.1, 4.1);
    solid.add(LP.cylinder(THREE, 0.09, 0.09, 1.2, 6), P.steel, -6.7, T.deck + 0.9, 4.1);
    [[-7.7, 0.1], [-7.5, 0.3], [-7.3, 0.1], [-7.3, 0.3], [-7.1, 0.1], [-7.5, 0.5], [-7.3, 0.5]].forEach(function (pipe) {
      solid.add(LP.tubeX(THREE, 0.1, 1.1, 6), pipe[1] > 0.4 ? P.rust : P.steel, pipe[0], T.deck + 0.1 + pipe[1], 6.0);
    });
    solid.add(LP.cylinder(THREE, 0.07, 0.09, 1.6, 6), P.safety, -6.9, T.deck, 3.6);
    solid.add(LP.box(THREE, 1.1, 0.12, 0.12), P.safety, -6.45, T.deck + 1.6, 3.6);
    solid.add(LP.cylinder(THREE, 0.012, 0.012, 0.7, 4), P.steel, -6.0, T.deck + 0.9, 3.6);
    solid.add(LP.box(THREE, 0.12, 0.18, 0.1), P.steel, -6.0, T.deck + 0.75, 3.6);
    glow.add(LP.quad(THREE, 0.1, 0.1), P.amber, -6.88, T.deck + 1.66, 3.7);
    [[3.4, 5.7], [3.4, 6.4]].forEach(function (spot) {
      var tank = LP.lathe(THREE, [[0, -0.8], [0.3, -0.75], [0.36, -0.5], [0.36, 0.5], [0.3, 0.75], [0, 0.8]], 10);
      tank.rotateZ(Math.PI / 2);
      solid.add(tank, P.tanks[3], spot[0], T.deck + 0.42, spot[1]);
      [-0.5, 0.5].forEach(function (dx) { solid.add(LP.box(THREE, 0.1, 0.3, 0.5), P.steelDark, spot[0] + dx, T.deck, spot[1]); });
    });
    var exchanger = LP.cylinder(THREE, 0.26, 0.26, 1.8, 8);
    exchanger.rotateZ(Math.PI / 2);
    solid.add(exchanger, P.tanks[0], 1.0, T.deck + 0.45, 6.2);
    for (var fin = 0; fin < 7; fin += 1) solid.add(LP.box(THREE, 0.03, 0.6, 0.6), P.steel, 0.35 + fin * 0.22, T.deck + 0.15, 6.2);
    solid.add(LP.lathe(THREE, [[0, 0], [0.45, 0], [0.42, 0.22], [0.3, 0.4], [0.12, 0.5], [0, 0.52]], 8), 0x6a7478, 5.9, T.deck, 6.4);
    solid.add(LP.cylinder(THREE, 0.02, 0.03, 0.8, 5), P.steel, 5.9, T.deck + 0.5, 6.4);
    solid.add(LP.box(THREE, 0.3, 0.03, 0.03), P.steel, 5.9, T.deck + 1.2, 6.4);
    glow.add(LP.quad(THREE, 0.2, 0.12), P.mint, 5.9, T.deck + 0.2, 6.86);
    solid.add(LP.beveledBox(THREE, 1.0, 0.8, 0.8, 0.03, 0.05), P.walls[4], 0.4, T.deck, 4.3);
    glow.add(LP.quad(THREE, 0.7, 0.22), P.mint, 0.4, T.deck + 0.42, 4.71);
    solid.add(LP.beveledBox(THREE, 1.1, 0.7, 0.9, 0.03, 0.05), P.steelDark, 9.4, T.deck, 5.8);
    solid.add(LP.box(THREE, 0.9, 0.1, 0.7), 0x1a1612, 9.4, T.deck + 0.7, 5.8);
    glow.add(LP.quad(THREE, 0.5, 0.08), P.molten, 9.4, T.deck + 0.6, 6.26);
    solid.add(LP.wedge(THREE, 1.7, 1.0, 0.5), P.walls[3], 12.6, T.deck + 0.9, 5.3);
    solid.add(LP.beveledBox(THREE, 1.7, 0.9, 1.0, 0.03, 0.06), P.walls[3], 12.6, T.deck, 5.8);
    glow.add(LP.quad(THREE, 1.1, 0.16), P.amber, 12.6, T.deck + 0.5, 6.31);
    solid.add(LP.box(THREE, 0.12, 0.08, 0.6), P.steelDark, 12.6, T.deck + 0.02, 6.31);
    [[10.2, 6.9], [11.4, 6.9]].forEach(function (spot) { solid.add(LP.box(THREE, 0.1, 1.5, 0.1), P.safety, spot[0], T.deck, spot[1]); });
    solid.add(LP.box(THREE, 1.5, 0.12, 0.12), P.safety, 10.8, T.deck + 1.5, 6.9);
    solid.add(LP.box(THREE, 0.1, 0.1, 0.9), P.safety, 10.8, T.deck + 1.62, 7.25);
    solid.add(LP.cylinder(THREE, 0.012, 0.012, 0.8, 4), P.steel, 10.8, T.deck + 0.75, 7.5);
    solid.add(LP.box(THREE, 0.14, 0.2, 0.1), P.steel, 10.8, T.deck + 0.6, 7.5);
    solid.add(LP.lathe(THREE, [[0.42, 0], [0.4, 0.3], [0.3, 2.3], [0.34, 2.4], [0.34, 2.55], [0, 2.55]], 8), P.brick, 14.6, T.deck, 5.3);
    solid.add(LP.cylinder(THREE, 0.32, 0.32, 0.08, 8), P.steel, 14.6, T.deck + 1.8, 5.3);
    solid.add(LP.beveledBox(THREE, 0.7, 1.6, 0.7, 0.03, 0.06), P.tanks[0], 14.7, T.deck, 1.8);
    solid.add(LP.lathe(THREE, [[0.4, 0], [0.3, 0.18], [0.1, 0.3], [0, 0.32]], 8), P.tanks[2], 14.7, T.deck + 1.6, 1.8);
    solid.add(LP.cylinder(THREE, 0.5, 0.5, 0.7, 10), P.tanks[1], 14.5, T.deck, 3.6);
    glow.add(LP.cylinder(THREE, 0.46, 0.46, 0.03, 10), P.teal, 14.5, T.deck + 0.7, 3.6);
    solid.add(LP.beveledBox(THREE, 1.6, 1.0, 1.0, 0.03, 0.06), P.walls[1], -2.0, T.deck, 8.55);
    glow.add(LP.quad(THREE, 1.0, 0.1), P.teal, -2.0, T.deck + 0.8, 8.0);
    solid.add(LP.box(THREE, 0.9, 0.12, 0.12), P.steel, 1.5, T.deck + 0.9, 8.55);
    [[1.2, 8.4], [1.5, 8.7], [1.8, 8.4]].forEach(function (spot) { solid.add(LP.cylinder(THREE, 0.04, 0.04, 0.9, 6), P.steel, spot[0], T.deck, spot[1]); handwheel(solid, THREE, spot[0], T.deck + 0.95, spot[1], P.safety); });
    solid.add(LP.cylinder(THREE, 0.08, 0.1, 4.4, 6), P.steel, 14.7, T.deck, 8.3);
    for (var ring = 0; ring < 3; ring += 1) solid.add(LP.cylinder(THREE, 0.1, 0.1, 0.06, 6), P.safety, 14.7, T.deck + 1.0 + ring * 1.3, 8.3);

    /* ---------- 管廊桥：自甲板南沿接到自动化工坊基座，桥面、护栏、两根钢管与桥墩 ---------- */
    solid.add(LP.beveledBox(THREE, 1.3, 0.1, 1.6, 0.02), P.grate, 10.3, T.deck - 0.1, 9.9);
    LP.addRailing(THREE, rail, railGlow, [[9.7, 9.15], [9.7, 10.6]], T.deck, { spacing: 0.7, lampEvery: 3, steel: P.steel, lamp: P.amber });
    LP.addRailing(THREE, rail, railGlow, [[10.9, 10.6], [10.9, 9.15]], T.deck, { spacing: 0.7, lampEvery: 3, steel: P.steel, lamp: P.amber });
    [[9.9, 9.9], [10.7, 9.9]].forEach(function (spot) { solid.add(LP.cylinder(THREE, 0.12, 0.14, 3.0, 7), P.steelDark, spot[0], T.floor + 0.4, spot[1]); });
    [[10.0, -0.3], [10.0, 0.0]].forEach(function (spot) { solid.add(tubeZ(THREE, 0.07, 1.5), P.steel, spot[0], spot[1], 9.9); });

    /* ---------- 水面细节：西端取水口、东端排水口（蒸汽）、航标浮标 ---------- */
    solid.add(LP.beveledBox(THREE, 1.2, 1.2, 1.0, 0.03, 0.06), P.concreteDark, -16.4, T.water + 0.2, 10.3);
    for (var bar = 0; bar < 5; bar += 1) solid.add(LP.box(THREE, 0.06, 0.9, 0.04), P.steel, -16.85 + bar * 0.22, T.water + 0.35, 10.81);
    solid.add(tubeZ(THREE, 0.16, 1.6), P.steel, -16.4, T.deck + 0.3, 9.6);
    var outfall = LP.cylinder(THREE, 0.2, 0.2, 1.4, 6);
    outfall.rotateZ(Math.PI / 2);
    solid.add(outfall, P.rust, 15.9, T.water + 0.5, 6.5);
    [[-19.4, 6.5], [17.0, 4.6], [14.6, 11.3]].forEach(function (spot) {
      solid.add(LP.lathe(THREE, [[0.3, 0], [0.34, 0.2], [0.22, 0.5], [0.08, 0.62], [0, 0.64]], 8), P.safety, spot[0], T.water - 0.1, spot[1]);
      blinkers.push({ x: spot[0], y: T.water + 0.68, z: spot[1], phase: random() * 6.28, color: P.amber });
    });

    /* ---------- 大气：工业色调的雾——与曙光港区交界的水道上一带青绿，南沿向暗潮深渊淡出的青绿/琥珀，外围水面的薄霾；蒸汽与粉尘 ---------- */
    function mistTexture(direction) {
      var texture = LP.canvasTexture(THREE, 256, 128, function (context, width, height) {
        context.fillStyle = "rgba(255,255,255,0)";
        context.fillRect(0, 0, width, height);
        var along = context.createLinearGradient(0, 0, 0, height);
        if (direction === "south") {
          along.addColorStop(0, "rgba(255,255,255,0)");
          along.addColorStop(0.45, "rgba(255,255,255,0.75)");
          along.addColorStop(1, "rgba(255,255,255,0.9)");
        } else if (direction === "north") {
          along.addColorStop(0, "rgba(255,255,255,0.9)");
          along.addColorStop(0.5, "rgba(255,255,255,0.8)");
          along.addColorStop(1, "rgba(255,255,255,0)");
        } else {
          along.addColorStop(0, "rgba(255,255,255,0)");
          along.addColorStop(0.3, "rgba(255,255,255,0.9)");
          along.addColorStop(0.7, "rgba(255,255,255,0.9)");
          along.addColorStop(1, "rgba(255,255,255,0)");
        }
        context.fillStyle = along;
        context.fillRect(0, 0, width, height);
        context.globalCompositeOperation = "destination-in";
        var across = context.createLinearGradient(0, 0, width, 0);
        across.addColorStop(0, "rgba(255,255,255,0)");
        across.addColorStop(0.15, "rgba(255,255,255,1)");
        across.addColorStop(0.85, "rgba(255,255,255,1)");
        across.addColorStop(1, "rgba(255,255,255,0)");
        context.fillStyle = across;
        context.fillRect(0, 0, width, height);
      });
      textures.push(texture);
      return texture;
    }
    function sheet(texture, color, opacity, w, d, x, y, z) {
      var mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, d), new THREE.MeshBasicMaterial({ map: texture, color: color, transparent: true, opacity: opacity, depthWrite: false, side: THREE.DoubleSide, fog: false }));
      mesh.geometry.rotateX(-Math.PI / 2);
      mesh.position.set(x, y, z);
      mesh.renderOrder = 2;
      group.add(mesh);
      aoExclude.push(mesh);
      return mesh;
    }
    var boundaryMist = mistTexture("north");
    [[0.4, 0.9], [-0.3, 0.9], [-1.2, 0.85]].forEach(function (level) { sheet(boundaryMist, 0x1c3a34, level[1], 30, 3.6, -6.5, level[0], 3.3); });
    var southMist = mistTexture("south");
    [[1.1, 0.5], [0.1, 0.85], [-0.8, 0.85], [-1.7, 0.8]].forEach(function (level) { sheet(southMist, 0x243a30, level[1], 38, 3.8, -1.0, level[0], 10.1); });
    sheet(mistTexture("both"), 0x1e2e2a, 0.4, 50, 17, -1.0, T.water + 0.7, 6.0);

    var dot = LP.softDot(THREE);
    textures.push(dot);
    var steamCount = low ? 60 : 120;
    var steamPositions = new Float32Array(steamCount * 3);
    var steamSeeds = [];
    var steamSources = [[-15.8, T.deck + 2.7, 5.0], [14.5, T.deck + 0.75, 3.6], [16.2, T.water + 0.2, 6.5]];
    for (var s = 0; s < steamCount; s += 1) {
      steamSeeds.push({ source: steamSources[s % steamSources.length], age: random(), drift: random() * 6.28 });
    }
    var steamGeometry = new THREE.BufferGeometry();
    steamGeometry.setAttribute("position", new THREE.BufferAttribute(steamPositions, 3));
    var steam = new THREE.Points(steamGeometry, new THREE.PointsMaterial({ map: dot, color: 0xd8efe8, size: 0.5, transparent: true, opacity: 0.32, depthWrite: false, blending: THREE.NormalBlending }));
    group.add(steam);
    aoExclude.push(steam);
    var dustCount = low ? 50 : 100;
    var dustPositions = new Float32Array(dustCount * 3);
    var dustBase = new Float32Array(dustCount * 3);
    var dustSeeds = [];
    for (var d = 0; d < dustCount; d += 1) {
      dustBase[d * 3] = -17 + random() * 32;
      dustBase[d * 3 + 1] = T.deck + random() * 3.5;
      dustBase[d * 3 + 2] = 3.5 + random() * 5.5;
      dustSeeds.push(random() * 6.28);
    }
    dustPositions.set(dustBase);
    var dustGeometry = new THREE.BufferGeometry();
    dustGeometry.setAttribute("position", new THREE.BufferAttribute(dustPositions, 3));
    var dustPoints = new THREE.Points(dustGeometry, new THREE.PointsMaterial({ map: dot, color: 0xe3a84a, size: 0.12, transparent: true, opacity: 0.7, depthWrite: false, blending: THREE.AdditiveBlending }));
    group.add(dustPoints);
    aoExclude.push(dustPoints);
    var dust = { points: dustPoints, base: dustBase, seeds: dustSeeds, count: dustCount };

    var cloudMaterial = new THREE.MeshStandardMaterial({ color: 0x6b6058, roughness: 1, metalness: 0, transparent: true, opacity: 0.36, flatShading: true });
    var cloudGeometry = new THREE.IcosahedronGeometry(1, 1);
    for (var c = 0; c < 3; c += 1) {
      var cloud = new THREE.Mesh(cloudGeometry, cloudMaterial);
      cloud.position.set(-14 + c * 11 + random() * 2, 10.0 + random() * 1.6, 3 + random() * 5);
      cloud.scale.set(2.4 + random() * 1.8, 0.6 + random() * 0.3, 1.5 + random() * 1.0);
      cloud.rotation.y = random() * 3;
      group.add(cloud);
      dynamics.clouds.push({ mesh: cloud, speed: 0.12 + random() * 0.08, x0: cloud.position.x });
    }

    /* 火炬：塔顶的火焰锥（update 驱动闪烁） */
    var flame = new THREE.Mesh(new THREE.ConeGeometry(0.22, 0.9, 7), new THREE.MeshBasicMaterial({ color: new THREE.Color(P.molten).multiplyScalar(0.9), transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }));
    flame.position.set(14.7, T.deck + 4.85, 8.3);
    flame.renderOrder = 3;
    group.add(flame);
    aoExclude.push(flame);

    /* ---------- 动态物：悬浮载重车沿导轨穿行、全息广告牌轮播、旗帜飘动、航标灯闪烁 ---------- */
    var vehicleSolid = LP.kit();
    vehicleSolid.add(LP.beveledBox(THREE, 0.92, 0.16, 0.5, 0.02, 0.05), 0x4e5a5c);
    vehicleSolid.add(LP.beveledBox(THREE, 0.3, 0.22, 0.42, 0.02, 0.04), 0x2a3236, -0.3, 0.16, 0);
    vehicleSolid.add(LP.box(THREE, 0.1, 0.06, 0.4), P.steelDark, -0.46, 0.08, 0);
    var vehicleGlow = LP.kit();
    vehicleGlow.add(LP.box(THREE, 0.06, 0.06, 0.1), P.amber, -0.47, 0.1, 0.14);
    vehicleGlow.add(LP.box(THREE, 0.06, 0.06, 0.1), P.amber, -0.47, 0.1, -0.14);
    vehicleGlow.add(LP.box(THREE, 0.06, 0.05, 0.34), P.white, 0.46, 0.08, 0);
    vehicleGlow.add(LP.cylinder(THREE, 0.05, 0.05, 0.06, 6), P.red, -0.3, 0.38, 0);
    var vehicleBodyGeometry = LP.kitGeometry(THREE, vehicleSolid);
    var vehicleLightGeometry = LP.kitGeometry(THREE, vehicleGlow);
    var vehicleBodyMaterial = LP.solidMaterial(THREE, { roughness: 0.5, metalness: 0.4 });
    var vehicleLightMaterial = LP.glowMaterial(THREE, 1.6);
    var guideCurve = new THREE.LineCurve3(new THREE.Vector3(GUIDE.from, GUIDE.y + 0.3, GUIDE.z), new THREE.Vector3(GUIDE.to, GUIDE.y + 0.3, GUIDE.z));
    [[0, 0.022, 1], [0.36, 0.022, 1], [0.7, 0.019, -1]].forEach(function (spec) {
      var vehicle = new THREE.Group();
      var body = new THREE.Mesh(vehicleBodyGeometry, vehicleBodyMaterial);
      body.castShadow = true;
      vehicle.add(body);
      vehicle.add(new THREE.Mesh(vehicleLightGeometry, vehicleLightMaterial));
      var loadKit = LP.kit();
      if (spec[0] === 0) loadKit.add(LP.beveledBox(THREE, 0.5, 0.3, 0.36, 0.02, 0.03), P.containers[0], 0.12, 0.16, 0);
      else if (spec[0] < 0.5) loadKit.add(LP.lathe(THREE, [[0.14, 0], [0.24, 0.26], [0.24, 0.32], [0, 0.32]], 6), P.tanks[2], 0.12, 0.16, 0);
      else loadKit.add(LP.tubeX(THREE, 0.08, 0.6, 6), P.rust, 0.12, 0.3, 0.0);
      var load = new THREE.Mesh(LP.kitGeometry(THREE, loadKit), LP.solidMaterial(THREE, { roughness: 0.7, metalness: 0.2 }));
      load.castShadow = true;
      vehicle.add(load);
      group.add(vehicle);
      dynamics.vehicles.push({ group: vehicle, curve: guideCurve, offset: spec[1], speed: spec[2], direction: spec[3] });
    });

    var billboardFont = '700 34px "Microsoft YaHei", "PingFang SC", "Noto Sans SC", sans-serif';
    function billboard(x, y, z, rotationY, width, height, designs) {
      var canvas = document.createElement("canvas");
      canvas.width = 256;
      canvas.height = 128;
      var context = canvas.getContext("2d");
      var texture = new THREE.CanvasTexture(canvas);
      texture.colorSpace = THREE.SRGBColorSpace;
      textures.push(texture);
      var screen = new THREE.Mesh(new THREE.PlaneGeometry(width, height), new THREE.MeshBasicMaterial({ map: texture, transparent: true, opacity: 0.92, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, color: new THREE.Color(1.6, 1.6, 1.6) }));
      screen.rotation.y = rotationY;
      screen.position.set(x + Math.sin(rotationY) * 0.09, y, z + Math.cos(rotationY) * 0.09);
      screen.renderOrder = 3;
      group.add(screen);
      var frame = new THREE.Mesh(LP.beveledBox(THREE, width + 0.12, height + 0.12, 0.06, 0.02), new THREE.MeshStandardMaterial({ color: 0x2a3236, roughness: 0.6, metalness: 0.5 }));
      frame.rotation.y = rotationY;
      frame.position.set(x - Math.sin(rotationY) * 0.04, y - (height + 0.12) / 2, z - Math.cos(rotationY) * 0.04);
      frame.castShadow = true;
      group.add(frame);
      var bracket = new THREE.Mesh(LP.box(THREE, 0.06, 0.6, 0.06), new THREE.MeshStandardMaterial({ color: 0x7a858a, roughness: 0.6, metalness: 0.5 }));
      bracket.rotation.y = rotationY;
      bracket.position.set(x - Math.sin(rotationY) * 0.05, y - height / 2 - 0.6, z - Math.cos(rotationY) * 0.05);
      group.add(bracket);
      aoExclude.push(screen);
      dynamics.billboards.push({ screen: screen, context: context, texture: texture, designs: designs, index: -1, next: 0, flip: -1 });
    }
    function drawBillboard(board, index) {
      var context = board.context;
      var design = board.designs[index];
      context.clearRect(0, 0, 256, 128);
      context.fillStyle = "rgba(8, 16, 14, 0.74)";
      context.fillRect(0, 0, 256, 128);
      context.strokeStyle = design.color;
      context.lineWidth = 4;
      context.strokeRect(6, 6, 244, 116);
      context.font = billboardFont;
      context.textAlign = "center";
      context.textBaseline = "middle";
      context.shadowColor = design.color;
      context.shadowBlur = 18;
      context.fillStyle = design.color;
      context.fillText(design.title, 128, 50);
      context.shadowBlur = 8;
      context.font = '500 20px Rajdhani, "Microsoft YaHei", sans-serif';
      context.fillText(design.subtitle, 128, 92);
      context.shadowBlur = 0;
      context.fillStyle = "rgba(0, 0, 0, 0.35)";
      for (var line = 0; line < 128; line += 4) context.fillRect(0, line, 256, 1.5);
      board.texture.needsUpdate = true;
    }
    billboard(13.6, 2.5, 5.6, 0.5, 1.3, 0.65, [
      { title: "管线铸厂", subtitle: "PIPELINE FOUNDRY", color: "#ffb060" },
      { title: "高温作业", subtitle: "HIGH TEMP", color: "#ff7a6a" },
      { title: "铁水出钢", subtitle: "TAPPING", color: "#ffe0a0" }
    ]);
    billboard(-9.0, 3.0, 8.55, 0.25, 1.3, 0.65, [
      { title: "系统中枢", subtitle: "SYSTEM HUB", color: "#7ff0c8" },
      { title: "调度中心", subtitle: "DISPATCH", color: "#ff7aa8" },
      { title: "产线正常", subtitle: "LINES OK", color: "#c8f060" }
    ]);
    billboard(-15.6, 2.3, 6.7, 0.6, 1.2, 0.6, [
      { title: "进程高塔", subtitle: "PROCESS TOWER", color: "#ff9ec0" },
      { title: "线程调度", subtitle: "THREADS 128", color: "#ffffff" },
      { title: "电梯检修", subtitle: "LIFT CHECK", color: "#ffb060" }
    ]);

    function flag(x, y, z, color, poleHeight) {
      var pole = new THREE.Mesh(LP.cylinder(THREE, 0.022, 0.03, poleHeight, 5), new THREE.MeshStandardMaterial({ color: 0x8a94a8, roughness: 0.5, metalness: 0.6 }));
      pole.position.set(x, y, z);
      pole.castShadow = true;
      group.add(pole);
      var geometry = new THREE.PlaneGeometry(0.72, 0.44, 8, 5);
      geometry.translate(0.36, 0, 0);
      var cloth = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color: color, roughness: 0.9, metalness: 0, side: THREE.DoubleSide, emissive: new THREE.Color(color).multiplyScalar(0.25) }));
      cloth.position.set(x, y + poleHeight - 0.26, z);
      cloth.castShadow = true;
      group.add(cloth);
      dynamics.flags.push({ mesh: cloth, base: geometry.attributes.position.array.slice() });
    }
    flag(-9.4, T.catwalk + 0.03, 8.3, P.safety, 1.1);
    flag(-5.3, 0, 3.7, 0xe8e8e0, 1.0);
    flag(13.6, 0, 1.2, P.safety, 1.1);

    blinkers.forEach(function (spot) {
      var material = new THREE.MeshBasicMaterial({ color: new THREE.Color(spot.color || P.amber) });
      var bulb = new THREE.Mesh(LP.cylinder(THREE, 0.07, 0.07, 0.07, 6), material);
      bulb.position.set(spot.x, spot.y, spot.z);
      group.add(bulb);
      spot.material = material;
    });

    /* 局部彩色光：铸厂炉火暖橙、高塔品红、引导门黄绿 */
    [[11.0, 1.4, 3.6, 0xff9a5a, 0.9, 6], [-11.0, 1.6, 5.6, 0xff6a9a, 0.6, 5], [-3.5, 1.8, 5.0, 0xc8f060, 0.5, 5]].forEach(function (spec) {
      var light = new THREE.PointLight(spec[3], spec[4], spec[5], 1.6);
      light.position.set(spec[0], spec[1], spec[2]);
      group.add(light);
    });

    /* ---------- 收尾：合并静态件成少量网格 ---------- */
    var terrain = solid.build(THREE, LP.solidMaterial(THREE, { roughness: 0.86, metalness: 0.08 }));
    terrain.castShadow = true;
    terrain.receiveShadow = true;
    group.add(terrain);
    group.add(glow.build(THREE, LP.glowMaterial(THREE, 1.15)));
    var railMesh = rail.build(THREE, new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.5, metalness: 0.6 }));
    railMesh.castShadow = true;
    group.add(railMesh);
    group.add(railGlow.build(THREE, LP.glowMaterial(THREE, 1.15)));

    var tangent = new THREE.Vector3();
    var forward = new THREE.Vector3(1, 0, 0);
    function update(now) {
      var t = now * 0.001;
      dynamics.vehicles.forEach(function (vehicle) {
        var u = ((t * vehicle.speed + vehicle.offset) % 1 + 1) % 1;
        var point = vehicle.curve.getPointAt(u);
        var ahead = vehicle.curve.getPointAt((u + 0.01 * vehicle.direction + 1) % 1);
        vehicle.group.position.copy(point);
        tangent.copy(ahead).sub(point).normalize();
        vehicle.group.quaternion.setFromUnitVectors(forward, tangent);
      });
      dynamics.flags.forEach(function (cloth) {
        var attribute = cloth.mesh.geometry.attributes.position;
        for (var v = 0; v < attribute.count; v += 1) {
          var bx = cloth.base[v * 3];
          attribute.array[v * 3 + 2] = cloth.base[v * 3 + 2] + Math.sin(bx * 7 - t * 7) * 0.07 * bx / 0.72 + Math.sin(bx * 3 - t * 4) * 0.03;
        }
        attribute.needsUpdate = true;
        cloth.mesh.geometry.computeVertexNormals();
      });
      dynamics.billboards.forEach(function (board) {
        if (t >= board.next) {
          board.index = (board.index + 1) % board.designs.length;
          board.next = t + 3.2;
          board.flip = board.index === 0 && t === 0 ? -1 : t + 0.32;
          drawBillboard(board, board.index);
        }
        board.screen.scale.y = board.flip > t ? Math.max(0.05, Math.abs(Math.sin((board.flip - t) / 0.32 * Math.PI))) : 1;
      });
      blinkers.forEach(function (spot) {
        spot.material.color.setRGB(spot.color[0], spot.color[1], spot.color[2]);
        if (Math.sin(t * 2.4 + spot.phase) < 0.2) spot.material.color.multiplyScalar(0.08);
      });
      dynamics.valves.forEach(function (wheel) { wheel.rotation.z = t * wheel.userData.speed; });
      flowMaterials.forEach(function (material) { material.map.offset.x = -t * 0.22; });
      dynamics.clouds.forEach(function (cloud) {
        cloud.mesh.position.x = cloud.x0 + ((t * cloud.speed + 40) % 40) - 20;
      });
      for (var s = 0; s < steamCount; s += 1) {
        var seed = steamSeeds[s];
        var age = (t * 0.18 + seed.age) % 1;
        steamPositions[s * 3] = seed.source[0] + Math.sin(seed.drift + age * 2) * 0.5 * age + age * 0.6;
        steamPositions[s * 3 + 1] = seed.source[1] + age * 2.4;
        steamPositions[s * 3 + 2] = seed.source[2] + Math.cos(seed.drift + age * 1.7) * 0.5 * age;
      }
      steamGeometry.attributes.position.needsUpdate = true;
      steam.material.opacity = 0.3 + 0.04 * Math.sin(t * 0.7);
      var dustPosition = dust.points.geometry.attributes.position;
      for (var d = 0; d < dust.count; d += 1) {
        dustPosition.array[d * 3] = dust.base[d * 3] + Math.sin(t * 0.4 + dust.seeds[d]) * 0.3;
        dustPosition.array[d * 3 + 1] = dust.base[d * 3 + 1] + Math.sin(t * 0.3 + dust.seeds[d] * 0.7) * 0.3;
        dustPosition.array[d * 3 + 2] = dust.base[d * 3 + 2] + Math.cos(t * 0.35 + dust.seeds[d]) * 0.3;
      }
      dustPosition.needsUpdate = true;
      flame.scale.set(1 + 0.15 * Math.sin(t * 11), 1 + 0.25 * Math.sin(t * 9 + 1), 1 + 0.15 * Math.cos(t * 12));
      flame.material.opacity = 0.75 + 0.15 * Math.sin(t * 13);
    }

    function dispose() {
      group.traverse(function (object) {
        if (object.geometry) object.geometry.dispose();
        if (object.material) {
          (Array.isArray(object.material) ? object.material : [object.material]).forEach(function (material) { material.dispose(); });
        }
      });
      textures.forEach(function (texture) { texture.dispose(); });
    }

    update(0);
    return { group: group, update: update, dispose: dispose, aoExclude: aoExclude };
  }

  window.ZhiyuRegionSystem = {
    landmarkIds: LANDMARK_IDS,
    fogColor: FOG_COLOR,
    buildLandmark: function (THREE, level) {
      var builder = BUILDERS[level.id];
      if (!builder) return null;
      return builder(THREE, level, LP.rng(0x7159 + level.id.length));
    },
    build: build
  };
}());
