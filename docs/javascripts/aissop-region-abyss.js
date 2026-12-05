/* 《智域守望》暗潮深渊：废弃坑洞与红色裂隙地貌、两座主线地标的程序化建筑（隔离区、核心反应堆）、旧世界档案石碑与动态物。
    纯几何与环境模块，不接触游戏状态；由 aissop-game.js 的三维地图在挂载时构建：
    buildLandmark 产出一座地标（建筑、废弃基座与状态发光件，可带 update / applyState 钩子），
    build 产出区域地形（比另两区更低洼的坑洞、断裂的台地、发红光的裂隙、淹没裂隙沟的暗色水洼）、残骸与配角建筑、
    道路与管线、红紫色的低垂浓雾与飘浮灰烬，返回 group / update / dispose。
    与另两区共用 aissop-lowpoly.js 的倒角挤出、车削、几何合并、顶点色材质与护栏 / 台阶 / 状态发光件；
    地貌截然不同：曙光港区是港口运河、系统中枢是架空钢板平台，这里是塌陷的坑洞与裂隙，色调为红紫与暗红。
    旧世界档案：全通主线前石碑整组由地图隐藏（group.visible=false，标签与拾取随之消失），其所在处由本模块的
    迷雾穹罩完全遮蔽；解锁后挂载时迷雾在数秒内散去、石碑的全息铭文淡入。全部几何由代码生成，不加载任何外部模型文件。 */
