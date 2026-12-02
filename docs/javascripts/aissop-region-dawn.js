/* 《智域守望》曙光港区：港口运河地貌、四座地标的程序化低多边形建筑、配角建筑群与动态物。
   纯几何与环境模块，不接触游戏状态；由 aissop-game.js 的三维地图在挂载时构建：
   buildLandmark 产出一座地标（建筑、广场与状态发光件），build 产出区域地形、配角建筑、道路管线、水面、雾气与动态物，
   返回 group / update / dispose。全部几何由代码生成，不加载任何外部模型文件。 */
(function () {
  "use strict";

  var LP = window.ZhiyuLowPoly;
  var LANDMARK_IDS = ["terminal-rift", "zero-gate", "core-district", "data-repair"];

  /* ---------- 色板：sRGB 十六进制由 THREE.Color 转入线性空间；窗格光色为线性高动态范围（可大于 1，进入泛光） ---------- */
  var P = {
    concrete: 0x44536c,
    concreteDark: 0x1e2432,
    cliff: 0x1b2029,
    asphalt: 0x1a1f2b,
    steel: 0x59657a,
    steelDark: 0x232a38,
    gold: 0xd9a441,
    safety: 0xd9a21b,
    sandstone: 0x7a6a52,
    sandstoneDark: 0x5a4d3c,
    teal: 0x34505c,
    walls: [0x56668a, 0x6a7890, 0x46556b, 0x7a6660, 0x4a6c78, 0x8a7860, 0x3f4a60, 0x5e6c8c],
    containers: [0x2f7f8f, 0xb55a4a, 0x4a6fb5, 0x7a4f9f, 0xc9a227, 0x3f8a5a],
    warm: [1.7, 1.1, 0.5],
    cyan: [0.45, 1.5, 1.9],
    white: [1.5, 1.5, 1.65],
    pink: [1.9, 0.55, 1.1],
    dim: [0.16, 0.19, 0.27]
  };
  var T = { upper: 1.4, mid: 0, dock: -1.6, floor: -3.6, water: -3.0 };
  var FOG_COLOR = 0x0b1a2e;

  function mix(THREE, a, b, t) {
    return new THREE.Color(a).lerp(new THREE.Color(b), t);
  }

  /* 按面朝向着色：顶面亮、侧面暗，用于台地与墙体。 */
  function faces(THREE, top, side) {
    var t = new THREE.Color(top);
    var s = new THREE.Color(side);
    return function (x, y) { return y > 0.6 ? t : s; };
  }

  /* ---------- 通用小件 ---------- */

  /* 楔形坡道：底面在 y=0，背面（z=0）高 height，向前（+z）降到 0。 */
  function wedge(THREE, width, depth, height) {
    return polyGeometry(THREE, [
      [-width / 2, 0, 0], [width / 2, 0, 0], [-width / 2, 0, depth], [width / 2, 0, depth], [-width / 2, height, 0], [width / 2, height, 0]
    ], [[0, 1, 5], [0, 5, 4], [4, 5, 3], [4, 3, 2], [0, 4, 2], [1, 3, 5], [0, 2, 3], [0, 3, 1]]);
  }

  /* 人字形屋顶：底面在 y=0，屋脊沿 x 方向。 */
  function gable(THREE, width, depth, height) {
    var w = width / 2;
    var d = depth / 2;
    return polyGeometry(THREE, [
      [-w, 0, -d], [w, 0, -d], [-w, 0, d], [w, 0, d], [-w, height, 0], [w, height, 0]
    ], [[0, 4, 5], [0, 5, 1], [2, 3, 5], [2, 5, 4], [0, 2, 4], [1, 5, 3], [0, 1, 3], [0, 3, 2]]);
  }

  function polyGeometry(THREE, vertices, facesList) {
    var position = [];
    facesList.forEach(function (face) {
      face.forEach(function (index) { position.push(vertices[index][0], vertices[index][1], vertices[index][2]); });
    });
    var geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(position, 3));
    geometry.computeVertexNormals();
    return geometry;
  }

  /* 发光窗格：在楼体（底面中心 cx, cy, cz，尺寸 w × h × d）朝向镜头的 +z 与 +x 面上铺网格，随机点亮。 */
  function addWindows(THREE, random, glow, cx, cy, cz, width, height, depth, options) {
    var settings = options || {};
    var lit = settings.lit === undefined ? 0.55 : settings.lit;
    var cellW = settings.cellW || 0.2;
    var cellH = settings.cellH || 0.24;
    var stepX = settings.stepX || 0.36;
    var stepY = settings.stepY || 0.44;
    var margin = settings.margin === undefined ? 0.16 : settings.margin;
    var colors = settings.colors || [P.warm, P.cyan, P.white];
    var dominant = LP.pick(random, colors);
    (settings.faces || ["+z", "+x"]).forEach(function (face) {
      var span = face === "+z" ? width : depth;
      var columns = Math.max(1, Math.floor((span - margin * 2) / stepX));
      var rows = Math.max(1, Math.floor((height - margin * 2) / stepY));
      var offsetX = (span - (columns - 1) * stepX) / 2;
      var offsetY = (height - (rows - 1) * stepY) / 2;
      for (var row = 0; row < rows; row += 1) {
        for (var column = 0; column < columns; column += 1) {
          var along = -span / 2 + offsetX + column * stepX;
          var y = cy + offsetY + row * stepY - cellH / 2;
          var color = random() < 0.78 ? dominant : LP.pick(random, colors);
          if (random() > lit) color = P.dim;
          if (face === "+z") glow.add(LP.quad(THREE, cellW, cellH), color, cx + along, y, cz + depth / 2 + 0.06);
          else glow.add(LP.quad(THREE, cellW, cellH), color, cx + width / 2 + 0.06, y, cz - along, Math.PI / 2);
        }
      }
    });
  }

  /* 配角住宅楼：倒角楼体、女儿墙、屋顶水箱或空调或天线、窗格与底层店面。 */
  function addResidential(THREE, random, solid, glow, x, y, z, width, depth, height) {
    var wall = LP.pick(random, P.walls);
    solid.add(LP.beveledBox(THREE, width, height, depth, 0.045, 0.14), wall, x, y, z);
    solid.add(LP.beveledBox(THREE, width + 0.1, 0.12, depth + 0.1, 0.02, 0.14), P.steelDark, x, y + height - 0.02, z);
    var kind = random();
    if (kind < 0.35) {
      solid.add(LP.lathe(THREE, [[0, 0.32], [0.26, 0.32], [0.28, 0.36], [0.28, 0.72], [0.2, 0.8], [0, 0.82]], 8), mix(THREE, 0x6b5a48, wall, 0.5), x, y + height + 0.1, z);
      for (var leg = 0; leg < 4; leg += 1) {
        solid.add(LP.box(THREE, 0.05, 0.34, 0.05), P.steelDark, x + (leg & 1 ? 0.16 : -0.16), y + height + 0.1, z + (leg & 2 ? 0.16 : -0.16));
      }
    } else if (kind < 0.7) {
      solid.add(LP.box(THREE, 0.36, 0.2, 0.3), P.steel, x - 0.2, y + height + 0.1, z + 0.1);
      solid.add(LP.box(THREE, 0.3, 0.16, 0.26), P.steel, x + 0.28, y + height + 0.1, z - 0.2);
    } else {
      solid.add(LP.cylinder(THREE, 0.025, 0.025, 0.9, 5), P.steel, x, y + height + 0.1, z);
      solid.add(LP.box(THREE, 0.3, 0.03, 0.03), P.steel, x, y + height + 0.75, z);
    }
    addWindows(THREE, random, glow, x, y, z, width, height, depth, { lit: 0.55 + random() * 0.25, margin: 0.42 });
    glow.add(LP.quad(THREE, width * 0.7, 0.22), LP.pick(random, [P.warm, P.cyan, P.pink]), x, y + 0.12, z + depth / 2 + 0.06);
  }

  /* 仓库：矮楼身、人字屋顶、天窗光带与卷帘门。 */
  function addWarehouse(THREE, random, solid, glow, x, y, z, width, depth, height) {
    var wall = LP.pick(random, [0x4a5570, 0x4f4a5c, 0x3d5560, 0x5a5a52]);
    solid.add(LP.beveledBox(THREE, width, height, depth, 0.04, 0.12), wall, x, y, z);
    solid.add(gable(THREE, width + 0.16, depth + 0.16, 0.42), P.concreteDark, x, y + height, z);
    glow.add(LP.quad(THREE, width * 0.55, 0.09), P.cyan, x - width * 0.12, y + height * 0.55, z + depth / 2 + 0.06);
    solid.add(LP.box(THREE, width * 0.32, height * 0.7, 0.04), P.steelDark, x + width * 0.26, y, z + depth / 2 + 0.02);
    glow.add(LP.quad(THREE, 0.1, 0.1), P.warm, x - width * 0.42, y + height - 0.2, z + depth / 2 + 0.06);
  }

  /* 天线塔：四腿格架、横撑、平台、天线杆与碟形天线，顶上挂一盏闪烁灯。 */
  function addAntennaTower(THREE, random, solid, glow, blinkers, x, y, z, height) {
    var spread = 0.36;
    [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(function (corner) {
      solid.add(LP.box(THREE, 0.055, height, 0.055), P.steel, x + corner[0] * spread, y, z + corner[1] * spread);
    });
    for (var level = 1; level <= 3; level += 1) {
      var h = height * level / 3.4;
      solid.add(LP.box(THREE, spread * 2, 0.035, 0.035), P.steel, x, y + h, z - spread);
      solid.add(LP.box(THREE, spread * 2, 0.035, 0.035), P.steel, x, y + h, z + spread);
      solid.add(LP.box(THREE, 0.035, 0.035, spread * 2), P.steel, x - spread, y + h, z);
      solid.add(LP.box(THREE, 0.035, 0.035, spread * 2), P.steel, x + spread, y + h, z);
    }
    solid.add(LP.box(THREE, 0.5, 0.06, 0.5), P.steelDark, x, y + height, z);
    solid.add(LP.cylinder(THREE, 0.025, 0.03, 0.9, 5), P.steel, x, y + height + 0.06, z);
    var dish = LP.cylinder(THREE, 0.26, 0.04, 0.08, 10);
    dish.rotateZ(-0.9);
    dish.rotateY(0.6);
    solid.add(dish, P.concrete, x + 0.22, y + height + 0.3, z + 0.14);
    glow.add(LP.cylinder(THREE, 0.05, 0.05, 0.05, 6), P.warm, x, y + height + 0.96, z);
    blinkers.push({ x: x, y: y + height + 1.0, z: z, phase: random() * 6.28 });
  }

  /* 集装箱堆：随机箱色与 ID 光带。 */
  function addContainers(THREE, random, solid, glow, x, y, z, count) {
    for (var index = 0; index < count; index += 1) {
      var column = index % 2;
      var row = Math.floor(index / 2) % 2;
      var cz = z + (index % 4 < 2 ? 0 : 0.6);
      solid.add(LP.beveledBox(THREE, 1.1, 0.5, 0.52, 0.025, 0.03), LP.pick(random, P.containers), x + column * 0.6 - 0.3, y + row * 0.52, cz);
      glow.add(LP.quad(THREE, 0.3, 0.05), P.white, x + column * 0.6 - 0.3, y + row * 0.52 + 0.12, cz + 0.31);
    }
  }

  /* 护栏：沿折线每隔 spacing 立柱并铺两道横杆，每 lampEvery 根柱子顶一盏灯。 */
  function addRailing(THREE, solid, glow, points, y, options) {
    var settings = options || {};
    var spacing = settings.spacing || 1.1;
    var height = settings.height || 0.42;
    var lampEvery = settings.lampEvery || 3;
    var lampIndex = 0;
    for (var segment = 0; segment < points.length - 1; segment += 1) {
      var a = points[segment];
      var b = points[segment + 1];
      var dx = b[0] - a[0];
      var dz = b[1] - a[1];
      var length = Math.sqrt(dx * dx + dz * dz);
      var count = Math.max(1, Math.round(length / spacing));
      for (var index = 0; index <= count; index += 1) {
        var t = index / count;
        var px = a[0] + dx * t;
        var pz = a[1] + dz * t;
        solid.add(LP.box(THREE, 0.05, height, 0.05), P.steel, px, y, pz);
        lampIndex += 1;
        if (lampIndex % lampEvery === 0) glow.add(LP.box(THREE, 0.07, 0.05, 0.07), P.warm, px, y + height, pz);
      }
      var angle = Math.atan2(dx, dz);
      solid.add(LP.box(THREE, 0.04, 0.04, length), P.steel, (a[0] + b[0]) / 2, y + height, (a[1] + b[1]) / 2, angle);
      solid.add(LP.box(THREE, 0.03, 0.03, length), P.steel, (a[0] + b[0]) / 2, y + height * 0.55, (a[1] + b[1]) / 2, angle);
    }
  }

  /* 台阶：自 (x, z) 沿 toward（+1 向前 / -1 向后）从 yTop 降到 yBottom，踏步边缘嵌两道光带。 */
  function addStairs(THREE, solid, glow, x, z, width, yTop, yBottom, steps, depth, toward) {
    var rise = (yTop - yBottom) / steps;
    for (var index = 0; index < steps; index += 1) {
      solid.add(LP.box(THREE, width, yTop - yBottom - index * rise, depth), P.concrete, x, yBottom, z + toward * (index + 0.5) * depth);
      if (index < steps) glow.add(LP.box(THREE, width * 0.9, 0.02, 0.03), P.cyan, x, yTop - index * rise - 0.01, z + toward * (index + 1) * depth);
    }
  }

  /* ---------- 四座地标 ---------- */

  /* 铺面广场：随进度状态着色的 top（颜色基调混入地标色，发光随状态增减）。 */
  function plaza(THREE, level) {
    var base = mix(THREE, 0x1a1f2a, level.scene.color, 0.1);
    var apron = new THREE.Mesh(
      LP.lathe(THREE, [[2.7, 0], [2.9, 0.02], [2.9, 0.06], [2.78, 0.08], [0, 0.08]], 12),
      new THREE.MeshStandardMaterial({ color: base.clone(), emissive: new THREE.Color(level.scene.color).multiplyScalar(0.14), emissiveIntensity: 0.48, roughness: 0.92, metalness: 0.04, flatShading: true })
    );
    apron.userData.baseColor = base;
    apron.receiveShadow = true;
    return apron;
  }

  /* 状态发光件：颜色与强度由地图按进度状态驱动；emissive 预乘 3 以进入泛光。 */
  function stateGlow(THREE, level, geometry, options) {
    var settings = options || {};
    var dark = settings.dark || 0x10141c;
    var mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({
      color: dark,
      emissive: new THREE.Color(settings.color || level.scene.color).multiplyScalar(1.0),
      emissiveIntensity: 0.48,
      roughness: 0.4,
      metalness: 0.1
    }));
    mesh.userData.baseColor = new THREE.Color(dark);
    return mesh;
  }

  function finish(THREE, level, parts) {
    var group = new THREE.Group();
    var solid = parts.solid.build(THREE, LP.solidMaterial(THREE));
    solid.castShadow = true;
    solid.receiveShadow = true;
    group.add(solid);
    var glow = parts.glow.build(THREE, LP.glowMaterial(THREE, 0.9));
    group.add(glow);
    group.add(parts.apron);
    parts.structures.forEach(function (mesh) { group.add(mesh); });
    group.updateMatrixWorld(true);
    var hullBox = new THREE.Box3();
    [solid, glow, parts.apron].concat(parts.structures).forEach(function (mesh) {
      mesh.geometry.computeBoundingBox();
      hullBox.union(mesh.geometry.boundingBox.clone().applyMatrix4(mesh.matrixWorld));
    });
    var item = { level: level, group: group, top: parts.apron, structures: parts.structures, hullBox: hullBox, bottom: 0, ringRadius: 3.1, ringY: 0.1, floating: false };
    /* 与图元地标共用的投影层字段：标签、轮廓环与徽记由地图的投影层填充。 */
    item.phase = 0;
    item.label = null;
    item.labelEntry = null;
    item.ring = null;
    item.badgesKey = null;
    item.badgeMeshes = [];
    return item;
  }

  /* 终端裂谷 · 数据中心塔：三层收分塔身、正面层叠机架与侧面散热鳍片、屋顶天线阵列、发光窗格与侧墙管线。 */
  function buildDataCenter(THREE, level, random) {
    var solid = LP.kit();
    var glow = LP.kit();
    var structures = [];
    solid.add(LP.beveledBox(THREE, 3.1, 0.32, 2.5, 0.04, 0.12), P.concreteDark, 0, 0.08, 0);
    [[2.3, 1.25, 1.9, 0.4, 0x33405a], [1.95, 1.25, 1.6, 1.65, 0x2c3750], [1.6, 1.15, 1.3, 2.9, 0x26304a]].forEach(function (tier) {
      solid.add(LP.beveledBox(THREE, tier[0], tier[1], tier[2], 0.05, 0.22), tier[4], 0, tier[3], 0);
      /* 层叠机架：正面凸出的机柜，六道水平发光槽由状态驱动。 */
      solid.add(LP.beveledBox(THREE, 1.25, 0.92, 0.24, 0.02, 0.04), 0x1b2233, 0.15, tier[3] + 0.16, tier[2] / 2 + 0.1);
      var slats = LP.kit();
      for (var slat = 0; slat < 6; slat += 1) slats.add(LP.box(THREE, 1.0, 0.05, 0.03), P.white, 0.15, tier[3] + 0.28 + slat * 0.13, tier[2] / 2 + 0.27);
      structures.push(stateGlow(THREE, level, LP.kitGeometry(THREE, slats)));
      /* 散热鳍片：侧面一排竖鳍。 */
      for (var fin = 0; fin < 6; fin += 1) {
        solid.add(LP.box(THREE, 0.1, 0.86, 0.08), P.steel, tier[0] / 2 + 0.1, tier[3] + 0.18, -tier[2] / 2 + 0.3 + fin * (tier[2] - 0.5) / 5);
      }
      glow.add(LP.quad(THREE, 0.06, 0.06), P.pink, -0.75, tier[3] + 0.6, tier[2] / 2 + 0.06);
      addWindows(THREE, random, glow, 0, tier[3], 0, tier[0], tier[1], tier[2], { lit: 0.6, colors: [P.cyan, P.white], margin: 0.3, stepX: 0.3, faces: ["+z"] });
    });
    solid.add(LP.beveledBox(THREE, 1.2, 0.24, 1.0, 0.03, 0.06), 0x1d2436, 0, 4.05, 0);
    /* 屋顶天线阵列：主桅、三根副桅、碟形天线与航标灯。 */
    solid.add(LP.cylinder(THREE, 0.045, 0.06, 1.5, 6), P.steel, 0, 4.29, 0);
    [[-0.4, 0.25], [0.42, 0.2], [0.05, -0.4]].forEach(function (spot) {
      solid.add(LP.cylinder(THREE, 0.025, 0.035, 0.8 + random() * 0.4, 5), P.steel, spot[0], 4.29, spot[1]);
    });
    var dish = LP.cylinder(THREE, 0.3, 0.05, 0.09, 10);
    dish.rotateZ(-0.9);
    dish.rotateY(0.6);
    solid.add(dish, P.concrete, 0.3, 4.95, 0.36);
    glow.add(LP.cylinder(THREE, 0.05, 0.05, 0.06, 6), [3.2, 0.5, 0.4], 0, 5.79, 0);
    /* 侧墙管线：竖管带弯头。 */
    solid.add(LP.cylinder(THREE, 0.07, 0.07, 3.5, 6), P.steel, -1.15, 0.4, 0.98);
    solid.add(LP.tubeX(THREE, 0.07, 0.5, 6), P.steel, -0.95, 3.86, 0.98);
    return finish(THREE, level, { solid: solid, glow: glow, structures: structures, apron: plaza(THREE, level) });
  }

  /* 零号城门：双塔门楼、横梁、门洞内发光、城垛、扶壁、窄窗与门前火盆。 */
  function buildGate(THREE, level, random) {
    var solid = LP.kit();
    var glow = LP.kit();
    var structures = [];
    solid.add(LP.beveledBox(THREE, 3.6, 0.3, 2.6, 0.04, 0.1), 0x3a3630, 0, 0.08, 0);
    solid.add(LP.beveledBox(THREE, 2.2, 0.14, 0.5, 0.02, 0.04), 0x3a3630, 0, 0.08, 1.5);
    [-1.3, 1.3].forEach(function (x) {
      solid.add(LP.beveledBox(THREE, 1.08, 0.62, 1.42, 0.03, 0.06), P.sandstoneDark, x, 0.38, 0);
      solid.add(LP.beveledBox(THREE, 0.95, 3.3, 1.3, 0.05, 0.16), P.sandstone, x, 0.38, 0);
      solid.add(LP.beveledBox(THREE, 1.18, 0.3, 1.52, 0.04, 0.08), 0x8a7a60, x, 3.68, 0);
      solid.add(LP.box(THREE, 1.22, 0.06, 1.56), P.gold, x, 3.62, 0);
      for (var crenel = -1; crenel <= 1; crenel += 1) solid.add(LP.box(THREE, 0.18, 0.24, 0.32), 0x8a7a60, x + crenel * 0.4, 3.98, 0.55);
      solid.add(LP.beveledBox(THREE, 0.5, 1.1, 1.05, 0.03, 0.04), P.sandstoneDark, x + (x < 0 ? -0.7 : 0.7), 0.38, 0);
      for (var row = 0; row < 3; row += 1) {
        glow.add(LP.quad(THREE, 0.1, 0.5), P.warm, x - 0.2, 1.1 + row * 0.8, 0.72);
        glow.add(LP.quad(THREE, 0.1, 0.5), P.warm, x + 0.2, 1.1 + row * 0.8, 0.72);
      }
    });
    glow.add(LP.quad(THREE, 0.1, 0.5), P.warm, 1.84, 1.9, 0.1, Math.PI / 2);
    solid.add(LP.beveledBox(THREE, 2.9, 0.5, 1.0, 0.04, 0.06), P.sandstone, 0, 3.0, 0);
    solid.add(LP.box(THREE, 2.6, 0.08, 1.04), P.gold, 0, 3.04, 0);
    solid.add(LP.box(THREE, 2.6, 0.08, 1.04), P.gold, 0, 3.4, 0);
    /* 门洞内发光：后壁光幕与地面光带由状态驱动。 */
    var doorGlow = stateGlow(THREE, level, LP.quad(THREE, 1.62, 2.6), { dark: 0x1a1508 });
    doorGlow.position.set(0, 0.38, -0.46);
    structures.push(doorGlow);
    var floorGlow = stateGlow(THREE, level, new THREE.PlaneGeometry(1.62, 0.7), { dark: 0x1a1508 });
    floorGlow.rotation.x = -Math.PI / 2;
    floorGlow.position.set(0, 0.39, 0.25);
    structures.push(floorGlow);
    [-0.84, 0.84].forEach(function (x) { solid.add(LP.box(THREE, 0.12, 2.62, 0.12), P.gold, x, 0.38, 0.5); });
    solid.add(LP.box(THREE, 1.8, 0.12, 0.12), P.gold, 0, 2.9, 0.5);
    /* 门前火盆：车削盆体与橙色火焰光点。 */
    [-1.0, 1.0].forEach(function (x) {
      solid.add(LP.lathe(THREE, [[0.16, 0], [0.22, 0.06], [0.26, 0.3], [0.2, 0.34], [0, 0.36]], 8), P.steelDark, x, 0.38, 1.55);
      glow.add(LP.cylinder(THREE, 0.12, 0.16, 0.22, 6), [2.0, 0.9, 0.3], x, 0.72, 1.55);
    });
    return finish(THREE, level, { solid: solid, glow: glow, structures: structures, apron: plaza(THREE, level) });
  }

  /* 核心街区：四栋高低错落的楼、屋顶水箱与霓虹招牌、两道天桥、店面光带。 */
  function buildDistrict(THREE, level, random) {
    var solid = LP.kit();
    var glow = LP.kit();
    var structures = [];
    solid.add(LP.beveledBox(THREE, 3.9, 0.26, 2.9, 0.03, 0.12), P.concreteDark, 0, 0.08, 0);
    var towers = [
      [-1.15, -0.5, 1.25, 3.9, 1.25, P.walls[0]],
      [0.25, -0.75, 1.05, 2.7, 1.0, P.walls[1]],
      [1.25, 0.15, 1.2, 2.1, 1.1, P.teal],
      [-0.75, 0.75, 0.95, 1.45, 0.9, P.walls[3]]
    ];
    towers.forEach(function (tower) {
      solid.add(LP.beveledBox(THREE, tower[2], tower[3], tower[4], 0.045, 0.16), tower[5], tower[0], 0.34, tower[1]);
      solid.add(LP.beveledBox(THREE, tower[2] + 0.1, 0.1, tower[4] + 0.1, 0.02, 0.09), P.steelDark, tower[0], 0.34 + tower[3] - 0.02, tower[1]);
      addWindows(THREE, random, glow, tower[0], 0.34, tower[1], tower[2], tower[3], tower[4], { lit: 0.62, margin: 0.3 });
    });
    /* 屋顶水箱架在 B 塔顶，A 塔顶是空调机组与天线。 */
    solid.add(LP.lathe(THREE, [[0, 0.3], [0.24, 0.3], [0.26, 0.34], [0.26, 0.68], [0.18, 0.76], [0, 0.78]], 8), 0x6b5a48, 0.25, 3.14, -0.75);
    [[-0.3, 0.1], [0.3, 0.1], [-0.3, -0.3], [0.3, -0.3]].forEach(function (spot) {
      solid.add(LP.box(THREE, 0.36, 0.2, 0.28), P.steel, -1.15 + spot[0], 4.34, -0.5 + spot[1]);
    });
    solid.add(LP.cylinder(THREE, 0.025, 0.03, 1.0, 5), P.steel, -1.15, 4.24, -0.5);
    /* 天桥：A–C 高桥（窗带由状态驱动）与 A–B 低桥。 */
    solid.add(LP.beveledBox(THREE, 1.45, 0.42, 0.56, 0.03, 0.04), P.steelDark, 0.05, 2.4, -0.2);
    solid.add(LP.beveledBox(THREE, 1.45, 0.08, 0.62, 0.02, 0.04), P.steel, 0.05, 2.34, -0.2);
    var bridgeGlow = stateGlow(THREE, level, LP.quad(THREE, 1.3, 0.2), { dark: 0x0c1020 });
    bridgeGlow.position.set(0.05, 2.52, 0.09);
    structures.push(bridgeGlow);
    solid.add(LP.beveledBox(THREE, 0.8, 0.36, 0.5, 0.03, 0.04), P.steelDark, -0.45, 1.5, -0.62);
    /* 霓虹招牌：A 塔侧面竖向灯箱（品红）与 C 塔正面横向招牌（状态色）。 */
    solid.add(LP.box(THREE, 0.08, 1.7, 0.5), P.steelDark, -0.5, 1.5, -0.5);
    for (var stripe = 0; stripe < 5; stripe += 1) glow.add(LP.box(THREE, 0.04, 0.14, 0.36), P.pink, -0.55, 1.7 + stripe * 0.3, -0.5);
    solid.add(LP.box(THREE, 1.0, 0.42, 0.08), P.steelDark, 1.25, 1.7, 0.74);
    var sign = stateGlow(THREE, level, LP.quad(THREE, 0.9, 0.32), { dark: 0x0c1020 });
    sign.position.set(1.25, 1.75, 0.79);
    structures.push(sign);
    glow.add(LP.quad(THREE, 1.0, 0.18), P.cyan, -1.15, 0.44, 0.19);
    glow.add(LP.quad(THREE, 0.8, 0.18), P.warm, 1.25, 0.44, 0.76);
    return finish(THREE, level, { solid: solid, glow: glow, structures: structures, apron: plaza(THREE, level) });
  }

  /* 数据维修带：干船坞式维修平台与待修数据船、门式起重机、堆叠集装箱、管线架、控制舱与泛光灯杆。 */
  function buildRepair(THREE, level, random) {
    var solid = LP.kit();
    var glow = LP.kit();
    var structures = [];
    solid.add(LP.beveledBox(THREE, 4.1, 0.26, 3.0, 0.03, 0.1), 0x2f333d, 0, 0.08, 0);
    solid.add(LP.beveledBox(THREE, 2.3, 0.5, 0.26, 0.02, 0.03), P.concrete, 0, 0.34, -0.95);
    [-1.12, 1.12].forEach(function (x) { solid.add(LP.beveledBox(THREE, 0.26, 0.5, 1.9, 0.02, 0.03), P.concrete, x, 0.34, -0.02); });
    solid.add(LP.box(THREE, 2.0, 0.04, 1.7), 0x151821, 0, 0.34, -0.02);
    /* 待修的数据船：船身由平面轮廓挤出，架在四根撑杆上，尾部发动机光由状态驱动。 */
    solid.add(LP.extrude(THREE, LP.planShape(THREE, [[-0.62, -0.38], [0.62, -0.38], [0.62, 0.16], [0.3, 0.4], [-0.42, 0.4], [-0.62, 0.16]]), 0.72, 1.06, 0.03), 0x3a4056, 0, 0, -0.1);
    solid.add(LP.beveledBox(THREE, 0.52, 0.26, 0.42, 0.02, 0.03), 0x2a3040, -0.1, 1.06, -0.15);
    [[-0.45, -0.35], [0.45, -0.35], [-0.45, 0.3], [0.45, 0.3]].forEach(function (strut) {
      solid.add(LP.cylinder(THREE, 0.035, 0.035, 0.36, 5), P.steel, strut[0], 0.36, strut[1]);
    });
    var engine = stateGlow(THREE, level, LP.quad(THREE, 0.5, 0.16), { dark: 0x140c1e });
    engine.rotation.y = Math.PI;
    engine.position.set(0, 0.78, -0.54);
    structures.push(engine);
    structures.push(stateGlow(THREE, level, LP.merge(THREE, [
      { geometry: LP.box(THREE, 1.9, 0.04, 0.04), matrix: LP.matrix(THREE, 0, 0.84, -0.82), color: [1, 1, 1] },
      { geometry: LP.box(THREE, 0.04, 0.04, 1.6), matrix: LP.matrix(THREE, -0.99, 0.84, -0.05), color: [1, 1, 1] }
    ]), { dark: 0x140c1e }));
    /* 门式起重机：两腿、横梁带警示条纹、前伸悬臂、吊索与吊钩。 */
    [-1.95, 1.95].forEach(function (x) {
      solid.add(LP.box(THREE, 0.16, 2.3, 0.16), P.safety, x, 0.34, -0.5);
      solid.add(LP.beveledBox(THREE, 0.4, 0.1, 0.4, 0.02), P.steelDark, x, 0.34, -0.5);
    });
    solid.add(LP.box(THREE, 4.1, 0.22, 0.26), P.safety, 0, 2.56, -0.5);
    for (var stripe = 0; stripe < 8; stripe += 1) solid.add(LP.box(THREE, 0.22, 0.24, 0.28), P.steelDark, -1.7 + stripe * 0.5, 2.55, -0.5);
    solid.add(LP.box(THREE, 0.2, 0.2, 2.4), P.safety, 0, 2.72, 0.5);
    solid.add(LP.box(THREE, 0.26, 0.3, 0.3), P.steelDark, 0, 2.46, 1.1);
    solid.add(LP.cylinder(THREE, 0.015, 0.015, 1.1, 4), P.steel, 0, 1.36, 1.1);
    solid.add(LP.box(THREE, 0.14, 0.2, 0.1), P.steel, 0, 1.2, 1.1);
    glow.add(LP.quad(THREE, 0.1, 0.1), P.warm, 0.112, 2.78, 1.6, Math.PI / 2);
    addContainers(THREE, random, solid, glow, 1.95, 0.34, -1.05, 4);
    addContainers(THREE, random, solid, glow, 2.3, 0.34, 0.75, 2);
    solid.add(LP.beveledBox(THREE, 0.72, 0.62, 0.62, 0.03, 0.05), 0x3a4a5c, -2.3, 0.34, 0.95);
    glow.add(LP.quad(THREE, 0.5, 0.22), P.warm, -2.3, 0.66, 1.31);
    solid.add(LP.cylinder(THREE, 0.04, 0.05, 1.9, 5), P.steel, -1.7, 0.34, 1.35);
    solid.add(LP.box(THREE, 0.3, 0.18, 0.14), P.steelDark, -1.7, 2.24, 1.4);
    glow.add(LP.quad(THREE, 0.24, 0.12), [3.0, 2.6, 3.2], -1.7, 2.27, 1.48);
    /* 管线架：支撑上三根并行管子，最前一根带流动光（流动由区域 update 驱动，这里只做静态管）。 */
    [-2.6, -1.4].forEach(function (x) { solid.add(LP.box(THREE, 0.1, 0.56, 0.5), P.steel, x, 0.34, -1.45); });
    solid.add(LP.tubeX(THREE, 0.07, 1.5, 6), P.steel, -2.0, 0.98, -1.3);
    solid.add(LP.tubeX(THREE, 0.07, 1.5, 6), P.steel, -2.0, 0.98, -1.58);
    return finish(THREE, level, { solid: solid, glow: glow, structures: structures, apron: plaza(THREE, level) });
  }

  var BUILDERS = { "terminal-rift": buildDataCenter, "zero-gate": buildGate, "core-district": buildDistrict, "data-repair": buildRepair };

  /* ---------- 区域：地形、道路、管线、配角建筑、水面、雾气与动态物 ---------- */

  /* 平面轮廓（世界 x, z）：上层台地、中层台地（东端运河切出防波堤）、两座前伸码头（中间是运河）。 */
  var UPPER_TERRACE = [[-18.6, -13.4], [14.6, -13.4], [14.6, -9.65], [-18.6, -9.65]];
  var MID_TERRACE = [[-18.6, -9.65], [14.6, -9.65], [14.6, 0.0], [13.7, 0.0], [13.7, -5.8], [12.7, -5.8], [12.7, 0.0], [-17.6, 0.0], [-18.6, -1.2]];
  var DOCK_LEFT = [[-18.6, -0.3], [-8.0, -0.3], [-8.0, 2.6], [-17.6, 2.6], [-18.6, 1.6]];
  var DOCK_MID = [[-6.6, -0.3], [9.3, -0.3], [9.3, 2.6], [6.3, 2.6], [6.3, 0.9], [1.7, 0.9], [1.7, 1.8], [-6.6, 1.8]];
  var ROAD = [[-17.4, -2.2], [-13.0, -1.1], [-5.5, -2.0], [2.0, -2.9], [9.5, -3.8], [12.3, -4.4]];
  var DOCK_ROAD_LEFT = [[-17.8, 2.0], [-8.2, 2.0]];
  var DOCK_ROAD_MID = [[-6.4, 0.5], [9.0, 0.5]];
  /* 主线道路穿过四座广场的前半侧；光源管线沿道路前缘铺设并顺坡道下到码头。 */
  var PIPE_ROAD = [[-17.4, -1.2], [-13.0, -0.1], [-5.5, -1.0], [2.0, -1.9], [9.5, -2.8], [12.3, -3.4]];

  function build(THREE, options) {
    var settings = options || {};
    var low = settings.tier === "low";
    var random = LP.rng(0xda7);
    var group = new THREE.Group();
    var textures = [];
    var dynamics = { vehicles: [], flags: [], billboards: [], blinkers: [], clouds: [], shafts: [], particles: null };
    var aoExclude = [];
    var solid = LP.kit();
    var glow = LP.kit();
    var rail = LP.kit();
    var railGlow = LP.kit();
    var blinkers = [];

    /* ---------- 台地：三层高度差，顶面亮侧面暗，棱边倒角 ---------- */
    solid.addPart({ geometry: LP.extrude(THREE, LP.planShape(THREE, UPPER_TERRACE), T.floor, T.upper, 0.08), color: faces(THREE, P.concrete, P.cliff) });
    solid.addPart({ geometry: LP.extrude(THREE, LP.planShape(THREE, MID_TERRACE), T.floor, T.mid, 0.08), color: faces(THREE, P.concrete, P.concreteDark) });
    solid.addPart({ geometry: LP.extrude(THREE, LP.planShape(THREE, DOCK_LEFT), T.floor, T.dock, 0.06), color: faces(THREE, mix(THREE, P.concrete, P.concreteDark, 0.45), P.concreteDark) });
    solid.addPart({ geometry: LP.extrude(THREE, LP.planShape(THREE, DOCK_MID), T.floor, T.dock, 0.06), color: faces(THREE, mix(THREE, P.concrete, P.concreteDark, 0.45), P.concreteDark) });

    /* 码头岸壁：系船柱、水面光带、爬梯与沿岸灯。 */
    for (var pile = -17.2; pile <= 12.4; pile += 1.6) {
      if (pile > -8.3 && pile < -6.3) continue;
      solid.add(LP.cylinder(THREE, 0.09, 0.1, 1.5, 6), P.steelDark, pile, T.dock - 0.1, 0.2);
    }
    glow.add(LP.box(THREE, 9.2, 0.05, 0.05), [0.5, 1.6, 1.9], -13.0, T.dock + 0.18, 0.14);
    glow.add(LP.box(THREE, 15.2, 0.05, 0.05), [0.5, 1.6, 1.9], 1.3, T.dock + 0.18, 0.14);
    [[-15.4, 0.22], [4.6, 0.22]].forEach(function (spot) {
      solid.add(LP.box(THREE, 0.04, 1.4, 0.04), P.steel, spot[0] - 0.14, T.dock, spot[1]);
      solid.add(LP.box(THREE, 0.04, 1.4, 0.04), P.steel, spot[0] + 0.14, T.dock, spot[1]);
      for (var rung = 0; rung < 6; rung += 1) solid.add(LP.box(THREE, 0.32, 0.03, 0.03), P.steel, spot[0], T.dock + 0.15 + rung * 0.22, spot[1]);
    });
    /* 台地边缘光带：中层前沿、上层崖顶、码头前沿与运河两壁。 */
    [[-17.5, -12.4], [-10.8, -4.4], [-2.8, 6.8], [8.8, 12.6]].forEach(function (span) {
      glow.add(LP.box(THREE, span[1] - span[0], 0.04, 0.05), [0.4, 1.3, 1.6], (span[0] + span[1]) / 2, T.mid + 0.02, -0.06);
    });
    [[-18.4, -14.6], [-12.8, -6.6], [-5.0, 3.4], [5.0, 14.4]].forEach(function (span) {
      glow.add(LP.box(THREE, span[1] - span[0], 0.04, 0.05), [1.6, 1.1, 0.5], (span[0] + span[1]) / 2, T.upper + 0.02, -9.6);
    });
    glow.add(LP.box(THREE, 9.4, 0.04, 0.05), [0.4, 1.3, 1.6], -12.9, T.dock + 0.02, 2.52);
    glow.add(LP.box(THREE, 15.6, 0.04, 0.05), [0.4, 1.3, 1.6], 1.3, T.dock + 0.02, 1.72);
    glow.add(LP.box(THREE, 0.05, 0.04, 1.8), [0.4, 1.3, 1.6], -7.92, T.dock + 0.02, 1.6);
    glow.add(LP.box(THREE, 0.05, 0.04, 1.8), [0.4, 1.3, 1.6], -6.68, T.dock + 0.02, 1.6);

    /* 台阶与坡道：中层下到左码头（台阶）、下到中码头（台阶与行坡）、上到上层台地（台阶与行坡）。 */
    addStairs(THREE, solid, glow, -11.6, 0.1, 1.6, T.mid, T.dock, 6, 0.27, 1);
    addStairs(THREE, solid, glow, -3.6, 0.1, 1.6, T.mid, T.dock, 6, 0.27, 1);
    solid.add(wedge(THREE, 2.0, 2.4, 1.6), P.concrete, 7.8, T.dock, 0.1);
    addStairs(THREE, solid, glow, 4.2, -9.55, 1.6, T.upper, T.mid, 7, 0.22, 1);
    addStairs(THREE, solid, glow, -5.8, -9.55, 1.6, T.upper, T.mid, 7, 0.22, 1);
    solid.add(wedge(THREE, 2.0, 2.75, T.upper), P.concrete, -13.7, T.mid, -9.65);
    solid.add(wedge(THREE, 0.08, 2.75, T.upper + 0.4), P.concrete, -14.74, T.mid, -9.65);
    solid.add(wedge(THREE, 0.08, 2.75, T.upper + 0.4), P.concrete, -12.66, T.mid, -9.65);
    /* 运河上的拱桥：桥面、两根纵梁与两侧护栏。 */
    solid.add(LP.beveledBox(THREE, 2.3, 0.12, 0.95, 0.02), P.concrete, -7.3, T.dock + 0.02, 0.45);
    solid.add(LP.box(THREE, 2.3, 0.14, 0.12), P.steelDark, -7.3, T.dock - 0.12, 0.08);
    solid.add(LP.box(THREE, 2.3, 0.14, 0.12), P.steelDark, -7.3, T.dock - 0.12, 0.82);
    addRailing(THREE, rail, railGlow, [[-8.4, 0.05], [-6.2, 0.05]], T.dock + 0.14, { spacing: 0.8, lampEvery: 4 });
    addRailing(THREE, rail, railGlow, [[-6.2, 0.85], [-8.4, 0.85]], T.dock + 0.14, { spacing: 0.8, lampEvery: 4 });
    /* 东端运河上的小桥与防波堤灯塔。 */
    solid.add(LP.beveledBox(THREE, 1.3, 0.12, 1.1, 0.02), P.concrete, 13.2, T.mid + 0.02, -2.2);
    addRailing(THREE, rail, railGlow, [[12.6, -1.68], [13.8, -1.68]], T.mid + 0.14, { spacing: 0.7, lampEvery: 3 });
    addRailing(THREE, rail, railGlow, [[13.8, -2.72], [12.6, -2.72]], T.mid + 0.14, { spacing: 0.7, lampEvery: 3 });
    solid.add(LP.lathe(THREE, [[0.42, 0], [0.36, 0.2], [0.22, 2.0], [0.3, 2.1], [0.3, 2.3], [0.12, 2.4], [0, 2.5]], 8), 0x4a5568, 14.15, T.mid + 0.02, -4.4);
    glow.add(LP.cylinder(THREE, 0.16, 0.16, 0.2, 8), [0.6, 2.8, 3.2], 14.15, T.mid + 2.4, -4.4);
    blinkers.push({ x: 14.15, y: T.mid + 2.9, z: -4.4, phase: 1.2, color: [0.6, 2.8, 3.2] });

    /* 护栏：中层前沿（避开台阶与坡道开口）、崖顶、码头前沿与运河两壁、防波堤。 */
    [[[-17.4, -0.15], [-12.4, -0.15]], [[-10.8, -0.15], [-4.4, -0.15]], [[-2.8, -0.15], [6.8, -0.15]], [[8.8, -0.15], [12.55, -0.15]]].forEach(function (line) {
      addRailing(THREE, rail, railGlow, line, T.mid, { lampEvery: 3 });
    });
    [[[-18.4, -9.75], [-14.7, -9.75]], [[-12.7, -9.75], [-6.6, -9.75]], [[-5.0, -9.75], [3.4, -9.75]], [[5.0, -9.75], [14.4, -9.75]]].forEach(function (line) {
      addRailing(THREE, rail, railGlow, line, T.upper, { lampEvery: 4 });
    });
    [[[-17.5, 2.45], [-8.1, 2.45]], [[-8.1, 2.45], [-8.1, 1.0]], [[-6.5, 1.0], [-6.5, 1.65]], [[-6.5, 1.65], [1.6, 1.65]], [[1.8, 0.75], [6.2, 0.75]], [[6.4, 0.75], [6.4, 2.45]], [[6.4, 2.45], [9.2, 2.45]]].forEach(function (line) {
      addRailing(THREE, rail, railGlow, line, T.dock, { lampEvery: 4 });
    });
    addRailing(THREE, rail, railGlow, [[12.55, -5.7], [12.55, -2.8]], T.mid, { lampEvery: 3 });
    addRailing(THREE, rail, railGlow, [[13.85, -0.3], [14.5, -0.3]], T.mid, { lampEvery: 3 });

    /* ---------- 配角建筑群：上层台地天际线、中层楼间空隙与两端、码头仓库与集装箱 ---------- */
    [
      [-16.8, -11.6, 2.2, 1.5, 1.3, "w"], [-14.6, -11.3, 1.3, 1.3, 3.2, "r"], [-12.6, -11.8, 0, 0, 3.0, "a"], [-10.6, -11.4, 1.4, 1.3, 2.6, "r"],
      [-8.2, -11.7, 2.0, 1.4, 1.2, "w"], [-5.8, -11.3, 0, 0, 2.6, "a"], [-3.6, -11.6, 1.2, 1.2, 3.6, "r"], [-1.2, -11.4, 1.5, 1.3, 2.4, "r"],
      [1.4, -11.8, 2.4, 1.5, 1.4, "w"], [4.2, -11.3, 0, 0, 3.2, "a"], [6.6, -11.6, 1.3, 1.3, 3.0, "r"], [9.2, -11.5, 2.0, 1.3, 1.2, "w"],
      [11.8, -11.7, 1.4, 1.4, 2.2, "r"], [13.6, -11.3, 0, 0, 2.4, "a"]
    ].forEach(function (spec) {
      if (spec[5] === "w") addWarehouse(THREE, random, solid, glow, spec[0], T.upper + 0.08, spec[1], spec[2], spec[3], spec[4]);
      else if (spec[5] === "a") addAntennaTower(THREE, random, solid, glow, blinkers, spec[0], T.upper + 0.08, spec[1], spec[4]);
      else addResidential(THREE, random, solid, glow, spec[0], T.upper + 0.08, spec[1], spec[2], spec[3], spec[4]);
    });
    [[-9.25, -5.2, 3.4], [-1.75, -6.2, 2.8], [5.75, -7.0, 3.8]].forEach(function (spec) {
      addResidential(THREE, random, solid, glow, spec[0], T.mid + 0.02, spec[1], 1.0, 1.0, spec[2]);
    });
    addResidential(THREE, random, solid, glow, -17.4, T.mid + 0.02, -4.2, 1.4, 1.4, 2.9);
    addResidential(THREE, random, solid, glow, -17.2, T.mid + 0.02, -7.2, 1.3, 1.4, 3.4);
    addWarehouse(THREE, random, solid, glow, 13.5, T.mid + 0.02, -7.6, 1.6, 1.3, 1.1);
    addWarehouse(THREE, random, solid, glow, -16.4, T.dock + 0.02, 1.2, 2.2, 1.4, 1.3);
    addWarehouse(THREE, random, solid, glow, -13.6, T.dock + 0.02, 1.3, 1.8, 1.2, 1.1);
    addContainers(THREE, random, solid, glow, -10.3, T.dock + 0.02, 0.9, 4);
    addWarehouse(THREE, random, solid, glow, -5.2, T.dock + 0.02, 0.9, 1.9, 1.2, 1.2);
    addWarehouse(THREE, random, solid, glow, -2.2, T.dock + 0.02, 1.1, 2.0, 1.3, 1.3);
    addContainers(THREE, random, solid, glow, 0.4, T.dock + 0.02, 0.3, 4);
    solid.add(LP.beveledBox(THREE, 1.2, 1.6, 1.0, 0.04, 0.08), 0x3f4a5c, 3.0, T.dock + 0.02, 0.2);
    glow.add(LP.quad(THREE, 0.9, 0.5), P.warm, 3.0, T.dock + 0.9, 0.72);
    addWarehouse(THREE, random, solid, glow, 7.6, T.dock + 0.02, 1.5, 2.2, 1.5, 1.4);
    addContainers(THREE, random, solid, glow, 8.2, T.dock + 0.02, 0.3, 2);
    /* 码头小吊车：立柱、短臂与配重。 */
    solid.add(LP.cylinder(THREE, 0.08, 0.1, 1.6, 6), P.safety, -9.2, T.dock + 0.02, 1.9);
    solid.add(LP.box(THREE, 1.2, 0.14, 0.14), P.safety, -8.7, T.dock + 1.6, 1.9);
    solid.add(LP.cylinder(THREE, 0.012, 0.012, 0.7, 4), P.steel, -8.2, T.dock + 0.9, 1.9);

    /* ---------- 道路与管线：发光道路穿过广场前半侧，边线与中线光带，管线沿路缘铺设并下到码头 ---------- */
    var roadCurve = new THREE.CatmullRomCurve3(ROAD.map(function (point) { return new THREE.Vector3(point[0], 0, point[1]); }), false, "catmullrom", 0.3);
    var roadPoints = LP.sampleCurve(roadCurve, 60);
    solid.addPart({ geometry: LP.ribbon(THREE, roadPoints, 1.5, T.mid + 0.1), color: P.asphalt });
    [[-17.8, -0.5], [-13.0, 0.9]].forEach(function (spur) { solid.addPart({ geometry: LP.ribbon(THREE, [[spur[0], spur[1]], [spur[0], spur[1] - 0.9]], 1.4, T.mid + 0.1), color: P.asphalt }); });
    solid.addPart({ geometry: LP.ribbon(THREE, [[-13.0, 0.3], [-11.6, 0.2], [-11.6, 0.3]], 1.4, T.mid + 0.1), color: P.asphalt });
    [[DOCK_ROAD_LEFT, 0.8, T.dock + 0.06], [DOCK_ROAD_MID, 1.0, T.dock + 0.06]].forEach(function (spec) {
      solid.addPart({ geometry: LP.ribbon(THREE, spec[0], spec[1], spec[2]), color: P.asphalt });
    });
    glow.addPart({ geometry: LP.ribbon(THREE, LP.offsetPolyline(roadPoints, 0.66), 0.05, T.mid + 0.11), color: [0.3, 0.8, 0.95] });
    glow.addPart({ geometry: LP.ribbon(THREE, LP.offsetPolyline(roadPoints, -0.66), 0.05, T.mid + 0.11), color: [0.3, 0.8, 0.95] });
    for (var dash = 0; dash + 2 < roadPoints.length; dash += 3) {
      glow.addPart({ geometry: LP.ribbon(THREE, roadPoints.slice(dash, dash + 2), 0.08, T.mid + 0.11), color: [0.6, 1.1, 1.3] });
    }
    [[DOCK_ROAD_LEFT, T.dock + 0.07], [DOCK_ROAD_MID, T.dock + 0.07]].forEach(function (spec) {
      glow.addPart({ geometry: LP.ribbon(THREE, spec[0], 0.05, spec[1]), color: [0.3, 0.8, 0.95] });
    });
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
        color: 0x2a3444,
        map: pulse,
        emissive: new THREE.Color(color).multiplyScalar(1.8),
        emissiveMap: pulse,
        emissiveIntensity: 1.3,
        roughness: 0.45,
        metalness: 0.3,
        flatShading: true
      });
      var tube = new THREE.Mesh(new THREE.TubeGeometry(curve, 120, radius || 0.09, 6, false), material);
      tube.castShadow = true;
      group.add(tube);
      flowMaterials.push(material);
      return tube;
    }
    flowPipe(PIPE_ROAD.map(function (point) { return [point[0], T.mid + 0.2, point[1]]; }), 0x54f4ff);
    flowPipe([[-13.0, T.mid + 0.2, -0.1], [-13.0, T.mid + 0.2, 0.5], [-13.0, T.dock + 0.2, 0.6], [-11.0, T.dock + 0.2, 0.9], [-9.2, T.dock + 0.2, 0.9]], 0x54f4ff);
    flowPipe([[-3.6, T.mid + 0.2, -1.2], [-3.6, T.mid + 0.2, -0.2], [-3.6, T.dock + 0.2, 1.3], [-1.0, T.dock + 0.2, 1.3], [3.0, T.dock + 0.2, 1.4], [7.8, T.dock + 0.2, 1.4]], 0x54f4ff);
    flowPipe([[9.5, T.mid + 0.2, -7.6], [9.5, T.mid + 0.2, -6.6]], 0xc185ff, 0.07);
    for (var support = -16.5; support < 12.3; support += 2.4) {
      var onRoad = roadCurve.getPointAt(Math.min(1, Math.max(0, (support + 17.4) / 29.7)));
      solid.add(LP.box(THREE, 0.08, 0.1, 0.3), P.steel, onRoad.x, T.mid + 0.02, onRoad.z + 1.1);
    }

    /* ---------- 水面：外围与运河连成一片，顶点波动 + 平直着色让碎面反光 ---------- */
    var waterGeometry = new THREE.PlaneGeometry(220, 150, low ? 55 : 110, low ? 40 : 80);
    waterGeometry.rotateX(-Math.PI / 2);
    var waterBase = waterGeometry.attributes.position.array.slice();
    var water = new THREE.Mesh(waterGeometry, new THREE.MeshStandardMaterial({
      color: 0x1a4a66,
      roughness: 0.16,
      metalness: 0.65,
      emissive: 0x0a3550,
      emissiveIntensity: 0.35,
      flatShading: true
    }));
    water.position.y = T.water;
    water.receiveShadow = true;
    group.add(water);

    /* ---------- 大气：区域色调的低垂雾层（覆盖其余两区的图元浮岛，向港区边缘淡出到零）与飘浮粒子 ---------- */
    var mist = LP.canvasTexture(THREE, 256, 128, function (context, width, height) {
      context.fillStyle = "rgba(255,255,255,0)";
      context.fillRect(0, 0, width, height);
      var along = context.createLinearGradient(0, 0, 0, height);
      along.addColorStop(0, "rgba(255,255,255,0)");
      along.addColorStop(0.22, "rgba(255,255,255,0.7)");
      along.addColorStop(1, "rgba(255,255,255,0.85)");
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
    textures.push(mist);
    [1.4, 0.5, -0.6].forEach(function (y) {
      var sheet = new THREE.Mesh(new THREE.PlaneGeometry(52, 24), new THREE.MeshBasicMaterial({ map: mist, color: 0x1c3a5a, transparent: true, opacity: 0.92, depthWrite: false, side: THREE.DoubleSide, fog: false }));
      sheet.geometry.rotateX(-Math.PI / 2);
      sheet.position.set(-2, y, 12);
      sheet.renderOrder = 2;
      group.add(sheet);
      aoExclude.push(sheet);
    });
    var dot = LP.softDot(THREE);
    textures.push(dot);
    var particleCount = low ? 120 : 240;
    var particlePositions = new Float32Array(particleCount * 3);
    var particleBase = new Float32Array(particleCount * 3);
    var particleSeeds = [];
    for (var p = 0; p < particleCount; p += 1) {
      particleBase[p * 3] = -18 + random() * 32;
      particleBase[p * 3 + 1] = random() * 9 - 1;
      particleBase[p * 3 + 2] = -12 + random() * 15;
      particleSeeds.push(random() * 6.28);
    }
    particlePositions.set(particleBase);
    var particleGeometry = new THREE.BufferGeometry();
    particleGeometry.setAttribute("position", new THREE.BufferAttribute(particlePositions, 3));
    var particles = new THREE.Points(particleGeometry, new THREE.PointsMaterial({ map: dot, color: 0x8fe9ff, size: 0.16, transparent: true, opacity: 0.75, depthWrite: false, blending: THREE.AdditiveBlending }));
    group.add(particles);
    aoExclude.push(particles);
    dynamics.particles = { points: particles, seeds: particleSeeds, base: particleBase, count: particleCount };

    /* 低垂云层：压扁的二十面体，投下缓慢漂移的软阴影。 */
    var cloudMaterial = new THREE.MeshStandardMaterial({ color: 0xd6e2f2, roughness: 1, metalness: 0, transparent: true, opacity: 0.38, flatShading: true });
    var cloudGeometry = new THREE.IcosahedronGeometry(1, 1);
    for (var c = 0; c < 4; c += 1) {
      var cloud = new THREE.Mesh(cloudGeometry, cloudMaterial);
      cloud.position.set(-16 + c * 8 + random() * 2, 10.5 + random() * 2.0, -12 + random() * 6);
      cloud.scale.set(2.0 + random() * 1.6, 0.55 + random() * 0.3, 1.3 + random() * 0.9);
      cloud.rotation.y = random() * 3;
      cloud.castShadow = !low;
      group.add(cloud);
      dynamics.clouds.push({ mesh: cloud, speed: 0.18 + random() * 0.12, x0: cloud.position.x });
    }

    /* ---------- 动态物：悬浮车沿样条穿行、全息广告牌轮播、旗帜飘动、光柱与航标灯 ---------- */
    var vehicleSolid = LP.kit();
    vehicleSolid.add(LP.beveledBox(THREE, 0.72, 0.16, 0.4, 0.02, 0.05), 0x4a5570);
    vehicleSolid.add(LP.beveledBox(THREE, 0.32, 0.14, 0.3, 0.02, 0.04), 0x2a3140, -0.04, 0.15, 0);
    vehicleSolid.add(LP.box(THREE, 0.08, 0.06, 0.3), 0x59657a, -0.36, 0.08, 0);
    var vehicleGlow = LP.kit();
    vehicleGlow.add(LP.box(THREE, 0.06, 0.06, 0.08), P.pink, -0.37, 0.08, 0.13);
    vehicleGlow.add(LP.box(THREE, 0.06, 0.06, 0.08), P.pink, -0.37, 0.08, -0.13);
    vehicleGlow.add(LP.box(THREE, 0.06, 0.05, 0.26), P.white, 0.36, 0.08, 0);
    var vehicleBodyGeometry = LP.kitGeometry(THREE, vehicleSolid);
    var vehicleLightGeometry = LP.kitGeometry(THREE, vehicleGlow);
    var vehicleBodyMaterial = LP.solidMaterial(THREE, { roughness: 0.5, metalness: 0.4 });
    var vehicleLightMaterial = LP.glowMaterial(THREE, 1.6);
    var vehicleCurve = new THREE.CatmullRomCurve3(ROAD.map(function (point) { return new THREE.Vector3(point[0], T.mid + 0.75, point[1] - 0.35); }), false, "catmullrom", 0.3);
    var dockCurve = new THREE.CatmullRomCurve3([[-17.6, T.dock + 0.8, 0.6], [-8.6, T.dock + 0.95, 0.6], [-6.0, T.dock + 0.95, 0.6], [2.0, T.dock + 0.85, 0.4], [8.6, T.dock + 0.85, 0.5]].map(function (point) { return new THREE.Vector3(point[0], point[1], point[2]); }), false, "catmullrom", 0.3);
    [[vehicleCurve, 0, 0.028, 1], [vehicleCurve, 0.36, 0.028, 1], [vehicleCurve, 0.7, 0.024, -1], [dockCurve, 0.15, 0.03, 1], [dockCurve, 0.65, 0.03, -1]].forEach(function (spec) {
      var vehicle = new THREE.Group();
      var body = new THREE.Mesh(vehicleBodyGeometry, vehicleBodyMaterial);
      body.castShadow = true;
      vehicle.add(body);
      vehicle.add(new THREE.Mesh(vehicleLightGeometry, vehicleLightMaterial));
      group.add(vehicle);
      dynamics.vehicles.push({ group: vehicle, curve: spec[0], offset: spec[1], speed: spec[2], direction: spec[3] });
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
      var frame = new THREE.Mesh(LP.beveledBox(THREE, width + 0.12, height + 0.12, 0.06, 0.02), new THREE.MeshStandardMaterial({ color: 0x2a3446, roughness: 0.6, metalness: 0.5 }));
      frame.rotation.y = rotationY;
      frame.position.set(x - Math.sin(rotationY) * 0.04, y - (height + 0.12) / 2, z - Math.cos(rotationY) * 0.04);
      frame.castShadow = true;
      group.add(frame);
      var bracket = new THREE.Mesh(LP.box(THREE, 0.06, 0.5, 0.06), new THREE.MeshStandardMaterial({ color: 0x59657a, roughness: 0.6, metalness: 0.5 }));
      bracket.rotation.y = rotationY;
      bracket.position.set(x - Math.sin(rotationY) * 0.05, y - height / 2 - 0.55, z - Math.cos(rotationY) * 0.05);
      group.add(bracket);
      aoExclude.push(screen);
      dynamics.billboards.push({ screen: screen, context: context, texture: texture, designs: designs, index: -1, next: 0, flip: -1 });
    }
    function drawBillboard(board, index) {
      var context = board.context;
      var design = board.designs[index];
      context.clearRect(0, 0, 256, 128);
      context.fillStyle = "rgba(6, 14, 28, 0.72)";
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
    billboard(2.9, 3.9, -4.9, 0.6, 1.3, 0.65, [
      { title: "核心街区", subtitle: "CORE DISTRICT", color: "#7fb4ff" },
      { title: "数据集市", subtitle: "OPEN 24H", color: "#ff7ad9" },
      { title: "链路畅通", subtitle: "UPTIME 99.9%", color: "#7ff4ff" }
    ]);
    billboard(-5.2, T.dock + 1.9, 1.3, 0.15, 1.6, 0.8, [
      { title: "曙光港区", subtitle: "DAWN HARBOR", color: "#ffd36a" },
      { title: "7 号泊位", subtitle: "BERTH 07", color: "#7ff4ff" },
      { title: "潮汐预警", subtitle: "TIDE ALERT", color: "#ff7a7a" }
    ]);
    billboard(-14.9, 2.4, -1.6, 1.1, 1.2, 0.6, [
      { title: "数据中心", subtitle: "DATA CENTER", color: "#7ff4ff" },
      { title: "机架租赁", subtitle: "RACK SPACE", color: "#c58bff" },
      { title: "冷却正常", subtitle: "COOLANT OK", color: "#9dff8a" }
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
    flag(-6.8, 3.98, -3.35, 0xffd36a, 1.1);
    flag(-4.2, 3.98, -3.35, 0xffd36a, 1.1);
    flag(3.0, T.dock + 1.62, 0.2, 0x54f4ff, 0.9);

    function shaft(x, y, z, radiusTop, radiusBottom, height, color, tilt) {
      var material = new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(0.7), transparent: true, opacity: 0.035, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false });
      var cone = new THREE.Mesh(new THREE.CylinderGeometry(radiusTop, radiusBottom, height, 10, 1, true), material);
      cone.position.set(x, y + height / 2, z);
      if (tilt) cone.rotation.x = tilt;
      cone.renderOrder = 3;
      group.add(cone);
      aoExclude.push(cone);
      dynamics.shafts.push(cone);
    }
    shaft(-13.0, 4.3, -3.0, 0.45, 0.08, 4.5, 0x54f4ff);
    shaft(7.8, T.dock + 0.3, -5.1, 0.6, 0.12, 3.6, 0xc185ff);
    shaft(14.15, T.mid + 2.5, -4.4, 0.4, 0.08, 3.2, 0x54f4ff);

    /* 局部彩色光：城门暖光、数据中心冷光、维修带紫光，让广场上有光晕 spill。 */
    [[-5.5, 1.6, -2.2, 0xffc866, 0.9, 6], [-13.0, 1.2, -0.9, 0x36d9e8, 0.6, 5], [9.5, 1.6, -4.4, 0xc185ff, 0.6, 5]].forEach(function (spec) {
      var light = new THREE.PointLight(spec[3], spec[4], spec[5], 1.6);
      light.position.set(spec[0], spec[1], spec[2]);
      group.add(light);
    });

    /* 闪烁航标灯：每盏独立材质，update 按相位开关。 */
    blinkers.forEach(function (spot) {
      var material = new THREE.MeshBasicMaterial({ color: new THREE.Color(spot.color || [3.2, 0.5, 0.4]) });
      var bulb = new THREE.Mesh(LP.cylinder(THREE, 0.07, 0.07, 0.07, 6), material);
      bulb.position.set(spot.x, spot.y, spot.z);
      group.add(bulb);
      spot.material = material;
    });

    /* ---------- 收尾：合并静态件成少量网格 ---------- */
    var terrain = solid.build(THREE, LP.solidMaterial(THREE, { roughness: 0.86, metalness: 0.06 }));
    terrain.castShadow = true;
    terrain.receiveShadow = true;
    group.add(terrain);
    var lightsMesh = glow.build(THREE, LP.glowMaterial(THREE, 1.5));
    group.add(lightsMesh);
    var railMesh = rail.build(THREE, new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.5, metalness: 0.6 }));
    railMesh.castShadow = true;
    group.add(railMesh);
    group.add(railGlow.build(THREE, LP.glowMaterial(THREE, 1.5)));

    var flags = dynamics.flags;
    var tangent = new THREE.Vector3();

    function update(now) {
      var t = now * 0.001;
      var position = waterGeometry.attributes.position;
      for (var i = 0; i < position.count; i += 1) {
        var wx = waterBase[i * 3];
        var wz = waterBase[i * 3 + 2];
        position.array[i * 3 + 1] = Math.sin(wx * 0.55 + t * 0.9) * 0.09 + Math.cos(wz * 0.7 + t * 0.7) * 0.07 + Math.sin((wx + wz) * 0.35 + t * 0.5) * 0.06;
      }
      position.needsUpdate = true;
      dynamics.vehicles.forEach(function (vehicle) {
        var u = ((t * vehicle.speed + vehicle.offset) % 1 + 1) % 1;
        var point = vehicle.curve.getPointAt(u);
        var ahead = vehicle.curve.getPointAt((u + 0.01 * vehicle.direction + 1) % 1);
        vehicle.group.position.copy(point);
        tangent.copy(ahead).sub(point).normalize();
        vehicle.group.quaternion.setFromUnitVectors(new THREE.Vector3(1, 0, 0), tangent);
      });
      flags.forEach(function (cloth) {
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
          /* 首帧（减少动态效果下 update(0) 反复调用）不翻页，直接显示第一幅。 */
          board.flip = board.index === 0 && t === 0 ? -1 : t + 0.32;
          drawBillboard(board, board.index);
        }
        var scale = board.flip > t ? Math.max(0.05, Math.abs(Math.sin((board.flip - t) / 0.32 * Math.PI))) : 1;
        board.screen.scale.y = scale;
      });
      blinkers.forEach(function (spot) {
        spot.material.color.setRGB.apply(spot.material.color, spot.color || [3.2, 0.5, 0.4]);
        if (Math.sin(t * 2.4 + spot.phase) < 0.2) spot.material.color.multiplyScalar(0.08);
      });
      flowMaterials.forEach(function (material) { material.map.offset.x = -t * 0.22; });
      dynamics.clouds.forEach(function (cloud) {
        cloud.mesh.position.x = cloud.x0 + ((t * cloud.speed + 40) % 40) - 20;
      });
      var cloudPosition = dynamics.particles.points.geometry.attributes.position;
      for (var s = 0; s < dynamics.particles.count; s += 1) {
        cloudPosition.array[s * 3] = dynamics.particles.base[s * 3] + Math.sin(t * 0.6 + dynamics.particles.seeds[s]) * 0.4;
        cloudPosition.array[s * 3 + 1] = dynamics.particles.base[s * 3 + 1] + Math.sin(t * 0.35 + dynamics.particles.seeds[s] * 0.7) * 0.5;
        cloudPosition.array[s * 3 + 2] = dynamics.particles.base[s * 3 + 2] + Math.cos(t * 0.5 + dynamics.particles.seeds[s]) * 0.4;
      }
      cloudPosition.needsUpdate = true;
      dynamics.shafts.forEach(function (cone, index) {
        cone.material.opacity = 0.09 + 0.04 * Math.sin(t * 1.7 + index * 1.3);
      });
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

  window.ZhiyuRegionDawn = {
    landmarkIds: LANDMARK_IDS,
    fogColor: FOG_COLOR,
    buildLandmark: function (THREE, level) {
      var builder = BUILDERS[level.id];
      if (!builder) return null;
      return builder(THREE, level, LP.rng(0xda7 + level.id.length));
    },
    build: build
  };
}());
