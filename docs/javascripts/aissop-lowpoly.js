/* 《智域守望》低多边形程序化建模工具箱：倒角挤出、车削件、确定性随机、几何合并与顶点色材质，
   以及三大区域共用的装配件（杆件、管线、警示条纹、广告牌、旗、灯泡、雾片）。不接触游戏状态；
   各地标与配角建筑由它拼装，不加载任何外部模型文件。 */
(function () {
  "use strict";

  var WHITE = null;

  /* mulberry32：固定种子的确定性随机，配角建筑的参数化布局每次加载一致（截图回归与玩家看到同一座城）。 */
  function rng(seed) {
    var state = seed >>> 0;
    return function () {
      state = (state + 0x6d2b79f5) >>> 0;
      var t = state;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function range(random, min, max) {
    return min + (max - min) * random();
  }

  function pick(random, list) {
    return list[Math.floor(random() * list.length) % list.length];
  }

  /* ---------- 轮廓与几何 ---------- */

  /* 倒角矩形轮廓（平面坐标 x, y；对称形状不受挤出翻转影响）：四角各切掉 cut。 */
  function chamferedRect(THREE, width, depth, cut) {
    var hw = width / 2;
    var hd = depth / 2;
    var c = Math.min(cut || 0, hw * 0.9, hd * 0.9);
    var shape = new THREE.Shape();
    shape.moveTo(-hw + c, -hd);
    shape.lineTo(hw - c, -hd);
    shape.lineTo(hw, -hd + c);
    shape.lineTo(hw, hd - c);
    shape.lineTo(hw - c, hd);
    shape.lineTo(-hw + c, hd);
    shape.lineTo(-hw, hd - c);
    shape.lineTo(-hw, -hd + c);
    shape.closePath();
    return shape;
  }

  /* 从世界平面坐标 (x, z) 构造轮廓与孔洞：挤出后 y 向上，z 不镜像。 */
  function planShape(THREE, points, holes) {
    var shape = new THREE.Shape();
    shape.moveTo(points[0][0], -points[0][1]);
    for (var index = 1; index < points.length; index += 1) shape.lineTo(points[index][0], -points[index][1]);
    shape.closePath();
    (holes || []).forEach(function (hole) {
      var path = new THREE.Path();
      path.moveTo(hole[0][0], -hole[0][1]);
      for (var h = 1; h < hole.length; h += 1) path.lineTo(hole[h][0], -hole[h][1]);
      path.closePath();
      shape.holes.push(path);
    });
    return shape;
  }

  /* 沿 y 自 yBottom 挤到 yTop；bevel 为棱边倒角（外扩 bevel，厚度已计入高度）。平面坐标 (x, z)。 */
  function extrude(THREE, shape, yBottom, yTop, bevel) {
    var b = bevel || 0;
    var geometry = new THREE.ExtrudeGeometry(shape, {
      depth: Math.max(0.01, yTop - yBottom - b * 2),
      bevelEnabled: b > 0,
      bevelThickness: b,
      bevelSize: b,
      bevelOffset: 0,
      bevelSegments: 1,
      curveSegments: 1,
      steps: 1
    });
    geometry.rotateX(-Math.PI / 2);
    geometry.translate(0, yBottom + b, 0);
    return geometry;
  }

  /* 倒角长方体：底面落在 y=0，中心在原点；cut 为平面四角切角，bevel 为棱边倒角。 */
  function beveledBox(THREE, width, height, depth, bevel, cut) {
    return extrude(THREE, chamferedRect(THREE, width, depth, cut || 0), 0, height, bevel || 0);
  }

  /* 车削件：profile 为 [半径, y] 序列，自下而上。 */
  function lathe(THREE, profile, segments) {
    return new THREE.LatheGeometry(profile.map(function (point) { return new THREE.Vector2(point[0], point[1]); }), segments || 10);
  }

  function cylinder(THREE, radiusTop, radiusBottom, height, segments) {
    var geometry = new THREE.CylinderGeometry(radiusTop, radiusBottom, height, segments || 8);
    geometry.translate(0, height / 2, 0);
    return geometry;
  }

  function box(THREE, width, height, depth) {
    var geometry = new THREE.BoxGeometry(width, height, depth);
    geometry.translate(0, height / 2, 0);
    return geometry;
  }

  function quad(THREE, width, height) {
    /* 竖直面片，法线朝 +z，底边落在 y=0，用于发光窗格。 */
    var geometry = new THREE.PlaneGeometry(width, height);
    geometry.translate(0, height / 2, 0);
    return geometry;
  }

  function matrix(THREE, x, y, z, rotationY, scale) {
    var m = new THREE.Matrix4();
    var q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), rotationY || 0);
    var s = scale || 1;
    m.compose(new THREE.Vector3(x || 0, y || 0, z || 0), q, new THREE.Vector3(s, s, s));
    return m;
  }

  /* ---------- 合并：多件几何拼成一个网格，一次绘制 ---------- */

  /* parts: [{ geometry, matrix?, color? }]；color 可为十六进制、THREE.Color、[r, g, b]（线性空间，可大于 1 形成高动态范围），
     或法线函数 (nx, ny, nz) => 颜色（按面朝向着色，例如台地顶面亮、侧面暗）。 */
  function merge(THREE, parts) {
    if (!WHITE) WHITE = new THREE.Color(1, 1, 1);
    var position = [];
    var normal = [];
    var uv = [];
    var color = [];
    var tint = new THREE.Color();
    function resolve(c) {
      if (c === undefined || c === null) tint.copy(WHITE);
      else if (c.isColor) tint.copy(c);
      else if (Array.isArray(c)) tint.setRGB(c[0], c[1], c[2]);
      else tint.set(c);
    }
    parts.forEach(function (part) {
      var source = part.geometry;
      var geometry = source.index ? source.toNonIndexed() : source.clone();
      if (part.matrix) geometry.applyMatrix4(part.matrix);
      var p = geometry.attributes.position;
      var n = geometry.attributes.normal;
      var u = geometry.attributes.uv;
      resolve(part.color);
      var base = tint.clone();
      for (var index = 0; index < p.count; index += 1) {
        position.push(p.getX(index), p.getY(index), p.getZ(index));
        if (typeof part.color === "function") resolve(part.color(n.getX(index), n.getY(index), n.getZ(index)));
        else tint.copy(base);
        normal.push(n.getX(index), n.getY(index), n.getZ(index));
        uv.push(u ? u.getX(index) : 0, u ? u.getY(index) : 0);
        color.push(tint.r, tint.g, tint.b);
      }
      geometry.dispose();
    });
    var merged = new THREE.BufferGeometry();
    merged.setAttribute("position", new THREE.Float32BufferAttribute(position, 3));
    merged.setAttribute("normal", new THREE.Float32BufferAttribute(normal, 3));
    merged.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
    merged.setAttribute("color", new THREE.Float32BufferAttribute(color, 3));
    return merged;
  }

  /* 零件收集器：add 登记几何与位姿，build 合并为一个网格（一次绘制调用）。 */
  function kit() {
    var parts = [];
    return {
      add: function (geometry, color, x, y, z, rotationY, scale) {
        parts.push({ geometry: geometry, color: color, pose: [x || 0, y || 0, z || 0, rotationY || 0, scale || 1] });
        return this;
      },
      addPart: function (part) {
        parts.push(part);
        return this;
      },
      get length() { return parts.length; },
      parts: function () { return parts; },
      build: function (THREE, material) {
        var resolved = kitResolve(THREE, parts);
        parts = [];
        return new THREE.Mesh(merge(THREE, resolved), material);
      }
    };
  }

  function kitResolve(THREE, parts) {
    var axis = new THREE.Vector3(0, 1, 0);
    return parts.map(function (part) {
      if (!part.pose) return part;
      var m = new THREE.Matrix4();
      m.compose(
        new THREE.Vector3(part.pose[0], part.pose[1], part.pose[2]),
        new THREE.Quaternion().setFromAxisAngle(axis, part.pose[3]),
        new THREE.Vector3(part.pose[4], part.pose[4], part.pose[4])
      );
      return { geometry: part.geometry, color: part.color, matrix: m };
    });
  }

  /* 把收集器直接合并为几何（不建网格）。 */
  function kitGeometry(THREE, collector) {
    var parts = collector.parts();
    return merge(THREE, kitResolve(THREE, parts));
  }

  /* 平面折线按法向偏移（道路边线、平行管线）。 */
  function offsetPolyline(points, offset) {
    var result = [];
    for (var index = 0; index < points.length; index += 1) {
      var prev = points[Math.max(0, index - 1)];
      var next = points[Math.min(points.length - 1, index + 1)];
      var dx = next[0] - prev[0];
      var dz = next[1] - prev[1];
      var length = Math.sqrt(dx * dx + dz * dz) || 1;
      result.push([points[index][0] - dz / length * offset, points[index][1] + dx / length * offset]);
    }
    return result;
  }

  /* 沿 x 轴的管段（中心在原点），用于横铺的管线。 */
  function tubeX(THREE, radius, length, segments) {
    var geometry = new THREE.CylinderGeometry(radius, radius, length, segments || 6);
    geometry.rotateZ(Math.PI / 2);
    return geometry;
  }

  /* ---------- 材质与贴图 ---------- */

  /* 顶点色平直着色材质：一栋合并建筑只用一次绘制调用，颜色来自顶点。
     可选的 emissive / emissiveIntensity 给整块地形垫一层极低的自发光底色（暗潮深渊的坑底只吃到环境光，V3-T03）。 */
  function solidMaterial(THREE, options) {
    var settings = options || {};
    var material = new THREE.MeshStandardMaterial({
      vertexColors: true,
      flatShading: true,
      roughness: settings.roughness === undefined ? 0.82 : settings.roughness,
      metalness: settings.metalness === undefined ? 0.08 : settings.metalness
    });
    if (settings.emissive !== undefined) {
      material.emissive = new THREE.Color(settings.emissive);
      material.emissiveIntensity = settings.emissiveIntensity === undefined ? 0.5 : settings.emissiveIntensity;
    }
    return material;
  }

  /* 路面材质（规格 #86 §7，V3-T03 底色提亮）：道路从近黑（0x1a1f2b 一类）提到中灰（约 0x2a3448）后加轻微反光——
      粗糙度低于地形（0.5 对 0.86），主光在路面上留下一道镜面光泽，像雨后的沥青；再垫一层很低的分区色自发光
      （settings.emissive × settings.emissiveIntensity），让路面在背光面与阴影里也读得出是路面，而不是黑洞。顶点色同地形。 */
  function roadMaterial(THREE, options) {
    var settings = options || {};
    return new THREE.MeshStandardMaterial({
      vertexColors: true,
      flatShading: true,
      roughness: settings.roughness === undefined ? 0.5 : settings.roughness,
      metalness: settings.metalness === undefined ? 0.2 : settings.metalness,
      emissive: new THREE.Color(settings.emissive === undefined ? 0x101830 : settings.emissive),
      emissiveIntensity: settings.emissiveIntensity === undefined ? 0.3 : settings.emissiveIntensity
    });
  }

  /* 自发光网格（顶点色即光色，可大于 1 进入泛光）。
     HDR 上限（规格 #86 §3）：发光件的有效倍率 = 顶点色 × 材质倍率，夹在 HDR_MAX 以内——泛光阈值降到 1.0 后，
     再高的倍率经色调映射已看不出更亮，只会拖慢低档机。夹在着色器里做：无论网格由 kit.build / kitGeometry 哪条路装成、
     材质倍率是否在运行期改动（如机械臂 mastered 时 ×1.9），都统一生效。 */
  var HDR_MAX = 3;
  function clampHdrShader(shader) {
    shader.fragmentShader = shader.fragmentShader.replace(
      "#include <opaque_fragment>",
      "outgoingLight = min(outgoingLight, vec3(" + HDR_MAX + ".0));\n#include <opaque_fragment>"
    );
  }
  /* 单色光（[r, g, b]，可大于 1）的 HDR 上限：按比例整体压低，色相不变。 */
  function hdrColor(color) {
    var peak = Math.max(color[0], color[1], color[2]);
    var factor = peak > HDR_MAX ? HDR_MAX / peak : 1;
    return [color[0] * factor, color[1] * factor, color[2] * factor];
  }
  function glowMaterial(THREE, intensity) {
    var scale = intensity || 1;
    var material = new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: true, fog: true, color: new THREE.Color(scale, scale, scale) });
    material.onBeforeCompile = clampHdrShader;
    return material;
  }

  function canvasTexture(THREE, width, height, draw) {
    var canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    draw(canvas.getContext("2d"), width, height);
    var texture = new THREE.CanvasTexture(canvas);
    /* r152 起输出为 sRGB，画布贴图必须显式标注色彩空间，否则文字与光晕会变淡（T01 教训）。 */
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = 4;
    return texture;
  }

  /* 柔和圆点：粒子与光晕的精灵贴图。 */
  function softDot(THREE) {
    return canvasTexture(THREE, 64, 64, function (context, width, height) {
      var gradient = context.createRadialGradient(width / 2, height / 2, 0, width / 2, height / 2, width / 2);
      gradient.addColorStop(0, "rgba(255,255,255,1)");
      gradient.addColorStop(0.45, "rgba(255,255,255,0.55)");
      gradient.addColorStop(1, "rgba(255,255,255,0)");
      context.fillStyle = gradient;
      context.fillRect(0, 0, width, height);
    });
  }

  /* 沿折线铺设的地面带状几何（道路、光带）：宽 width，顶面朝上，返回非索引三角形。 */
  function ribbon(THREE, points, width, y) {
    var half = width / 2;
    var position = [];
    var normal = [];
    var up = [0, 1, 0];
    for (var index = 0; index < points.length - 1; index += 1) {
      var a = points[index];
      var b = points[index + 1];
      var dx = b[0] - a[0];
      var dz = b[1] - a[1];
      var length = Math.sqrt(dx * dx + dz * dz) || 1;
      var nx = -dz / length * half;
      var nz = dx / length * half;
      var quad = [
        [a[0] + nx, y, a[1] + nz], [b[0] + nx, y, b[1] + nz], [b[0] - nx, y, b[1] - nz],
        [a[0] + nx, y, a[1] + nz], [b[0] - nx, y, b[1] - nz], [a[0] - nx, y, a[1] - nz]
      ];
      quad.forEach(function (vertex) {
        position.push(vertex[0], vertex[1], vertex[2]);
        normal.push(up[0], up[1], up[2]);
      });
    }
    var geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(position, 3));
    geometry.setAttribute("normal", new THREE.Float32BufferAttribute(normal, 3));
    return geometry;
  }

  /* 沿样条等距采样为平面折线。 */
  function sampleCurve(curve, count) {
    var points = [];
    for (var index = 0; index <= count; index += 1) {
      var point = curve.getPointAt(index / count);
      points.push([point.x, point.z]);
    }
    return points;
  }

  /* ---------- 区域共用件：T03 曙光港区建立、T04 起两地标区域共用（曙光港区以别名引用，行为不变） ---------- */

  function mix(THREE, a, b, t) {
    return new THREE.Color(a).lerp(new THREE.Color(b), t);
  }

  /* 按面朝向着色：顶面亮、侧面暗，用于台地与墙体。 */
  function faces(THREE, top, side) {
    var t = new THREE.Color(top);
    var s = new THREE.Color(side);
    return function (x, y) { return y > 0.6 ? t : s; };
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

  /* 楔形坡道：底面在 y=0，背面（z=0）高 height，向前（+z）降到 0。
     面按从外侧看逆时针绕序（正面朝外）：T05 实证发现此前的绕序全部朝内，FrontSide 下坡面被背面剔除、只剩翻过来的底面，
     曙光港区的行坡与自动化工坊的锯齿屋顶因此一直缺坡面；此处反转绕序，形状不变。 */
  function wedge(THREE, width, depth, height) {
    return polyGeometry(THREE, [
      [-width / 2, 0, 0], [width / 2, 0, 0], [-width / 2, 0, depth], [width / 2, 0, depth], [-width / 2, height, 0], [width / 2, height, 0]
    ], [[5, 1, 0], [4, 5, 0], [3, 5, 4], [2, 3, 4], [3, 2, 0], [1, 3, 0], [5, 3, 1], [2, 4, 0]]);
  }

  /* 一般台体：底面四点与顶面四点均按「自上方看逆时针」给出（可不等高：斜顶、削角），六个面正面朝外。用于石碑、崩落的台块等。 */
  function frustum(THREE, bottom, top) {
    var facesList = [[4, 5, 6], [4, 6, 7], [0, 3, 2], [0, 2, 1]];
    for (var edge = 0; edge < 4; edge += 1) {
      var next = (edge + 1) % 4;
      facesList.push([edge, next, next + 4], [edge, next + 4, edge + 4]);
    }
    return polyGeometry(THREE, bottom.concat(top), facesList);
  }

  /* 人字形屋顶：底面在 y=0，屋脊沿 x 方向。 */
  function gable(THREE, width, depth, height) {
    var w = width / 2;
    var d = depth / 2;
    return polyGeometry(THREE, [
      [-w, 0, -d], [w, 0, -d], [-w, 0, d], [w, 0, d], [-w, height, 0], [w, height, 0]
    ], [[0, 4, 5], [0, 5, 1], [2, 3, 5], [2, 5, 4], [0, 2, 4], [1, 5, 3], [0, 1, 3], [0, 3, 2]]);
  }

  /* 连接两点的方截面杆件：返回可直接 addPart 的 { geometry, matrix }（几何沿局部 y 轴、长度为两点距离）。 */
  function strut(THREE, a, b, thickness) {
    var start = new THREE.Vector3(a[0], a[1], a[2]);
    var end = new THREE.Vector3(b[0], b[1], b[2]);
    var direction = end.clone().sub(start);
    var length = direction.length();
    var geometry = new THREE.BoxGeometry(thickness, length, thickness);
    var quaternion = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction.normalize());
    var matrix = new THREE.Matrix4().compose(start.add(end).multiplyScalar(0.5), quaternion, new THREE.Vector3(1, 1, 1));
    return { geometry: geometry, matrix: matrix };
  }

  /* 发光窗格：在楼体（底面中心 cx, cy, cz，尺寸 w × h × d）朝向镜头的 +z 与 +x 面上铺网格，随机点亮。
     colors 为点亮色（线性高动态范围），dim 为熄灭色；faces 选择铺哪几面。 */
  function addWindows(THREE, random, glow, cx, cy, cz, width, height, depth, options) {
    var settings = options || {};
    var lit = settings.lit === undefined ? 0.55 : settings.lit;
    var cellW = settings.cellW || 0.2;
    var cellH = settings.cellH || 0.24;
    var stepX = settings.stepX || 0.36;
    var stepY = settings.stepY || 0.44;
    var margin = settings.margin === undefined ? 0.16 : settings.margin;
    var colors = settings.colors || [[1.7, 1.1, 0.5]];
    var dim = settings.dim || [0.16, 0.19, 0.27];
    var dominant = pick(random, colors);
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
          var color = random() < 0.78 ? dominant : pick(random, colors);
          if (random() > lit) color = dim;
          if (face === "+z") glow.add(quad(THREE, cellW, cellH), color, cx + along, y, cz + depth / 2 + 0.06);
          else glow.add(quad(THREE, cellW, cellH), color, cx + width / 2 + 0.06, y, cz - along, Math.PI / 2);
        }
      }
    });
  }

  /* 护栏：沿折线每隔 spacing 立柱并铺两道横杆，每 lampEvery 根柱子顶一盏灯。 */
  function addRailing(THREE, solid, glow, points, y, options) {
    var settings = options || {};
    var spacing = settings.spacing || 1.1;
    var height = settings.height || 0.42;
    var lampEvery = settings.lampEvery || 3;
    var steel = settings.steel === undefined ? 0x59657a : settings.steel;
    var lamp = settings.lamp || [1.7, 1.1, 0.5];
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
        solid.add(box(THREE, 0.05, height, 0.05), steel, px, y, pz);
        lampIndex += 1;
        if (lampIndex % lampEvery === 0) glow.add(box(THREE, 0.07, 0.05, 0.07), lamp, px, y + height, pz);
      }
      var angle = Math.atan2(dx, dz);
      solid.add(box(THREE, 0.04, 0.04, length), steel, (a[0] + b[0]) / 2, y + height, (a[1] + b[1]) / 2, angle);
      solid.add(box(THREE, 0.03, 0.03, length), steel, (a[0] + b[0]) / 2, y + height * 0.55, (a[1] + b[1]) / 2, angle);
    }
  }

  /* 台阶：自 (x, z) 沿 toward（+1 向前 / -1 向后）从 yTop 降到 yBottom，踏步边缘嵌一道光带。 */
  function addStairs(THREE, solid, glow, x, z, width, yTop, yBottom, steps, depth, toward, options) {
    var settings = options || {};
    var concrete = settings.concrete === undefined ? 0x44536c : settings.concrete;
    var edge = settings.edge || [0.45, 1.5, 1.9];
    var rise = (yTop - yBottom) / steps;
    for (var index = 0; index < steps; index += 1) {
      solid.add(box(THREE, width, yTop - yBottom - index * rise, depth), concrete, x, yBottom, z + toward * (index + 0.5) * depth);
      glow.add(box(THREE, width * 0.9, 0.02, 0.03), edge, x, yTop - index * rise - 0.01, z + toward * (index + 1) * depth);
    }
  }

  /* 状态发光件：颜色与强度由地图按进度状态驱动；emissive 预乘以进入泛光。 */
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

  /* ---------- 区域装配件：三大区域共用的小件 ----------
     曙光港区、系统中枢与暗潮深渊曾各自复制这些小件，差别只在色板、支架形态与细分数；这里带参数统一提供。
     host = { group, textures, aoExclude, materials? }：区域交进自己的组、待释放贴图列表、不参与环境光遮蔽的网格列表
     （以及流体管道的材质列表），装配件只往里登记，不持有区域状态；动态件（广告牌轮播、旗面飘动）返回记录，由区域的 update 驱动。 */

  /* 两点之间的方截面杆件，登记为可直接 addPart 的带色零件。 */
  function strutPart(THREE, a, b, thickness, color) {
    var piece = strut(THREE, a, b, thickness);
    return { geometry: piece.geometry, matrix: piece.matrix, color: color };
  }

  /* 沿 Catmull-Rom 样条的管子（静态管线与流体管道共用）：points 为 [x, y, z] 数组；默认细管 0.05、24 段。 */
  function pipe(THREE, points, radius, segments) {
    var curve = new THREE.CatmullRomCurve3(points.map(function (point) { return new THREE.Vector3(point[0], point[1], point[2]); }), false, "catmullrom", 0.2);
    return new THREE.TubeGeometry(curve, segments || 24, radius || 0.05, 6, false);
  }

  /* 流体管道：贴滚动脉冲贴图（style.texture）的发光管；材质登记进 host.materials，区域的 update 推动贴图偏移。
     style: { color, radius, segments, base, glow, intensity, roughness, texture }。 */
  function flowPipe(THREE, host, points, style) {
    var material = new THREE.MeshStandardMaterial({
      color: style.base, map: style.texture, emissive: new THREE.Color(style.color).multiplyScalar(style.glow), emissiveMap: style.texture,
      emissiveIntensity: style.intensity, roughness: style.roughness, metalness: 0.3, flatShading: true
    });
    var tube = new THREE.Mesh(pipe(THREE, points, style.radius, style.segments), material);
    tube.castShadow = true;
    host.group.add(tube);
    host.materials.push(material);
    return tube;
  }

  /* 信号灯泡：update 时由 blink 驱动明暗（color 为 [r, g, b]，受 HDR_MAX 夹限）。 */
  function bulb(THREE, color, radius) {
    var size = radius || 0.07;
    var light = hdrColor(color);
    return new THREE.Mesh(cylinder(THREE, size, size, 0.07, 6), new THREE.MeshBasicMaterial({ color: new THREE.Color(light[0], light[1], light[2]) }));
  }

  function blink(lamp, color, t, phase) {
    var light = hdrColor(color);
    lamp.material.color.setRGB(light[0], light[1], light[2]);
    if (Math.sin(t * 2.4 + phase) < 0.2) lamp.material.color.multiplyScalar(0.08);
  }

  /* 警示条纹：沿 x 从 fromX 到 toX 交替铺深（dark）浅（light）色小块；给了 random 与 coverage 时随机缺段（残破）。 */
  function hazardStrip(THREE, solid, spec) {
    for (var x = spec.fromX; x < spec.toX; x += 0.44) {
      if (spec.random && spec.random() > spec.coverage) continue;
      solid.add(box(THREE, 0.4, 0.02, 0.12), Math.round((x - spec.fromX) / 0.44) % 2 ? spec.dark : spec.light, x + 0.2, spec.y, spec.z);
    }
  }

  /* 贴地的雾片 / 光幕：不写深度、不受雾影响，排除出环境光遮蔽。 */
  function sheet(THREE, host, texture, color, opacity, w, d, x, y, z) {
    var mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, d), new THREE.MeshBasicMaterial({ map: texture, color: color, transparent: true, opacity: opacity, depthWrite: false, side: THREE.DoubleSide, fog: false }));
    mesh.geometry.rotateX(-Math.PI / 2);
    mesh.position.set(x, y, z);
    mesh.renderOrder = 2;
    host.group.add(mesh);
    host.aoExclude.push(mesh);
    return mesh;
  }

  /* 广告牌：画布贴图的加色屏幕 + 切角边框 + 支架。spec: { x, y, z, rotationY, width, height, designs, opacity, frameColor, backdrop,
     mount }，backdrop 是画布底色（区域色板），mount 为 { kind: "bracket", color, height, roughness, metalness } 或
     { kind: "posts", color, spread, height, roughness, metalness }。返回动态记录（画面由 drawBillboard 轮播，翻页节奏由区域驱动）。
      色彩锚点（规格 #86 §2，V3-T03）：spec.anchor 为真时是另一类牌——不透明的自发光色块面板（不轮播），材质倍率 spec.hdr
      把牌面顶点色推进高动态范围、进入泛光，仍受 HDR_MAX 夹限；牌面由 drawBillboard 按 design.solid 画成满幅高饱和色块。 */
  function billboard(THREE, host, spec) {
    var canvas = document.createElement("canvas");
    canvas.width = 256;
    canvas.height = 128;
    var context = canvas.getContext("2d");
    var texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    host.textures.push(texture);
    var rotationY = spec.rotationY;
    var gain = Math.min(HDR_MAX, spec.hdr === undefined ? 2 : spec.hdr);
    var screen = new THREE.Mesh(new THREE.PlaneGeometry(spec.width, spec.height), spec.anchor
      ? new THREE.MeshBasicMaterial({ map: texture, color: new THREE.Color(gain, gain, gain), toneMapped: true, fog: true, side: THREE.DoubleSide })
      : new THREE.MeshBasicMaterial({ map: texture, transparent: true, opacity: spec.opacity, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, color: new THREE.Color(1.6, 1.6, 1.6) }));
    screen.rotation.y = rotationY;
    screen.position.set(spec.x + Math.sin(rotationY) * 0.09, spec.y, spec.z + Math.cos(rotationY) * 0.09);
    screen.renderOrder = 3;
    host.group.add(screen);
    var frame = new THREE.Mesh(beveledBox(THREE, spec.width + 0.12, spec.height + 0.12, 0.06, 0.02), new THREE.MeshStandardMaterial({ color: spec.frameColor, roughness: 0.6, metalness: 0.5 }));
    frame.rotation.y = rotationY;
    frame.position.set(spec.x - Math.sin(rotationY) * 0.04, spec.y - (spec.height + 0.12) / 2, spec.z - Math.cos(rotationY) * 0.04);
    frame.castShadow = true;
    host.group.add(frame);
    var mount = spec.mount;
    var footY = spec.y - spec.height / 2 - (mount.height || 0) / 2;
    /* wall：牌面直接贴在墙面上，没有支架（材质也不建）。 */
    var mountMaterial = mount.kind === "wall" ? null : new THREE.MeshStandardMaterial({ color: mount.color, roughness: mount.roughness, metalness: mount.metalness });
    if (mount.kind === "posts") {
      /* 双柱：沿牌面横向错开 ±spread，顶端顶住牌底。 */
      [-mount.spread, mount.spread].forEach(function (offset) {
        var post = new THREE.Mesh(box(THREE, 0.06, mount.height, 0.06), mountMaterial);
        post.rotation.y = rotationY;
        post.position.set(spec.x - Math.sin(rotationY) * 0.05 + Math.cos(rotationY) * offset, footY, spec.z - Math.cos(rotationY) * 0.05 - Math.sin(rotationY) * offset);
        post.castShadow = true;
        host.group.add(post);
      });
    } else if (mount.kind !== "wall") {
      /* 单托架：牌底正中下方再留 0.3 的间隙。 */
      var bracket = new THREE.Mesh(box(THREE, 0.06, mount.height, 0.06), mountMaterial);
      bracket.rotation.y = rotationY;
      bracket.position.set(spec.x - Math.sin(rotationY) * 0.05, footY - 0.3, spec.z - Math.cos(rotationY) * 0.05);
      host.group.add(bracket);
    }
    host.aoExclude.push(screen);
    return { screen: screen, context: context, texture: texture, designs: spec.designs, index: -1, next: 0, flip: -1, backdrop: spec.backdrop };
  }

  var BILLBOARD_FONT = '700 34px "Microsoft YaHei", "PingFang SC", "Noto Sans SC", sans-serif';
  var BILLBOARD_SUB_FONT = '500 20px Rajdhani, "Microsoft YaHei", sans-serif';
  /* 把第 index 幅设计画到广告牌画布上：底色、描边、标题、副标题与扫描线。色彩锚点的牌面（design.solid）另走 drawAnchorFace。 */
  function drawBillboard(board, index) {
    var context = board.context;
    var design = board.designs[index];
    context.clearRect(0, 0, 256, 128);
    if (design.solid) {
      drawAnchorFace(context, design);
      board.texture.needsUpdate = true;
      return;
    }
    context.fillStyle = board.backdrop;
    context.fillRect(0, 0, 256, 128);
    context.strokeStyle = design.color;
    context.lineWidth = 4;
    context.strokeRect(6, 6, 244, 116);
    context.font = BILLBOARD_FONT;
    context.textAlign = "center";
    context.textBaseline = "middle";
    context.shadowColor = design.color;
    context.shadowBlur = 18;
    context.fillStyle = design.color;
    context.fillText(design.title, 128, 50);
    context.shadowBlur = 8;
    context.font = BILLBOARD_SUB_FONT;
    context.fillText(design.subtitle, 128, 92);
    context.shadowBlur = 0;
    context.fillStyle = "rgba(0, 0, 0, 0.35)";
    for (var line = 0; line < 128; line += 4) context.fillRect(0, line, 256, 1.5);
    board.texture.needsUpdate = true;
  }

  /* 色彩锚点的牌面（规格 #86 §2「广告牌高亮」，V3-T03）：满幅高饱和色块——牌面本身就是该区的色彩身份（曙光偏橙 / 中枢偏青绿 /
      深渊偏品红），是画面里的负空间所衬托的人造光。叠几道半透明的暗色斜纹，让牌面读得出是一块板而不是一片平涂的色；
      四周一道亮色细边。不加文字：锚点的职责是颜色，不是信息。 */
  function drawAnchorFace(context, design) {
    context.fillStyle = design.color;
    context.fillRect(0, 0, 256, 128);
    context.fillStyle = "rgba(0, 0, 0, 0.3)";
    for (var x = -80; x < 256; x += 96) {
      context.beginPath();
      context.moveTo(x, 128);
      context.lineTo(x + 48, 0);
      context.lineTo(x + 80, 0);
      context.lineTo(x + 32, 128);
      context.closePath();
      context.fill();
    }
    context.strokeStyle = "rgba(255, 255, 255, 0.9)";
    context.lineWidth = 4;
    context.strokeRect(4, 4, 248, 120);
  }

  /* 色彩锚点（规格 #86 §2「广告牌高亮」，V3-T03）：一块高饱和自发光广告牌 + 一盏同色点光源。牌面是本区的色彩身份；点光源把颜色
      泼到周围的墙面与地面上（暗部是留给它的负空间），并登记为水面霓虹源（host.lights：区域把它并入 waterLights，投影层在水面
      镜面点铺倒影光带）。牌面 HDR 倍率 spec.hdr（默认 2）受 HDR_MAX 夹限。物理光照下点光源的辐照度按坎德拉 / 距离衰减，
      要压过环境光（半球光 0.85 + 主光）才看得见泼色：默认 5 cd（此前地标旁的霓虹点光源只有 0.45–0.9，只够添一分色）；
      倒影光带另记一个温和的强度（spec.reflection，默认 1），不跟坎德拉走。spec: { x, y, z, rotationY, width, height, color,
      frameColor, mount, hdr?, intensity?, distance?, reflection?, light? }。spec.light 为 false 时不建点光源（低档：点光源按片元计价，
      只留自发光牌面与倒影光带），仍登记为水面霓虹源。返回 { object（牌面网格，投影层据此投影牌心）, color, light（点光源或 null） }。 */
  function colorAnchor(THREE, host, spec) {
    var board = billboard(THREE, host, {
      x: spec.x, y: spec.y, z: spec.z, rotationY: spec.rotationY, width: spec.width, height: spec.height,
      designs: [{ color: spec.color, solid: true }], anchor: true, hdr: spec.hdr, frameColor: spec.frameColor, mount: spec.mount
    });
    drawBillboard(board, 0);
    var color = new THREE.Color(spec.color);
    var intensity = spec.intensity === undefined ? 5 : spec.intensity;
    var distance = spec.distance === undefined ? 8 : spec.distance;
    var light = null;
    if (spec.light !== false) {
      light = new THREE.PointLight(color, intensity, distance, 1.6);
      light.position.set(spec.x + Math.sin(spec.rotationY) * 0.8, spec.y - spec.height * 0.3, spec.z + Math.cos(spec.rotationY) * 0.8);
      host.group.add(light);
    }
    if (host.lights) host.lights.push([spec.x + Math.sin(spec.rotationY) * 0.8, spec.y - spec.height * 0.3, spec.z + Math.cos(spec.rotationY) * 0.8, color.getHex(), spec.reflection === undefined ? 1 : spec.reflection, distance]);
    return { object: board.screen, color: color.getHex(), light: light };
  }

  /* 色彩锚点套件（三区共用）：登记表与放置函数，区域不再各写一份 anchor() 与两张表。host 是区域的 { group, textures, aoExclude }；
     settings.anchorLights 为 false（低档）时不建点光源；defaults 是该区的色板、支架与灯的默认值（color / frameColor / mount / hdr /
     intensity / distance / reflection），place(spec) 按 colorAnchor 的规格再放一块牌，规格里的键覆盖默认值。
     返回 { anchors（登记表：投影层据此投影牌心，也是盏数的账）, lights（倒影登记，regionExports 并入 waterLights）, place }。 */
  function anchorKit(THREE, host, settings, defaults) {
    var anchors = [];
    var lights = [];
    var anchorHost = { group: host.group, textures: host.textures, aoExclude: host.aoExclude, lights: lights };
    return {
      anchors: anchors,
      lights: lights,
      place: function (spec) {
        anchors.push(colorAnchor(THREE, anchorHost, Object.assign({ light: settings.anchorLights !== false }, defaults, spec)));
      }
    };
  }

  /* 区域交给投影层的公开结果（三区同一份）：城市光云（dynamics.clouds）、色彩锚点的登记表与其中建了点光源的盏数、水面霓虹源
     ——区域的霓虹点光源与锚点的倒影登记，规格同为 [x, y, z, color, 强度, 距离]（强度对霓虹源是坎德拉，对锚点是倒影光带的
     强度，不跟坎德拉走）——与水面高度。kit 是 anchorKit 的返回。 */
  function regionExports(dynamics, kit, neonLights, waterLevel) {
    return {
      clouds: dynamics.clouds,
      colorAnchors: kit.anchors,
      anchorLights: kit.anchors.filter(function (entry) { return !!entry.light; }).length,
      waterLights: neonLights.concat(kit.lights).map(function (spec) { return { position: [spec[0], spec[1], spec[2]], color: spec[3], intensity: spec[4] }; }),
      waterLevel: waterLevel
    };
  }

  /* 旗：细杆 + 双面旗面（旗面顶点动画由区域的 update 驱动）。spec: { x, y, z, color, poleHeight }，
     palette: { pole, poleRoughness, poleMetalness, clothRoughness, clothGlow }。返回 { mesh, base }。 */
  function flag(THREE, host, spec, palette) {
    var pole = new THREE.Mesh(cylinder(THREE, 0.022, 0.03, spec.poleHeight, 5), new THREE.MeshStandardMaterial({ color: palette.pole, roughness: palette.poleRoughness, metalness: palette.poleMetalness }));
    pole.position.set(spec.x, spec.y, spec.z);
    pole.castShadow = true;
    host.group.add(pole);
    var geometry = new THREE.PlaneGeometry(0.72, 0.44, 8, 5);
    geometry.translate(0.36, 0, 0);
    var cloth = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color: spec.color, roughness: palette.clothRoughness, metalness: 0, side: THREE.DoubleSide, emissive: new THREE.Color(spec.color).multiplyScalar(palette.clothGlow) }));
    cloth.position.set(spec.x, spec.y + spec.poleHeight - 0.26, spec.z);
    cloth.castShadow = true;
    host.group.add(cloth);
    return { mesh: cloth, base: geometry.attributes.position.array.slice() };
  }

  /* 城市光云的径向渐变（规格 #86 §5）：中心不透明，向外柔和衰减到全透明——云的边缘不再是有硬边的多面体轮廓。
     贴图只带 alpha 灰度，颜色由各区材质的 color（色编码）染上；圆片（CircleGeometry）的 UV 正好把贴图中心放在
     圆心、贴图边缘贴着圆周。 */
  function cloudTexture(THREE) {
    return canvasTexture(THREE, 128, 128, function (context, width, height) {
      var gradient = context.createRadialGradient(width / 2, height / 2, 0, width / 2, height / 2, width / 2);
      gradient.addColorStop(0, "rgba(255,255,255,1)");
      gradient.addColorStop(0.35, "rgba(255,255,255,0.78)");
      gradient.addColorStop(0.7, "rgba(255,255,255,0.28)");
      gradient.addColorStop(1, "rgba(255,255,255,0)");
      context.fillStyle = gradient;
      context.fillRect(0, 0, width, height);
    });
  }

  /* 城市光云（规格 #86 §5，GLOSSARY「城市光云」）：悬浮在区域上空、被该区人造光染色的半透明云层。
     此前是压扁的二十面体配受光材质：本体背对主光，半透明又透出被遮蔽压黑的水面，渲染成边缘生硬的黑团。
     这里改为不受光（MeshBasicMaterial 自发光，云永远是亮的），按区域色编码染色（spec.color），边缘用径向渐变贴图
     （spec.texture）柔和衰减；三层错位叠放的水平圆片叠出体积。仍投影（spec.shadow）：圆片的几何轮廓就是云的轮廓，
     阴影贴图按它绘制——不用 alphaTest，那会把云的柔边重新切成硬边。云是透明件，登记进 host.aoExclude（环境光遮蔽
     只按不透明几何计算）。spec: { texture, color, position: [x, y, z], size: [宽, 厚, 深], rotation, shadow, opacity? }，
     返回 { mesh, discs }，mesh 是整朵云的组，漂移由区域的 update 推动它的 position。 */
  function cityCloud(THREE, host, spec) {
    var group = new THREE.Group();
    group.position.set(spec.position[0], spec.position[1], spec.position[2]);
    group.rotation.y = spec.rotation || 0;
    var material = new THREE.MeshBasicMaterial({
      map: spec.texture, color: spec.color, transparent: true, opacity: spec.opacity === undefined ? 0.55 : spec.opacity, depthWrite: false
    });
    var geometry = new THREE.CircleGeometry(1, 20);
    geometry.rotateX(-Math.PI / 2);
    /* 每层：[相对尺寸, 相对高度, 相对错位, 错位方向（弧度）]——上层更小、更高、略偏，叠出体积感。 */
    var lobes = [[1, 0, 0, 0], [0.78, 0.45, 0.14, 0.4], [0.55, 0.9, 0.26, 0.8]];
    var discs = lobes.map(function (lobe) {
      var disc = new THREE.Mesh(geometry, material);
      disc.scale.set(spec.size[0] * lobe[0], 1, spec.size[2] * lobe[0]);
      disc.position.set(spec.size[0] * lobe[2] * Math.cos(lobe[3]), spec.size[1] * lobe[1], spec.size[0] * lobe[2] * Math.sin(lobe[3]));
      disc.castShadow = !!spec.shadow;
      group.add(disc);
      host.aoExclude.push(disc);
      return disc;
    });
    host.group.add(group);
    return { mesh: group, discs: discs };
  }

  /* 城市光云的漂移（三区同一公式）：每朵云沿 x 轴在 x0 两侧各 CLOUD_DRIFT_SPAN / 2 单位的区间里循环漂移，t = 0 落在原位（x0）——
     减少动态效果下 update(0) 反复调用，云停在各自区域的上空，而不是漂移区间里偏西的回绕点。clouds 是区域的 dynamics.clouds
     （{ mesh, speed, x0 }），由区域的 update 每帧调用。 */
  var CLOUD_DRIFT_SPAN = 40;
  function driftClouds(clouds, t) {
    clouds.forEach(function (cloud) {
      cloud.mesh.position.x = cloud.x0 + ((t * cloud.speed + CLOUD_DRIFT_SPAN / 2) % CLOUD_DRIFT_SPAN) - CLOUD_DRIFT_SPAN / 2;
    });
  }

  /* 霓虹倒影光带的贴图：沿长度方向自光源端（亮）向观众端衰减到透明，横向柔和收边，并按水面涟漪断成明暗相间的条带。 */
  function streakTexture(THREE) {
    return canvasTexture(THREE, 32, 128, function (context, width, height) {
      var along = context.createLinearGradient(0, 0, 0, height);
      along.addColorStop(0, "rgba(255,255,255,0.95)");
      along.addColorStop(0.45, "rgba(255,255,255,0.45)");
      along.addColorStop(1, "rgba(255,255,255,0)");
      context.fillStyle = along;
      context.fillRect(0, 0, width, height);
      context.globalCompositeOperation = "destination-in";
      var ripple = context.createLinearGradient(0, 0, 0, height);
      for (var band = 0; band <= 8; band += 1) ripple.addColorStop(band / 8, band % 2 ? "rgba(255,255,255,0.45)" : "rgba(255,255,255,1)");
      context.fillStyle = ripple;
      context.fillRect(0, 0, width, height);
      var across = context.createLinearGradient(0, 0, width, 0);
      across.addColorStop(0, "rgba(255,255,255,0)");
      across.addColorStop(0.5, "rgba(255,255,255,1)");
      across.addColorStop(1, "rgba(255,255,255,0)");
      context.fillStyle = across;
      context.fillRect(0, 0, width, height);
    });
  }

  /* 霓虹倒影光带（湿地反光，规格 #86 §6）：贴在水面上的加色渐变片。等距低多边形管线没有屏幕空间反射，点光源在
     低粗糙度水面上的镜面高光只是几粒碎面——用它表现霓虹落在水面、朝观众方向拉长的倒影。放在镜面点（光源关于
     水面的虚像沿视线回到水面处）上，自镜面点向观众方向延伸 length；颜色为光色 × hdr（受 HDR_MAX 夹限，可进泛光）。
     不写深度、加色混合，排除出环境光遮蔽。spec: { texture, color: [r, g, b], from: [x, y, z], to: [x, y, z], width, hdr }，
     返回网格；高度取 from 的 y（由调用方抬到水面波峰之上，否则会被起伏的水面自身挡住）。 */
  function lightStreak(THREE, host, spec) {
    var dx = spec.to[0] - spec.from[0];
    var dz = spec.to[2] - spec.from[2];
    var length = Math.sqrt(dx * dx + dz * dz);
    var geometry = new THREE.PlaneGeometry(1, 1);
    geometry.rotateX(-Math.PI / 2);
    var light = hdrColor([spec.color[0] * spec.hdr, spec.color[1] * spec.hdr, spec.color[2] * spec.hdr]);
    var mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({
      map: spec.texture, color: new THREE.Color(light[0], light[1], light[2]), transparent: true, depthWrite: false,
      blending: THREE.AdditiveBlending, fog: true
    }));
    /* 贴图的亮端在 v=1，rotateX(-π/2) 后 v=1 落在局部 -z：让局部 +z 指向观众方向，亮端便停在镜面点。 */
    mesh.scale.set(spec.width, 1, length);
    mesh.rotation.y = Math.atan2(dx, dz);
    mesh.position.set((spec.from[0] + spec.to[0]) / 2, spec.from[1], (spec.from[2] + spec.to[2]) / 2);
    mesh.renderOrder = 1;
    host.group.add(mesh);
    if (host.aoExclude) host.aoExclude.push(mesh);
    return mesh;
  }

  /* 把收集器装成一座地标：合并网格 + 广场 + 状态发光件 → 包围盒 → 与图元地标共用的投影层字段。
     parts: { solid, glow, apron, structures, extra?, fx?, update?, applyState?, aoExclude?, material?, ringRadius?, ringY?, bottom?, floating? }。
     extra 为计入包围盒、不随状态着色的网格或子组（悬浮平台、机械臂的关节层级）；fx 为不计入包围盒、不随状态着色的特效网格
     （光柱、全息屏）；update(now) 与 applyState(state) 由地图的动画循环与 DOM 对表调用。 */
  function finishLandmark(THREE, level, parts) {
    var group = new THREE.Group();
    var solid = parts.solid.build(THREE, solidMaterial(THREE, parts.material));
    solid.castShadow = true;
    solid.receiveShadow = true;
    group.add(solid);
    var glow = parts.glow.build(THREE, glowMaterial(THREE, 0.9));
    group.add(glow);
    group.add(parts.apron);
    parts.structures.forEach(function (mesh) { group.add(mesh); });
    (parts.extra || []).forEach(function (object) { group.add(object); });
    /* 特效网格可能挂在子组（如悬浮体）之下：算包围盒前先摘下，算完再放回，标签锚点与轮廓环只看建筑本体。 */
    var detached = (parts.fx || []).map(function (mesh) { var parent = mesh.parent; if (parent) parent.remove(mesh); return { mesh: mesh, parent: parent }; });
    group.updateMatrixWorld(true);
    var hullBox = new THREE.Box3().setFromObject(group);
    detached.forEach(function (entry) { (entry.parent || group).add(entry.mesh); });
    var item = {
      level: level, group: group, top: parts.apron, structures: parts.structures, hullBox: hullBox,
      /* 取景包围盒与包围盒同源：不含特效网格，光柱与烟羽不会把区域取景撑大。 */
      frameBox: hullBox.clone(),
      bottom: parts.bottom || 0, ringRadius: parts.ringRadius || 3.1, ringY: parts.ringY === undefined ? 0.1 : parts.ringY,
      floating: !!parts.floating
    };
    if (parts.update) item.update = parts.update;
    if (parts.applyState) item.applyState = parts.applyState;
    if (parts.aoExclude) item.aoExclude = parts.aoExclude;
    /* 与图元地标共用的投影层字段：标签、轮廓环与徽记由地图的投影层填充。 */
    item.phase = 0;
    item.label = null;
    item.labelEntry = null;
    item.ring = null;
    item.badgesKey = null;
    item.badgeMeshes = [];
    return item;
  }

  /* 默认值合并：返回一个新对象，defaults 中未被 options 覆盖的键补上（ES5，不依赖 Object.assign）。 */
  function withDefaults(options, defaults) {
    var merged = {};
    var key;
    for (key in defaults) if (Object.prototype.hasOwnProperty.call(defaults, key)) merged[key] = defaults[key];
    if (options) for (key in options) if (Object.prototype.hasOwnProperty.call(options, key)) merged[key] = options[key];
    return merged;
  }

  window.ZhiyuLowPoly = {
    rng: rng,
    range: range,
    pick: pick,
    chamferedRect: chamferedRect,
    planShape: planShape,
    extrude: extrude,
    beveledBox: beveledBox,
    lathe: lathe,
    cylinder: cylinder,
    box: box,
    quad: quad,
    matrix: matrix,
    merge: merge,
    kit: kit,
    kitGeometry: kitGeometry,
    offsetPolyline: offsetPolyline,
    tubeX: tubeX,
    solidMaterial: solidMaterial,
    roadMaterial: roadMaterial,
    glowMaterial: glowMaterial,
    canvasTexture: canvasTexture,
    softDot: softDot,
    ribbon: ribbon,
    sampleCurve: sampleCurve,
    mix: mix,
    faces: faces,
    polyGeometry: polyGeometry,
    wedge: wedge,
    frustum: frustum,
    gable: gable,
    strut: strut,
    addWindows: addWindows,
    addRailing: addRailing,
    addStairs: addStairs,
    stateGlow: stateGlow,
    strutPart: strutPart,
    pipe: pipe,
    flowPipe: flowPipe,
    bulb: bulb,
    blink: blink,
    hazardStrip: hazardStrip,
    sheet: sheet,
    billboard: billboard,
    drawBillboard: drawBillboard,
    colorAnchor: colorAnchor,
    anchorKit: anchorKit,
    regionExports: regionExports,
    flag: flag,
    cloudTexture: cloudTexture,
    cityCloud: cityCloud,
    driftClouds: driftClouds,
    streakTexture: streakTexture,
    lightStreak: lightStreak,
    finishLandmark: finishLandmark,
    withDefaults: withDefaults
  };
}());