(function () {
  "use strict";

  var LP = window.ZhiyuLowPoly;
  var LANDMARK_IDS = ["plague-zone", "hunter-core", "old-world-archive"];
  var ARCHIVE_ID = "old-world-archive";

  /* ---------- 色板：坑洞岩层暗紫灰、废弃混凝土、锈色与安全黄；光色为线性高动态范围（可大于 1，进入泛光）。
     高动态范围光的最高通道控制在 1.8 左右：再高会被 ACES 压成白粉色，红裂隙就不再是红的。
     底色提亮（规格 #86 §7，V3-T03）：坑底的岩层 rock / 岩层侧面与裂隙沟 rockDark 从近黑（0x2a1e28）提到中灰的暗紫灰，
     道路 asphalt 从 0x1c161a 提到 0x322e44 并换用 roadMaterial（轻微反光 + 很低的品红偏紫自发光）——坑洞仍比另两区低洼、
     局部压暗（ADR-0003），但坑底读得出起伏与走向，不再是黑块。裂隙暗槽 black / 0x0a0406 是红光的负空间，保持暗；
     建筑墙体色板 walls 与状态发光件的熄灭态底色不动。 ---------- */
  var P = {
    rock: 0x564456,
    rockDark: 0x4c3c58,
    rockLight: 0x66505e,
    concrete: 0x5e505c,
    concreteDark: 0x3e3244,
    asphalt: 0x322e44,
    steel: 0x6a5c6a,
    steelDark: 0x302834,
    rust: 0x8a4430,
    rustDark: 0x522a1c,
    hazard: 0xd9a21b,
    black: 0x121014,
    sick: 0x9aaa8c,
    sickDark: 0x4a5a3a,
    tent: 0xb8a040,
    stone: 0x8a7a62,
    stoneDark: 0x5c4e3e,
    stoneLight: 0xa89880,
    moss: 0x5a6a3a,
    walls: [0x5a4456, 0x60484e, 0x4c3c48, 0x6a4e54],
    containers: [0x6a3a2a, 0x5a4a2a, 0x3a4a4a, 0x7a3a3a],
    rift: [1.25, 0.06, 0.0],
    riftDeep: [1.2, 0.14, 0.4],
    ember: [0.8, 0.22, 0.0],
    sickGlow: [0.9, 1.8, 0.6],
    pink: [1.9, 0.4, 0.75],
    purple: [1.1, 0.4, 1.7],
    white: [1.5, 1.5, 1.6],
    gold: [1.8, 1.4, 0.7],
    amber: [1.8, 1.05, 0.4],
    red: [2.0, 0.25, 0.25],
    dim: [0.16, 0.12, 0.16]
  };
  /* 高度：坑洞外缘台地 -1.1（南沿坍塌到 -1.6）、坑底 -2.0（比曙光港区码头 -1.6 与系统中枢甲板 -0.6 都低）、
     裂隙沟 -3.2（低于水面 -3.0，被暗色水淹没）；地标基座自坑底架到 0。 */
  var T = { rim: -1.1, floor: -2.0, trench: -3.2, water: -3.0, base: -3.8 };
  /* 雾色同时是天空底色（ADR-0003 色调基调）：深渊局部压暗但不阴森，裂隙红光是点缀而非唯一光源。
     色编码（规格 #86 §4，V3-T03）：深渊品红偏紫（不再是血红）——此前 0x3a2030 色相 323°、相对亮度仅 0.15，是三区里最暗、
     最偏血红的一块天；现在取品红偏紫（色相 289°）、相对亮度 0.32，与云色品红灰、广告牌的品红同属一个色彩身份——赛博而不恐怖。 */
  var FOG_COLOR = 0x6e4478;
  /* 城市光云的色编码（规格 #86 §5，GLOSSARY「色编码」）：深渊品红偏紫（不再是血红），云染成品红灰——本区的色彩身份。 */
  var CLOUD_COLOR = 0xd89cc8;

  var mix = LP.mix;
  var faces = LP.faces;

  /* ---------- 通用小件 ----------
     杆件、静态管线、警示条纹、灯泡与闪烁、流体管道、雾片、广告牌、旗与城市光云都是三大区域共用的装配件，住在 aissop-lowpoly.js；
     这里只绑定暗潮深渊的色板与参数。 */

  /* 两点之间的方截面杆件，登记为可直接 addPart 的带色零件。 */
  function strut(THREE, a, b, thickness, color) {
    return LP.strutPart(THREE, a, b, thickness, color);
  }

  /* 带任意姿态的零件：几何放在 (x, y, z)，按欧拉角 (rx, ry, rz) 倾斜，可整体缩放。 */
  function tilted(THREE, geometry, color, x, y, z, rx, ry, rz, scale) {
    var s = scale || 1;
    return {
      geometry: geometry, color: color,
      matrix: new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx || 0, ry || 0, rz || 0)), new THREE.Vector3(s, s, s))
    };
  }

  /* 静态管线（沿 Catmull-Rom 样条的管子）。 */
  function staticPipe(THREE, points, radius) {
    return LP.pipe(THREE, points, radius);
  }

  /* 锯齿折线：自 from 到 to 分 segments 段，每个中间点垂直于走向随机偏移 jitter。 */
  function jagged(random, from, to, segments, jitter) {
    var dx = to[0] - from[0];
    var dz = to[1] - from[1];
    var length = Math.sqrt(dx * dx + dz * dz) || 1;
    var nx = -dz / length;
    var nz = dx / length;
    var points = [[from[0], from[1]]];
    for (var index = 1; index < segments; index += 1) {
      var t = index / segments;
      var offset = (random() - 0.5) * 2 * jitter * Math.sin(t * Math.PI);
      points.push([from[0] + dx * t + nx * offset, from[1] + dz * t + nz * offset]);
    }
    points.push([to[0], to[1]]);
    return points;
  }

  /* 碎石堆：count 块低多边形石块散落在 (cx, cy, cz) 周围约 spread 半径处，尺寸 size 上下浮动。 */
  function rubble(THREE, random, solid, cx, cy, cz, count, spread, colors, size) {
    for (var index = 0; index < count; index += 1) {
      var angle = random() * 6.283;
      var dist = spread * (0.7 + random() * 0.5);
      var s = size * (0.35 + random() * 0.65);
      var rotation = new THREE.Quaternion().setFromEuler(new THREE.Euler(random() * 3, random() * 3, random() * 3));
      solid.addPart({
        geometry: new THREE.IcosahedronGeometry(1, 0),
        matrix: new THREE.Matrix4().compose(
          new THREE.Vector3(cx + Math.cos(angle) * dist, cy + s * 0.4, cz + Math.sin(angle) * dist),
          rotation,
          new THREE.Vector3(s, s * 0.7, s * 1.1)
        ),
        color: LP.pick(random, colors)
      });
    }
  }

  /* 警示条纹：沿 x 交替铺锈黄与深色小块；coverage 小于 1 时随机缺段（残破）。 */
  function hazardStrip(solid, THREE, random, y, z, fromX, toX, coverage) {
    LP.hazardStrip(THREE, solid, { y: y, z: z, fromX: fromX, toX: toX, random: random, coverage: coverage, dark: P.black, light: P.hazard });
  }

  /* 信号灯泡（半径 0.065）与其闪烁：装配件在 aissop-lowpoly.js。 */
  function blinkBulb(THREE, color) {
    return LP.bulb(THREE, color, 0.065);
  }

  var blink = LP.blink;

  /* 车削件的径向扰动：按极角的确定性函数推拉顶点，接缝两侧一致。 */
  function jitterLathe(geometry, amount) {
    var position = geometry.attributes.position;
    for (var index = 0; index < position.count; index += 1) {
      var x = position.getX(index);
      var z = position.getZ(index);
      var angle = Math.atan2(z, x);
      var factor = 1 + amount * (Math.sin(angle * 3 + 1.3) * 0.6 + Math.sin(angle * 5 + 0.4) * 0.4);
      position.setX(index, x * factor);
      position.setZ(index, z * factor);
    }
    geometry.computeVertexNormals();
    return geometry;
  }

  /* 加色光锥（光柱）：底面在 y，向上高 height，自下而上变细。 */
  function lightCone(THREE, color, radiusBottom, radiusTop, height, opacity) {
    var cone = new THREE.Mesh(
      new THREE.CylinderGeometry(radiusTop, radiusBottom, height, 10, 1, true),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(0.75), transparent: true, opacity: opacity, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false })
    );
    cone.position.y = height / 2;
    cone.renderOrder = 3;
    cone.userData.baseOpacity = opacity;
    return cone;
  }

  /* 古老铭文贴图：rows × cols 个符文状刻痕（线、弧、点），同一种子每次一致。color 为描色，glow 为光晕半径（全息用）。 */
  function glyphTexture(THREE, random, width, height, rows, cols, color, glow) {
    return LP.canvasTexture(THREE, width, height, function (context, w, h) {
      context.clearRect(0, 0, w, h);
      context.strokeStyle = color;
      context.fillStyle = color;
      context.lineWidth = Math.max(1.5, w / 64);
      context.lineCap = "round";
      if (glow) { context.shadowColor = color; context.shadowBlur = glow; }
      var cellW = w / cols;
      var cellH = h / rows;
      for (var row = 0; row < rows; row += 1) {
        for (var column = 0; column < cols; column += 1) {
          if (random() < 0.12) continue;
          var x0 = column * cellW + cellW * 0.25;
          var y0 = row * cellH + cellH * 0.2;
          var cw = cellW * 0.5;
          var ch = cellH * 0.6;
          var strokes = 1 + Math.floor(random() * 3);
          for (var stroke = 0; stroke < strokes; stroke += 1) {
            var kind = random();
            context.beginPath();
            if (kind < 0.4) {
              var x = x0 + random() * cw;
              context.moveTo(x, y0);
              context.lineTo(x + (random() - 0.5) * 4, y0 + ch);
            } else if (kind < 0.7) {
              var y = y0 + random() * ch;
              context.moveTo(x0, y);
              context.lineTo(x0 + cw, y + (random() - 0.5) * 3);
            } else if (kind < 0.85) {
              context.moveTo(x0 + random() * cw, y0);
              context.lineTo(x0 + random() * cw, y0 + ch);
            } else if (kind < 0.95) {
              context.arc(x0 + cw / 2, y0 + ch / 2, Math.min(cw, ch) * 0.35, random() * 3, random() * 3 + 2);
            } else {
              context.arc(x0 + random() * cw, y0 + random() * ch, 1.6, 0, 6.283);
            }
            context.stroke();
          }
        }
      }
    });
  }

  /* ---------- 废弃基座：三座地标共用 ---------- */

  /* 自坑底架到 0 的断裂混凝土台：主体、中段加固钢带、崩角的露筋、顶面裂缝、底部碎石与前缘残存的警示条纹；
     顶面是随进度状态着色的广场（apron，颜色基调混入地标色）。 */
  function plinth(THREE, level, random, solid, extra, radius, cut) {
    var r = radius;
    solid.addPart({ geometry: LP.extrude(THREE, LP.chamferedRect(THREE, r * 2, r * 2, cut), T.floor - 0.3, -0.1, 0.06), color: faces(THREE, P.concrete, P.concreteDark) });
    solid.addPart({ geometry: LP.extrude(THREE, LP.chamferedRect(THREE, r * 2 + 0.08, r * 2 + 0.08, cut), -0.98, -0.82, 0), color: P.steelDark });
    var base = mix(THREE, 0x2a2028, level.scene.color, 0.12);
    var apron = new THREE.Mesh(
      LP.extrude(THREE, LP.chamferedRect(THREE, r * 2 - 0.2, r * 2 - 0.2, cut * 0.9), -0.12, 0, 0.02),
      new THREE.MeshStandardMaterial({ color: base.clone(), emissive: new THREE.Color(level.scene.color).multiplyScalar(0.12), emissiveIntensity: 0.48, roughness: 0.9, metalness: 0.08, flatShading: true })
    );
    apron.userData.baseColor = base;
    apron.receiveShadow = true;
    /* 崩角：三个角上各露出两根锈蚀的钢筋 */
    [[1, 1], [-1, -1], [1, -1]].forEach(function (corner) {
      var cx = corner[0] * (r - 0.2);
      var cz = corner[1] * (r - 0.2);
      solid.addPart(strut(THREE, [cx - corner[0] * 0.3, -0.35, cz - corner[1] * 0.1], [cx + corner[0] * 0.28, 0.04, cz + corner[1] * 0.22], 0.03, P.rust));
      solid.addPart(strut(THREE, [cx - corner[0] * 0.1, -0.35, cz - corner[1] * 0.3], [cx + corner[0] * 0.2, 0.03, cz + corner[1] * 0.3], 0.03, P.rustDark));
    });
    /* 顶面裂缝 */
    for (var crack = 0; crack < 4; crack += 1) {
      solid.add(LP.box(THREE, 0.04, 0.012, 0.5 + random() * 0.6), P.black, (random() - 0.5) * r * 1.4, 0, (random() - 0.5) * r * 1.4, random() * 3);
    }
    rubble(THREE, random, solid, 0, T.floor, 0, 14, r + 0.4, [P.concreteDark, P.concrete, P.rock], 0.34);
    hazardStrip(solid, THREE, random, -0.62, r + 0.041, -r * 0.85, r * 0.6, 0.6);
    /* 底部棱边的红橙光带（残存、断续）：基座朝向镜头的一面只被全局冷色补光照到，没有光带就是一块黑砖。
       用单色网格而不是顶点色发光件：后者在环境光遮蔽 pass 里会被放大成白粉色。 */
    [[-r + 0.3, r - 0.9, r + 0.045, 0], [r + 0.045, -r + 0.3, r - 0.9, Math.PI / 2]].forEach(function (strip) {
      var points = strip[3] ? [[strip[0], strip[1]], [strip[0], strip[2]]] : [[strip[0], strip[1]], [strip[2], strip[1]]];
      extra.push(new THREE.Mesh(LP.ribbon(THREE, points, 0.05, T.floor + 0.22), new THREE.MeshBasicMaterial({ color: new THREE.Color(0.5, 0.03, 0.0), toneMapped: true })));
    });
    return apron;
  }

  /* ---------- 地标：暗潮疫区 · 隔离区 ---------- */

  /* 警戒围栏（黄黑条纹顶杆、南侧门洞与红色警示灯）、三枚隔离舱与隔离帐篷、地面断裂的围合隔离环、
     自北缘劈到污染水洼的红色裂隙（泄漏的裂隙光：脉动的 HDR 红光芯与光柱）、三枚悬浮孢子囊与飘散孢子、
     倾斜泛光灯与生物危害料桶。锁定时孢子囊暗淡、灯头闪烁；开放后孢子囊发亮。 */
  function buildQuarantine(THREE, level, random, options) {
    var solid = LP.kit();
    var glow = LP.kit();
    var structures = [];
    var extra = [];
    var fx = [];
    var aoExclude = [];
    var textures = [];
    var apron = plinth(THREE, level, random, solid, extra, 2.4, 0.5);

    /* 污染水洼：广场东侧下沉的暗绿圆池与状态色池缘光环 */
    var pool = new THREE.CircleGeometry(0.8, 10);
    pool.rotateX(-Math.PI / 2);
    solid.addPart({ geometry: pool, color: 0x0e180a, matrix: LP.matrix(THREE, 0.75, 0.012, 0.55) });
    var poolRing = new THREE.TorusGeometry(0.82, 0.025, 6, 14);
    poolRing.rotateX(Math.PI / 2);
    poolRing.translate(0.75, 0.03, 0.55);
    structures.push(LP.stateGlow(THREE, level, poolRing, { dark: 0x0c1408 }));

    /* 泄漏的红色裂隙：暗色槽、柔光晕与脉动的 HDR 红光芯（独立网格） */
    var crackLine = jagged(random, [-0.2, -2.35], [0.7, 0.25], 8, 0.18);
    solid.addPart({ geometry: LP.ribbon(THREE, crackLine, 0.34, 0.004), color: 0x0a0406 });
    glow.addPart({ geometry: LP.ribbon(THREE, crackLine, 0.2, 0.008), color: [0.3, 0.0, 0.0] });
    var crackCore = new THREE.Mesh(LP.ribbon(THREE, crackLine, 0.08, 0.012), new THREE.MeshBasicMaterial({ color: new THREE.Color(P.rift), toneMapped: true }));
    extra.push(crackCore);
    var shaft = lightCone(THREE, P.rift, 0.55, 0.1, 2.4, 0.06);
    shaft.position.set(0.25, 0.0, -1.0);
    fx.push(shaft);
    aoExclude.push(shaft);

    /* 隔离环：地面上一道断裂的围合环（缺口朝向镜头）与三座发射墩 */
    var ringGeometry = new THREE.TorusGeometry(1.15, 0.045, 6, 28, 5.0);
    ringGeometry.rotateX(Math.PI / 2);
    ringGeometry.rotateY(4.07);
    ringGeometry.translate(0, 0.08, 0);
    structures.push(LP.stateGlow(THREE, level, ringGeometry, { dark: 0x141a10 }));
    [0.93, 2.21, 4.7].forEach(function (angle) {
      var px = Math.cos(angle) * 1.15;
      var pz = Math.sin(angle) * 1.15;
      solid.add(LP.beveledBox(THREE, 0.22, 0.34, 0.22, 0.02), P.steelDark, px, 0, pz, -angle);
      var cap = LP.kit();
      cap.add(LP.box(THREE, 0.14, 0.05, 0.14), P.white, px, 0.36, pz);
      structures.push(LP.stateGlow(THREE, level, LP.kitGeometry(THREE, cap), { dark: 0x141a10 }));
    });

    /* 飘浮孢子囊：三枚低多边形囊体悬浮在隔离环上方，囊壁自发孢子绿光、底部垂须暗绿；update 驱动浮动与自转。
       高粗糙度：低粗糙度下平直着色会让整面被主光打成白斑。 */
    var sacMaterial = new THREE.MeshStandardMaterial({ color: 0x2e521c, emissive: new THREE.Color(0.22, 0.62, 0.2), emissiveIntensity: 1.0, roughness: 0.92, metalness: 0.0, flatShading: true });
    var tendrilMaterial = LP.solidMaterial(THREE, { roughness: 0.9 });
    var sacs = [];
    [[0, 1.55, 0, 0.46, 0], [-0.75, 1.05, 0.45, 0.32, 1.1], [0.75, 1.05, 0.45, 0.32, 2.2]].forEach(function (spec) {
      var sac = new THREE.Group();
      sac.position.set(spec[0], spec[1], spec[2]);
      sac.add(new THREE.Mesh(new THREE.IcosahedronGeometry(spec[3], 1), sacMaterial));
      var tendrils = LP.kit();
      for (var tendril = 0; tendril < 4; tendril += 1) {
        var angle = tendril * Math.PI / 2 + 0.4;
        tendrils.add(LP.box(THREE, 0.03, spec[3] * 1.3, 0.03), 0x2a4a1a, Math.cos(angle) * spec[3] * 0.5, -spec[3] * 1.35, Math.sin(angle) * spec[3] * 0.5);
      }
      sac.add(new THREE.Mesh(LP.kitGeometry(THREE, tendrils), tendrilMaterial));
      sacs.push({ group: sac, base: spec[1], phase: spec[4] });
      extra.push(sac);
    });

    /* 隔离舱：三枚车削胶囊舱（舱体、暗色腰带、朝向镜头的圆形舷窗状态色、顶部通气口） */
    [[-1.3, -0.55], [0.95, -1.15], [1.45, 0.25]].forEach(function (spot) {
      solid.addPart({ geometry: LP.lathe(THREE, [[0.36, 0], [0.44, 0.06], [0.46, 0.2], [0.46, 0.72], [0.4, 0.9], [0.22, 1.0], [0, 1.02]], 8), color: faces(THREE, P.sick, 0x6a7a60), matrix: LP.matrix(THREE, spot[0], 0, spot[1]) });
      solid.add(LP.cylinder(THREE, 0.465, 0.465, 0.1, 8), P.sickDark, spot[0], 0.5, spot[1]);
      solid.add(LP.cylinder(THREE, 0.12, 0.14, 0.14, 6), P.steelDark, spot[0], 1.02, spot[1]);
      var window = LP.stateGlow(THREE, level, new THREE.CircleGeometry(0.13, 8), { dark: 0x0c1408 });
      window.position.set(spot[0] + Math.sin(0.6) * 0.47, 0.62, spot[1] + Math.cos(0.6) * 0.47);
      window.rotation.y = 0.6;
      structures.push(window);
    });

    /* 隔离帐篷：屋脊沿 z 的人字帐篷、门帘内的暖光 */
    solid.add(LP.gable(THREE, 0.95, 1.1, 0.62), P.tent, -1.25, 0, 1.0, Math.PI / 2);
    solid.add(LP.box(THREE, 1.16, 0.05, 1.0), 0x8a7a30, -1.25, 0, 1.0);
    glow.add(LP.quad(THREE, 0.36, 0.42), [0.3, 0.28, 0.1], -1.25, 0.02, 1.49);

    /* 警戒围栏：十根立柱围成缺口的围合（南侧门洞），黄黑条纹顶杆与暗色底杆 */
    var fenceRadius = 2.05;
    var posts = [];
    for (var post = 0; post < 10; post += 1) {
      var angle = post * Math.PI / 5 + 0.3;
      posts.push([Math.cos(angle) * fenceRadius, Math.sin(angle) * fenceRadius]);
    }
    posts.forEach(function (spot, index) {
      if (index === 2) return;
      solid.add(LP.cylinder(THREE, 0.035, 0.04, 0.72, 5), P.steelDark, spot[0], 0, spot[1]);
      solid.add(LP.cylinder(THREE, 0.05, 0.05, 0.04, 5), P.hazard, spot[0], 0.72, spot[1]);
      if (index === 1) return;
      var next = posts[(index + 1) % 10];
      var dx = next[0] - spot[0];
      var dz = next[1] - spot[1];
      var length = Math.sqrt(dx * dx + dz * dz);
      var heading = Math.atan2(dx, dz);
      for (var stripe = 0; stripe < 4; stripe += 1) {
        var t = (stripe + 0.5) / 4;
        solid.add(LP.box(THREE, 0.03, 0.05, length / 4), stripe % 2 ? P.black : P.hazard, spot[0] + dx * t, 0.66, spot[1] + dz * t, heading);
      }
      solid.add(LP.box(THREE, 0.025, 0.025, length), P.steelDark, (spot[0] + next[0]) / 2, 0.36, (spot[1] + next[1]) / 2, heading);
    });
    var beacons = [blinkBulb(THREE, P.rift), blinkBulb(THREE, P.rift)];
    beacons[0].position.set(posts[1][0], 0.78, posts[1][1]);
    beacons[1].position.set(posts[3][0], 0.78, posts[3][1]);

    /* 倾斜的泛光灯杆：灯头偶尔熄灭又亮起 */
    solid.addPart(strut(THREE, [-1.85, 0, 1.45], [-1.7, 1.65, 1.3], 0.05, P.steel));
    solid.add(LP.beveledBox(THREE, 0.26, 0.18, 0.12, 0.02), P.steelDark, -1.7, 1.55, 1.3, 0.6);
    var lamp = new THREE.Mesh(LP.quad(THREE, 0.2, 0.12), new THREE.MeshBasicMaterial({ color: new THREE.Color(1.6, 2.0, 1.4) }));
    lamp.position.set(-1.7 + Math.sin(0.6) * 0.08, 1.6, 1.3 + Math.cos(0.6) * 0.08);
    lamp.rotation.y = 0.6;

    /* 生物危害料桶 */
    [[1.75, 1.15, 0.18], [1.98, 0.95, 0.22], [1.8, 0.75, 0.2]].forEach(function (spot) {
      solid.add(LP.cylinder(THREE, 0.15, 0.15, 0.4, 8), P.hazard, spot[0], 0, spot[1]);
      solid.add(LP.cylinder(THREE, 0.155, 0.155, 0.1, 8), P.black, spot[0], spot[2], spot[1]);
    });

    /* 孢子：囊体周围升起并飘散的加色粒子 */
    var sporeCount = 36;
    var sporePositions = new Float32Array(sporeCount * 3);
    var sporeSeeds = [];
    for (var spore = 0; spore < sporeCount; spore += 1) {
      sporeSeeds.push({ x: (random() - 0.5) * 1.6, y: 0.6 + random() * 1.2, z: (random() - 0.5) * 1.2, age: random(), drift: random() * 6.28 });
    }
    var sporeGeometry = new THREE.BufferGeometry();
    sporeGeometry.setAttribute("position", new THREE.BufferAttribute(sporePositions, 3));
    var dot = LP.softDot(THREE);
    textures.push(dot);
    var spores = new THREE.Points(sporeGeometry, new THREE.PointsMaterial({ map: dot, color: 0x9dff8a, size: 0.1, transparent: true, opacity: 0.85, depthWrite: false, blending: THREE.AdditiveBlending }));
    fx.push(spores);
    aoExclude.push(spores);

    var lastState = null;
    function applyState(state) {
      if (state === lastState) return;
      lastState = state;
      var scale = state === "locked" ? 0.4 : state === "mastered" ? 1.35 : 1.0;
      sacMaterial.emissiveIntensity = 1.0 * scale;
      sacMaterial.color.set(0x2e521c).multiplyScalar(state === "locked" ? 0.6 : 1);
    }

    function update(now) {
      var t = now * 0.001;
      sacs.forEach(function (sac) {
        sac.group.position.y = sac.base + Math.sin(t * 0.9 + sac.phase) * 0.09;
        sac.group.rotation.y = t * 0.25 + sac.phase;
        sac.group.rotation.x = Math.sin(t * 0.5 + sac.phase) * 0.08;
      });
      for (var index = 0; index < sporeCount; index += 1) {
        var seed = sporeSeeds[index];
        var age = (t * 0.25 + seed.age) % 1;
        sporePositions[index * 3] = seed.x + Math.sin(seed.drift + age * 3) * 0.3 * age;
        sporePositions[index * 3 + 1] = seed.y + age * 1.6;
        sporePositions[index * 3 + 2] = seed.z + Math.cos(seed.drift + age * 2) * 0.3 * age;
      }
      sporeGeometry.attributes.position.needsUpdate = true;
      crackCore.material.color.setRGB(P.rift[0], P.rift[1], P.rift[2]).multiplyScalar(0.75 + 0.25 * Math.sin(t * 2.1));
      shaft.material.opacity = 0.05 + 0.025 * Math.sin(t * 1.3 + 0.4);
      blink(beacons[0], P.rift, t, 0);
      blink(beacons[1], P.rift, t, 1.6);
      lamp.material.color.setRGB(1.6, 2.0, 1.4).multiplyScalar(Math.sin(t * 7.3) > -0.85 ? 1 : 0.15);
    }

    return LP.finishLandmark(THREE, level, {
      solid: solid, glow: glow, apron: apron, structures: structures, extra: extra.concat(beacons).concat([lamp]), fx: fx,
      aoExclude: aoExclude, update: update, applyState: applyState, ringRadius: 2.7, ringY: 0.05, bottom: T.floor + 0.1
    });
  }

  /* ---------- 地标：猎手核心 · 核心反应堆 ---------- */

  /* 八边形阶梯底座（锈钢环、散热鳍、发射盘）、四根接入广场的冷却管（两根带流动红光）、悬浮的八面体核心、
     三层准星环（半径递减、倾角各异、转速不同，每环四枚刃片与 HDR 刃尖）、随外环转动的四道向外辐射的能量束、
     航标杆与红色警示灯、半埋的控制舱。锁定时环与核心暗淡、能量束微弱；开放后点亮，精通更亮。 */
  function buildReactor(THREE, level, random, options) {
    var solid = LP.kit();
    var glow = LP.kit();
    var structures = [];
    var extra = [];
    var fx = [];
    var aoExclude = [];
    var textures = [];
    var levelColor = level.scene.color;
    var apron = plinth(THREE, level, random, solid, extra, 2.2, 0.55);

    /* 底座：阶梯之间嵌一圈状态色的光槽（锁定时只剩微光），让台体在坑洞的暗色里仍读得出层次 */
    solid.addPart({ geometry: LP.lathe(THREE, [[1.5, 0], [1.55, 0.06], [1.55, 0.2], [1.38, 0.24], [1.38, 0.5], [1.2, 0.56], [1.2, 0.82], [1.0, 0.92], [0.72, 1.0], [0, 1.02]], 8), color: faces(THREE, P.steel, P.steelDark) });
    [[1.57, 0.12], [1.4, 0.4], [1.22, 0.7]].forEach(function (ring) { solid.add(LP.cylinder(THREE, ring[0], ring[0], 0.05, 8), P.rust, 0, ring[1], 0); });
    var slots = LP.kit();
    [[1.56, 0.21], [1.39, 0.51], [1.21, 0.83], [1.01, 0.93]].forEach(function (ring) { slots.add(LP.cylinder(THREE, ring[0], ring[0], 0.025, 8), P.white, 0, ring[1], 0); });
    structures.push(LP.stateGlow(THREE, level, LP.kitGeometry(THREE, slots), { dark: 0x1a0c12 }));
    for (var fin = 0; fin < 8; fin += 1) {
      var finAngle = fin * Math.PI / 4 + Math.PI / 8;
      solid.add(LP.box(THREE, 0.5, 0.26, 0.05), P.steelDark, Math.cos(finAngle) * 1.55, 0.12, Math.sin(finAngle) * 1.55, -finAngle);
    }
    solid.add(LP.cylinder(THREE, 0.16, 0.2, 0.5, 8), P.steelDark, 0, 1.0, 0);
    solid.addPart({ geometry: LP.lathe(THREE, [[0.42, 0], [0.34, 0.06], [0.18, 0.12], [0, 0.13]], 8), color: P.steel, matrix: LP.matrix(THREE, 0, 1.48, 0) });
    glow.add(LP.cylinder(THREE, 0.2, 0.2, 0.03, 8), P.pink, 0, 1.5, 0);

    /* 冷却管：四根自底座腰部向外弯下接入广场，带法兰；两根流动红光 */
    var pulse = LP.canvasTexture(THREE, 256, 4, function (context, width, height) {
      context.fillStyle = "#1a1216";
      context.fillRect(0, 0, width, height);
      var band = context.createLinearGradient(0, 0, width, 0);
      band.addColorStop(0, "rgba(255,255,255,0)");
      band.addColorStop(0.5, "rgba(255,255,255,1)");
      band.addColorStop(1, "rgba(255,255,255,0)");
      context.fillStyle = band;
      context.fillRect(0, 0, width, height);
    });
    pulse.wrapS = THREE.RepeatWrapping;
    pulse.repeat.set(3, 1);
    textures.push(pulse);
    var flowMaterials = [];
    var pipeMaterial = new THREE.MeshStandardMaterial({ color: 0x4a3a34, roughness: 0.55, metalness: 0.5, flatShading: true });
    for (var pipe = 0; pipe < 4; pipe += 1) {
      var pa = pipe * Math.PI / 2 + Math.PI / 4;
      var dx = Math.cos(pa);
      var dz = Math.sin(pa);
      var path = [[dx * 1.25, 0.66, dz * 1.25], [dx * 1.5, 0.62, dz * 1.5], [dx * 1.8, 0.36, dz * 1.8], [dx * 1.95, 0.03, dz * 1.95]];
      var material = pipe % 2 === 0 ? new THREE.MeshStandardMaterial({
        color: 0x3a2a28, map: pulse, emissive: new THREE.Color(0xff5a3a).multiplyScalar(1.2), emissiveMap: pulse, emissiveIntensity: 1.1, roughness: 0.5, metalness: 0.3, flatShading: true
      }) : pipeMaterial;
      var tube = new THREE.Mesh(staticPipe(THREE, path, 0.085), material);
      tube.castShadow = true;
      if (pipe % 2 === 0) flowMaterials.push(material);
      extra.push(tube);
      solid.add(LP.cylinder(THREE, 0.11, 0.11, 0.08, 8), P.steelDark, dx * 1.25, 0.62, dz * 1.25);
      solid.add(LP.cylinder(THREE, 0.12, 0.12, 0.06, 8), P.steelDark, dx * 1.95, 0.02, dz * 1.95);
    }

    /* 悬浮核心：八面体外壳（状态色发光）+ 内核 HDR 品红 */
    var core = new THREE.Group();
    core.position.y = 2.3;
    var shellMaterial = new THREE.MeshStandardMaterial({ color: 0x2a1420, emissive: new THREE.Color(levelColor), emissiveIntensity: 0.8, roughness: 0.35, metalness: 0.2, flatShading: true });
    var shell = new THREE.Mesh(new THREE.OctahedronGeometry(0.48), shellMaterial);
    shell.castShadow = true;
    core.add(shell);
    var coreMaterial = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.9, 0.45, 0.9), toneMapped: true });
    core.add(new THREE.Mesh(new THREE.OctahedronGeometry(0.26), coreMaterial));
    extra.push(core);

    /* 三层准星环：pivot 绕竖轴旋转，tilt 给倾角 */
    var ringMaterials = [];
    var pivots = [];
    var beams = [];
    var beamMaterial = new THREE.MeshBasicMaterial({ color: new THREE.Color(P.pink).multiplyScalar(0.8), transparent: true, opacity: 0.3, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false });
    [[1.6, 0.045, 0.0, 0.35, 0], [1.22, 0.05, 0.55, -0.55, 0.5], [0.88, 0.04, -0.62, 0.8, 1.1]].forEach(function (spec) {
      var pivot = new THREE.Group();
      pivot.position.y = 2.3;
      var tiltGroup = new THREE.Group();
      tiltGroup.rotation.x = spec[2];
      tiltGroup.rotation.y = spec[4];
      pivot.add(tiltGroup);
      var ringKit = LP.kit();
      var torus = new THREE.TorusGeometry(spec[0], spec[1], 6, 32);
      torus.rotateX(Math.PI / 2);
      ringKit.add(torus, 0xffffff);
      var tips = LP.kit();
      for (var blade = 0; blade < 4; blade += 1) {
        var ba = blade * Math.PI / 2;
        ringKit.add(LP.box(THREE, 0.1, 0.24, 0.3), 0xffffff, Math.cos(ba) * spec[0], 0, Math.sin(ba) * spec[0], Math.PI / 2 - ba);
        tips.add(LP.box(THREE, 0.06, 0.12, 0.1), P.pink, Math.cos(ba) * (spec[0] + 0.12), 0, Math.sin(ba) * (spec[0] + 0.12), Math.PI / 2 - ba);
      }
      var ringMaterial = new THREE.MeshStandardMaterial({ color: 0x2a1a24, emissive: new THREE.Color(levelColor), emissiveIntensity: 0.7, roughness: 0.4, metalness: 0.5, flatShading: true });
      var ringMesh = new THREE.Mesh(LP.kitGeometry(THREE, ringKit), ringMaterial);
      ringMesh.castShadow = true;
      tiltGroup.add(ringMesh);
      tiltGroup.add(new THREE.Mesh(LP.kitGeometry(THREE, tips), LP.glowMaterial(THREE, 1.4)));
      ringMaterials.push(ringMaterial);
      pivots.push({ pivot: pivot, speed: spec[3] });
      if (spec[0] === 1.6) {
        for (var beam = 0; beam < 4; beam += 1) {
          var angle = beam * Math.PI / 2;
          var beamGeometry = new THREE.CylinderGeometry(0.05, 0.015, 1.1, 6, 1, true);
          beamGeometry.translate(0, 0.95, 0);
          beamGeometry.rotateZ(-Math.PI / 2);
          var beamMesh = new THREE.Mesh(beamGeometry, beamMaterial);
          beamMesh.rotation.y = -angle;
          beamMesh.renderOrder = 3;
          tiltGroup.add(beamMesh);
          beams.push(beamMesh);
          fx.push(beamMesh);
          aoExclude.push(beamMesh);
        }
      }
      extra.push(pivot);
    });

    /* 航标杆与红色闪烁灯、广场边缘三盏红色警示灯 */
    solid.add(LP.cylinder(THREE, 0.025, 0.03, 1.3, 5), P.steel, 0.6, 1.0, -0.6);
    var beacon = blinkBulb(THREE, P.red);
    beacon.position.set(0.6, 2.36, -0.6);
    var warnings = [[-1.9, 1.9], [1.9, 1.9], [1.9, -1.9]].map(function (spot) {
      var bulb = blinkBulb(THREE, P.red);
      bulb.position.set(spot[0], 0.1, spot[1]);
      return bulb;
    });
    solid.add(LP.cylinder(THREE, 0.06, 0.07, 0.08, 6), P.steelDark, -1.9, 0, 1.9);
    solid.add(LP.cylinder(THREE, 0.06, 0.07, 0.08, 6), P.steelDark, 1.9, 0, 1.9);
    solid.add(LP.cylinder(THREE, 0.06, 0.07, 0.08, 6), P.steelDark, 1.9, 0, -1.9);

    /* 半埋的控制舱：广场东北角一座倾斜的舱体，舷窗状态色，顶上碟形天线 */
    solid.add(LP.beveledBox(THREE, 0.9, 0.62, 0.7, 0.03, 0.05), 0x4a3a48, -1.35, -0.12, -1.35, 0.3);
    var bunkerWindow = LP.stateGlow(THREE, level, LP.quad(THREE, 0.4, 0.16), { dark: 0x140a10 });
    bunkerWindow.position.set(-1.35 + Math.sin(0.3) * 0.36, 0.26, -1.35 + Math.cos(0.3) * 0.36);
    bunkerWindow.rotation.y = 0.3;
    structures.push(bunkerWindow);
    solid.add(LP.box(THREE, 0.26, 0.4, 0.03), 0x0e0a10, -1.35 + Math.sin(0.3) * 0.36 - Math.cos(0.3) * 0.25, -0.12, -1.35 + Math.cos(0.3) * 0.36 + Math.sin(0.3) * 0.25, 0.3);
    glow.addPart({ geometry: LP.quad(THREE, 0.2, 0.3), color: [1.2, 0.3, 0.5], matrix: new THREE.Matrix4().compose(new THREE.Vector3(-1.35 + Math.sin(0.3) * 0.375 - Math.cos(0.3) * 0.25, -0.1, -1.35 + Math.cos(0.3) * 0.375 + Math.sin(0.3) * 0.25), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0.3, 0)), new THREE.Vector3(1, 1, 1)) });
    solid.add(LP.cylinder(THREE, 0.03, 0.035, 0.5, 5), P.steel, -1.5, 0.42, -1.5);
    var dish = LP.cylinder(THREE, 0.2, 0.04, 0.05, 10);
    dish.rotateZ(-0.9);
    dish.rotateY(0.6);
    solid.add(dish, P.concrete, -1.5, 0.9, -1.4);

    var lastState = null;
    function applyState(state) {
      if (state === lastState) return;
      lastState = state;
      var scale = state === "locked" ? 0.35 : state === "completed" ? 0.8 : state === "mastered" ? 1.35 : 1.0;
      ringMaterials.forEach(function (material) { material.emissiveIntensity = 0.7 * scale; });
      shellMaterial.emissiveIntensity = 0.8 * scale;
      coreMaterial.color.setRGB(1.9, 0.45, 0.9).multiplyScalar(0.3 + 0.7 * scale);
    }

    function update(now) {
      var t = now * 0.001;
      pivots.forEach(function (entry) { entry.pivot.rotation.y = t * entry.speed; });
      core.position.y = 2.3 + Math.sin(t * 1.1) * 0.08;
      core.rotation.y = t * 0.6;
      core.rotation.x = Math.sin(t * 0.4) * 0.15;
      beamMaterial.opacity = 0.26 + 0.08 * Math.sin(t * 3.1);
      flowMaterials.forEach(function (material) { material.map.offset.x = -t * 0.5; });
      blink(beacon, P.red, t, 0.4);
      warnings.forEach(function (bulb, index) { blink(bulb, P.red, t, 1.2 + index * 0.8); });
    }

    return LP.finishLandmark(THREE, level, {
      solid: solid, glow: glow, apron: apron, structures: structures, extra: extra.concat([beacon]).concat(warnings), fx: fx,
      aoExclude: aoExclude, update: update, applyState: applyState, ringRadius: 2.5, ringY: 0.05, bottom: T.floor + 0.1
    });
  }

  /* ---------- 地标：旧世界档案 · 半掩埋的古老石碑 ---------- */

  /* 风化的土丘（自台地隆起）、半埋的碑座与微微后仰左倾的石碑（斜削碑顶、风化条纹与地衣）、碑身正面两列古老铭文——
     刻痕常驻暗色，全息铭文在解锁后淡入；环绕碑身的全息符文环与三枚悬浮光珠、一台现代全息投影仪射向碑身的光束
     （与赛博朋克建筑形成时代反差）。周围是同代的断柱与倒伏柱鼓、锈蚀的现代警戒围栏。 */
  function buildArchive(THREE, level, random, options) {
    var solid = LP.kit();
    var glow = LP.kit();
    var structures = [];
    var extra = [];
    var fx = [];
    var aoExclude = [];
    var textures = [];
    var reduced = !!(options && options.reduced);
    var levelColor = level.scene.color;

    /* 土丘：顶面是状态色广场 */
    var moundBase = mix(THREE, 0x3a3028, levelColor, 0.12);
    var apron = new THREE.Mesh(jitterLathe(LP.lathe(THREE, [[2.05, T.rim - 0.2], [2.15, T.rim + 0.1], [1.95, -0.6], [1.7, -0.25], [1.45, -0.02], [0.8, 0.06], [0, 0.08]], 9), 0.12), new THREE.MeshStandardMaterial({
      color: moundBase.clone(), emissive: new THREE.Color(levelColor).multiplyScalar(0.12), emissiveIntensity: 0.48, roughness: 0.95, metalness: 0.02, flatShading: true
    }));
    apron.userData.baseColor = moundBase;
    apron.receiveShadow = true;

    /* 纪念碑群（朝向镜头）：碑座两块错位的基石 */
    var monument = new THREE.Group();
    monument.rotation.y = 0.45;
    var baseKit = LP.kit();
    baseKit.add(LP.beveledBox(THREE, 1.9, 0.3, 0.9, 0.03, 0.08), P.stoneDark, 0.05, -0.1, 0.05, 0.08);
    baseKit.add(LP.beveledBox(THREE, 1.5, 0.24, 0.7, 0.03, 0.06), P.stone, -0.1, 0.18, -0.02, -0.06);
    var baseMesh = new THREE.Mesh(LP.kitGeometry(THREE, baseKit), LP.solidMaterial(THREE, { roughness: 0.95, metalness: 0.02 }));
    baseMesh.castShadow = true;
    baseMesh.receiveShadow = true;
    monument.add(baseMesh);

    /* 石碑：底面四点与顶面四点（斜削、崩角） */
    var stele = new THREE.Group();
    stele.rotation.z = 0.05;
    stele.rotation.x = -0.03;
    var body = LP.kit();
    body.addPart({ geometry: LP.frustum(THREE,
      [[-0.75, -0.55, -0.22], [-0.75, -0.55, 0.22], [0.75, -0.55, 0.22], [0.75, -0.55, -0.22]],
      [[-0.58, 2.55, -0.16], [-0.62, 2.62, 0.16], [0.42, 1.95, 0.16], [0.46, 2.2, -0.16]]), color: faces(THREE, P.stoneLight, P.stoneDark) });
    for (var streak = 0; streak < 6; streak += 1) {
      var sx = -0.5 + random() * 1.0;
      var sy = 0.3 + random() * 1.8;
      body.add(LP.box(THREE, 0.03, 0.35 + random() * 0.5, 0.012), 0x4a4034, sx, sy, 0.212 - sy * 0.022, (random() - 0.5) * 0.1);
    }
    [[-0.55, 0.9, 0.214], [0.35, 1.7, 0.2], [-0.1, 0.45, 0.216]].forEach(function (spot) {
      body.add(LP.quad(THREE, 0.16, 0.11), P.moss, spot[0], spot[1], spot[2]);
    });
    body.add(LP.quad(THREE, 0.14, 0.1), P.moss, 0.755, 0.5, 0.05, Math.PI / 2);
    var bodyMesh = new THREE.Mesh(LP.kitGeometry(THREE, body), LP.solidMaterial(THREE, { roughness: 0.95, metalness: 0.02 }));
    bodyMesh.castShadow = true;
    bodyMesh.receiveShadow = true;
    stele.add(bodyMesh);

    /* 古老铭文：同一种子的刻痕（暗色常驻）与全息铭文（金色，解锁后淡入） */
    var carvedTexture = glyphTexture(THREE, LP.rng(0x91f), 128, 256, 9, 4, "#2a2218", 0);
    var holoTexture = glyphTexture(THREE, LP.rng(0x91f), 128, 256, 9, 4, "#ffe9a8", 10);
    textures.push(carvedTexture);
    textures.push(holoTexture);
    var carved = new THREE.Mesh(new THREE.PlaneGeometry(0.92, 1.75), new THREE.MeshBasicMaterial({ map: carvedTexture, transparent: true, opacity: 0.95, depthWrite: false }));
    carved.position.set(-0.06, 1.2, 0.2);
    var holoMaterial = new THREE.MeshBasicMaterial({ map: holoTexture, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, color: new THREE.Color(1.1, 0.85, 0.5) });
    var holo = new THREE.Mesh(new THREE.PlaneGeometry(0.92, 1.75), holoMaterial);
    holo.position.set(-0.06, 1.2, 0.225);
    holo.renderOrder = 3;
    stele.add(carved);
    stele.add(holo);
    monument.add(stele);

    /* 全息符文环与三枚悬浮光珠、投影仪光束 */
    var orbitTexture = glyphTexture(THREE, LP.rng(0x77a), 256, 64, 2, 12, "#ffe9a8", 6);
    orbitTexture.wrapS = THREE.RepeatWrapping;
    orbitTexture.repeat.set(3, 1);
    textures.push(orbitTexture);
    var orbitMaterial = new THREE.MeshBasicMaterial({ map: orbitTexture, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, color: new THREE.Color(0.9, 0.7, 0.4) });
    var orbit = new THREE.Mesh(new THREE.CylinderGeometry(0.98, 0.98, 0.26, 24, 1, true), orbitMaterial);
    orbit.position.y = 1.8;
    orbit.renderOrder = 3;
    monument.add(orbit);
    var orbs = [];
    for (var orb = 0; orb < 3; orb += 1) {
      var orbMesh = new THREE.Mesh(new THREE.OctahedronGeometry(0.07), new THREE.MeshBasicMaterial({ color: new THREE.Color(1.1, 0.8, 0.4), toneMapped: true }));
      orbMesh.scale.setScalar(0.001);
      monument.add(orbMesh);
      orbs.push(orbMesh);
    }
    var projectorBeam = lightCone(THREE, [0.9, 0.65, 0.35], 0.03, 0.75, 1.9, 0.05);
    projectorBeam.position.set(1.25, 0.14, 0.95);
    projectorBeam.rotation.z = 0.55;
    projectorBeam.rotation.x = -0.35;
    monument.add(projectorBeam);

    /* 现代全息投影仪：三脚架与机头（与古碑形成时代反差） */
    solid.addPart(strut(THREE, [1.1, 0.06, 0.8], [1.25, 0.62, 0.95], 0.03, P.steel));
    solid.addPart(strut(THREE, [1.4, 0.06, 0.9], [1.25, 0.62, 0.95], 0.03, P.steel));
    solid.addPart(strut(THREE, [1.22, 0.06, 1.2], [1.25, 0.62, 0.95], 0.03, P.steel));
    solid.add(LP.beveledBox(THREE, 0.22, 0.16, 0.26, 0.02), P.steelDark, 1.25, 0.56, 0.95, 0.45);
    glow.add(LP.cylinder(THREE, 0.05, 0.05, 0.02, 8), P.gold, 1.25, 0.74, 0.95);
    extra.push(monument);
    fx.push(holo, orbit, projectorBeam);
    fx = fx.concat(orbs);
    aoExclude.push(holo, orbit, projectorBeam);

    /* 同代残迹：三根断柱与倒伏的柱鼓、柱头 */
    [[-1.9, -0.5, 1.5, 0.22], [-2.3, 0.5, 0.8, 0.2], [-1.5, 1.3, 0.45, 0.22]].forEach(function (column) {
      solid.add(LP.lathe(THREE, [[column[3] * 1.15, 0], [column[3], 0.08], [column[3], column[2] - 0.1], [column[3] * 0.85, column[2]], [0, column[2]]], 8), faces(THREE, P.stoneLight, P.stone), column[0], -0.1, column[1]);
    });
    var drum = LP.cylinder(THREE, 0.2, 0.2, 0.6, 8);
    drum.rotateZ(Math.PI / 2);
    solid.add(drum, P.stone, 1.7, -0.12, -1.2, 0.4);
    solid.add(LP.beveledBox(THREE, 0.5, 0.2, 0.5, 0.03, 0.04), P.stoneLight, -0.6, -0.1, -1.75, 0.3);
    rubble(THREE, random, solid, 0, T.rim, 0, 12, 2.2, [P.stone, P.stoneDark, P.rock], 0.22);

    /* 锈蚀的现代警戒围栏：土丘东侧三根立柱两道横杆 */
    [[1.9, 1.2], [2.15, 0.1], [1.9, -1.0]].forEach(function (spot) {
      solid.add(LP.cylinder(THREE, 0.035, 0.04, 0.8, 5), P.rustDark, spot[0], T.rim, spot[1]);
    });
    [[1.9, 1.2, 2.15, 0.1], [2.15, 0.1, 1.9, -1.0]].forEach(function (span) {
      solid.addPart(strut(THREE, [span[0], T.rim + 0.72, span[1]], [span[2], T.rim + 0.72, span[3]], 0.03, P.hazard));
      solid.addPart(strut(THREE, [span[0], T.rim + 0.4, span[1]], [span[2], T.rim + 0.4, span[3]], 0.025, P.rust));
    });

    var born = null;
    var revealed = reduced ? 1 : 0;
    function update(now) {
      var t = 0;
      if (now === 0) {
        /* 减少动态效果下 update(0) 反复调用：直接呈现解锁后的终态。 */
        revealed = 1;
      } else {
        if (born === null) born = now;
        t = (now - born) * 0.001;
        var k = Math.min(1, Math.max(0, (t - 0.6) / 2.4));
        revealed = k * k * (3 - 2 * k);
        orbitTexture.offset.x = -t * 0.05;
      }
      holoMaterial.opacity = 0.95 * revealed;
      orbitMaterial.opacity = 0.4 * revealed;
      projectorBeam.material.opacity = projectorBeam.userData.baseOpacity * revealed;
      projectorBeam.visible = revealed > 0.01;
      orbit.visible = revealed > 0.01;
      holo.visible = revealed > 0.01;
      orbs.forEach(function (orbMesh, index) {
        var angle = t * 0.5 + index * 2.094;
        orbMesh.position.set(Math.cos(angle) * 1.08, 1.95 + Math.sin(t * 1.3 + index) * 0.15, Math.sin(angle) * 1.08);
        orbMesh.rotation.y = t;
        orbMesh.scale.setScalar(Math.max(0.001, revealed));
      });
    }

    return LP.finishLandmark(THREE, level, {
      solid: solid, glow: glow, apron: apron, structures: structures, extra: extra, fx: fx,
      aoExclude: aoExclude, update: update, ringRadius: 2.4, ringY: T.rim + 0.05, bottom: T.rim
    });
  }

  var BUILDERS = { "plague-zone": buildQuarantine, "hunter-core": buildReactor, "old-world-archive": buildArchive };

  /* ---------- 区域：下沉的坑洞、断裂的台地、红色裂隙、残骸与配角建筑、道路与管线、浓雾灰烬与动态物 ---------- */

  /* 坑洞外缘（上层断崖台地）与坑底（下层）：两圈顶点一一对应，台地按索引切成不等高的几段（南沿坍塌最低）。 */
  var RIM = [[-19.8, 13.0], [-19.6, 16.0], [-16.8, 19.6], [-12.5, 21.2], [-7.0, 21.8], [-1.5, 21.4], [2.6, 20.0], [4.6, 17.7], [5.6, 14.9], [5.0, 12.3], [2.6, 10.9], [-2.0, 10.6], [-8.0, 10.4], [-14.0, 10.5], [-19.2, 10.9], [-19.8, 11.8]];
  var FLOOR = [[-17.9, 13.4], [-17.8, 16.0], [-16.0, 18.8], [-12.5, 20.0], [-8.0, 20.4], [-3.0, 20.2], [0.4, 19.0], [1.6, 17.0], [1.5, 14.8], [0.3, 12.7], [-3.0, 12.1], [-8.0, 11.8], [-13.5, 11.7], [-17.9, 12.0], [-18.0, 12.6], [-18.2, 13.0]];
  /* 裂隙沟：坑底南沿一条低于水面的沟，被暗色水淹没 */
  var TRENCH = [[-15.4, 18.6], [-11.5, 18.7], [-7.0, 18.9], [-3.0, 19.0], [0.2, 18.7], [0.6, 19.3], [-2.5, 19.6], [-7.0, 19.7], [-11.5, 19.4], [-15.0, 19.1]];
  var RIM_CHUNKS = [[0, 4, -1.3], [4, 7, -1.6], [7, 10, -1.1], [10, 14, -1.1], [14, 16, -1.3]];
  /* 断裂的道路：自西北坍塌坡道下到坑底，沿裂隙沟北缘经过疫区与反应堆，向东上坡到档案土丘 */
  var ROAD = [[-16.0, 13.3], [-16.2, 14.8], [-15.6, 16.6], [-14.4, 17.9], [-12.0, 18.15], [-9.6, 18.05], [-7.2, 17.55], [-4.5, 17.25], [-1.6, 16.8], [0.5, 16.5], [1.1, 16.3]];
  /* 发红光的裂隙：避开基座与道路的几条锯齿裂缝（沟北缘两条主缝各带支缝、西壁、东台地） */
  var FISSURES = [
    [[-9.6, 18.5], [-9.9, 17.6], [-9.5, 16.9], [-9.9, 16.0], [-9.6, 15.1]],
    [[-9.8, 16.2], [-10.4, 15.7], [-10.1, 15.0]],
    [[-2.6, 18.6], [-2.2, 17.7], [-2.6, 16.8], [-1.9, 15.9], [-1.4, 15.1]],
    [[-15.4, 18.4], [-15.9, 17.6], [-16.6, 17.0], [-16.9, 16.1]],
    [[-16.9, 15.2], [-16.5, 14.3], [-16.9, 13.6]],
    [[0.2, 15.4], [0.9, 15.9], [1.6, 15.6], [2.4, 16.2], [3.2, 16.0]],
    [[-12.6, 18.3], [-12.2, 17.9]]
  ];

  function ringChunk(from, to) {
    return RIM.slice(from, to).concat(FLOOR.slice(from, to).reverse());
  }

  /* 丝缕状雾贴图：几十枚大小不一的软圆斑叠出带缝隙的丝缕，再沿 direction（north / south / both）乘上淡入淡出。 */
  function mistTexture(THREE, random, direction) {
    var texture = LP.canvasTexture(THREE, 256, 128, function (context, width, height) {
      context.clearRect(0, 0, width, height);
      for (var blob = 0; blob < 34; blob += 1) {
        var x = random() * width;
        var y = random() * height;
        var r = 22 + random() * 48;
        var gradient = context.createRadialGradient(x, y, 0, x, y, r);
        gradient.addColorStop(0, "rgba(255,255,255," + (0.22 + random() * 0.26).toFixed(2) + ")");
        gradient.addColorStop(1, "rgba(255,255,255,0)");
        context.fillStyle = gradient;
        context.fillRect(x - r, y - r, r * 2, r * 2);
      }
      context.globalCompositeOperation = "destination-in";
      var along = context.createLinearGradient(0, 0, 0, height);
      if (direction === "south") {
        along.addColorStop(0, "rgba(255,255,255,0)");
        along.addColorStop(0.5, "rgba(255,255,255,0.85)");
        along.addColorStop(1, "rgba(255,255,255,1)");
      } else if (direction === "north") {
        along.addColorStop(0, "rgba(255,255,255,1)");
        along.addColorStop(0.5, "rgba(255,255,255,0.85)");
        along.addColorStop(1, "rgba(255,255,255,0)");
      } else {
        along.addColorStop(0, "rgba(255,255,255,0)");
        along.addColorStop(0.3, "rgba(255,255,255,1)");
        along.addColorStop(0.7, "rgba(255,255,255,1)");
        along.addColorStop(1, "rgba(255,255,255,0)");
      }
      context.fillStyle = along;
      context.fillRect(0, 0, width, height);
      var across = context.createLinearGradient(0, 0, width, 0);
      across.addColorStop(0, "rgba(255,255,255,0)");
      across.addColorStop(0.18, "rgba(255,255,255,1)");
      across.addColorStop(0.82, "rgba(255,255,255,1)");
      across.addColorStop(1, "rgba(255,255,255,0)");
      context.fillStyle = across;
      context.fillRect(0, 0, width, height);
    });
    return texture;
  }

  /* 径向柔光贴图：迷雾穹罩的雾片。 */
  function softDisc(THREE, random) {
    var texture = LP.canvasTexture(THREE, 256, 256, function (context, width, height) {
      context.clearRect(0, 0, width, height);
      for (var blob = 0; blob < 26; blob += 1) {
        var angle = random() * 6.283;
        var dist = random() * width * 0.28;
        var x = width / 2 + Math.cos(angle) * dist;
        var y = height / 2 + Math.sin(angle) * dist;
        var r = 40 + random() * 50;
        var gradient = context.createRadialGradient(x, y, 0, x, y, r);
        gradient.addColorStop(0, "rgba(255,255,255," + (0.3 + random() * 0.3).toFixed(2) + ")");
        gradient.addColorStop(1, "rgba(255,255,255,0)");
        context.fillStyle = gradient;
        context.fillRect(x - r, y - r, r * 2, r * 2);
      }
      context.globalCompositeOperation = "destination-in";
      var radial = context.createRadialGradient(width / 2, height / 2, 0, width / 2, height / 2, width / 2);
      radial.addColorStop(0, "rgba(255,255,255,1)");
      radial.addColorStop(0.6, "rgba(255,255,255,0.9)");
      radial.addColorStop(1, "rgba(255,255,255,0)");
      context.fillStyle = radial;
      context.fillRect(0, 0, width, height);
    });
    return texture;
  }

  function build(THREE, options) {
    var settings = options || {};
    var low = settings.tier === "low";
    /* 低档不下发色彩锚点的点光源（按片元计价）：牌面仍是自发光的深渊色彩身份，倒影光带照铺。 */
    var anchorLightOn = settings.anchorLights !== false;
    var reduced = !!settings.reduced;
    var archiveUnlocked = !!settings.archiveUnlocked;
    var random = LP.rng(0xab15);
    var group = new THREE.Group();
    var textures = [];
    var dynamics = { drone: null, billboards: [], flags: [], clouds: [], mists: [], fogDome: null };
    var aoExclude = [];
    var solid = LP.kit();
    var road = LP.kit();
    var glow = LP.kit();
    var rail = LP.kit();
    var railGlow = LP.kit();
    var blinkers = [];
    /* 发光线：本游戏的 SAO pass 会把顶点色 MeshBasicMaterial 的细线放大约四倍（另两区的发光线因此偏白），
       而单色 MeshBasicMaterial 不受影响——裂隙红光、棱边光带、路边线这些必须保持红色的线按颜色分组建单色网格。 */
    var lineKits = {};
    function line(color) {
      var key = color.join(",");
      if (!lineKits[key]) lineKits[key] = { kit: LP.kit(), color: color };
      return lineKits[key].kit;
    }

    /* ---------- 坑洞：整体地块自海底架到坑底，裂隙沟是地块上的洞；外缘台地按段不等高 ---------- */
    solid.addPart({ geometry: LP.extrude(THREE, LP.planShape(THREE, RIM, [TRENCH]), T.base, T.floor, 0.06), color: faces(THREE, P.rock, P.rockDark) });
    solid.addPart({ geometry: LP.extrude(THREE, LP.planShape(THREE, TRENCH), T.base, T.trench, 0), color: P.rockDark });
    RIM_CHUNKS.forEach(function (chunk) {
      solid.addPart({ geometry: LP.extrude(THREE, LP.planShape(THREE, ringChunk(chunk[0], chunk[1])), T.floor - 0.02, chunk[2], 0.07), color: faces(THREE, P.rockLight, P.rock) });
    });
    /* 台地棱边的红光（断裂处渗出的裂隙光）与坑底碎屑 */
    line([0.6, 0.03, 0.0]).addPart({ geometry: LP.ribbon(THREE, [[-17.8, 11.95], [-13.5, 11.85], [-8.0, 11.95], [-3.0, 12.25], [0.3, 12.85]], 0.06, T.rim + 0.01) });
    /* 外缘断崖的棱边光：南沿与西沿断断续续的暗橙红光带（另两区的台地边缘都有光带，坑洞也不能只剩黑边） */
    [[1, 2, -1.28], [3, 4, -1.28], [4, 5, -1.58], [6, 7, -1.58]].forEach(function (span) {
      var a = RIM[span[0]];
      var b = RIM[span[1]];
      line(P.ember).addPart({ geometry: LP.ribbon(THREE, [[a[0] * 0.985, a[1] * 0.985], [b[0] * 0.985, b[1] * 0.985]], 0.05, span[2]) });
    });
    line(P.ember).addPart({ geometry: LP.ribbon(THREE, [[-19.4, 13.2], [-19.2, 15.8]], 0.05, -1.28) });
    rubble(THREE, random, solid, -17.4, T.floor, 14.6, 8, 1.0, [P.rock, P.rockDark, P.concrete], 0.4);
    rubble(THREE, random, solid, -8.0, T.floor, 13.0, 7, 0.9, [P.rock, P.concreteDark], 0.32);
    rubble(THREE, random, solid, -17.0, T.rim, 17.6, 7, 0.9, [P.rock, P.concrete], 0.42);
    rubble(THREE, random, solid, 3.6, T.rim, 17.2, 6, 0.9, [P.rockLight, P.rock], 0.4);
    /* 灰烬漂积：坑底与台地上几片浅灰紫的薄灰，让暗色地面读得出起伏与走向 */
    [[-9.0, T.floor, 14.6, 2.0, 1.1, 0x6a5a68], [-6.8, T.floor, 17.7, 1.9, 0.8, 0x5e4e5c], [-16.9, T.floor, 13.6, 1.6, 0.9, 0x6a5a68],
      [-1.8, T.floor, 15.6, 1.5, 0.8, 0x5e4e5c], [-17.0, T.rim, 15.0, 1.7, 1.0, 0x6a5a68], [3.4, T.rim, 15.6, 1.9, 1.0, 0x5e4e5c]].forEach(function (patch) {
      var disc = new THREE.CircleGeometry(1, 9);
      disc.rotateX(-Math.PI / 2);
      solid.addPart({ geometry: disc, color: patch[5], matrix: new THREE.Matrix4().compose(new THREE.Vector3(patch[0], patch[1] + 0.012, patch[2]), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), random() * 3), new THREE.Vector3(patch[3], 1, patch[4])) });
    });

    /* 西北坍塌坡道：自外缘台地下到坑底（路从这里进来）；台地北沿的坍塌台阶 */
    solid.add(LP.wedge(THREE, 1.6, 1.3, 0.7), P.concrete, -16.0, T.floor, 11.9);
    solid.addPart(strut(THREE, [-16.85, T.floor, 11.95], [-16.85, T.floor + 0.75, 11.95], 0.04, P.rust));
    LP.addStairs(THREE, solid, line(P.rift), -1.0, 12.5, 1.4, T.rim, T.floor, 4, 0.28, 1, { concrete: P.concrete, edge: P.rift });
    rubble(THREE, random, solid, -1.0, T.floor, 14.0, 5, 0.6, [P.concrete, P.concreteDark], 0.26);
    /* 东侧上坡：道路从坑底上到档案土丘所在的台地 */
    solid.add(LP.wedge(THREE, 1.2, 1.0, 0.9), P.concrete, 1.2, T.floor, 16.2, -Math.PI / 2);
    solid.add(LP.box(THREE, 1.0, 0.04, 0.06), P.hazard, 1.2, T.floor + 0.02, 15.72);

    /* 断裂的结构与残骸：崩塌的检查站、歪倒的泛光灯塔、半沉的货箱、倒伏的管架、扭曲的输电塔、坑底的钻机、
       裂隙边的取样舱、歪斜的警戒塔、沉在沟里的悬浮驳船、弯折的天线杆、警示柱 */
    solid.addPart(tilted(THREE, LP.beveledBox(THREE, 0.9, 0.8, 0.8, 0.03, 0.06), P.walls[0], -18.3, T.rim + 0.3, 14.6, 0.12, 0.5, 0.26));
    solid.addPart(tilted(THREE, LP.box(THREE, 0.5, 0.3, 0.04), 0x0e0c10, -18.0, T.rim + 0.35, 15.0, 0.12, 0.5, 0.26));
    glow.addPart({ geometry: LP.quad(THREE, 0.34, 0.12), color: [1.3, 0.9, 0.5], matrix: new THREE.Matrix4().compose(new THREE.Vector3(-18.0 + Math.sin(0.5) * 0.42, T.rim + 0.36, 15.0 + Math.cos(0.5) * 0.42), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0.5, 0)), new THREE.Vector3(1, 1, 1)) });
    solid.addPart(strut(THREE, [-17.6, T.rim, 16.4], [-16.4, T.rim + 1.6, 17.0], 0.06, P.steel));
    solid.addPart(tilted(THREE, LP.beveledBox(THREE, 0.3, 0.2, 0.16, 0.02), P.steelDark, -16.4, T.rim + 1.65, 17.0, 0.3, 0.6, 0.9));
    solid.addPart(tilted(THREE, LP.beveledBox(THREE, 1.3, 0.6, 0.6, 0.03, 0.04), P.containers[0], -4.5, T.floor - 0.3, 19.0, 0.35, 0.25, 0.1));
    [[-9.9, 15.1], [-8.9, 15.9], [-9.4, 16.5]].forEach(function (spot) {
      solid.addPart(strut(THREE, [spot[0] - 0.5, T.floor + 0.1, spot[1]], [spot[0] + 0.5, T.floor + 0.1, spot[1] + 0.2], 0.06, P.rust));
    });
    solid.addPart({ geometry: staticPipe(THREE, [[-10.2, T.floor + 0.2, 15.3], [-9.0, T.floor + 0.22, 15.6], [-8.2, T.floor + 0.18, 15.9]], 0.08), color: P.rust });
    [[-1.3, -1.3], [1.3, -1.3], [-1.3, 1.3], [1.3, 1.3]].forEach(function (leg) {
      solid.addPart(strut(THREE, [-11.0 + leg[0], T.rim, 20.6 + leg[1]], [-11.0 + leg[0] * 0.3, T.rim + 1.8, 20.6 + leg[1] * 0.3], 0.05, P.rust));
    });
    solid.addPart(strut(THREE, [-11.0, T.rim + 1.8, 20.6], [-10.6, T.rim + 2.6, 20.9], 0.05, P.rust));
    solid.addPart(strut(THREE, [-12.0, T.rim + 1.5, 20.6], [-10.0, T.rim + 1.5, 20.6], 0.04, P.rustDark));
    [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(function (leg) {
      solid.addPart(strut(THREE, [-16.3 + leg[0] * 0.45, T.floor, 14.0 + leg[1] * 0.45], [-16.3 + leg[0] * 0.1, T.floor + 2.6, 14.0 + leg[1] * 0.1], 0.05, P.rust));
    });
    solid.add(LP.beveledBox(THREE, 0.34, 0.22, 0.34, 0.02), P.steelDark, -16.3, T.floor + 2.6, 14.0);
    solid.addPart(strut(THREE, [-16.3, T.floor + 2.6, 14.0], [-16.3, T.floor + 0.5, 14.0], 0.015, P.steel));
    solid.add(LP.box(THREE, 0.1, 0.14, 0.1), P.hazard, -16.3, T.floor + 0.4, 14.0);
    glow.addPart({ geometry: LP.quad(THREE, 0.22, 0.14), color: [1.6, 1.1, 0.5], matrix: LP.matrix(THREE, -16.3 + Math.sin(0.6) * 0.18, T.floor + 2.5, 14.0 + Math.cos(0.6) * 0.18, 0.6) });
    [[0.4, 0.4], [-0.4, 0.4], [0.4, -0.4], [-0.4, -0.4]].forEach(function (leg) {
      solid.add(LP.box(THREE, 0.06, 0.4, 0.06), P.steelDark, 0.9 + leg[0], T.floor, 17.6 + leg[1]);
    });
    solid.add(LP.beveledBox(THREE, 0.8, 0.6, 0.8, 0.04, 0.08), P.walls[2], 0.9, T.floor + 0.4, 17.6);
    glow.add(LP.quad(THREE, 0.2, 0.14), [1.8, 0.3, 0.25], 0.9 + Math.sin(0.6) * 0.42, T.floor + 0.72, 17.6 + Math.cos(0.6) * 0.42, 0.6);
    [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(function (leg) {
      solid.addPart(strut(THREE, [4.0 + leg[0] * 0.35, T.rim, 16.6 + leg[1] * 0.35], [3.8 + leg[0] * 0.3, T.rim + 1.9, 16.8 + leg[1] * 0.3], 0.05, P.rustDark));
    });
    solid.add(LP.beveledBox(THREE, 0.9, 0.08, 0.9, 0.02), P.steel, 3.8, T.rim + 1.9, 16.8, 0.3);
    LP.addRailing(THREE, rail, railGlow, [[3.5, 16.4], [4.2, 17.1]], T.rim + 1.98, { spacing: 0.7, height: 0.34, lampEvery: 2, steel: P.rust, lamp: P.red });
    solid.addPart(tilted(THREE, LP.cylinder(THREE, 0.16, 0.2, 0.3, 8), P.steelDark, 3.8, T.rim + 2.1, 16.8, 0.9, 0.6, 0));
    solid.addPart(tilted(THREE, LP.beveledBox(THREE, 2.0, 0.5, 0.9, 0.04, 0.1), P.walls[3], -12.5, T.water + 0.15, 19.2, 0.08, 0.15, -0.22));
    solid.addPart(strut(THREE, [-13.2, T.water + 0.4, 19.0], [-12.0, T.water + 1.0, 19.3], 0.04, P.rust));
    solid.addPart(strut(THREE, [-13.2, T.water + 0.4, 19.4], [-12.0, T.water + 1.0, 19.35], 0.04, P.rust));
    solid.addPart(tilted(THREE, LP.cylinder(THREE, 0.2, 0.24, 0.5, 8), P.rust, -11.4, T.water + 0.2, 19.2, 0, 0, 1.4));
    solid.addPart(strut(THREE, [-18.6, T.rim, 17.8], [-18.1, T.rim + 1.9, 18.2], 0.05, P.steel));
    solid.addPart(strut(THREE, [-18.1, T.rim + 1.9, 18.2], [-17.4, T.rim + 2.1, 18.6], 0.04, P.steel));
    [[-14.9, 17.9], [-10.2, 17.75], [-5.9, 17.0]].forEach(function (spot) {
      solid.add(LP.cylinder(THREE, 0.06, 0.07, 0.6, 6), P.hazard, spot[0], T.floor, spot[1] + 0.5);
      solid.add(LP.cylinder(THREE, 0.065, 0.065, 0.1, 6), P.black, spot[0], T.floor + 0.3, spot[1] + 0.5);
    });
    /* 台地北沿的锈蚀护栏（面向系统中枢的水道）与东台地护栏 */
    LP.addRailing(THREE, rail, railGlow, [[-12.0, 10.9], [-6.0, 10.75]], T.rim, { spacing: 1.0, lampEvery: 3, steel: P.rust, lamp: P.red });
    LP.addRailing(THREE, rail, railGlow, [[-4.4, 10.7], [1.0, 10.95]], T.rim, { spacing: 1.0, lampEvery: 3, steel: P.rust, lamp: P.amber });
    LP.addRailing(THREE, rail, railGlow, [[4.9, 12.4], [5.3, 14.6]], T.rim, { spacing: 1.0, lampEvery: 2, steel: P.rust, lamp: P.gold });

    /* ---------- 发红光的裂隙：坑底与台地上的锯齿裂缝——暗槽、柔光晕、HDR 红光芯；裂隙沟北缘一道脉动的红光 ---------- */
    FISSURES.forEach(function (fissure) {
      var points = jagged(random, fissure[0], fissure[fissure.length - 1], fissure.length * 3, 0.12);
      solid.addPart({ geometry: LP.ribbon(THREE, points, 0.3, T.floor + 0.085), color: 0x0a0406 });
      line([0.35, 0.0, 0.0]).addPart({ geometry: LP.ribbon(THREE, points, 0.17, T.floor + 0.09) });
      line(P.rift).addPart({ geometry: LP.ribbon(THREE, points, 0.06, T.floor + 0.095) });
    });
    solid.addPart({ geometry: LP.ribbon(THREE, [[0.2, 15.4], [0.9, 15.9], [1.6, 15.6], [2.4, 16.2], [3.2, 16.0]], 0.3, T.rim + 0.085), color: 0x0a0406 });
    line(P.rift).addPart({ geometry: LP.ribbon(THREE, [[0.2, 15.4], [0.9, 15.9], [1.6, 15.6], [2.4, 16.2], [3.2, 16.0]], 0.06, T.rim + 0.095) });
    var trenchEdge = new THREE.Mesh(LP.ribbon(THREE, TRENCH.slice(0, 5), 0.1, T.floor + 0.095), new THREE.MeshBasicMaterial({ color: new THREE.Color(P.rift), toneMapped: true }));
    group.add(trenchEdge);

    /* ---------- 道路与管线：断裂的道路（边线时有时无的暗红光带）、路旁锈管（断口弯下）、自裂隙沟通向反应堆的流动红光管 ---------- */
    var roadCurve = new THREE.CatmullRomCurve3(ROAD.map(function (point) { return new THREE.Vector3(point[0], 0, point[1]); }), false, "catmullrom", 0.3);
    var roadPoints = LP.sampleCurve(roadCurve, 70);
    /* 路面单独成网格配 roadMaterial（装配件在 aissop-lowpoly.js）：中灰沥青、轻微反光、很低的品红偏紫自发光。 */
    road.addPart({ geometry: LP.ribbon(THREE, roadPoints, 0.9, T.floor + 0.08), color: P.asphalt });
    for (var dash = 0; dash + 3 < roadPoints.length; dash += 3) {
      if ((dash / 3) % 3 === 1) continue;
      line([0.5, 0.02, 0.0]).addPart({ geometry: LP.ribbon(THREE, LP.offsetPolyline(roadPoints.slice(dash, dash + 3), 0.38), 0.04, T.floor + 0.09) });
      line([0.5, 0.02, 0.0]).addPart({ geometry: LP.ribbon(THREE, LP.offsetPolyline(roadPoints.slice(dash, dash + 3), -0.38), 0.04, T.floor + 0.09) });
    }
    solid.addPart({ geometry: staticPipe(THREE, [[-16.9, T.floor + 0.2, 13.2], [-17.0, T.floor + 0.2, 14.6], [-16.4, T.floor + 0.2, 16.0]], 0.09), color: P.rust });
    solid.addPart({ geometry: staticPipe(THREE, [[-16.6, T.floor + 0.2, 13.3], [-16.7, T.floor + 0.2, 14.6]], 0.07), color: P.steelDark });
    solid.addPart({ geometry: staticPipe(THREE, [[-16.4, T.floor + 0.2, 16.0], [-16.0, T.floor + 0.1, 16.5], [-15.7, T.floor + 0.05, 17.0]], 0.09), color: P.rust });
    [[-16.95, 13.6], [-16.95, 14.9], [-16.5, 16.0]].forEach(function (spot) { solid.add(LP.box(THREE, 0.3, 0.2, 0.06), P.steelDark, spot[0], T.floor, spot[1]); });
    var pulse = LP.canvasTexture(THREE, 256, 4, function (context, width, height) {
      context.fillStyle = "#1a1216";
      context.fillRect(0, 0, width, height);
      var band = context.createLinearGradient(0, 0, width, 0);
      band.addColorStop(0, "rgba(255,255,255,0)");
      band.addColorStop(0.5, "rgba(255,255,255,1)");
      band.addColorStop(1, "rgba(255,255,255,0)");
      context.fillStyle = band;
      context.fillRect(0, 0, width, height);
    });
    pulse.wrapS = THREE.RepeatWrapping;
    pulse.repeat.set(6, 1);
    textures.push(pulse);
    var flowMaterials = [];
    /* 流体管道（装配件在 aissop-lowpoly.js）：深渊色板——暗锈管身、流光按管色，24 段细分；贴图滚动由 update 推动。 */
    function flowPipe(points, color, radius) {
      return LP.flowPipe(THREE, { group: group, materials: flowMaterials }, points, { color: color, radius: radius || 0.05, segments: 24, base: 0x3a2a28, glow: 1.4, intensity: 1.2, roughness: 0.5, texture: pulse });
    }
    flowPipe([[-9.6, T.floor + 0.2, 18.45], [-8.8, T.floor + 0.2, 17.7], [-7.2, T.floor + 0.2, 17.1], [-5.5, T.floor + 0.2, 16.55]], 0xff5a3a, 0.07);
    [[-8.8, 17.7], [-7.2, 17.1]].forEach(function (spot) { solid.add(LP.box(THREE, 0.26, 0.14, 0.26), P.steelDark, spot[0], T.floor, spot[1]); });

    /* ---------- 暗色水洼：淹没裂隙沟的水（顶点波动 + 平直着色），覆在全局水面之上。
       湿地反光（规格 #86 §6）：与曙光港区的全球水面同步提亮——本色 0x1a0608 → 0x3c1216、自发光 0x3a0a0a → 0x6a161c，
       粗糙度 0.2 → 0.1：保留红调但不再发黑，低粗糙度让裂隙沟的红光与疫区的孢子绿在水面留下镜面高光与倒影光带。 ---------- */
    var waterGeometry = new THREE.PlaneGeometry(18.5, 2.6, low ? 30 : 60, low ? 4 : 8);
    waterGeometry.rotateX(-Math.PI / 2);
    var waterBase = waterGeometry.attributes.position.array.slice();
    var water = new THREE.Mesh(waterGeometry, new THREE.MeshStandardMaterial({ color: 0x3c1216, roughness: 0.1, metalness: 0.5, emissive: 0x6a161c, emissiveIntensity: 0.55, flatShading: true }));
    water.position.set(-7.4, T.water + 0.04, 19.15);
    water.receiveShadow = true;
    group.add(water);

    /* ---------- 大气：与系统中枢交界的北侧迷雾（北浓南淡）、坑洞上空低垂的浓雾（灰紫丝缕，留出坑底可见的缝隙）、
       东台地薄霾、飘浮灰烬、裂隙余烬、暗云 ---------- */
    /* 贴地雾片（装配件在 aissop-lowpoly.js）。 */
    function sheet(texture, color, opacity, w, d, x, y, z) {
      return LP.sheet(THREE, { group: group, aoExclude: aoExclude }, texture, color, opacity, w, d, x, y, z);
    }
    var northMist = mistTexture(THREE, random, "north");
    textures.push(northMist);
    [[-1.5, 0.5], [-0.8, 0.62], [0.0, 0.5]].forEach(function (level) { sheet(northMist, 0x503058, level[1], 30, 3.8, -6.5, level[0], 12.4); });
    var lowMist = mistTexture(THREE, random, "both");
    textures.push(lowMist);
    /* 坑洞上空的浓雾跟随本区色编码（品红偏紫，色相约 290–300°）并比旧值亮一档：此前是旧雾色一族的暗紫红（0x4a2838 一类，
       色相约 325°），既「血红」又把坑底压暗；现在是低垂的品红光雾，给只吃到环境光的坑底垫一层紫。 */
    [[-1.75, 0.34, 0x74487e], [-1.2, 0.3, 0x523860], [-0.55, 0.26, 0x78487a]].forEach(function (level) {
      var mesh = sheet(lowMist, level[2], level[1], 36, 9.5, -7.0, level[0], 15.8);
      dynamics.mists.push({ mesh: mesh, x0: -7.0, phase: random() * 6.28, speed: 0.04 + random() * 0.03 });
    });
    sheet(lowMist, 0x3c2840, 0.26, 14, 6, 3.0, T.rim + 0.5, 15.0);

    var dot = LP.softDot(THREE);
    textures.push(dot);
    var ashCount = low ? 110 : 220;
    var ashPositions = new Float32Array(ashCount * 3);
    var ashSeeds = [];
    for (var ash = 0; ash < ashCount; ash += 1) {
      ashSeeds.push({ x: -19 + random() * 25, y: T.floor + random() * 4.5, z: 10.5 + random() * 11, phase: random() * 6.28, fall: 0.08 + random() * 0.12, sway: 0.2 + random() * 0.3 });
    }
    var ashGeometry = new THREE.BufferGeometry();
    ashGeometry.setAttribute("position", new THREE.BufferAttribute(ashPositions, 3));
    var ashPoints = new THREE.Points(ashGeometry, new THREE.PointsMaterial({ map: dot, color: 0xd8c0b8, size: 0.11, transparent: true, opacity: 0.7, depthWrite: false }));
    group.add(ashPoints);
    aoExclude.push(ashPoints);
    var emberCount = low ? 30 : 60;
    var emberPositions = new Float32Array(emberCount * 3);
    var emberSeeds = [];
    for (var ember = 0; ember < emberCount; ember += 1) emberSeeds.push({ x: -15 + random() * 15.5, z: 18.6 + random() * 1.1, age: random(), drift: random() * 6.28 });
    var emberGeometry = new THREE.BufferGeometry();
    emberGeometry.setAttribute("position", new THREE.BufferAttribute(emberPositions, 3));
    var embers = new THREE.Points(emberGeometry, new THREE.PointsMaterial({ map: dot, color: 0xff6a3a, size: 0.09, transparent: true, opacity: 0.9, depthWrite: false, blending: THREE.AdditiveBlending }));
    group.add(embers);
    aoExclude.push(embers);

    /* 城市光云（装配件在 aissop-lowpoly.js）：按深渊色编码染成品红灰，不受光、边缘径向渐变柔和衰减，三层圆片叠出体积；
       有阴影的档位下投影（规格 #86 §5：云投下的软阴影是有价值的大气件——此前只有曙光港区的云投影）。
       随机数的调用次数与次序和旧的压扁二十面体一致（位置 3、尺寸 3、朝向 1、漂移速度 1）。漂移由 update 推动，逻辑不变。 */
    var cloudMap = LP.cloudTexture(THREE);
    textures.push(cloudMap);
    for (var c = 0; c < 3; c += 1) {
      var cloud = LP.cityCloud(THREE, { group: group, aoExclude: aoExclude }, {
        texture: cloudMap,
        color: CLOUD_COLOR,
        position: [-15 + c * 9 + random() * 2, 9.4 + random() * 1.6, 13 + random() * 6],
        size: [2.6 + random() * 1.8, 0.6 + random() * 0.3, 1.6 + random() * 1.0],
        rotation: random() * 3,
        shadow: !low
      });
      dynamics.clouds.push({ mesh: cloud.mesh, speed: 0.1 + random() * 0.08, x0: cloud.mesh.position.x });
    }

    /* 局部彩色光：裂隙沟的红、疫区的孢子绿、档案处的金（未解锁时为暗紫）；再给两座地标的前脸一盏柔和的暖玫瑰补光，
       否则朝向镜头的一面只被全局冷色补光照到、在坑洞的暗色里读不出层次。前两盏是立在污染水面上的霓虹源：
       位置交给投影层（waterLights）算出各自在水面的镜面点，写在画布 data-water-points 上。 */
    /* 色彩锚点（规格 #86 §2，V3-T03）的点光源登记在这里，与霓虹源一并交给投影层；牌本身在下方「动态物」一节建（装配件 colorAnchor 在 aissop-lowpoly.js）。 */
    var colorAnchors = [];
    var anchorLights = [];
    var NEON_LIGHTS = [[-7.0, T.floor + 0.7, 18.9, 0xff4a2a, 0.6, 6], [-13.0, 1.2, 15.0, 0x7dff6a, 0.45, 5]];
    var FILL_LIGHTS = [[2.0, 0.6, 13.2, archiveUnlocked ? 0xffd36a : 0x6a3a9a, 0.5, 5], [-9.5, 3.2, 17.2, 0xff9a8a, 0.55, 13]];
    NEON_LIGHTS.concat(FILL_LIGHTS).forEach(function (spec) {
      var light = new THREE.PointLight(spec[3], spec[4], spec[5], 1.6);
      light.position.set(spec[0], spec[1], spec[2]);
      group.add(light);
    });

    /* ---------- 旧世界档案的迷雾穹罩：全通前完全遮蔽石碑所在处（十层灰紫雾片自地面叠到碑顶之上，外加一圈竖向雾幕，
       只透出一点幽光暗示雾下藏着东西）；解锁后挂载时在约四秒内自下而上逐层上升、膨胀并淡出 ---------- */
    var fogDome = null;
    if (!archiveUnlocked || !reduced) {
      var discTexture = softDisc(THREE, random);
      textures.push(discTexture);
      var fogGroup = new THREE.Group();
      var archiveScene = window.ZhiyuCampaign.get(ARCHIVE_ID).scene;
      fogGroup.position.set(archiveScene.x, 0, archiveScene.z);
      var fogSheets = [];
      var fogColors = [0x6a5478, 0x50405c, 0x5c4868, 0x463652];
      for (var layer = 0; layer < 10; layer += 1) {
        var width = 5.4 + (layer % 3) * 0.6;
        var mesh = new THREE.Mesh(new THREE.PlaneGeometry(width, width), new THREE.MeshBasicMaterial({ map: discTexture, color: fogColors[layer % 4], transparent: true, opacity: 0.9, depthWrite: false, side: THREE.DoubleSide, fog: false }));
        mesh.geometry.rotateX(-Math.PI / 2);
        mesh.position.y = T.rim + 0.25 + layer * 0.46;
        mesh.rotation.y = layer * 0.7;
        mesh.renderOrder = 4;
        fogGroup.add(mesh);
        fogSheets.push({ mesh: mesh, opacity: 0.9, delay: layer * 0.2, y0: mesh.position.y });
        aoExclude.push(mesh);
      }
      var curtainTexture = mistTexture(THREE, random, "both");
      curtainTexture.wrapS = THREE.RepeatWrapping;
      curtainTexture.repeat.set(2, 1);
      textures.push(curtainTexture);
      var curtain = new THREE.Mesh(
        new THREE.CylinderGeometry(2.9, 3.1, 4.6, 14, 1, true),
        new THREE.MeshBasicMaterial({ map: curtainTexture, color: 0x50405c, transparent: true, opacity: 0.6, depthWrite: false, side: THREE.DoubleSide, fog: false })
      );
      curtain.position.y = T.rim + 2.3;
      curtain.renderOrder = 4;
      fogGroup.add(curtain);
      fogSheets.push({ mesh: curtain, opacity: 0.6, delay: 0, y0: curtain.position.y });
      aoExclude.push(curtain);
      /* 穹罩内一点幽光：暗示迷雾下藏着东西 */
      var ember = new THREE.Mesh(LP.cylinder(THREE, 0.5, 0.9, 1.6, 8), new THREE.MeshBasicMaterial({ color: new THREE.Color(0.6, 0.4, 0.55), transparent: true, opacity: 0.09, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }));
      ember.position.y = 0.6;
      ember.renderOrder = 4;
      fogGroup.add(ember);
      aoExclude.push(ember);
      group.add(fogGroup);
      fogDome = { group: fogGroup, sheets: fogSheets, ember: ember, born: null, dissipating: archiveUnlocked, done: false };
      dynamics.fogDome = fogDome;
      if (archiveUnlocked && reduced) fogGroup.visible = false;
    }

    /* ---------- 动态物：拾荒无人机沿坑洞巡飞（红色扫描光）、全息警示牌轮播、残破旗帜、航标灯闪烁 ---------- */
    var drone = new THREE.Group();
    var droneBody = new THREE.Mesh(LP.kitGeometry(THREE, (function () {
      var kit = LP.kit();
      kit.add(LP.beveledBox(THREE, 0.4, 0.14, 0.3, 0.02, 0.04), 0x3a3038);
      kit.add(LP.beveledBox(THREE, 0.16, 0.1, 0.14, 0.02), 0x5a4a50, 0.08, 0.13, 0);
      [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(function (corner) { kit.add(LP.box(THREE, 0.26, 0.03, 0.03), P.steelDark, corner[0] * 0.3, 0.1, corner[1] * 0.24, corner[0] * corner[1] > 0 ? 0.78 : -0.78); });
      return kit;
    })()), LP.solidMaterial(THREE, { roughness: 0.5, metalness: 0.5 }));
    droneBody.castShadow = true;
    drone.add(droneBody);
    var rotorMaterial = new THREE.MeshBasicMaterial({ color: 0x8a8a90, transparent: true, opacity: 0.35, side: THREE.DoubleSide });
    var rotors = [];
    [[-0.42, -0.33], [0.42, -0.33], [-0.42, 0.33], [0.42, 0.33]].forEach(function (corner) {
      var rotor = new THREE.Mesh(new THREE.CircleGeometry(0.16, 10), rotorMaterial);
      rotor.rotation.x = -Math.PI / 2;
      rotor.position.set(corner[0], 0.12, corner[1]);
      drone.add(rotor);
      rotors.push(rotor);
    });
    var droneGlow = new THREE.Mesh(LP.kitGeometry(THREE, (function () {
      var kit = LP.kit();
      kit.add(LP.box(THREE, 0.05, 0.05, 0.05), P.red, -0.2, 0.08, 0.15);
      kit.add(LP.box(THREE, 0.05, 0.05, 0.05), P.red, 0.2, 0.08, 0.15);
      kit.add(LP.box(THREE, 0.06, 0.04, 0.2), P.white, 0.2, 0.06, 0);
      return kit;
    })()), LP.glowMaterial(THREE, 1.4));
    drone.add(droneGlow);
    var scan = lightCone(THREE, P.red, 0.55, 0.04, 1.3, 0.1);
    scan.rotation.x = Math.PI;
    scan.position.y = -0.02;
    drone.add(scan);
    aoExclude.push(scan);
    group.add(drone);
    var droneCurve = new THREE.CatmullRomCurve3([[-15, 1.4, 16.5], [-9, 1.8, 17.5], [-2, 1.5, 16.5], [1.5, 1.9, 14.5], [-4, 1.3, 13], [-11, 1.6, 13]].map(function (point) { return new THREE.Vector3(point[0], point[1], point[2]); }), true, "catmullrom", 0.4);
    dynamics.drone = { group: drone, curve: droneCurve, scan: scan };

    /* 广告牌与旗（装配件在 aissop-lowpoly.js）：深渊色板——暗紫画布底、锈色双柱与旗杆、哑光旗面；轮播（含故障抖动 glitch）与飘动由 update 驱动。 */
    function billboard(x, y, z, rotationY, width, height, designs) {
      var board = LP.billboard(THREE, { group: group, textures: textures, aoExclude: aoExclude }, {
        x: x, y: y, z: z, rotationY: rotationY, width: width, height: height, designs: designs,
        opacity: 0.9, frameColor: 0x2a2428, backdrop: "rgba(16, 6, 10, 0.74)",
        mount: { kind: "posts", color: P.rust, spread: 0.35, height: 1.6, roughness: 0.7, metalness: 0.4 }
      });
      board.glitch = 0;
      dynamics.billboards.push(board);
    }
    function drawBillboard(board, index) {
      LP.drawBillboard(board, index);
    }
    billboard(-6.5, T.rim + 1.1, 20.6, 0.3, 1.4, 0.7, [
      { title: "隔离区", subtitle: "QUARANTINE", color: "#9dff8a" },
      { title: "裂隙活动", subtitle: "RIFT ACTIVE", color: "#ff6a5a" },
      { title: "禁止入内", subtitle: "KEEP OUT", color: "#ffb060" }
    ]);
    billboard(-18.3, T.rim + 2.1, 13.4, 1.0, 1.2, 0.6, [
      { title: "暗潮深渊", subtitle: "DARK TIDE ABYSS", color: "#ff7ad9" },
      { title: "坑洞 7 号", subtitle: "PIT 07", color: "#ffb0b0" },
      { title: "结构失稳", subtitle: "UNSTABLE", color: "#ffffff" }
    ]);

    /* 色彩锚点（规格 #86 §2，V3-T03；装配件 colorAnchor 在 aissop-lowpoly.js）：深渊的三块高饱和自发光广告牌，偏品红——牌面本身就是
       深渊的色彩身份，坑洞的低洼与暗部是留给它的负空间。不参与轮播；每块带一盏同色点光源向坑底的岩面泼色，并登记为水面霓虹源
       （anchorLights 并入 waterLights，投影层在污染水洼的镜面点铺倒影光带）。选位：坑底西侧坍塌坡道旁与猎手核心前方的路南侧——
       都是坑底最暗的地方，立牌的光正好落在那里；光强 10 cd / 距离 16（坑洞约 24 × 10 单位，三盏才照得到大半）。 */
    var anchorHost = { group: group, textures: textures, aoExclude: aoExclude, lights: anchorLights };
    var ANCHOR = { color: "#ff2ad4", frameColor: 0x2a2428, mount: { kind: "posts", color: P.rust, spread: 0.4, height: 1.6, roughness: 0.7, metalness: 0.4 } };
    function anchor(x, y, z, rotationY, width, height) {
      colorAnchors.push(LP.colorAnchor(THREE, anchorHost, { x: x, y: y, z: z, rotationY: rotationY, width: width, height: height, color: ANCHOR.color, frameColor: ANCHOR.frameColor, mount: ANCHOR.mount, intensity: 10, distance: 16, reflection: 1.5, light: anchorLightOn }));
    }
    anchor(-17.8, T.floor + 1.975, 16.4, 0.25, 1.5, 0.75);
    anchor(-2.6, T.floor + 1.95, 17.9, 0.1, 1.4, 0.7);
    /* 第三块立在疫区与猎手核心两座基座之间的巷子里（基座半径 2.4 与 2.2，巷宽约 2.9）：这一带只吃到环境光，是视图里最暗的
       一块坑底，牌下的品红光正好落在那里；数量止于三——保留负空间，不为塞满而加。 */
    anchor(-9.0, T.floor + 1.95, 16.0, 0.1, 1.3, 0.65);

    var FLAG_PALETTE = { pole: 0x6a5a58, poleRoughness: 0.6, poleMetalness: 0.5, clothRoughness: 0.95, clothGlow: 0.2 };
    function flag(x, y, z, color, poleHeight) {
      dynamics.flags.push(LP.flag(THREE, { group: group }, { x: x, y: y, z: z, color: color, poleHeight: poleHeight }, FLAG_PALETTE));
    }
    flag(-15.0, 0.0, 16.9, 0x8a1a2a, 1.1);
    flag(-3.6, 0.0, 15.9, P.hazard, 1.0);
    flag(4.3, T.rim, 13.6, 0xd9a85c, 1.0);

    [[-11.0, T.rim + 2.7, 20.9, P.red], [-11.4, T.water + 0.5, 19.2, P.amber], [3.8, T.rim + 2.3, 16.8, P.red], [-16.3, T.floor + 0.5, 14.0, P.red]].forEach(function (spot) {
      var bulb = blinkBulb(THREE, spot[3]);
      bulb.position.set(spot[0], spot[1], spot[2]);
      group.add(bulb);
      blinkers.push({ bulb: bulb, color: spot[3], phase: random() * 6.28 });
    });

    /* ---------- 收尾：合并静态件成少量网格；发光线按颜色各成一个单色网格 ---------- */
    Object.keys(lineKits).forEach(function (key) {
      var entry = lineKits[key];
      group.add(new THREE.Mesh(LP.kitGeometry(THREE, entry.kit), new THREE.MeshBasicMaterial({ color: new THREE.Color(entry.color[0], entry.color[1], entry.color[2]), toneMapped: true })));
    });
    /* 地形材质垫一层极低的品红偏紫自发光底色（规格 #86 §7 底色提亮）：坑底只吃到环境光——凹地被环境光遮蔽压暗、又被系统中枢
       的云影罩住一部分——岩面反照率已与建筑墙体同级，再提就分不开地面与建筑；这层底色只保证坑底没有死黑（约 +3 级亮度），
       坑洞仍比另两区低洼、局部压暗（ADR-0003）。 */
    var terrain = solid.build(THREE, LP.solidMaterial(THREE, { roughness: 0.9, metalness: 0.06, emissive: 0x140c1a, emissiveIntensity: 0.9 }));
    terrain.castShadow = true;
    terrain.receiveShadow = true;
    group.add(terrain);
    var roadMesh = road.build(THREE, LP.roadMaterial(THREE, { emissive: 0x241430, emissiveIntensity: 0.3, roughness: 0.55 }));
    roadMesh.receiveShadow = true;
    group.add(roadMesh);
    /* 顶点色发光件只剩小灯点（舷窗、工作灯、料桶光带）：不参与环境光遮蔽 */
    var glowMesh = glow.build(THREE, LP.glowMaterial(THREE, 1.15));
    group.add(glowMesh);
    aoExclude.push(glowMesh);
    var railMesh = rail.build(THREE, new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.6, metalness: 0.5 }));
    railMesh.castShadow = true;
    group.add(railMesh);
    group.add(railGlow.build(THREE, LP.glowMaterial(THREE, 1.5)));

    var tangent = new THREE.Vector3();
    function update(now) {
      var t = now * 0.001;
      var position = waterGeometry.attributes.position;
      for (var i = 0; i < position.count; i += 1) {
        var wx = waterBase[i * 3];
        var wz = waterBase[i * 3 + 2];
        position.array[i * 3 + 1] = Math.sin(wx * 0.7 + t * 0.9) * 0.04 + Math.cos(wz * 1.1 + t * 0.7) * 0.035;
      }
      position.needsUpdate = true;
      trenchEdge.material.color.setRGB(P.rift[0], P.rift[1], P.rift[2]).multiplyScalar(0.7 + 0.3 * Math.sin(t * 1.6));
      if (dynamics.drone) {
        var u = ((t * 0.03) % 1 + 1) % 1;
        var point = dynamics.drone.curve.getPointAt(u);
        var ahead = dynamics.drone.curve.getPointAt((u + 0.01) % 1);
        dynamics.drone.group.position.copy(point);
        tangent.copy(ahead).sub(point).normalize();
        dynamics.drone.group.quaternion.setFromUnitVectors(new THREE.Vector3(1, 0, 0), tangent);
        rotors.forEach(function (rotor) { rotor.rotation.z = t * 30; });
        dynamics.drone.scan.material.opacity = 0.08 + 0.05 * Math.sin(t * 2.2);
      }
      dynamics.billboards.forEach(function (board, index) {
        if (t >= board.next) {
          board.index = (board.index + 1) % board.designs.length;
          board.next = t + 3.2;
          /* 首帧（减少动态效果下 update(0) 反复调用）不翻页，直接显示第一幅。 */
          board.flip = board.index === 0 && t === 0 ? -1 : t + 0.32;
          drawBillboard(board, board.index);
        }
        board.screen.scale.y = board.flip > t ? Math.max(0.05, Math.abs(Math.sin((board.flip - t) / 0.32 * Math.PI))) : 1;
        /* 全息牌偶尔抖一下：一秒内闪两次 */
        var glitchPhase = (t * 0.37 + index * 0.5) % 1;
        board.screen.material.opacity = glitchPhase < 0.04 && Math.sin(glitchPhase * 160) > 0 ? 0.35 : 0.9;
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
      blinkers.forEach(function (spot) { blink(spot.bulb, spot.color, t, spot.phase); });
      flowMaterials.forEach(function (material) { material.map.offset.x = -t * 0.22; });
      dynamics.clouds.forEach(function (cloud) {
        cloud.mesh.position.x = cloud.x0 + ((t * cloud.speed + 20) % 40) - 20;
      });
      dynamics.mists.forEach(function (mist) {
        mist.mesh.position.x = mist.x0 + Math.sin(t * mist.speed + mist.phase) * 2.2;
        mist.mesh.rotation.y = Math.sin(t * mist.speed * 0.7 + mist.phase) * 0.06;
      });
      var ashPosition = ashGeometry.attributes.position;
      for (var a = 0; a < ashCount; a += 1) {
        var seed = ashSeeds[a];
        var fall = (seed.y - T.floor - ((t * seed.fall + seed.phase) % 4.5) + 4.5) % 4.5;
        ashPosition.array[a * 3] = seed.x + Math.sin(t * 0.4 + seed.phase) * seed.sway;
        ashPosition.array[a * 3 + 1] = T.floor + fall;
        ashPosition.array[a * 3 + 2] = seed.z + Math.cos(t * 0.3 + seed.phase) * seed.sway;
      }
      ashPosition.needsUpdate = true;
      var emberPosition = emberGeometry.attributes.position;
      for (var e = 0; e < emberCount; e += 1) {
        var emberSeed = emberSeeds[e];
        var age = (t * 0.3 + emberSeed.age) % 1;
        emberPosition.array[e * 3] = emberSeed.x + Math.sin(emberSeed.drift + age * 2) * 0.3 * age;
        emberPosition.array[e * 3 + 1] = T.water + age * 1.8;
        emberPosition.array[e * 3 + 2] = emberSeed.z + Math.cos(emberSeed.drift + age * 1.7) * 0.2 * age;
      }
      emberPosition.needsUpdate = true;
      /* 迷雾穹罩：锁定时静止笼罩；解锁后自挂载起在约 4 秒内自下而上逐层散开、上升并淡出 */
      if (fogDome && !fogDome.done) {
        var born = fogDome.born;
        if (now === 0) {
          /* 减少动态效果：解锁即散尽 */
          if (fogDome.dissipating) { fogDome.group.visible = false; fogDome.done = true; }
        } else {
          if (born === null) { fogDome.born = now; born = now; }
          var elapsed = (now - born) * 0.001;
          var allGone = true;
          fogDome.sheets.forEach(function (entry) {
            var k = fogDome.dissipating ? Math.min(1, Math.max(0, (elapsed - entry.delay) / 2.6)) : 0;
            var eased = k * k * (3 - 2 * k);
            entry.mesh.material.opacity = entry.opacity * (1 - eased);
            entry.mesh.position.y = entry.y0 + eased * 1.4;
            var scale = 1 + eased * 0.5;
            entry.mesh.scale.set(scale, 1, scale);
            entry.mesh.rotation.y += 0.0015;
            if (eased < 1) allGone = false;
          });
          fogDome.ember.material.opacity = 0.12 * (1 - Math.min(1, elapsed / 2)) + (fogDome.dissipating ? 0 : 0.04 * Math.sin(t * 1.4));
          if (fogDome.dissipating && allGone) { fogDome.group.visible = false; fogDome.done = true; }
        }
      }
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

    /* clouds / waterLights / waterLevel / colorAnchors：城市光云、水面霓虹源与色彩锚点交给投影层，把云心、镜面反射点与牌心投影到画布上作为公开结果；
       waterLevel 取污染水洼自身的表面（全局水面之上 0.04），倒影落在它上面。 */
    return {
      group: group, update: update, dispose: dispose, aoExclude: aoExclude,
      clouds: dynamics.clouds, colorAnchors: colorAnchors,
      anchorLights: colorAnchors.filter(function (entry) { return !!entry.light; }).length,
      waterLights: NEON_LIGHTS.concat(anchorLights).map(function (spec) { return { position: [spec[0], spec[1], spec[2]], color: spec[3], intensity: spec[4] }; }), waterLevel: T.water + 0.04
    };
  }

  window.ZhiyuRegionAbyss = {
    landmarkIds: LANDMARK_IDS,
    fogColor: FOG_COLOR,
    cloudColor: CLOUD_COLOR,
    buildLandmark: function (THREE, level, options) {
      var builder = BUILDERS[level.id];
      if (!builder) return null;
      return builder(THREE, level, LP.rng(0xab55 + level.id.length), options || {});
    },
    build: build
  };
}());
