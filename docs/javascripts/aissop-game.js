/* 《智域守望》静态站点入口；所有玩家数据只保存在本机浏览器。 */
(function () {
  "use strict";

  var currentScript = document.currentScript;
  var jsRoot = currentScript ? new URL("./", currentScript.src).href : "";
  var siteRoot = jsRoot ? new URL("../", jsRoot).href : "/courses-wiki/";
  var STORAGE_KEY = "zhiyu-watch:archive:v1";
  var ARCHIVE_VERSION = 1;
  var activeGame = null;
  var threePromise = null;

  function loadThree() {
    if (window.THREE) return Promise.resolve(window.THREE);
    if (!threePromise) {
      threePromise = new Promise(function (resolve, reject) {
        var script = document.createElement("script");
        script.src = jsRoot + "vendor/three.min.js";
        script.async = true;
        script.onload = function () { resolve(window.THREE); };
        script.onerror = function () {
          threePromise = null;
          reject(new Error("本地渲染组件不可用"));
        };
        document.head.appendChild(script);
      });
    }
    return threePromise;
  }

  function element(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function button(label, className, handler) {
    var node = element("button", className || "", label);
    node.type = "button";
    if (handler) node.addEventListener("click", handler);
    return node;
  }

  function freshArchive() {
    return window.ZhiyuEconomy.ensureState({
      version: ARCHIVE_VERSION,
      levelId: "terminal-rift",
      settings: { reducedMotion: false },
      coins: 0,
      best: { correct: 0, stars: 0, perfect: false, attempts: 0 },
      draft: null,
      rngState: 1831565813,
      lastQuestionOrder: [],
      settledAttempts: []
    });
  }

  function readArchive() {
    var raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    try {
      var value = JSON.parse(raw);
      if (!value || value.version !== ARCHIVE_VERSION) return null;
      return value;
    } catch (error) {
      return null;
    }
  }

  function validateArchive(value) {
    function require(condition, message) {
      if (!condition) throw new Error(message || "档案结构无效，未修改当前进度。");
    }
    require(value && typeof value === "object" && !Array.isArray(value));
    require(Number.isInteger(value.version), "档案版本无效，未修改当前进度。");
    require(value.version === ARCHIVE_VERSION, "未知档案版本，仅支持版本 1；未修改当前进度。");
    require(value.levelId === "terminal-rift");
    require(value.settings && typeof value.settings.reducedMotion === "boolean");
    require(Number.isInteger(value.coins) && value.coins >= 0);
    require(Number.isInteger(value.rngState) && value.rngState >= 0 && value.rngState <= 4294967295);
    var best = value.best;
    require(best && Number.isInteger(best.correct) && best.correct >= 0 && best.correct <= 10);
    require(Number.isInteger(best.stars) && best.stars >= 0 && best.stars <= 3);
    require(Number.isInteger(best.attempts) && best.attempts >= 0);
    require(typeof best.perfect === "boolean");
    require(Array.isArray(value.lastQuestionOrder) && (value.lastQuestionOrder.length === 0 || value.lastQuestionOrder.length === 10));
    require(Array.isArray(value.settledAttempts) && value.settledAttempts.every(function (id) { return typeof id === "string" && id; }));
    require(new Set(value.settledAttempts).size === value.settledAttempts.length);

    function validOrder(order) {
      if (!Array.isArray(order) || order.length !== 10 || new Set(order).size !== 10) return false;
      return order.every(function (id) { return typeof id === "string" && /^[a-z0-9-]+$/.test(id); });
    }
    if (value.lastQuestionOrder.length) require(validOrder(value.lastQuestionOrder));
    if (value.draft !== null) {
      var draft = value.draft;
      require(draft && typeof draft === "object" && typeof draft.id === "string" && draft.id);
      require(Number.isInteger(draft.seed) && draft.seed >= 0 && draft.seed <= 4294967295);
      require(validOrder(draft.questionOrder));
      require(typeof draft.assisted === "boolean");
      require(Number.isInteger(draft.currentIndex) && draft.currentIndex >= 0 && draft.currentIndex <= 9);
      require(draft.optionOrder && typeof draft.optionOrder === "object");
      require(draft.answers && typeof draft.answers === "object" && !Array.isArray(draft.answers));
      draft.questionOrder.forEach(function (id) {
        var options = draft.optionOrder[id];
        require(Array.isArray(options) && options.length === 4);
        require(options.slice().sort().join(",") === "0,1,2,3");
      });
      Object.keys(draft.answers).forEach(function (id) {
        require(draft.questionOrder.indexOf(id) >= 0);
        require(Number.isInteger(draft.answers[id]) && draft.answers[id] >= 0 && draft.answers[id] <= 3);
      });
    }
    return value;
  }

  function nextRandom(state) {
    var value = (state.rngState >>> 0) || 1831565813;
    value ^= value << 13;
    value ^= value >>> 17;
    value ^= value << 5;
    state.rngState = value >>> 0;
    return state.rngState / 4294967296;
  }

  function shuffled(items, state) {
    var result = items.slice();
    for (var index = result.length - 1; index > 0; index -= 1) {
      var target = Math.floor(nextRandom(state) * (index + 1));
      var temporary = result[index];
      result[index] = result[target];
      result[target] = temporary;
    }
    return result;
  }

  function sameOrder(left, right) {
    return left.length === right.length && left.every(function (value, index) { return value === right[index]; });
  }

  function Game(root) {
    this.root = root;
    this.screen = root.querySelector("[data-game-screen]");
    this.frame = root.querySelector("[data-game-frame]");
    this.stage = root.querySelector("[data-game-stage]");
    this.modal = root.querySelector("[data-game-modal]");
    this.state = window.ZhiyuEconomy.ensureState(readArchive());
    this.modalReturnFocus = null;
    this.resizeHandler = this.resize.bind(this);
    this.keyHandler = this.onKeyDown.bind(this);
  }

  Game.prototype.mount = function () {
    document.body.classList.add("zg-active");
    window.addEventListener("resize", this.resizeHandler);
    document.addEventListener("keydown", this.keyHandler);
    this.applySettings();
    this.resize();
    if (this.state) this.save();
    this.showMenu();
  };

  Game.prototype.clearScreen = function () {
    this.destroyMap();
    this.intelLoadToken = (this.intelLoadToken || 0) + 1;
    this.trialLoadToken = (this.trialLoadToken || 0) + 1;
    this.screen.textContent = "";
  };

  Game.prototype.destroy = function () {
    window.removeEventListener("resize", this.resizeHandler);
    document.removeEventListener("keydown", this.keyHandler);
    document.body.classList.remove("zg-active");
    this.closeModal(false);
    this.clearScreen();
  };

  Game.prototype.save = function () {
    if (!this.state) return;
    window.ZhiyuEconomy.ensureState(this.state);
    localStorage.setItem(STORAGE_KEY, JSON.stringify(this.state));
  };

  Game.prototype.resize = function () {
    var narrow = window.innerWidth <= 700;
    this.root.classList.toggle("zg-narrow", narrow);
    if (narrow) {
      this.frame.style.width = "100%";
      this.frame.style.height = "100%";
      this.stage.style.transform = "none";
      return;
    }
    var scale = Math.min(window.innerWidth / 1600, window.innerHeight / 900);
    this.frame.style.width = 1600 * scale + "px";
    this.frame.style.height = 900 * scale + "px";
    this.stage.style.transform = "scale(" + scale + ")";
  };

  Game.prototype.onKeyDown = function (event) {
    if (event.key === "Escape" && this.modal.firstChild) {
      event.preventDefault();
      this.closeModal();
    }
  };

  Game.prototype.closeModal = function (restoreFocus) {
    this.modal.textContent = "";
    if (restoreFocus !== false && this.modalReturnFocus && this.modalReturnFocus.isConnected) {
      this.modalReturnFocus.focus();
    }
    this.modalReturnFocus = null;
  };

  Game.prototype.openModal = function (title, bodyText, actions, dialogName) {
    this.modalReturnFocus = document.activeElement;
    this.modal.textContent = "";
    var backdrop = element("div", "zg-modal-backdrop");
    var dialog = element("section", "zg-dialog");
    dialog.setAttribute("role", "dialog");
    dialog.setAttribute("aria-modal", "true");
    var heading = element("h2", "", title);
    heading.id = "zg-dialog-title";
    dialog.setAttribute("aria-labelledby", heading.id);
    if (dialogName) dialog.setAttribute("aria-label", dialogName);
    dialog.appendChild(heading);
    if (bodyText) dialog.appendChild(element("p", "", bodyText));
    var actionBox = element("div", "zg-dialog-actions");
    actions.forEach(function (action) { actionBox.appendChild(action); });
    dialog.appendChild(actionBox);
    backdrop.appendChild(dialog);
    this.modal.appendChild(backdrop);
    var firstButton = dialog.querySelector("button");
    if (firstButton) firstButton.focus();
  };

  Game.prototype.exportArchive = function () {
    if (!this.state) return;
    var link = document.createElement("a");
    link.href = "data:application/json;charset=utf-8," + encodeURIComponent(JSON.stringify(this.state, null, 2));
    link.download = "zhiyu-watch-terminal-rift-v1.json";
    document.body.appendChild(link);
    link.click();
    link.remove();
  };

  Game.prototype.applySettings = function () {
    var reduced = !!(this.state && this.state.settings && this.state.settings.reducedMotion);
    this.root.classList.toggle("zg-reduced-motion", reduced);
  };

  Game.prototype.showSettings = function () {
    var self = this;
    var done = button("完成", "zg-primary", function () { self.closeModal(false); self.showMenu(); });
    this.openModal("设置", "动态效果偏好会随冒险档案保存在本机。", [done], "设置");
    var label = element("label", "zg-setting-row");
    var input = document.createElement("input");
    input.type = "checkbox";
    input.setAttribute("aria-label", "减少动态效果");
    input.checked = !!(this.state && this.state.settings && this.state.settings.reducedMotion);
    input.addEventListener("change", function () {
      if (!self.state) self.state = freshArchive();
      self.state.settings.reducedMotion = input.checked;
      self.save();
      self.applySettings();
    });
    label.appendChild(input);
    label.appendChild(element("span", "", "减少动态效果"));
    var dialog = this.modal.querySelector(".zg-dialog");
    dialog.insertBefore(label, dialog.querySelector(".zg-dialog-actions"));
  };

  Game.prototype.confirmNewExpedition = function () {
    var self = this;
    var exportButton = button("导出旧档案", "", function () { self.exportArchive(); });
    var confirmButton = button("确认开启新的远征", "zg-danger", function () {
      localStorage.removeItem(STORAGE_KEY);
      self.state = null;
      self.applySettings();
      self.closeModal(false);
      self.showMenu();
    });
    var cancelButton = button("保留当前档案", "", function () { self.closeModal(); });
    this.openModal(
      "新的远征",
      "当前进度将被替换。可先导出旧档案，再确认开启新的远征。",
      [exportButton, confirmButton, cancelButton],
      "新的远征"
    );
  };

  Game.prototype.destroyMap = function () {
    this.mapToken = (this.mapToken || 0) + 1;
    if (this.mapCleanup) {
      var cleanup = this.mapCleanup;
      this.mapCleanup = null;
      cleanup();
    }
  };

  Game.prototype.renderSvgMap = function (host) {
    var ns = "http://www.w3.org/2000/svg";
    var svg = document.createElementNS(ns, "svg");
    svg.setAttribute("viewBox", "0 0 1200 640");
    svg.setAttribute("preserveAspectRatio", "xMidYMid slice");
    svg.setAttribute("role", "img");
    svg.setAttribute("aria-label", "浮空大陆矢量地图");
    function shape(tag, attributes) {
      var node = document.createElementNS(ns, tag);
      Object.keys(attributes).forEach(function (key) { node.setAttribute(key, attributes[key]); });
      svg.appendChild(node);
      return node;
    }
    shape("path", { d: "M0 500 Q260 390 520 500 T1200 430 V640 H0Z", fill: "#091a32" });
    shape("path", { d: "M0 530 Q300 420 600 530 T1200 480", fill: "none", stroke: "#28759b", "stroke-width": "3" });
    shape("path", { d: "M180 390 L400 280 L620 370 L850 210 L1080 300", fill: "none", stroke: "#54f4ff", "stroke-width": "5", "stroke-dasharray": "12 14", opacity: "0.55" });
    [[180, 390, "#54f4ff"], [400, 280, "#294f79"], [620, 370, "#294f79"], [850, 210, "#3b356a"], [1080, 300, "#3b356a"]].forEach(function (point) {
      shape("ellipse", { cx: point[0], cy: point[1] + 28, rx: 84, ry: 25, fill: point[2], opacity: "0.65" });
      shape("path", { d: "M" + (point[0] - 84) + " " + (point[1] + 28) + " L" + point[0] + " " + (point[1] + 112) + " L" + (point[0] + 84) + " " + (point[1] + 28) + "Z", fill: "#101d39" });
      shape("circle", { cx: point[0], cy: point[1], r: 14, fill: point[2], stroke: "#dfffff", "stroke-width": "3" });
    });
    host.appendChild(svg);
    this.mapCleanup = function () { host.remove(); };
  };

  Game.prototype.startThreeMap = function (THREE, host, canvas, context) {
    var self = this;
    var width = Math.max(host.clientWidth, 1);
    var height = Math.max(host.clientHeight, 1);
    var renderer = new THREE.WebGLRenderer({ canvas: canvas, context: context, antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    renderer.setSize(width, height, false);
    var scene = new THREE.Scene();
    scene.fog = new THREE.FogExp2(0x071022, 0.026);
    var aspect = width / height;
    var camera = new THREE.OrthographicCamera(-11 * aspect, 11 * aspect, 11, -11, 0.1, 120);
    camera.position.set(13, 15, 19);
    camera.lookAt(0, 0, 0);
    scene.add(new THREE.HemisphereLight(0x9aefff, 0x101126, 1.35));
    var keyLight = new THREE.DirectionalLight(0xa9c8ff, 1.2);
    keyLight.position.set(4, 12, 8);
    scene.add(keyLight);

    var water = new THREE.Mesh(
      new THREE.PlaneGeometry(60, 40),
      new THREE.MeshBasicMaterial({ color: 0x143e66, transparent: true, opacity: 0.18 })
    );
    water.rotation.x = -Math.PI / 2;
    water.position.y = -3;
    scene.add(water);

    function island(x, z, radius, color, height) {
      var group = new THREE.Group();
      var rock = new THREE.Mesh(
        new THREE.CylinderGeometry(radius, radius * 0.38, height, 7),
        new THREE.MeshStandardMaterial({ color: 0x142540, roughness: 0.82, metalness: 0.2 })
      );
      rock.position.y = -height / 2;
      group.add(rock);
      var top = new THREE.Mesh(
        new THREE.CylinderGeometry(radius * 0.96, radius, 0.3, 7),
        new THREE.MeshStandardMaterial({ color: color, emissive: color, emissiveIntensity: 0.22, roughness: 0.65 })
      );
      group.add(top);
      var tower = new THREE.Mesh(
        new THREE.ConeGeometry(radius * 0.2, radius * 0.9, 5),
        new THREE.MeshStandardMaterial({ color: 0x8af9ff, emissive: 0x38a6cc, emissiveIntensity: 0.7 })
      );
      tower.position.y = radius * 0.45;
      group.add(tower);
      group.position.set(x, 0, z);
      scene.add(group);
      return group;
    }
    island(-6, 1.5, 2.6, 0x36d9e8, 3.2);
    island(0, -2.5, 2.1, 0x294f79, 2.6);
    island(5.5, 1, 2.4, 0x463d79, 3.4);
    island(1, 5, 1.7, 0x294f79, 2.4);

    var route = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-6, 0.25, 1.5),
      new THREE.Vector3(-2.8, 0.4, -0.8),
      new THREE.Vector3(0, 0.3, -2.5),
      new THREE.Vector3(3.2, 0.4, -1),
      new THREE.Vector3(5.5, 0.3, 1)
    ]);
    scene.add(new THREE.Mesh(
      new THREE.TubeGeometry(route, 48, 0.07, 5, false),
      new THREE.MeshBasicMaterial({ color: 0x62eafa, transparent: true, opacity: 0.75 })
    ));
    var ring = new THREE.Mesh(
      new THREE.TorusGeometry(3.05, 0.07, 8, 64),
      new THREE.MeshBasicMaterial({ color: 0x8effff, transparent: true, opacity: 0.9 })
    );
    ring.rotation.x = Math.PI / 2;
    ring.position.set(-6, 0.4, 1.5);
    scene.add(ring);

    var positions = new Float32Array(90 * 3);
    for (var index = 0; index < 90; index += 1) {
      positions[index * 3] = (Math.random() - 0.5) * 30;
      positions[index * 3 + 1] = Math.random() * 10 - 1;
      positions[index * 3 + 2] = (Math.random() - 0.5) * 24;
    }
    var particleGeometry = new THREE.BufferGeometry();
    particleGeometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    scene.add(new THREE.Points(particleGeometry, new THREE.PointsMaterial({ color: 0x74dfff, size: 0.07, transparent: true, opacity: 0.6 })));

    var disposed = false;
    var playing = false;
    var frameId = 0;
    var reduced = !!(this.state && this.state.settings && this.state.settings.reducedMotion) || window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    function draw() {
      if (!disposed) renderer.render(scene, camera);
    }
    function loop() {
      if (!playing || disposed) return;
      draw();
      frameId = window.requestAnimationFrame(loop);
    }
    function play() {
      if (disposed || playing || document.hidden) return;
      playing = true;
      draw();
      if (!reduced) frameId = window.requestAnimationFrame(loop);
    }
    function pause() {
      playing = false;
      window.cancelAnimationFrame(frameId);
    }
    function visibility() {
      if (document.hidden) pause(); else play();
    }
    document.addEventListener("visibilitychange", visibility);
    var resizeObserver = new ResizeObserver(function (entries) {
      var box = entries[0].contentRect;
      if (!box.width || !box.height) return;
      var nextAspect = box.width / box.height;
      camera.left = -11 * nextAspect;
      camera.right = 11 * nextAspect;
      camera.updateProjectionMatrix();
      renderer.setSize(box.width, box.height, false);
      draw();
    });
    resizeObserver.observe(host);
    var intersectionObserver = new IntersectionObserver(function (entries) {
      if (entries[0].isIntersecting) play(); else pause();
    });
    intersectionObserver.observe(host);
    play();

    this.mapCleanup = function () {
      disposed = true;
      pause();
      document.removeEventListener("visibilitychange", visibility);
      resizeObserver.disconnect();
      intersectionObserver.disconnect();
      scene.traverse(function (object) {
        if (object.geometry) object.geometry.dispose();
        if (object.material) {
          var materials = Array.isArray(object.material) ? object.material : [object.material];
          materials.forEach(function (material) { material.dispose(); });
        }
      });
      renderer.dispose();
      renderer.forceContextLoss();
      host.remove();
      self.mapCleanup = null;
    };
  };

  Game.prototype.mountMap = function (field) {
    this.destroyMap();
    var token = this.mapToken;
    var self = this;
    var host = element("div", "zg-render-host");
    field.insertBefore(host, field.firstChild);
    var canvas = element("canvas", "zg-map-canvas");
    canvas.setAttribute("role", "img");
    canvas.setAttribute("aria-label", "浮空大陆立体地图");
    var context = null;
    try {
      var attributes = { alpha: true, antialias: true, powerPreference: "low-power" };
      context = canvas.getContext("webgl2", attributes) || canvas.getContext("webgl", attributes);
    } catch (error) {
      context = null;
    }
    if (!context) {
      this.renderSvgMap(host);
      return;
    }
    loadThree().then(function (THREE) {
      if (token !== self.mapToken || !host.isConnected || !THREE) return;
      try {
        host.appendChild(canvas);
        self.startThreeMap(THREE, host, canvas, context);
      } catch (error) {
        host.textContent = "";
        self.renderSvgMap(host);
      }
    }).catch(function () {
      if (token !== self.mapToken || !host.isConnected) return;
      host.textContent = "";
      self.renderSvgMap(host);
    });
  };

  Game.prototype.showNodeDetails = function () {
    this.state.levelId = "terminal-rift";
    this.save();
    var level = this.currentLevel();
    var old = this.stage.querySelector(".zg-node-detail");
    if (old) old.remove();
    var self = this;
    var details = element("aside", "zg-node-detail");
    details.setAttribute("aria-label", "节点详情");
    details.appendChild(element("span", "zg-eyebrow", "当前可进入"));
    details.appendChild(element("h3", "", "终端裂谷"));
    details.appendChild(element("p", "", "专题讲座 · 从 CLI 到 Agent"));
    var progress = level.best && level.best.attempts ? "历史最高 " + level.best.correct + " / 10 · 原始 " + level.best.stars + " 星" : "原始星级尚未建立，可直接进入试炼。";
    if (level.draft) progress = "检测到未交卷试炼，可继续当前进度。";
    details.appendChild(element("p", "zg-node-progress", progress));
    details.appendChild(button("进入情报站", "zg-primary", function () { self.showIntel(); }));
    details.appendChild(button(level.draft ? "继续试炼" : "开始试炼", "", function () { self.showTrial(); }));
    this.stage.querySelector(".zg-map-field").appendChild(details);
  };

  Game.prototype.showIntel = function (reference) {
    this.closeModal(false);
    this.clearScreen();
    var token = this.intelLoadToken;
    var self = this;
    var loading = element("section", "zg-screen zg-intel");
    loading.setAttribute("role", "region");
    loading.setAttribute("aria-label", "终端裂谷情报站");
    loading.appendChild(element("p", "zg-loading", "正在接收情报…"));
    this.screen.appendChild(loading);
    window.ZhiyuIntel.load().then(function (model) {
      if (token !== self.intelLoadToken || !self.root.isConnected) return;
      self.intel = model;
      self.intelIndex = reference ? window.ZhiyuIntel.findReference(model, reference) : 0;
      self.renderIntel();
    }).catch(function () {
      if (token !== self.intelLoadToken || !self.root.isConnected) return;
      self.screen.textContent = "";
      var errorScreen = element("section", "zg-screen zg-intel");
      errorScreen.setAttribute("role", "region");
      errorScreen.setAttribute("aria-label", "终端裂谷情报站");
      errorScreen.appendChild(element("h2", "", "情报接收中断"));
      errorScreen.appendChild(element("p", "", "信号暂时不可用，可在本窗口重试。"));
      errorScreen.appendChild(button("重新接收", "zg-primary", function () { self.showIntel(reference); }));
      errorScreen.appendChild(button("返回地图", "", function () { self.showMap(); }));
      self.screen.appendChild(errorScreen);
    });
  };

  Game.prototype.renderIntel = function () {
    this.screen.textContent = "";
    var self = this;
    var page = this.intel.pages[this.intelIndex];
    var intelState = window.ZhiyuEconomy.visitIntel(this.state, "terminal-rift", page.id);
    this.save();
    var screen = element("section", "zg-screen zg-intel");
    screen.setAttribute("role", "region");
    screen.setAttribute("aria-label", "终端裂谷情报站");
    var topbar = element("header", "zg-topbar");
    topbar.appendChild(element("div", "zg-brand-small", "终端裂谷 // 情报站"));
    var intelActions = element("div", "zg-topbar-actions");
    intelActions.appendChild(button("前往试炼", "zg-primary", function () { self.showTrial(); }));
    intelActions.appendChild(button("返回地图", "", function () { self.showMap(); }));
    topbar.appendChild(intelActions);
    screen.appendChild(topbar);
    var headingBox = element("div", "zg-intel-heading");
    headingBox.appendChild(element("h2", "", "终端裂谷 · 情报站"));
    headingBox.appendChild(element("p", "", page.sectionTitle + " · 情报页 " + (this.intelIndex + 1) + " / " + this.intel.pages.length + " · 当前区域子页 " + page.verticalIndex + " / " + page.verticalCount));
    screen.appendChild(headingBox);
    var article = element("article", "zg-intel-card");
    page.blocks.forEach(function (block) { article.appendChild(block); });
    screen.appendChild(article);
    var navigation = element("nav", "zg-intel-nav");
    navigation.setAttribute("aria-label", "情报翻页");
    var previous = button("上一页", "", function () {
      if (self.intelIndex > 0) {
        self.intelIndex -= 1;
        self.renderIntel();
      }
    });
    previous.disabled = this.intelIndex === 0;
    navigation.appendChild(previous);
    navigation.appendChild(element("span", "", page.id));
    var next = button("下一页", "zg-primary", function () {
      if (self.intelIndex < self.intel.pages.length - 1) {
        self.intelIndex += 1;
        self.renderIntel();
      }
    });
    next.disabled = this.intelIndex === self.intel.pages.length - 1;
    navigation.appendChild(next);
    screen.appendChild(navigation);
    if (this.intelIndex === this.intel.pages.length - 1) {
      var complete = button(intelState.rewardClaimed ? "情报已破译" : "完成破译", "zg-primary", function () {
        var award = window.ZhiyuEconomy.completeIntel(self.state, "terminal-rift");
        self.save();
        self.showMap(award.earned ? "情报首通 +" + award.earned + " 金币" : "本节点情报奖励已领取");
      });
      complete.disabled = intelState.rewardClaimed || !this.intel.pages.every(function (intelPage) {
        return intelState.visitedPages.indexOf(intelPage.id) >= 0;
      });
      screen.appendChild(complete);
    }
    this.screen.appendChild(screen);
  };

  Game.prototype.currentLevel = function () {
    return window.ZhiyuEconomy.getLevel(this.state, this.state.levelId || "terminal-rift");
  };

  Game.prototype.createDraft = function (questions) {
    var level = this.currentLevel();
    var order = shuffled(questions.map(function (question) { return question.id; }), this.state);
    if (sameOrder(order, level.lastQuestionOrder || [])) order.push(order.shift());
    var optionOrder = {};
    questions.forEach(function (question) {
      optionOrder[question.id] = shuffled(question.opts.map(function (_, index) { return index; }), this.state);
    }, this);
    var optionOrders = Object.keys(optionOrder).map(function (id) { return optionOrder[id]; });
    if (optionOrders.every(function (options) { return options.every(function (value, index) { return value === index; }); })) {
      optionOrder[order[0]].push(optionOrder[order[0]].shift());
    }
    var draft = {
      id: "try-" + Date.now().toString(36) + "-" + this.state.rngState.toString(36),
      seed: this.state.rngState,
      questionOrder: order,
      optionOrder: optionOrder,
      answers: {},
      assisted: false,
      clues: {},
      hiddenOptions: {},
      currentIndex: 0
    };
    level.lastQuestionOrder = order.slice();
    level.draft = draft;
    this.save();
    return draft;
  };

  Game.prototype.showTrial = function () {
    this.closeModal(false);
    this.clearScreen();
    if (!this.state) {
      this.state = freshArchive();
      this.save();
    }
    var token = this.trialLoadToken;
    var self = this;
    var loading = element("section", "zg-screen zg-trial");
    loading.setAttribute("role", "region");
    loading.setAttribute("aria-label", "终端裂谷试炼");
    loading.appendChild(element("p", "zg-loading", "正在组建 10 题试炼…"));
    this.screen.appendChild(loading);
    window.ZhiyuIntel.loadQuestions().then(function (questions) {
      if (token !== self.trialLoadToken || !self.root.isConnected) return;
      self.questions = questions;
      var level = self.currentLevel();
      if (!level.draft) self.createDraft(questions);
      self.trialIndex = Math.min(Math.max(level.draft.currentIndex || 0, 0), 9);
      self.renderTrial();
    }).catch(function () {
      if (token !== self.trialLoadToken || !self.root.isConnected) return;
      self.screen.textContent = "";
      var errorScreen = element("section", "zg-screen zg-trial");
      errorScreen.setAttribute("role", "region");
      errorScreen.setAttribute("aria-label", "终端裂谷试炼");
      errorScreen.appendChild(element("h2", "", "试炼信号中断"));
      errorScreen.appendChild(element("p", "", "题库未能完整校验，当前档案保持不变。"));
      errorScreen.appendChild(button("重新连接", "zg-primary", function () { self.showTrial(); }));
      errorScreen.appendChild(button("返回地图", "", function () { self.showMap(); }));
      self.screen.appendChild(errorScreen);
    });
  };

  Game.prototype.renderTrial = function () {
    this.screen.textContent = "";
    var self = this;
    var draft = this.currentLevel().draft;
    var questionId = draft.questionOrder[this.trialIndex];
    var question = this.questions.filter(function (item) { return item.id === questionId; })[0];
    if (!question) {
      this.showMap();
      return;
    }
    var screen = element("section", "zg-screen zg-trial");
    screen.setAttribute("role", "region");
    screen.setAttribute("aria-label", "终端裂谷试炼");
    var topbar = element("header", "zg-topbar");
    topbar.appendChild(element("div", "zg-brand-small", "终端裂谷 // 试炼"));
    topbar.appendChild(button("返回地图", "", function () { self.showMap(); }));
    screen.appendChild(topbar);
    var heading = element("div", "zg-trial-heading");
    heading.appendChild(element("h2", "", "恢复终端信号"));
    var answeredCount = Object.keys(draft.answers).length;
    var status = element("p", "", "第 " + (this.trialIndex + 1) + " / 10 题 · 已作答 " + answeredCount + " / 10");
    status.setAttribute("role", "status");
    status.setAttribute("aria-label", "试炼进度");
    heading.appendChild(status);
    screen.appendChild(heading);

    var tools = element("div", "zg-trial-tools");
    var clueUsed = draft.clues && draft.clues[question.id];
    var clueButton = button(clueUsed ? "本题线索已显示" : "使用线索卡（剩余 " + this.state.inventory.clue + "）", "", function () {
      window.ZhiyuEconomy.useClue(self.state, self.state.levelId, question);
      self.save();
      self.renderTrial();
    });
    clueButton.disabled = !!clueUsed || this.state.inventory.clue <= 0;
    tools.appendChild(clueButton);
    var solutionUsed = draft.hiddenOptions && draft.hiddenOptions[question.id];
    var solutionButton = button(solutionUsed ? "本题已隐藏 1 个错误项" : "使用 I 级解题卡（剩余 " + this.state.inventory.solution.I + "）", "", function () {
      window.ZhiyuEconomy.useSolutionOne(self.state, self.state.levelId, question);
      self.save();
      self.renderTrial();
    });
    solutionButton.disabled = !!solutionUsed || this.state.inventory.solution.I <= 0;
    tools.appendChild(solutionButton);
    if (draft.assisted) tools.appendChild(element("span", "zg-assisted", "本次将记录协助通关"));
    screen.appendChild(tools);
    if (clueUsed) {
      var hint = element("p", "zg-clue-hint", "原理提示：" + clueUsed);
      hint.setAttribute("role", "note");
      hint.setAttribute("aria-label", "原理提示");
      screen.appendChild(hint);
    }

    var fieldset = element("fieldset", "zg-question");
    fieldset.setAttribute("aria-label", "当前题目");
    var legend = element("legend", "", "信号片段 " + (this.trialIndex + 1));
    fieldset.appendChild(legend);
    fieldset.appendChild(element("h3", "zg-question-title", question.q));
    var options = element("div", "zg-options");
    var hiddenOptions = (draft.hiddenOptions && draft.hiddenOptions[question.id]) || [];
    draft.optionOrder[question.id].forEach(function (originalIndex, displayIndex) {
      if (hiddenOptions.indexOf(originalIndex) >= 0) return;
      var label = element("label", "zg-option");
      var input = document.createElement("input");
      input.type = "radio";
      input.name = "trial-answer";
      input.value = String(originalIndex);
      input.setAttribute("aria-label", question.opts[originalIndex]);
      input.checked = draft.answers[question.id] === originalIndex;
      input.addEventListener("change", function () {
        draft.answers[question.id] = originalIndex;
        self.save();
        status.textContent = "第 " + (self.trialIndex + 1) + " / 10 题 · 已作答 " + Object.keys(draft.answers).length + " / 10";
      });
      label.appendChild(input);
      var marker = element("span", "zg-option-marker", String.fromCharCode(65 + displayIndex));
      marker.setAttribute("aria-hidden", "true");
      label.appendChild(marker);
      label.appendChild(element("span", "zg-option-text", question.opts[originalIndex]));
      options.appendChild(label);
    });
    fieldset.appendChild(options);
    screen.appendChild(fieldset);

    var navigation = element("nav", "zg-trial-nav");
    navigation.setAttribute("aria-label", "试炼翻页");
    var previous = button("上一题", "", function () {
      if (self.trialIndex > 0) {
        self.trialIndex -= 1;
        draft.currentIndex = self.trialIndex;
        self.save();
        self.renderTrial();
      }
    });
    previous.disabled = this.trialIndex === 0;
    navigation.appendChild(previous);
    navigation.appendChild(element("span", "", "交卷前可往返修改，正误将在结算时统一揭示。"));
    if (this.trialIndex < 9) {
      navigation.appendChild(button("下一题", "zg-primary", function () {
        self.trialIndex += 1;
        draft.currentIndex = self.trialIndex;
        self.save();
        self.renderTrial();
      }));
    } else {
      navigation.appendChild(button("提交试炼", "zg-primary", function () { self.submitTrial(); }));
    }
    screen.appendChild(navigation);
    this.screen.appendChild(screen);
  };

  Game.prototype.submitTrial = function () {
    var level = this.currentLevel();
    var draft = level.draft;
    if (!draft) return;
    var unanswered = 10 - Object.keys(draft.answers).length;
    if (unanswered > 0) {
      var status = this.stage.querySelector("[aria-label='试炼进度']");
      if (status) status.textContent = "还有 " + unanswered + " 题未作答，可返回前面继续修改。";
      return;
    }
    var result = window.ZhiyuEconomy.settleTrial(this.state, this.state.levelId, draft, this.questions);
    if (!result) return;
    if (result.duplicate) {
      level.draft = null;
      this.save();
      this.showMap("该次试炼已经结算，未重复入账。");
      return;
    }
    this.save();
    this.lastResult = result;
    this.renderResult();
  };

  Game.prototype.renderResult = function () {
    this.clearScreen();
    var self = this;
    var result = this.lastResult;
    var screen = element("section", "zg-screen zg-result");
    screen.setAttribute("role", "region");
    screen.setAttribute("aria-label", "试炼结算");
    screen.setAttribute("aria-live", "polite");
    screen.appendChild(element("div", "zg-eyebrow", "终端裂谷 // 信号结算"));
    screen.appendChild(element("h2", "", "试炼结算"));
    var summary = element("div", "zg-result-summary");
    summary.appendChild(element("strong", "zg-result-score", "正确 " + result.correct + " / 10"));
    summary.appendChild(element("span", "zg-result-stars", "原始星级：" + result.stars + " 星（" + "★".repeat(result.stars) + "☆".repeat(3 - result.stars) + "）"));
    if (result.perfect) summary.appendChild(element("span", "zg-perfect-badge", "完美通关"));
    if (result.assisted) summary.appendChild(element("span", "zg-assisted-badge", "协助通关"));
    if (result.doubleApplied) summary.appendChild(element("span", "zg-double-badge", "双倍核心已生效"));
    summary.appendChild(element("span", "zg-reward", "本次金币 +" + result.earned));
    summary.appendChild(element("span", "zg-best", "历史最佳：" + result.best.correct + " / 10 · 原始 " + result.best.stars + " 星"));
    screen.appendChild(summary);
    screen.appendChild(element("h3", "zg-review-title", "卷后解析"));
    var review = element("div", "zg-review-list");
    result.details.forEach(function (detail, index) {
      var item = document.createElement("details");
      item.className = detail.passed ? "zg-review-item is-correct" : "zg-review-item is-wrong";
      if (index === 0 || !detail.passed) item.open = true;
      var summaryNode = document.createElement("summary");
      summaryNode.textContent = "第 " + detail.number + " 题 · " + (detail.passed ? "回答正确" : "回答错误") + " · " + detail.question.q;
      item.appendChild(summaryNode);
      item.appendChild(element("p", "", "你的选择：" + detail.question.opts[detail.selected]));
      item.appendChild(element("p", "", "正确答案：" + detail.question.opts[detail.question.a]));
      item.appendChild(element("p", "zg-explanation", "解析：" + detail.question.explain));
      var intelButton = button("回到相关情报", "", function () { self.showIntel(detail.question.intelRef); });
      intelButton.setAttribute("aria-label", "回到相关情报：" + detail.question.q);
      item.appendChild(intelButton);
      review.appendChild(item);
    });
    screen.appendChild(review);
    var actions = element("div", "zg-result-actions");
    actions.appendChild(button("再次挑战", "zg-primary", function () { self.showTrial(); }));
    actions.appendChild(button("返回地图", "", function () { self.showMap(); }));
    screen.appendChild(actions);
    this.screen.appendChild(screen);
  };

  Game.prototype.showShop = function () {
    this.closeModal(false);
    this.clearScreen();
    var self = this;
    var screen = element("section", "zg-screen zg-shop");
    screen.setAttribute("role", "region");
    screen.setAttribute("aria-label", "补给站");
    var topbar = element("header", "zg-topbar");
    topbar.appendChild(element("div", "zg-brand-small", "智域守望 // 补给站"));
    topbar.appendChild(button("返回地图", "", function () { self.showMap(); }));
    screen.appendChild(topbar);
    screen.appendChild(element("h2", "", "补给站"));
    screen.appendChild(element("p", "zg-shop-balance", "金币：" + this.state.coins));
    screen.appendChild(element("p", "zg-shop-note", "固定价格 · 每类道具包含所有等级最多持有 9 个。"));
    var grid = element("div", "zg-shop-grid");
    Object.keys(window.ZhiyuEconomy.catalog).forEach(function (itemId) {
      var item = window.ZhiyuEconomy.catalog[itemId];
      var count = window.ZhiyuEconomy.inventoryCount(self.state, item.family);
      var card = element("article", "zg-shop-item");
      card.appendChild(element("h3", "", item.name));
      card.appendChild(element("p", "", item.description));
      card.appendChild(element("strong", "zg-shop-price", item.price + " 金币"));
      card.appendChild(element("p", "zg-shop-stock", "持有 " + count + " / 9"));
      var buy = button("购买 " + item.name + " · " + item.price + " 金币", "zg-primary", function () {
        window.ZhiyuEconomy.purchase(self.state, itemId);
        self.save();
        self.showShop();
      });
      buy.disabled = count >= 9 || self.state.coins < item.price;
      card.appendChild(buy);
      if (itemId === "double-core") {
        var arm = button(self.state.doubleCorePending ? "双倍核心待发" : "激活双倍核心", "", function () {
          window.ZhiyuEconomy.armDoubleCore(self.state);
          self.save();
          self.showShop();
        });
        arm.disabled = self.state.doubleCorePending || self.state.inventory.doubleCore <= 0;
        card.appendChild(arm);
      }
      grid.appendChild(card);
    });
    screen.appendChild(grid);
    this.screen.appendChild(screen);
  };

  Game.prototype.showImportError = function (message) {
    this.pendingImport = null;
    var alert = this.stage.querySelector("[data-archive-alert]");
    if (alert) alert.textContent = message;
  };

  Game.prototype.readImport = function (file) {
    var self = this;
    if (!file) return;
    var reader = new FileReader();
    reader.onerror = function () { self.showImportError("档案读取失败，未修改当前进度。"); };
    reader.onload = function () {
      var value;
      try {
        value = JSON.parse(String(reader.result));
      } catch (error) {
        self.showImportError("档案损坏，无法解析 JSON；未修改当前进度。");
        return;
      }
      try {
        validateArchive(value);
      } catch (error) {
        self.showImportError(error.message);
        return;
      }
      self.pendingImport = value;
      var confirm = button("确认导入并替换", "zg-danger", function () {
        self.state = self.pendingImport;
        self.pendingImport = null;
        self.save();
        self.applySettings();
        self.closeModal(false);
        self.showArchive("导入完成，当前进度已替换。");
      });
      var cancel = button("取消导入", "", function () { self.pendingImport = null; self.closeModal(); });
      self.openModal(
        "导入冒险档案",
        "文件校验通过。只有确认后才会替换本机当前档案。",
        [confirm, cancel],
        "导入冒险档案"
      );
    };
    reader.readAsText(file, "utf-8");
  };

  Game.prototype.showArchive = function (notice) {
    this.closeModal(false);
    this.clearScreen();
    var self = this;
    var screen = element("section", "zg-screen zg-archive");
    screen.setAttribute("role", "region");
    screen.setAttribute("aria-label", "冒险档案");
    var topbar = element("header", "zg-topbar");
    topbar.appendChild(element("div", "zg-brand-small", "智域守望 // 冒险档案"));
    topbar.appendChild(button("返回主菜单", "", function () { self.showMenu(); }));
    screen.appendChild(topbar);
    var panel = element("div", "zg-archive-panel");
    panel.appendChild(element("h2", "", "冒险档案"));
    panel.appendChild(element("p", "", "版本 1 · 终端裂谷 · 仅保存在本机浏览器。"));
    var best = this.state && this.currentLevel().best;
    var bestText = best && best.attempts ? "历史最佳 " + best.correct + " / 10 · 原始 " + best.stars + " 星" : "尚未建立试炼记录";
    panel.appendChild(element("p", "zg-archive-best", bestText));
    panel.appendChild(element("p", "", "金币：" + (this.state ? this.state.coins : 0) + " · 星级与金币仅用于个人远征反馈。"));
    var exportButton = button("导出冒险档案", "zg-primary", function () { self.exportArchive(); });
    exportButton.disabled = !this.state;
    panel.appendChild(exportButton);
    var importLabel = element("label", "zg-file-label", "选择要导入的 JSON 档案");
    importLabel.setAttribute("for", "zg-archive-input");
    var input = document.createElement("input");
    input.id = "zg-archive-input";
    input.type = "file";
    input.accept = ".json,application/json";
    input.setAttribute("aria-label", "选择要导入的 JSON 档案");
    input.addEventListener("change", function () { self.readImport(input.files[0]); });
    panel.appendChild(importLabel);
    panel.appendChild(input);
    panel.appendChild(element("p", "zg-archive-note", "损坏、结构不兼容或未知未来版本都会被拒绝；有效文件也需二次确认。"));
    var status = element("p", "zg-archive-status", notice || "");
    status.setAttribute("role", "status");
    panel.appendChild(status);
    var alert = element("p", "zg-archive-error", "");
    alert.setAttribute("role", "alert");
    alert.setAttribute("data-archive-alert", "");
    panel.appendChild(alert);
    screen.appendChild(panel);
    this.screen.appendChild(screen);
  };

  Game.prototype.showMenu = function () {
    this.closeModal(false);
    this.clearScreen();
    var screen = element("main", "zg-screen zg-menu");
    screen.setAttribute("aria-label", "主菜单");
    var panel = element("section", "zg-menu-panel");
    panel.appendChild(element("div", "zg-eyebrow", "守望者 · 远征协议已就绪"));
    panel.appendChild(element("h1", "zg-title", "智域守望"));
    panel.appendChild(element("p", "zg-subtitle", "智能系统安全运维与实践"));
    var actions = element("div", "zg-menu-actions");
    var self = this;
    if (this.state) {
      actions.appendChild(button("继续远征", "zg-primary", function () {
        if (self.currentLevel().draft) self.showTrial(); else self.showMap();
      }));
      actions.appendChild(button("新的远征", "", function () { self.confirmNewExpedition(); }));
    } else {
      actions.appendChild(button("开始游戏", "zg-primary", function () {
        self.state = freshArchive();
        self.save();
        self.showMap();
      }));
    }
    actions.appendChild(button("设置", "", function () { self.showSettings(); }));
    actions.appendChild(button("冒险档案", "", function () { self.showArchive(); }));
    panel.appendChild(actions);
    panel.appendChild(element("p", "zg-menu-note", "进度仅保存在本机，用于个人远征反馈。"));
    screen.appendChild(panel);
    this.screen.appendChild(screen);
  };

  Game.prototype.showMap = function (notice) {
    this.closeModal(false);
    if (!this.state) {
      this.state = freshArchive();
      this.save();
    }
    this.clearScreen();
    var self = this;
    var screen = element("section", "zg-screen zg-map");
    screen.setAttribute("role", "region");
    screen.setAttribute("aria-label", "世界地图");
    var topbar = element("header", "zg-topbar");
    topbar.appendChild(element("div", "zg-brand-small", "智域守望 // 曙光港区"));
    var actions = element("div", "zg-topbar-actions");
    actions.appendChild(button("补给站", "", function () { self.showShop(); }));
    actions.appendChild(button("冒险档案", "", function () { self.showArchive(); }));
    actions.appendChild(button("返回主菜单", "", function () { self.showMenu(); }));
    topbar.appendChild(actions);
    screen.appendChild(topbar);
    screen.appendChild(element("h2", "zg-map-title", "曙光港区"));
    screen.appendChild(element("p", "zg-map-caption", "选择发光节点，恢复第一段城市信号。"));
    if (notice) {
      var mapNotice = element("p", "zg-map-notice", notice);
      mapNotice.setAttribute("role", "status");
      screen.appendChild(mapNotice);
    }
    var currentBest = this.currentLevel().best;
    if (currentBest && currentBest.attempts > 0) {
      screen.appendChild(element("p", "zg-map-best", "历史最高 " + currentBest.correct + " / 10 · 原始 " + currentBest.stars + " 星"));
    }
    var field = element("div", "zg-map-field");
    field.appendChild(button("终端裂谷", "zg-node", function () { self.showNodeDetails(); }));
    screen.appendChild(field);
    this.screen.appendChild(screen);
    this.mountMap(field);
  };

  function boot() {
    if (activeGame) {
      activeGame.destroy();
      activeGame = null;
    }
    var root = document.querySelector("[data-aissop-game]");
    if (root) {
      activeGame = new Game(root);
      activeGame.mount();
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot, { once: true });
  } else {
    boot();
  }
  if (window.document$ && typeof window.document$.subscribe === "function") {
    window.document$.subscribe(function () { setTimeout(boot, 0); });
  }
}());
