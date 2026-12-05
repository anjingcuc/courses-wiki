/* 《智域守望》静态站点入口；所有玩家数据只保存在本机浏览器。 */
(function () {
  "use strict";

  var currentScript = document.currentScript;
  var jsRoot = currentScript ? new URL("./", currentScript.src).href : "";
  var siteRoot = jsRoot ? new URL("../", jsRoot).href : "/courses-wiki/";
  var STORAGE_KEY = "zhiyu-watch:archive:v1";
  var ARCHIVE_VERSION = 1;
  /* 渲染档位（视觉 T08）：高 / 中 / 低三档只影响阴影、后处理与粒子密度，不改变任何玩法、可交互性与奖励。
     自动检测仍按渲染器名（软件渲染走低档，否则高档），玩家可在设置里手动覆盖，偏好随冒险档案保存。
     视觉第三轮 T05（规格 #86 §3、工单 #91）：低档的泛光减半（strength 0.35 → 0.175，bloom 是它对泛光的倍率），
     并不下发色彩锚点的 9 盏点光源——点光源按片元计价，每盏都要在全部受光材质的着色循环里走一遍，
     低档只留自发光牌面与倒影光带承载色编码（V3-T03）。中档泛光不减（它省的是遮蔽与阴影贴图）。 */
  var RENDER_TIERS = ["high", "mid", "low"];
  var RENDER_TIER_PREFERENCES = ["auto"].concat(RENDER_TIERS);
  var TIER_FEATURES = {
    high: { label: "高档", sao: true, shadowSize: 2048, half: false, bloom: 1, anchorLights: true, note: "全部后处理与 2048 阴影贴图" },
    mid: { label: "中档", sao: false, shadowSize: 1024, half: false, bloom: 1, anchorLights: true, note: "关闭环境光遮蔽，阴影贴图降到 1024" },
    low: { label: "低档", sao: false, shadowSize: 0, half: true, bloom: 0.5, anchorLights: false, note: "泛光减半，关闭阴影与锚点泼色光，粒子与水面细分减半" }
  };
  var SOFTWARE_RENDERER = /swiftshader|llvmpipe|software|mesa offscreen/i;
  var activeGame = null;
  var threePromise = null;

  /* 三维库按需以 ES Module 动态加载：'three' 与后处理组件由主题层 import map（overrides/main.html）解析为本地文件，
     不走公共 CDN；加载失败仍走等距插画降级，与此前脚本加载失败的路径一致。
     T03 起同时取回后处理闭包（EffectComposer / RenderPass / UnrealBloomPass / SAOPass / OutputPass），
     解析为一个句柄 { THREE, EffectComposer, ... } 传给 startThreeMap。 */
  function loadThree() {
    if (!threePromise) {
      var base = "three/addons/postprocessing/";
      threePromise = Promise.all([
        import("three"),
        import(base + "EffectComposer.js"),
        import(base + "RenderPass.js"),
        import(base + "UnrealBloomPass.js"),
        import(base + "SAOPass.js"),
        import(base + "OutputPass.js")
      ]).then(function (modules) {
        return {
          THREE: modules[0],
          EffectComposer: modules[1].EffectComposer,
          RenderPass: modules[2].RenderPass,
          UnrealBloomPass: modules[3].UnrealBloomPass,
          SAOPass: modules[4].SAOPass,
          OutputPass: modules[5].OutputPass
        };
      }).catch(function () {
        threePromise = null;
        throw new Error("本地渲染组件不可用");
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

  function ensureArchiveShape(state) {
    /* 导入的档案若把“最近停留节点”指向旧世界档案，先回落到首节点，避免经济模块为它生成关卡记录。 */
    if (state && state.levelId && window.ZhiyuCampaign.get(state.levelId).kind === "archive") state.levelId = "terminal-rift";
    window.ZhiyuEconomy.ensureState(state);
    if (window.ZhiyuRift) window.ZhiyuRift.ensureState(state);
    if (window.ZhiyuDrop) window.ZhiyuDrop.ensureState(state);
    if (window.ZhiyuAnomaly) window.ZhiyuAnomaly.ensureState(state);
    if (window.ZhiyuLabs) window.ZhiyuLabs.ensureState(state);
    var shaped = window.ZhiyuStarboost ? window.ZhiyuStarboost.ensureState(state) : state;
    /* 旧世界档案只有“已查阅”一个标记；它不进入 levels，避免被硬凑成试炼关卡。 */
    if (shaped && (!shaped.legacyArchive || typeof shaped.legacyArchive !== "object" || Array.isArray(shaped.legacyArchive))) {
      shaped.legacyArchive = { viewed: false };
    }
    if (shaped && typeof shaped.legacyArchive.viewed !== "boolean") shaped.legacyArchive.viewed = false;
    /* 旧档案可能没有 settings（动态效果、音频与渲染档位偏好都是后来加的字段）：补上与全新档案相同的默认值，
       否则设置对话框里改任何一项都会在 state.settings[key] 赋值时抛出未处理错误（视觉第三轮 T05 的键盘流用例撞出来的）。 */
    if (shaped && (!shaped.settings || typeof shaped.settings !== "object" || Array.isArray(shaped.settings))) shaped.settings = { reducedMotion: false, music: false, sfx: false };
    /* 音频偏好与首次引导只做归一化，不改写玩家选择：旧档案缺少这些字段时保持默认（关闭 / 已完成）。 */
    if (shaped && shaped.settings) {
      if (shaped.settings.music !== undefined && typeof shaped.settings.music !== "boolean") shaped.settings.music = false;
      if (shaped.settings.sfx !== undefined && typeof shaped.settings.sfx !== "boolean") shaped.settings.sfx = false;
      /* 渲染档位偏好不在四选一之内时视为「自动」（删除即回落到检测档位）。 */
      if (shaped.settings.renderTier !== undefined && RENDER_TIER_PREFERENCES.indexOf(shaped.settings.renderTier) < 0) delete shaped.settings.renderTier;
    }
    if (window.ZhiyuTutorial) window.ZhiyuTutorial.ensureState(shaped);
    /* 荣耀殿堂最后读取已归一化的关卡、裂隙、异常、实验与探索状态；解锁只派生、不改写任何成绩轴。 */
    if (window.ZhiyuAchievements) window.ZhiyuAchievements.ensureState(shaped);
    return shaped;
  }

  function freshArchive() {
    return ensureArchiveShape({
      version: ARCHIVE_VERSION,
      levelId: "terminal-rift",
      settings: { reducedMotion: false, music: false, sfx: false },
      /* 只有全新档案才进入首次引导；缺少该字段的既有档案视为已完成，不打扰回访玩家。 */
      onboarding: { done: false, step: 1 },
      coins: 0,
      rngState: 1831565813,
      levels: {}
    });
  }

  function readArchive() {
    return inspectArchive().state;
  }

  /* 本机存档有三种结果：无存档、可读存档、损坏或不兼容存档。第三种必须保留原文供玩家导出（规格 §13：
     进入可恢复的提示界面，不直接黑屏或静默清零），所以在 state 之外单独带回 raw 与问题类型。 */
  function inspectArchive() {
    var raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { raw: null, state: null, problem: null };
    var value;
    try {
      value = JSON.parse(raw);
    } catch (error) {
      return { raw: raw, state: null, problem: "corrupt" };
    }
    if (!value || typeof value !== "object" || Array.isArray(value)) return { raw: raw, state: null, problem: "corrupt" };
    if (value.version !== ARCHIVE_VERSION) return { raw: raw, state: null, problem: "incompatible" };
    try {
      return { raw: raw, state: ensureArchiveShape(value), problem: null };
    } catch (error) {
      return { raw: raw, state: null, problem: "corrupt" };
    }
  }

  function levelProgress(state, levelId) {
    ensureArchiveShape(state);
    return window.ZhiyuEconomy.getLevel(state, levelId);
  }

  function validateArchive(value) {
    function require(condition, message) {
      if (!condition) throw new Error(message || "档案结构无效，未修改当前进度。");
    }
    function validOrder(order) {
      if (!Array.isArray(order) || order.length !== 10 || new Set(order).size !== 10) return false;
      return order.every(function (id) { return typeof id === "string" && /^[a-z0-9-]+$/.test(id); });
    }
    function validateBest(best) {
      require(best && Number.isInteger(best.correct) && best.correct >= 0 && best.correct <= 10);
      require(Number.isInteger(best.stars) && best.stars >= 0 && best.stars <= 3);
      require(Number.isInteger(best.attempts) && best.attempts >= 0);
      require(typeof best.perfect === "boolean");
      if (window.ZhiyuStarboost) window.ZhiyuStarboost.validateBest(best);
    }
    function validateAttempts(attempts) {
      require(Array.isArray(attempts) && attempts.every(function (id) { return typeof id === "string" && id; }));
      require(new Set(attempts).size === attempts.length);
    }
    function validateDraft(draft, levelId) {
      if (draft === null || draft === undefined) return;
      require(draft && typeof draft === "object" && typeof draft.id === "string" && draft.id);
      if (draft.levelId !== undefined) require(draft.levelId === levelId);
      require(Number.isInteger(draft.seed) && draft.seed >= 0 && draft.seed <= 4294967295);
      require(validOrder(draft.questionOrder));
      require(typeof draft.assisted === "boolean");
      require(Number.isInteger(draft.currentIndex) && draft.currentIndex >= 0 && draft.currentIndex <= 9);
      require(draft.optionOrder && typeof draft.optionOrder === "object" && !Array.isArray(draft.optionOrder));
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
      /* 解题卡等级记录（FIX-8）：键必须是本卷题目，等级只能是 I / II / III。 */
      if (draft.solutionGrade !== undefined) {
        require(draft.solutionGrade && typeof draft.solutionGrade === "object" && !Array.isArray(draft.solutionGrade));
        Object.keys(draft.solutionGrade).forEach(function (id) {
          require(draft.questionOrder.indexOf(id) >= 0);
          require(["I", "II", "III"].indexOf(draft.solutionGrade[id]) >= 0);
        });
      }
    }
    function validateProgress(progress, levelId) {
      require(progress && typeof progress === "object" && !Array.isArray(progress));
      validateBest(progress.best);
      require(Array.isArray(progress.lastQuestionOrder) && (progress.lastQuestionOrder.length === 0 || progress.lastQuestionOrder.length === 10));
      if (progress.lastQuestionOrder.length) require(validOrder(progress.lastQuestionOrder));
      validateAttempts(progress.settledAttempts);
      validateDraft(progress.draft, levelId);
      if (progress.intel !== undefined) {
        require(progress.intel && typeof progress.intel === "object");
        require(Array.isArray(progress.intel.visited));
        require(progress.intel.visited.every(function (id) { return typeof id === "string" && /^[a-z0-9-]+$/.test(id); }));
        require(new Set(progress.intel.visited).size === progress.intel.visited.length);
        require(typeof progress.intel.completed === "boolean");
        require(typeof progress.intel.rewardClaimed === "boolean");
      }
    }

    require(value && typeof value === "object" && !Array.isArray(value));
    require(Number.isInteger(value.version), "档案版本无效，未修改当前进度。");
    require(value.version === ARCHIVE_VERSION, "未知档案版本，仅支持版本 1；未修改当前进度。");
    require(window.ZhiyuCampaign.has(value.levelId));
    require(value.settings && typeof value.settings.reducedMotion === "boolean");
    if (value.settings.music !== undefined) require(typeof value.settings.music === "boolean", "音频设置无效，未修改当前进度。");
    if (value.settings.sfx !== undefined) require(typeof value.settings.sfx === "boolean", "音频设置无效，未修改当前进度。");
    if (value.settings.renderTier !== undefined) {
      require(RENDER_TIER_PREFERENCES.indexOf(value.settings.renderTier) >= 0, "渲染档位设置无效，未修改当前进度。");
    }
    require(Number.isInteger(value.coins) && value.coins >= 0);
    require(Number.isInteger(value.rngState) && value.rngState >= 0 && value.rngState <= 4294967295);
    validateBest(value.best);
    require(Array.isArray(value.lastQuestionOrder) && (value.lastQuestionOrder.length === 0 || value.lastQuestionOrder.length === 10));
    if (value.lastQuestionOrder.length) require(validOrder(value.lastQuestionOrder));
    validateAttempts(value.settledAttempts);
    validateDraft(value.draft, "terminal-rift");
    if (value.levels !== undefined) {
      require(value.levels && typeof value.levels === "object" && !Array.isArray(value.levels));
      Object.keys(value.levels).forEach(function (levelId) {
        require(window.ZhiyuCampaign.has(levelId));
        validateProgress(value.levels[levelId], levelId);
      });
    }
    if (window.ZhiyuRift) window.ZhiyuRift.validateArchive(value);
    if (window.ZhiyuDrop) window.ZhiyuDrop.validateArchive(value);
    if (window.ZhiyuAnomaly) window.ZhiyuAnomaly.validateArchive(value);
    if (window.ZhiyuLabs) window.ZhiyuLabs.validateArchive(value);
    if (value.legacyArchive !== undefined) {
      require(value.legacyArchive && typeof value.legacyArchive === "object" && !Array.isArray(value.legacyArchive), "旧世界档案标记无效，未修改当前进度。");
      require(typeof value.legacyArchive.viewed === "boolean", "旧世界档案标记无效，未修改当前进度。");
    }
    if (window.ZhiyuAchievements) window.ZhiyuAchievements.validateArchive(value);
    if (window.ZhiyuTutorial) window.ZhiyuTutorial.validateArchive(value);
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

  /* 弹层里的 Tab（视觉第三轮 T05，工单 #91）：aria-modal 只约束辅助技术，键盘的 Tab 仍会走到弹层之外的界面甚至浏览器工具栏。
     焦点只在对话框内循环——从最后一个控件 Tab 绕回第一个、从第一个 Shift+Tab 绕到最后一个；焦点已在弹层之外时拉回对话框。
     可聚焦控件按 DOM 顺序取（与阅读顺序一致），跳过禁用、tabindex=-1 与没有盒子的控件。 */
  var FOCUSABLE_SELECTOR = "button, input, select, textarea, a[href], [tabindex]";
  function trapTabInModal(dialog, event) {
    var nodes = dialog.querySelectorAll(FOCUSABLE_SELECTOR);
    var focusables = [];
    for (var index = 0; index < nodes.length; index += 1) {
      var node = nodes[index];
      if (node.disabled || node.tabIndex < 0 || !node.getClientRects().length) continue;
      focusables.push(node);
    }
    if (!focusables.length) {
      event.preventDefault();
      return;
    }
    var first = focusables[0];
    var last = focusables[focusables.length - 1];
    var active = document.activeElement;
    if (!dialog.contains(active)) {
      event.preventDefault();
      (event.shiftKey ? last : first).focus();
    } else if (event.shiftKey && active === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && active === last) {
      event.preventDefault();
      first.focus();
    }
  }

  function Game(root) {
    this.root = root;
    this.screen = root.querySelector("[data-game-screen]");
    this.frame = root.querySelector("[data-game-frame]");
    this.stage = root.querySelector("[data-game-stage]");
    this.modal = root.querySelector("[data-game-modal]");
    var inspected = inspectArchive();
    this.state = window.ZhiyuEconomy.ensureState(inspected.state);
    /* 损坏或不兼容的本机存档：原文与问题类型留在实例上，主菜单据此给出可恢复提示；玩家确认前任何自动保存都不得覆盖它。
       完全没有存档是全新玩家，不属于此列。 */
    this.unreadableArchive = inspected.state || !inspected.raw ? null : { raw: inspected.raw, problem: inspected.problem };
    this.modalReturnFocus = null;
    this.escapeHandler = null;
    this.pendingFocus = null;
    this.coinTimers = [];
    this.settingsReturn = "menu";
    this.mapFx = null;
    this.resizeHandler = this.resize.bind(this);
    this.keyHandler = this.onKeyDown.bind(this);
    this.fullscreenHandler = this.onFullscreenChange.bind(this);
  }

  Game.prototype.mount = function () {
    document.body.classList.add("zg-active");
    window.addEventListener("resize", this.resizeHandler);
    document.addEventListener("keydown", this.keyHandler);
    document.addEventListener("fullscreenchange", this.fullscreenHandler);
    this.applySettings();
    this.resize();
    /* 打开游戏是明确的状态变更点：旧档案的真实进度在此补记成就并随首次保存落盘（主菜单不承接解锁提示）。 */
    if (this.state && window.ZhiyuAchievements) window.ZhiyuAchievements.evaluate(this.state);
    if (this.state) this.save();
    this.showMenu();
  };

  Game.prototype.clearScreen = function () {
    this.destroyMap();
    this.intelLoadToken = (this.intelLoadToken || 0) + 1;
    this.trialLoadToken = (this.trialLoadToken || 0) + 1;
    this.screen.textContent = "";
    /* 每个界面自行登记 Esc 行为；换屏即清空，旧界面的处理器不会残留。 */
    this.escapeHandler = null;
  };

  Game.prototype.destroy = function () {
    window.removeEventListener("resize", this.resizeHandler);
    document.removeEventListener("keydown", this.keyHandler);
    document.removeEventListener("fullscreenchange", this.fullscreenHandler);
    document.body.classList.remove("zg-active");
    this.closeModal(false);
    this.clearScreen();
    this.clearCoinFeedback();
    if (window.ZhiyuAudio && typeof window.ZhiyuAudio.stop === "function") window.ZhiyuAudio.stop();
  };

  Game.prototype.save = function () {
    if (!this.state) return;
    /* 无法读取的原始存档只在玩家明确确认「重新开始」或「导入替换」后才让位；此前所有自动保存一律让路。 */
    if (this.unreadableArchive) return;
    ensureArchiveShape(this.state);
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

  /* 全屏走浏览器 Fullscreen API，只在玩家点击后触发；退出后由 resize 回到原始等比布局。 */
  Game.prototype.isFullscreen = function () {
    return !!document.fullscreenElement;
  };

  Game.prototype.onFullscreenChange = function () {
    var self = this;
    this.resize();
    this.root.querySelectorAll("[data-fullscreen-toggle]").forEach(function (node) {
      node.textContent = self.isFullscreen() ? "退出全屏" : "全屏";
    });
  };

  Game.prototype.toggleFullscreen = function () {
    var self = this;
    if (this.isFullscreen()) {
      var exit = document.exitFullscreen && document.exitFullscreen();
      if (exit && typeof exit.catch === "function") exit.catch(function () { self.onFullscreenChange(); });
      return;
    }
    var target = document.documentElement;
    if (!target.requestFullscreen) return;
    var request = target.requestFullscreen();
    if (request && typeof request.catch === "function") request.catch(function () { self.onFullscreenChange(); });
  };

  /* Esc：先关弹层并把焦点交还给触发元素；否则执行当前界面登记的返回动作。
     弹层打开期间的 Tab 只在对话框内循环（见 trapTabInModal），焦点不会落到弹层之外的界面或浏览器工具栏上。 */
  Game.prototype.onKeyDown = function (event) {
    if (event.key === "Tab" && this.modal.firstChild) {
      var dialog = this.modal.querySelector(".zg-dialog");
      if (dialog) trapTabInModal(dialog, event);
      return;
    }
    if (event.key !== "Escape") return;
    if (this.modal.firstChild) {
      event.preventDefault();
      this.closeModal();
      return;
    }
    if (this.escapeHandler) {
      var handler = this.escapeHandler;
      this.escapeHandler = null;
      event.preventDefault();
      handler();
    }
  };

  Game.prototype.setEscape = function (handler) {
    this.escapeHandler = handler;
  };

  /* 焦点返回：换屏渲染是同步的，下一拍再把焦点落到目标元素；找不到目标时保持原状，不抛错。 */
  Game.prototype.queueFocus = function (finder) {
    var self = this;
    this.pendingFocus = finder;
    window.setTimeout(function () {
      if (self.pendingFocus !== finder) return;
      self.pendingFocus = null;
      var target = null;
      try { target = finder.call(self); } catch (error) { target = null; }
      if (target && typeof target.focus === "function" && target.isConnected) target.focus();
    }, 0);
  };

  Game.prototype.topbarButton = function (label) {
    var buttons = this.screen.querySelectorAll(".zg-topbar-actions button");
    for (var index = 0; index < buttons.length; index += 1) {
      if (buttons[index].textContent === label) return buttons[index];
    }
    return null;
  };

  Game.prototype.menuButton = function (label) {
    var buttons = this.screen.querySelectorAll(".zg-menu-actions button");
    for (var index = 0; index < buttons.length; index += 1) {
      if (buttons[index].textContent === label) return buttons[index];
    }
    return null;
  };

  Game.prototype.detailButton = function (levelId, label) {
    var details = this.stage.querySelector(".zg-node-detail");
    if (!details) return this.stage.querySelector("[data-level-id='" + levelId + "']");
    var buttons = details.querySelectorAll("button");
    for (var index = 0; index < buttons.length; index += 1) {
      if (buttons[index].textContent === label) return buttons[index];
    }
    return buttons.length ? buttons[0] : this.stage.querySelector("[data-level-id='" + levelId + "']");
  };

  /* 从情报站 / 试炼 / 裂隙 Esc 返回：回到地图并重新打开该节点详情，焦点落回当初进入的那一个按钮。 */
  Game.prototype.returnToNode = function (levelId, label) {
    var self = this;
    var level = this.getLevel(levelId);
    this.showMap();
    if (level.kind === "archive") {
      this.queueFocus(function () { return this.stage.querySelector("[data-level-id='" + levelId + "']"); });
      return;
    }
    this.showNodeDetails(levelId);
    this.queueFocus(function () { return self.detailButton(levelId, label); });
  };

  Game.prototype.closeModal = function (restoreFocus) {
    this.modal.textContent = "";
    if (restoreFocus !== false && this.modalReturnFocus && this.modalReturnFocus.isConnected) {
      this.modalReturnFocus.focus();
    }
    this.modalReturnFocus = null;
  };

  /* 金币反馈：入账时在舞台右上角弹出短提示；计时器登记在案，换实例时一并清理，不叠加。
     用 aria-live 礼貌播报而不另设 status 角色，避免与各界面自身的状态行争夺“唯一状态”语义。 */
  Game.prototype.showCoinFeedback = function (amount, label) {
    var self = this;
    var toast = element("div", "zg-coin-toast", (label || "金币") + " +" + amount);
    toast.setAttribute("aria-live", "polite");
    toast.setAttribute("aria-atomic", "true");
    toast.setAttribute("aria-label", "金币反馈");
    toast.setAttribute("data-coin-amount", String(amount));
    this.stage.appendChild(toast);
    this.coinTimers.push(window.setTimeout(function () { toast.remove(); }, 1800));
  };

  Game.prototype.clearCoinFeedback = function () {
    this.coinTimers.forEach(function (timerId) { window.clearTimeout(timerId); });
    this.coinTimers = [];
    this.stage.querySelectorAll(".zg-coin-toast").forEach(function (node) { node.remove(); });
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

  /* 无法读取的存档按原始字节导出：不解析、不重新序列化，玩家拿到的就是浏览器里原样保存的字符串。 */
  Game.prototype.exportRawArchive = function () {
    var raw = this.unreadableArchive && this.unreadableArchive.raw;
    if (!raw) return;
    var blob = new Blob([raw], { type: "application/json;charset=utf-8" });
    var url = URL.createObjectURL(blob);
    var link = document.createElement("a");
    link.href = url;
    link.download = "zhiyu-watch-terminal-rift-unreadable.json";
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
  };

  /* 重新开始会用新档案覆盖无法读取的原始存档：先二次确认并提示可先导出，确认后才清档新建。 */
  Game.prototype.confirmRestart = function () {
    var self = this;
    var exportButton = button("导出原始存档", "", function () { self.exportRawArchive(); });
    var confirmButton = button("确认重新开始", "zg-danger", function () {
      localStorage.removeItem(STORAGE_KEY);
      self.unreadableArchive = null;
      self.state = freshArchive();
      self.save();
      self.applySettings();
      self.closeModal(false);
      self.showMap();
    });
    var cancelButton = button("保留原始存档", "", function () { self.closeModal(); });
    this.openModal(
      "重新开始",
      "重新开始将用一份新档案替换本机无法读取的原始存档。如需留存，请先导出原始存档。",
      [exportButton, confirmButton, cancelButton],
      "重新开始"
    );
  };

  Game.prototype.applySettings = function () {
    var settings = (this.state && this.state.settings) || {};
    var reduced = !!(settings.reducedMotion || window.matchMedia("(prefers-reduced-motion: reduce)").matches);
    this.root.classList.toggle("zg-reduced-motion", !!settings.reducedMotion);
    /* 地图特效（持续漂浮、镜头冲击、粒子爆发）与音频都读取同一份偏好；视觉降级不改变任何状态逻辑。 */
    if (this.mapFx) this.mapFx.setReduced(reduced);
    if (window.ZhiyuAudio) window.ZhiyuAudio.configure(settings);
  };

  Game.prototype.settingRow = function (label, checked, onChange) {
    var row = element("label", "zg-setting-row");
    var input = document.createElement("input");
    input.type = "checkbox";
    input.setAttribute("aria-label", label);
    input.checked = checked;
    input.addEventListener("change", function () { onChange(input.checked); });
    row.appendChild(input);
    row.appendChild(element("span", "", label));
    return row;
  };

  /* 单选组设置行（视觉 T08 的「渲染档位」）：fieldset + legend 给出组名，每个单选的可访问名称就是它的可见文案。 */
  Game.prototype.settingChoice = function (legend, name, options, current, onChange) {
    var group = document.createElement("fieldset");
    group.className = "zg-setting-row zg-setting-choice";
    group.appendChild(element("legend", "zg-setting-legend", legend));
    var choices = element("div", "zg-setting-options");
    options.forEach(function (option) {
      var item = element("label", "zg-setting-option");
      var input = document.createElement("input");
      input.type = "radio";
      input.name = name;
      input.value = option.value;
      input.checked = option.value === current;
      input.addEventListener("change", function () { if (input.checked) onChange(option.value); });
      item.appendChild(input);
      item.appendChild(element("span", "", option.label));
      choices.appendChild(item);
    });
    group.appendChild(choices);
    return group;
  };

  /* 渲染档位偏好：未设置或不在四选一之内即「自动」。 */
  Game.prototype.renderTierPreference = function () {
    var settings = (this.state && this.state.settings) || {};
    return settings.renderTier !== undefined && RENDER_TIER_PREFERENCES.indexOf(settings.renderTier) >= 0 ? settings.renderTier : "auto";
  };

  /* 当前屏幕上的三维地图是否可用；不可用（SVG 等距插画）时档位不生效。 */
  Game.prototype.mapIsThree = function () {
    return !!(this.mapFx && this.screen.querySelector(".zg-map-field"));
  };

  /* 渲染档位变更后重建三维地图（设置对话框留在原处，玩家看着身后的地图切换）：
     阴影贴图尺寸与粒子密度在建模时决定，无法在运行中切换；当前视图与已打开的节点详情原样恢复。 */
  Game.prototype.rebuildMapUnderModal = function () {
    var field = this.screen.querySelector(".zg-map-field");
    if (!field) return;
    var view = field.getAttribute("data-view");
    var openDetail = this.stage.querySelector(".zg-node-detail") ? this.levelId : null;
    this.pendingRegion = view && view !== "overview" ? view : null;
    this.pendingFocus = field.getAttribute("data-focus-level");
    this.pendingRegionInstant = true;
    this.showMap(undefined, { keepModal: true });
    if (openDetail) this.showNodeDetails(openDetail);
    this.modalReturnFocus = this.topbarButton("设置");
  };

  /* 自动检测：软件渲染（SwiftShader / llvmpipe）走低档；没有三维地图时用一枚一次性探针读渲染器名。 */
  function softwareRendering() {
    try {
      var probe = document.createElement("canvas");
      var gl = probe.getContext("webgl2") || probe.getContext("webgl");
      if (!gl) return false;
      var info = gl.getExtension("WEBGL_debug_renderer_info");
      var name = String(info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER) || "");
      var lose = gl.getExtension("WEBGL_lose_context");
      if (lose) lose.loseContext();
      return SOFTWARE_RENDERER.test(name);
    } catch (error) {
      return false;
    }
  }

  Game.prototype.showSettings = function (returnTo) {
    var self = this;
    if (returnTo) this.settingsReturn = returnTo;
    var settings = (this.state && this.state.settings) || { reducedMotion: false, music: false, sfx: false };
    var tierStatus = element("p", "zg-setting-status", "");
    tierStatus.setAttribute("role", "status");
    tierStatus.setAttribute("aria-label", "渲染档位状态");
    function describeTier(preference) {
      if (!self.mapIsThree() && self.screen.querySelector(".zg-map-field")) {
        tierStatus.textContent = "WebGL 不可用：地图为等距插画，渲染档位暂不生效。";
        return;
      }
      var tier = preference === "auto" ? (self.mapFx ? self.mapFx.tier : (softwareRendering() ? "low" : "high")) : preference;
      var features = TIER_FEATURES[tier];
      tierStatus.textContent = (preference === "auto" ? "自动检测，本机走" : "当前生效") + "：" + features.label + " · " + features.note + "。玩法、可交互性与奖励在三档下完全一致。";
    }
    var update = function (key, value) {
      if (!self.state) self.state = freshArchive();
      self.state.settings[key] = value;
      self.save();
      self.applySettings();
      if (key === "renderTier") {
        describeTier(value);
        if (self.screen.querySelector(".zg-map-field")) self.rebuildMapUnderModal();
      }
    };
    var done = button("完成", "zg-primary", function () {
      if (self.settingsReturn === "map" && self.screen.querySelector(".zg-map-field")) {
        /* 地图未被弹层清空：直接关闭并把焦点交还给顶栏「设置」，不重绘地图、不丢失已打开的节点详情。 */
        self.closeModal();
        return;
      }
      self.closeModal(false);
      self.showMenu();
    });
    this.openModal("设置", "动态效果、音频与全屏偏好会随冒险档案保存在本机。音乐默认不播放，只有你主动开启后才会响起。", [done], "设置");
    var dialog = this.modal.querySelector(".zg-dialog");
    var actions = dialog.querySelector(".zg-dialog-actions");
    dialog.insertBefore(this.settingRow("减少动态效果", !!settings.reducedMotion, function (checked) { update("reducedMotion", checked); }), actions);
    /* 渲染档位：自动 / 高档 / 中档 / 低档；状态行报出当前生效的档位与它开关了什么。 */
    dialog.insertBefore(this.settingChoice("渲染档位", "zg-render-tier", RENDER_TIER_PREFERENCES.map(function (value) {
      return { value: value, label: value === "auto" ? "自动" : TIER_FEATURES[value].label };
    }), this.renderTierPreference(), function (value) { update("renderTier", value); }), actions);
    dialog.insertBefore(tierStatus, actions);
    describeTier(this.renderTierPreference());
    /* 音乐只在玩家点击勾选的这一次手势里启动：浏览器自动播放限制不会在页面加载时被触发，被拒绝时也只刷新状态文案。 */
    dialog.insertBefore(this.settingRow("背景音乐（原创合成）", !!settings.music, function (checked) {
      update("music", checked);
      if (checked && window.ZhiyuAudio) window.ZhiyuAudio.startMusic();
    }), actions);
    dialog.insertBefore(this.settingRow("短音效", !!settings.sfx, function (checked) { update("sfx", checked); }), actions);
    /* 音频状态行由音频模块按浏览器实际播放结果刷新；自动播放受限时在这里说明，而不是抛出未处理错误。 */
    var audioStatus = element("p", "zg-audio-status", "");
    audioStatus.setAttribute("role", "status");
    audioStatus.setAttribute("aria-label", "音频状态");
    audioStatus.setAttribute("data-audio-status", "");
    dialog.insertBefore(audioStatus, actions);
    var extras = element("div", "zg-setting-extras");
    var fullscreen = button(this.isFullscreen() ? "退出全屏" : "全屏", "", function () { self.toggleFullscreen(); });
    fullscreen.setAttribute("data-fullscreen-toggle", "");
    fullscreen.setAttribute("aria-label", "切换全屏");
    extras.appendChild(fullscreen);
    var replay = button("重播首次引导", "", function () {
      if (!self.state) self.state = freshArchive();
      self.state.onboarding = { done: false, step: 1 };
      self.save();
      self.closeModal(false);
      self.showMap();
    });
    extras.appendChild(replay);
    dialog.insertBefore(extras, actions);
    if (window.ZhiyuAudio) window.ZhiyuAudio.refreshStatus();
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

  /* ---------- 视觉 T08：WebGL 不可用时的等距插画降级 ----------
     不做简化版三维场景，也不再退回旧平面图：一张手工绘制的 SVG 等距插画（aissop-map-illustration.js，三大区域各一个 <g>，
     十二处地标各一条剪影路径，一次绘制）。名称标签沿用三维模式的紧凑玻璃标签，底边中点贴在剪影顶部的锚点上
     （data-anchor-x/y 与投影模式同一含义）；剪影的 data-state / 选中态 / 下一目标态与标签同步，旧世界档案在全通主线前被迷雾封住。
     面板、标签样式与反馈动效全部复用，只有地图本身退化为静态。 */
  Game.prototype.renderIllustratedMap = function (host) {
    var art = window.ZhiyuMapIllustration;
    if (!art) {
      host.textContent = "";
      this.mapCleanup = function () { host.remove(); };
      return;
    }
    var field = host.parentNode;
    host.innerHTML = art.markup; /* 随站点发布的静态插画，不含任何玩家输入 */
    var svg = host.firstChild;
    var viewBox = art.viewBox;
    function percent(point, size) {
      return (point / size * 100) + "%";
    }
    var labels = [];
    field.querySelectorAll(".zg-node").forEach(function (node) {
      var anchor = art.anchors[node.getAttribute("data-level-id")];
      if (!anchor) return;
      node.style.left = percent(anchor.label[0], viewBox.width);
      node.style.top = percent(anchor.label[1], viewBox.height);
      node.setAttribute("data-anchor-x", String(anchor.label[0]));
      node.setAttribute("data-anchor-y", String(anchor.label[1]));
      labels.push(node);
    });
    function silhouette(levelId) {
      return svg.querySelector(".zg-iso-landmark[data-landmark='" + levelId + "']");
    }
    var unlocked = this.isArchiveUnlocked();
    svg.setAttribute("data-archive-sealed", unlocked ? "false" : "true");
    var archiveSilhouette = silhouette("old-world-archive");
    if (archiveSilhouette) archiveSilhouette.classList.toggle("is-sealed", !unlocked);
    function syncStates() {
      labels.forEach(function (node) {
        var path = silhouette(node.getAttribute("data-level-id"));
        if (!path) return;
        var state = node.getAttribute("data-state") || "";
        if (path.getAttribute("data-state") !== state) path.setAttribute("data-state", state);
        ["is-selected", "is-next", "is-tutorial-target"].forEach(function (name) {
          if (path.classList.contains(name) !== node.classList.contains(name)) path.classList.toggle(name, node.classList.contains(name));
        });
      });
    }
    syncStates();
    var observer = new MutationObserver(syncStates);
    labels.forEach(function (node) { observer.observe(node, { attributes: true, attributeFilter: ["class", "data-state"] }); });
    /* 键盘焦点环画在剪影轮廓上，与三维模式的轮廓环同一语义。 */
    function syncFocus() {
      var active = document.activeElement;
      labels.forEach(function (node) {
        var path = silhouette(node.getAttribute("data-level-id"));
        if (!path) return;
        var focused = active === node;
        if (path.classList.contains("is-focused") !== focused) path.classList.toggle("is-focused", focused);
      });
    }
    field.addEventListener("focusin", syncFocus);
    field.addEventListener("focusout", syncFocus);
    /* 窄屏下插画作为一幅完整的小图（meet）排在标签列表上方；桌面端地图区域与 viewBox 同比例，按 slice 逐像素对位。 */
    function fit() {
      var narrow = host.clientWidth && host.clientWidth / Math.max(host.clientHeight, 1) < 1.6;
      svg.setAttribute("preserveAspectRatio", narrow ? "xMidYMid meet" : "xMidYMid slice");
    }
    fit();
    var resizeObserver = new ResizeObserver(fit);
    resizeObserver.observe(host);
    field.classList.add("is-illustrated");
    this.mapCleanup = function () {
      observer.disconnect();
      resizeObserver.disconnect();
      field.removeEventListener("focusin", syncFocus);
      field.removeEventListener("focusout", syncFocus);
      field.classList.remove("is-illustrated");
      host.remove();
    };
  };

  /* ---------- 视觉 T02：节点由三维投影驱动 ----------
     地标名称标签、异常信号入口与星尘彩蛋都贴在三维投影点上，不再维护第二套 DOM 坐标。
     投影层每帧把目标点写进元素的 --project-x/--project-y（由 .zg-map-field.is-projected 规则合成 transform），
     把即时投影写在 data-anchor-x/y 供核对，并按 PARALLAX_MS 延迟采样标签位置制造视差；
     建筑包围盒的投影凸包画成轮廓环（.zg-focus-ring），选中态与键盘焦点环都落在建筑轮廓而非矩形框。
     贴附入口用 data-project-level / data-project-anchor / data-project-place 声明意图：
        anchor  top（默认，建筑顶部之上）| island-bottom（浮岛之下）| stardust（数据维修带右侧的空中） */
  var PARALLAX_MS = 50;
  /* 标签锚点在建筑顶部之上留一点空隙；取景时为标签预留的像素高度与左右余量。 */
  var LABEL_ANCHOR_GAP = 0.25;
  var LABEL_CLEARANCE_PX = 96;
  var LABEL_MARGIN_PX = 84;
  /* 取景目标矩形（占地图区域的比例）：右侧约三分之一留给节点详情面板。 */
  var FRAME = { left: 0.015, right: 0.62, top: 0.03, bottom: 0.93 };
  /* 首次引导条横贯标题区并会探进地图区域顶部约一成：有引导条时给标签留出这段空间。 */
  var FRAME_TOP_WITH_TUTORIAL = 0.17;
  /* 区域视图的目标矩形：详情面板未开时用满幅，面板打开后与总览一样让出右侧（见 syncDom）。 */
  var REGION_FRAME = { left: 0.03, right: 0.97, top: 0.06, bottom: 0.94 };
  var REGION_FRAME_WITH_PANEL = { left: 0.03, right: 0.62, top: 0.06, bottom: 0.94 };
  /* 星尘彩蛋的空中位置：取景后按地图区域的比例一次性反投影到数据维修带所在的深度，之后固定为世界坐标。 */
  /* 星尘在地图区域内的比例位置：取景把地标装进左侧约 62%、右侧留给详情面板，星尘要落在两者之间的天空空隙。
     0.60 让它留在面板左边界之内（面板打开时从约 65% 起），又与数据维修带之间留出可见的间隙。 */
  var STARDUST_SCREEN = { x: 0.6, y: 0.3 };
  /* 运镜：进入区域时镜头先抬升再俯冲降到等距视角（约 1.5 秒），拖拽或滚轮立即接管；减少动态效果下直接切换。 */
  var FLY_MS = 1500;
  var FLY_BUMP = 0.5;
  var ZOOM_MIN = 0.55;
  var ZOOM_MAX = 3.2;
  /* 聚焦运镜（规格 #61 §5）：以地标标签中心为锚把镜头推近。进入地图时聚焦下一可玩地标（约 1.08 倍），
     点击地标时再推近（从总览点约 1.15 倍，相对当前聚焦至少 1.12 倍，约 0.45 秒），解锁新地标后从总览飞越地形到它（约 1.8 秒）。
     倍率只是上限：任何地标标签将越出视口或钻到详情面板下面时就逐级减小倍率，全部标签始终完整可见。 */
  var FOCUS_ENTRY_FACTOR = 1.08;
  var FOCUS_CLICK_FACTOR = 1.15;
  var FOCUS_PUSH_RATIO = 1.12;
  var PUSH_MS = 450;
  var UNLOCK_FLY_MS = 1800;
  /* 投影标签的占用尺寸（CSS 像素）：宽 140，高含补星记录时约 64；锚点（建筑顶部的投影）是标签底边中点。 */
  var LABEL_HALF_WIDTH_PX = 70;
  var LABEL_HEIGHT_PX = 64;
  var SVG_NS = "http://www.w3.org/2000/svg";
  var RING_STATES = ["is-selected", "is-focused", "is-tutorial"];
  /* 轮廓环的可见状态：class 只在变化时写（见 syncDom 的说明）。 */
  function setRingState(ring, name, on) {
    if (ring.classList.contains(name) !== !!on) ring.classList.toggle(name, !!on);
  }
  var BUILDING_BADGES = {
    perfect: ".zg-starboost-perfect",
    starboost: ".zg-starboost-badge",
    rift: ".zg-rift-node-badge"
  };

  function convexHull(points) {
    var sorted = points.slice().sort(function (a, b) { return a.x - b.x || a.y - b.y; });
    function cross(o, a, b) { return (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x); }
    var lower = [];
    sorted.forEach(function (point) {
      while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], point) <= 0) lower.pop();
      lower.push(point);
    });
    var upper = [];
    for (var index = sorted.length - 1; index >= 0; index -= 1) {
      var point = sorted[index];
      while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], point) <= 0) upper.pop();
      upper.push(point);
    }
    lower.pop();
    upper.pop();
    return lower.concat(upper);
  }

  function easeInOutCubic(t) {
    return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
  }

  Game.prototype.startThreeMap = function (api, host, canvas, context) {
    var self = this;
    var THREE = api.THREE;
    var field = host.parentNode;
    var width = Math.max(host.clientWidth, 1);
    var height = Math.max(host.clientHeight, 1);
    var renderer = new THREE.WebGLRenderer({ canvas: canvas, context: context, antialias: true, alpha: false });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    renderer.setSize(width, height, false);
    renderer.shadowMap.type = THREE.PCFShadowMap; /* r185：PCFSoftShadowMap 已并入 PCFShadowMap（软 PCF），旧值已弃用 */
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.1;
    /* 渲染档位（视觉 T08）：自动检测按渲染器名——软件渲染（SwiftShader / llvmpipe）走低档，否则高档；
       玩家在设置里选了高 / 中 / 低 则以其选择为准。高档全部后处理与 2048 阴影；中档关环境光遮蔽、阴影降到 1024；
       低档泛光减半、关阴影与锚点泼色光、粒子与水面细分减半。档位与三档各自开关的效果作为公开结果写在画布的 data-render-* 上
       （泛光档位 data-render-bloom：full / half；场景点光源总数 data-render-lights 与其中色彩锚点的盏数 data-render-anchor-lights
       在区域建好后补写），三档的玩法与可交互性完全一致。 */
    var gl = renderer.getContext();
    var debugInfo = gl.getExtension("WEBGL_debug_renderer_info");
    var rendererName = String(debugInfo ? gl.getParameter(debugInfo.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER) || "");
    var preference = this.renderTierPreference();
    var tier = preference === "auto" ? (SOFTWARE_RENDERER.test(rendererName) ? "low" : "high") : preference;
    var features = TIER_FEATURES[tier];
    canvas.setAttribute("data-render-tier", tier);
    canvas.setAttribute("data-render-preference", preference);
    canvas.setAttribute("data-render-sao", features.sao ? "on" : "off");
    canvas.setAttribute("data-render-shadows", features.shadowSize ? String(features.shadowSize) : "off");
    canvas.setAttribute("data-render-particles", features.half ? "half" : "full");
    canvas.setAttribute("data-render-bloom", features.bloom >= 1 ? "full" : features.bloom > 0 ? "half" : "off");
    /* 低档关闭阴影：在首帧之前设定，材质直接按无阴影编译，不需要运行期重编。 */
    renderer.shadowMap.enabled = features.shadowSize > 0;
    var Dawn = window.ZhiyuRegionDawn || null;
    /* T04：系统中枢（含支线自动化工坊）由 aissop-region-system.js 程序化建模，与曙光港区共用 aissop-lowpoly.js。 */
    var System = window.ZhiyuRegionSystem || null;
    /* T05：暗潮深渊（疫区、猎手核心与旧世界档案石碑）由 aissop-region-abyss.js 程序化建模；三大区域自此全部重建，不再有图元岛。 */
    var Abyss = window.ZhiyuRegionAbyss || null;
    /* 区域装配件（aissop-lowpoly.js）：霓虹倒影光带要按相机视线方向铺在场景上，由这里而不是区域模块来放。 */
    var LP = window.ZhiyuLowPoly;

    var scene = new THREE.Scene();
    /* 色调基调（ADR-0003）：赛博朋克不等于阴森。雾色同时是天空底色，取有明度的颜色而非近黑，
       密度放宽让远景保留层次而不是沉成黑块。
       三区雾色各自生效（规格 #86 §4）：场景的背景与雾色跟随当前视图——区域视图取该区雾色，聚焦视图取锚定地标所在区域，
       地图总览取三区中间调（三区雾色在线性空间的均值）。此前只有曙光港区的雾色被场景读取，另两区导出的是死数据。
       切换时线性插值约 FOG_MS，减少动态效果下直切；当前雾色以 sRGB 十六进制写在画布 data-fog-color 上，作为公开结果。 */
    var FOG_MS = 600;
    /* 三区模块按固定次序登记（id 与区域模块导出的 fogColor / cloudColor 配对）；缺席的模块跳过。 */
    var regionOrder = [["dawn", Dawn], ["system", System], ["abyss", Abyss]].filter(function (entry) { return entry[1]; });
    var regionFog = {};
    regionOrder.forEach(function (entry) {
      regionFog[entry[0]] = new THREE.Color(entry[1].fogColor);
    });
    var fogPalette = Object.keys(regionFog).map(function (id) { return regionFog[id]; });
    var fogColor = fogPalette.length
      ? fogPalette.reduce(function (mean, color) { return mean.add(color); }, new THREE.Color(0, 0, 0)).multiplyScalar(1 / fogPalette.length)
      : new THREE.Color(0x1a2a55);
    var fog = { from: null, to: fogColor.clone(), started: 0, scratch: new THREE.Color() };
    scene.background = fogColor.clone();
    scene.fog = new THREE.FogExp2(fogColor.getHex(), 0.008);
    /* 画布带 alpha 通道，后处理输出后背景 alpha 可能为 0 而透出页面底色；显式以雾色做不透明清屏，
       保证天空就是雾色，不随 CSS 层变化。 */
    renderer.setClearColor(fogColor, 1);
    var fogHex = "";
    function applyFog(color) {
      scene.background.copy(color);
      scene.fog.color.copy(color);
      renderer.setClearColor(color, 1);
    }
    /* 当前雾色只在变化时写 DOM：插值期间约每帧一次，镜头停稳后不再写。 */
    function publishFog() {
      var hex = scene.background.getHexString();
      if (hex === fogHex) return;
      fogHex = hex;
      canvas.setAttribute("data-fog-color", hex);
    }
    function setFog(target, instant) {
      fog.to.copy(target);
      if (reduced || instant) {
        fog.from = null;
        applyFog(fog.to);
      } else {
        fog.from = scene.background.clone();
        fog.started = performance.now();
      }
      publishFog();
    }
    function updateFog(now) {
      if (!fog.from) return;
      var progress = Math.min(1, (now - fog.started) / FOG_MS);
      applyFog(fog.scratch.copy(fog.from).lerp(fog.to, progress));
      if (progress >= 1) fog.from = null;
      publishFog();
    }
    var aspect = width / height;
    var camera = new THREE.OrthographicCamera(-11 * aspect, 11 * aspect, 11, -11, 0.1, 120);
    camera.position.set(13, 15, 19);
    camera.lookAt(0, 0, 0);
    /* r155 起光照为物理模式：辐照度不再乘 π，管线改为线性空间计算、sRGB 输出；T03 起经 ACES 色调映射与后处理输出，
       光强按 1366×768 固定机位截图重新标定：暖色主光自右后上方投射阴影，冷色补光照亮朝向镜头的背光面。
       半球光的地面色与强度决定背光面与阴影区的明度：取深蓝灰而非近黑，阴影里仍能看清材质。 */
    scene.add(new THREE.HemisphereLight(0xb8d4f0, 0x3a4470, 0.85));
    var keyLight = new THREE.DirectionalLight(0xffe2b8, 1.5);
    keyLight.position.set(14, 18, -8);
    keyLight.castShadow = true;
    var shadowSize = features.shadowSize || 1024;
    keyLight.shadow.mapSize.set(shadowSize, shadowSize);
    keyLight.shadow.camera.left = -32;
    keyLight.shadow.camera.right = 32;
    keyLight.shadow.camera.top = 32;
    keyLight.shadow.camera.bottom = -32;
    keyLight.shadow.camera.near = 1;
    keyLight.shadow.camera.far = 90;
    keyLight.shadow.bias = -0.0006;
    keyLight.shadow.normalBias = 0.03;
    scene.add(keyLight);
    scene.add(keyLight.target);
    var fillLight = new THREE.DirectionalLight(0x7a9cff, 0.6);
    fillLight.position.set(-10, 8, 16);
    scene.add(fillLight);
    /* 环境反射（湿地反光，规格 #86 §6）：一枚顶点色渐变天球与一个高动态范围“落日”，连同真实场景里的城市光云与霓虹
     * 一起烘成 PMREM——三区建成后再在水面上方捕获（见下方 captureEnvironment）。等距正交相机下整片水面映的是同一个
     * 镜面方向，它掠过曙光港区的上空：此前环境里只有合成天球的暗蓝，水面因此发黑（总览右侧空水面均值 24.8）；
     * 环境里有了云与霓虹的自发光，水面才真正映出它们的颜色。 */
    var pmrem = new THREE.PMREMGenerator(renderer);
    var envSkyGeometry = new THREE.SphereGeometry(50, 24, 16);
    var envColors = [];
    var envPosition = envSkyGeometry.attributes.position;
    var zenith = new THREE.Color(0x0a1020);
    var horizon = new THREE.Color(0x2a4a6a);
    var nadir = new THREE.Color(0x05080f);
    var glow = new THREE.Color(0x6a4a3a);
    for (var v = 0; v < envPosition.count; v += 1) {
      var ny = envPosition.getY(v) / 50;
      var color = ny >= 0 ? horizon.clone().lerp(zenith, Math.pow(ny, 0.6)) : horizon.clone().lerp(nadir, Math.pow(-ny, 0.5));
      if (ny > -0.1 && ny < 0.25) color.lerp(glow, (1 - Math.abs(ny - 0.08) / 0.2) * 0.6);
      envColors.push(color.r, color.g, color.b);
    }
    envSkyGeometry.setAttribute("color", new THREE.Float32BufferAttribute(envColors, 3));
    var envSky = new THREE.Mesh(envSkyGeometry, new THREE.MeshBasicMaterial({ side: THREE.BackSide, vertexColors: true, fog: false }));
    var sunDisc = new THREE.Mesh(new THREE.SphereGeometry(5, 8, 8), new THREE.MeshBasicMaterial({ color: new THREE.Color(7, 5.2, 3.4), fog: false }));
    sunDisc.position.set(42, 26, -22);
    /* 环境反射强度 0.3 → 0.6：铺满画面的水面是金属度 0.65、粗糙度 0.08 的镜面，它映出的天光由这里决定。 */
    scene.environmentIntensity = 0.6;
    var environment = null;
    function captureEnvironment() {
      /* 天球与落日临时挂进真实场景，与云、霓虹同一帧烘进 PMREM；捕获后即移除并释放。 */
      scene.add(envSky);
      scene.add(sunDisc);
      environment = pmrem.fromScene(scene, 0.04).texture;
      scene.environment = environment;
      scene.remove(envSky);
      scene.remove(sunDisc);
      pmrem.dispose();
      envSkyGeometry.dispose();
      sunDisc.geometry.dispose();
    }

    var reduced = !!(this.state && this.state.settings && this.state.settings.reducedMotion) || window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    var archiveUnlocked = this.isArchiveUnlocked();

    /* ---------- 地标：三大区域全部由区域模块程序化建模；buildIsland 只是区域模块缺席时的图元兜底 ---------- */
    var landmarks = [];
    var regionModules = regionOrder.map(function (entry) { return entry[1]; });
    var landmarkOptions = { reduced: reduced };
    function buildProceduralLandmark(level) {
      for (var index = 0; index < regionModules.length; index += 1) {
        var module = regionModules[index];
        if (module.landmarkIds.indexOf(level.id) >= 0) return module.buildLandmark(THREE, level, landmarkOptions);
      }
      return null;
    }
    function buildIsland(level, radius, rockHeight) {
      var group = new THREE.Group();
      var color = level.scene.color;
      var structures = [];
      var rock = new THREE.Mesh(
        new THREE.CylinderGeometry(radius, radius * 0.38, rockHeight, 7),
        new THREE.MeshStandardMaterial({ color: 0x142540, roughness: 0.82, metalness: 0.2 })
      );
      rock.position.y = -rockHeight / 2;
      rock.castShadow = true;
      group.add(rock);
      /* 兜底图元：颜色向雾色靠拢并压暗，避免与已重建区域的风格冲突。 */
      var fogTint = new THREE.Color(fogColor);
      var top = new THREE.Mesh(
        new THREE.CylinderGeometry(radius * 0.96, radius, 0.3, 7),
        new THREE.MeshStandardMaterial({ color: new THREE.Color(color).lerp(fogTint, 0.55).multiplyScalar(0.8), emissive: color, emissiveIntensity: 0.22, roughness: 0.65 })
      );
      top.userData.baseColor = new THREE.Color(color).lerp(fogTint, 0.55).multiplyScalar(0.8);
      top.position.y = 0.15;
      top.receiveShadow = true;
      group.add(top);
      function structure(geometry, tint) {
        var mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({
          color: new THREE.Color(tint || color).lerp(fogTint, 0.5).multiplyScalar(0.82),
          emissive: color,
          emissiveIntensity: 0.48,
          roughness: 0.48,
          metalness: 0.35
        }));
        mesh.userData.baseColor = new THREE.Color(tint || color).lerp(fogTint, 0.5).multiplyScalar(0.82);
        mesh.castShadow = true;
        group.add(mesh);
        structures.push(mesh);
        return mesh;
      }
      /* 兜底图元：按地标类型给一枚带环的图腾（T05 起三大区域都有程序化建筑，这些分支只在区域模块缺席时出现）。 */
      var fallbackCore = structure(new THREE.OctahedronGeometry(0.7), level.visual === "plague" ? 0x7dff6a : level.visual === "hunter" ? 0xff9eb8 : level.visual === "archive" ? 0xf5e3b8 : 0xffffff);
      fallbackCore.position.y = 1.3;
      var fallbackRing = structure(new THREE.TorusGeometry(1.2, 0.08, 8, 32));
      fallbackRing.position.y = 1.3;
      fallbackRing.rotation.x = Math.PI / 3;
      var fallbackSpires = level.visual === "tower" ? 4 : level.visual === "plague" ? 3 : 0;
      for (var spireIndex = 0; spireIndex < fallbackSpires; spireIndex += 1) {
        var spireAngle = spireIndex * Math.PI * 2 / fallbackSpires;
        structure(new THREE.BoxGeometry(0.2, 0.5 + spireIndex * 0.1, 0.2), color).position.set(Math.cos(spireAngle) * 0.95, 1.2 + (spireIndex % 2) * 0.3, Math.sin(spireAngle) * 0.95);
      }
      /* 地标包围盒（组局部坐标）= 岛面顶盘 + 顶盘之上的建筑：轮廓环、标签锚点与徽记位置都由它派生。 */
      var hullBox = new THREE.Box3();
      var geometryBox = new THREE.Box3();
      [top].concat(structures).forEach(function (mesh) {
        mesh.updateMatrix();
        mesh.geometry.computeBoundingBox();
        geometryBox.copy(mesh.geometry.boundingBox).applyMatrix4(mesh.matrix);
        hullBox.union(geometryBox);
      });
      return {
        level: level,
        group: group,
        top: top,
        structures: structures,
        hullBox: hullBox,
        bottom: -rockHeight,
        ringRadius: 2.55,
        ringY: 0.4,
        floating: true,
        glowScale: 0.4,
        phase: 0,
        label: null,
        labelEntry: null,
        ring: null,
        badgesKey: null,
        badgeMeshes: []
      };
    }
    var frameShift = new THREE.Vector3();
    window.ZhiyuCampaign.nodeOrder.forEach(function (levelId, index) {
      var level = window.ZhiyuCampaign.get(levelId);
      var item = buildProceduralLandmark(level);
      if (!item) item = buildIsland(level, 2.15, 2.8 + index * 0.2);
      item.phase = index * 0.9;
      /* 旧世界档案在全部主线完成前完全隐藏：不为它另建第二套场景。石碑所在处的迷雾穹罩由暗潮深渊区域模块产出，
         解锁后挂载时迷雾散去、全息铭文淡入（区域与地标的 update 驱动，减少动态效果下直接呈现终态）。 */
      item.group.visible = level.kind !== "archive" || archiveUnlocked;
      item.group.position.set(level.scene.x, 0, level.scene.z);
      scene.add(item.group);
      /* 取景用的静止包围盒（地标局部坐标）：浮岛漂浮只改 position.y，取景按静止姿态算，运镜回总览时标签落在同一位置。
         程序化地标的取景盒由区域模块按建筑本体给出（不含光柱、烟羽等特效，已是局部坐标）；图元地标按整组算后平移回局部。 */
      item.group.updateMatrixWorld(true);
      if (!item.frameBox) {
        item.frameBox = new THREE.Box3().setFromObject(item.group);
        frameShift.set(-level.scene.x, 0, -level.scene.z);
        item.frameBox.translate(frameShift);
      }
      landmarks.push(item);
    });
    var islands = landmarks;
    /* 区域地貌：三大区域各自由区域模块产出，每帧依次 update，环境光遮蔽时各自隐藏雾层与特效。
       渲染档位、减少动态效果与档案解锁状态一并交给区域：暗潮深渊据此决定迷雾穹罩是静止笼罩、散开还是直接散尽。 */
    var regions = regionModules.map(function (module) { return module.build(THREE, { tier: tier, reduced: reduced, archiveUnlocked: archiveUnlocked, anchorLights: features.anchorLights }); });
    regions.forEach(function (entry) { scene.add(entry.group); });
    /* 公开结果：场景里的点光源总数与其中色彩锚点的盏数（按片元计价的灯，低档据此减负），写在画布 data-render-lights / data-render-anchor-lights 上。 */
    var pointLightCount = 0;
    scene.traverse(function (object) { if (object.isPointLight) pointLightCount += 1; });
    canvas.setAttribute("data-render-lights", String(pointLightCount));
    canvas.setAttribute("data-render-anchor-lights", String(regions.reduce(function (sum, entry) { return sum + (entry.anchorLights || 0); }, 0)));
    /* 地标与三区都已在场景里：此刻把天球、落日、城市光云与霓虹一并烘进环境贴图，水面与金属才有真实的天光反射。 */
    captureEnvironment();
    /* 城市光云与水面霓虹源的公开结果（规格 #86 §5–§6）：区域交出自己的云与立在水面上的霓虹点光源，投影层每帧把云心、
     * 以及光源关于水面的镜面点投影到画布上（与 data-anchor-x/y 同一布局像素空间），写在 data-cloud-points / data-water-points
     * 上——亮度门槛测试据此采样云本体与水面反射点，不写死像素位置。
     * 色彩锚点（规格 #86 §2，V3-T03）：区域交出本区的自发光广告牌 colorAnchors（[{ object, color }]），牌心同样投影到画布，
     * 写在 data-billboard-points 上——色编码测试据此采样牌面与它四周的泼色。 */
    var regionClouds = [];
    var colorAnchors = [];
    var waterLights = [];
    regions.forEach(function (entry, index) {
      var regionId = regionOrder[index][0];
      (entry.clouds || []).forEach(function (cloud) { regionClouds.push({ region: regionId, object: cloud.mesh }); });
      (entry.colorAnchors || []).forEach(function (anchor) { colorAnchors.push({ region: regionId, object: anchor.object }); });
      (entry.waterLights || []).forEach(function (light) {
        waterLights.push({ region: regionId, position: new THREE.Vector3(light.position[0], light.position[1], light.position[2]), level: entry.waterLevel, color: light.color, intensity: light.intensity });
      });
    });
    /* 霓虹倒影光带（装配件在 aissop-lowpoly.js）：每盏水面上的霓虹点光源，在它的镜面点处向观众方向铺一条加色渐变。
     * 镜面点 = 光源关于水面的虚像沿视线回到水面处；等距正交相机下视线方向恒定，整片水面的镜面方向相同。
     * 光带挂在场景上（不随区域组），由 mapCleanup 的遍历统一释放；它不写深度，排除出环境光遮蔽。 */
    var streakMap = LP.streakTexture(THREE);
    var viewDir = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion);
    var horizontal = Math.sqrt(viewDir.x * viewDir.x + viewDir.z * viewDir.z);
    var streakMeshes = waterLights.map(function (entry) {
      var position = entry.position;
      var height = position.y - entry.level;
      var travel = height / viewDir.y;
      var mirror = [position.x + viewDir.x * travel, entry.level + 0.3, position.z + viewDir.z * travel];
      /* 倒影自镜面点朝观众方向拉长（视线方向指向场景内部，朝观众是它的反方向）：光源越高、越亮，拉得越长、越宽。
       * 起点略退到镜面点后方——那段多半被脚下的平台挡住，露出平台边缘的光带恰好从边缘开始。光带抬到水面波峰
       * （约 0.28）之上，否则会被起伏的水面自身挡住。 */
      var reach = 1.6 + height * 0.7;
      var towardX = -viewDir.x / horizontal;
      var towardZ = -viewDir.z / horizontal;
      var from = [mirror[0] - towardX * 0.8, mirror[1], mirror[2] - towardZ * 0.8];
      var to = [mirror[0] + towardX * reach, mirror[1], mirror[2] + towardZ * reach];
      var color = new THREE.Color(entry.color);
      return LP.lightStreak(THREE, { group: scene }, { texture: streakMap, color: [color.r, color.g, color.b], from: from, to: to, width: 0.7 + entry.intensity * 0.5, hdr: entry.intensity * 1.7 });
    });

    /* 主线路径：自港区东端沿系统中枢基座南侧的甲板，经暗潮深渊西北的坍塌坡道下到坑底，沿断裂的道路经过疫区、通到反应堆脚下
       （港区内部由发光道路承担连接；系统中枢的地标各有基座，路径若穿过建筑会割裂画面，改走基座南侧的甲板面）。 */
    var routePoints = [
      new THREE.Vector3(10.6, 0.35, 0.1),
      new THREE.Vector3(12.8, -0.45, 5.6),
      new THREE.Vector3(7.0, -0.45, 6.9),
      new THREE.Vector3(0.5, -0.45, 7.0),
      new THREE.Vector3(-7.5, -0.45, 7.2),
      new THREE.Vector3(-13.8, -0.45, 7.3),
      new THREE.Vector3(-14.8, 0.2, 10.5),
      new THREE.Vector3(-16.0, -1.55, 12.0),
      new THREE.Vector3(-16.1, -1.78, 13.4),
      new THREE.Vector3(-15.5, -1.78, 16.6),
      new THREE.Vector3(-12.0, -1.78, 18.15),
      new THREE.Vector3(-9.6, -1.78, 18.05),
      new THREE.Vector3(-7.2, -1.78, 17.55),
      new THREE.Vector3(-5.5, -1.78, 17.0)
    ];
    var route = new THREE.CatmullRomCurve3(routePoints);
    scene.add(new THREE.Mesh(
      new THREE.TubeGeometry(route, 64, 0.07, 5, false),
      new THREE.MeshBasicMaterial({ color: 0x62eafa, transparent: true, opacity: 0.75 })
    ));
    /* 下一处可进入地标脚下的光环：跟随 .zg-node.is-next，没有目标时隐藏；半径按地标广场尺寸缩放。 */
    var ring = new THREE.Mesh(
      new THREE.TorusGeometry(2.55, 0.07, 8, 64),
      new THREE.MeshBasicMaterial({ color: 0x8effff, transparent: true, opacity: 0.9 })
    );
    ring.rotation.x = Math.PI / 2;
    scene.add(ring);

    /* ---------- 后处理：渲染 → 泛光 → 环境光遮蔽 → 色调映射输出；三个开关供渲染档位切换 ---------- */
    var composer = new api.EffectComposer(renderer);
    composer.setPixelRatio(renderer.getPixelRatio());
    composer.setSize(width, height);
    composer.addPass(new api.RenderPass(scene, camera));
    /* 泛光：阈值取 1.0——渲染目标里只有 HDR 大于 1 的像素（霓虹窗格、广告牌、光柱）才晕开；此前阈值 50 高于场景里
       任何像素，泛光从未生效。强度与半径取温和值，辉光只抬亮发光件周围，不把画面糊成一片。发光件的 HDR 倍率由
       lowpoly 夹在 3 以内，低档机不被泛光拖慢。低档的强度减半（features.bloom = 0.5，规格 #86 §3「中低档可减半」）：
       软件渲染下泛光仍是最便宜的一档后处理，关掉它霓虹就只是一块平涂，所以只减半而不关闭。 */
    var bloomPass = new api.UnrealBloomPass(new THREE.Vector2(width, height), 0.35 * features.bloom, 0.4, 1.0);
    composer.addPass(bloomPass);
    var saoPass = null;
    if (features.sao) {
      saoPass = new api.SAOPass(scene, camera);
      /* 环境光遮蔽的参数必须写在 SAOPass 真正读取的 params 上（SAOPass.render 读 params.saoBias / saoIntensity /
         saoKernelRadius / saoScale）：此前写在 pass 实例上的 kernelRadius / minDistance / maxDistance 是死属性，实际一直跑
         默认值。核半径 24px 只在接触区附近采样，偏差 0.6 与强度 0.35 保留墙脚、台阶内侧的立体感。 */
      saoPass.params.saoKernelRadius = 24;
      saoPass.params.saoIntensity = 0.35;
      saoPass.params.saoBias = 0.6;
      /* scale 决定遮挡判据里视线距离的尺度（缩放距离 = scale × 距离 / 相机 far）。默认 1 配上正交相机的 far=120，把任何微小
         的法线起伏放大 120 倍：顶点波动的水面波谷整片自我遮挡，遮蔽量远超 1，1 − 遮蔽 变成负的辐射，经 ACES 后要么纯黑
         要么翻成假白——这才是水面被压黑的根因。取 40 后即便全部采样都贴近墙面，遮蔽量也不超过 0.35 × (3 − 0.6) ≈ 0.84，
         波谷不再自我遮挡，只有真正高出切平面的邻近几何才产生遮蔽，远处与水面不再被压黑。 */
      saoPass.params.saoScale = 40;
      /* 环境光遮蔽只按不透明几何计算：雾层、光柱、广告牌、粒子与地标特效（全息屏、火星、推进器喷焰）在深度/法线 pass 中临时隐藏。 */
      var saoExclude = [];
      regions.forEach(function (entry) { saoExclude = saoExclude.concat(entry.aoExclude); });
      landmarks.forEach(function (item) { if (item.aoExclude) saoExclude = saoExclude.concat(item.aoExclude); });
      saoExclude = saoExclude.concat(streakMeshes);
      var saoRender = saoPass.render.bind(saoPass);
      saoPass.render = function (rendererArg, writeBuffer, readBuffer, deltaTime, maskActive) {
        saoExclude.forEach(function (object) { object.visible = false; });
        saoRender(rendererArg, writeBuffer, readBuffer, deltaTime, maskActive);
        saoExclude.forEach(function (object) { object.visible = true; });
      };
      composer.addPass(saoPass);
    }
    composer.addPass(new api.OutputPass());

    /* ---------- 投影层状态 ---------- */
    var extras = [];
    var landmarksById = {};
    landmarks.forEach(function (item) { landmarksById[item.level.id] = item; });
    var rightAxis = new THREE.Vector3();
    var upAxis = new THREE.Vector3();
    var scratch = new THREE.Vector3();
    var anchorWorld = new THREE.Vector3();
    var screenPoint = { x: 0, y: 0 };
    var stardustWorld = new THREE.Vector3();
    function projectToScreen(point, target) {
      scratch.copy(point).project(camera);
      target.x = (scratch.x + 1) / 2 * width;
      target.y = (1 - scratch.y) / 2 * height;
      return target;
    }

    /* ---------- 取景与运镜：视图 = 相对等距基准位姿的平移偏移 + 缩放；总览/区域各算一次，运镜在两者间插值 ---------- */
    var ISO = {
      azimuth: Math.atan2(13, 19),
      distance: Math.sqrt(13 * 13 + 15 * 15 + 19 * 19),
      elevation: Math.asin(15 / Math.sqrt(13 * 13 + 15 * 15 + 19 * 19))
    };
    var canonicalPosition = new THREE.Vector3(13, 15, 19);
    var canonicalQuaternion = new THREE.Quaternion();
    camera.zoom = 1;
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    canonicalQuaternion.copy(camera.quaternion);
    rightAxis.setFromMatrixColumn(camera.matrixWorld, 0);
    upAxis.setFromMatrixColumn(camera.matrixWorld, 1);
    var worldBox = new THREE.Box3();
    var corner = new THREE.Vector3();
    /* 视图有三种：overview（总览）、region（单一区域）、focus（聚焦一处地标：进入地图时的下一可玩地标，或玩家点击的地标）。
       聚焦视图记下锚定地标 view.focus、相对总览的推近倍率 view.factor，以及这次聚焦是否来自点击（view.pushed）：
       点击只推近一次，再点同一地标镜头不再动；尺寸变化时据此重算。 */
    var view = { kind: "overview", region: null, focus: null, factor: 1, pushed: false, offset: new THREE.Vector3(), zoom: 1 };
    var fly = null;
    var cameraBase = { x: camera.position.x, y: camera.position.y, z: camera.position.z };
    function regionItems(id) {
      return landmarks.filter(function (item) { return item.level.region === id; });
    }
    /* 把地标（含标签余量）装进目标矩形：先按基准位姿投影包围盒，再算缩放与沿右轴/上轴的平移量。 */
    function computeFramedView(items, rect, cap) {
      camera.position.copy(canonicalPosition);
      camera.quaternion.copy(canonicalQuaternion);
      camera.zoom = 1;
      camera.updateProjectionMatrix();
      camera.updateMatrixWorld();
      var minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      items.forEach(function (item) {
        if (!item.group.visible) return;
        worldBox.copy(item.frameBox);
        frameShift.set(item.group.position.x, 0, item.group.position.z);
        worldBox.translate(frameShift);
        for (var bit = 0; bit < 8; bit += 1) {
          corner.set(bit & 1 ? worldBox.max.x : worldBox.min.x, bit & 2 ? worldBox.max.y : worldBox.min.y, bit & 4 ? worldBox.max.z : worldBox.min.z);
          projectToScreen(corner, screenPoint);
          minX = Math.min(minX, screenPoint.x);
          maxX = Math.max(maxX, screenPoint.x);
          minY = Math.min(minY, screenPoint.y);
          maxY = Math.max(maxY, screenPoint.y);
        }
      });
      if (!isFinite(minX)) return { offset: new THREE.Vector3(), zoom: 1 };
      minX -= LABEL_MARGIN_PX;
      maxX += LABEL_MARGIN_PX;
      minY -= LABEL_CLEARANCE_PX;
      maxY += 10;
      var zoom = Math.min(
        (rect.right - rect.left) * width / (maxX - minX),
        (rect.bottom - rect.top) * height / (maxY - minY),
        cap
      );
      /* 正交相机沿自身右轴/上轴平移即整体平移画面：把包围盒中心移到目标矩形中心。 */
      var deltaX = ((minX + maxX) / 2 - (rect.left + rect.right) / 2 * width) * 2 * camera.right / (zoom * width);
      var deltaY = ((rect.top + rect.bottom) / 2 * height - (minY + maxY) / 2) * 2 * camera.top / (zoom * height);
      return { offset: rightAxis.clone().multiplyScalar(deltaX).addScaledVector(upAxis, deltaY), zoom: zoom };
    }
    function computeOverview() {
      var frameTop = self.screen.querySelector(".zg-tutorial") ? FRAME_TOP_WITH_TUTORIAL : FRAME.top;
      return computeFramedView(landmarks, { left: FRAME.left, right: FRAME.right, top: frameTop, bottom: FRAME.bottom }, 1.15);
    }
    function computeRegionView(id, panelOpen) {
      var rect = panelOpen === undefined ? (field.querySelector(".zg-node-detail") ? REGION_FRAME_WITH_PANEL : REGION_FRAME) : (panelOpen ? REGION_FRAME_WITH_PANEL : REGION_FRAME);
      return computeFramedView(regionItems(id), rect, 1.8);
    }
    /* 把相机临时摆到某个候选视图上，供投影测量用（取景计算都把相机当草稿，最后由 applyView 落到真实视图）。 */
    function placeCameraAt(candidate) {
      camera.position.copy(canonicalPosition).add(candidate.offset);
      camera.quaternion.copy(canonicalQuaternion);
      camera.zoom = candidate.zoom;
      camera.updateProjectionMatrix();
      camera.updateMatrixWorld();
    }
    /* 以地标标签中心为锚推近：缩放 factor 倍，同时沿右轴/上轴平移，使锚点在画面上保持不动（与滚轮以指针为锚同一几何）。 */
    function computeAnchoredZoom(base, item, factor) {
      placeCameraAt(base);
      anchorWorld.set(item.level.scene.x, item.hullBox.max.y + LABEL_ANCHOR_GAP, item.level.scene.z);
      projectToScreen(anchorWorld, screenPoint);
      var unitX = (camera.right - camera.left) / base.zoom / width;
      var unitY = (camera.top - camera.bottom) / base.zoom / height;
      var anchorX = (screenPoint.x - width / 2) * unitX;
      var anchorY = -((screenPoint.y - LABEL_HEIGHT_PX / 2) - height / 2) * unitY;
      var zoom = Math.min(ZOOM_MAX, base.zoom * factor);
      var shift = 1 - base.zoom / zoom;
      return { offset: base.offset.clone().addScaledVector(rightAxis, anchorX * shift).addScaledVector(upAxis, anchorY * shift), zoom: zoom };
    }
    /* 候选取景下全部可见地标的标签是否完整落在可视范围内：左、下以地图区域为界，上以首次引导条（若有）为界，
       右侧让出详情面板的区域——面板随时可能打开，聚焦视图不因面板开合重新取景。 */
    function keepsLabelsInView(candidate) {
      placeCameraAt(candidate);
      var top = self.screen.querySelector(".zg-tutorial") ? FRAME_TOP_WITH_TUTORIAL * height : 0;
      var right = REGION_FRAME_WITH_PANEL.right * width;
      var ok = true;
      landmarks.forEach(function (item) {
        if (!ok || !item.group.visible) return;
        anchorWorld.set(item.level.scene.x, item.hullBox.max.y + LABEL_ANCHOR_GAP, item.level.scene.z);
        projectToScreen(anchorWorld, screenPoint);
        if (screenPoint.x - LABEL_HALF_WIDTH_PX < 0 || screenPoint.x + LABEL_HALF_WIDTH_PX > right || screenPoint.y - LABEL_HEIGHT_PX < top || screenPoint.y > height) ok = false;
      });
      return ok;
    }
    /* 聚焦取景：在总览上以指定地标为锚推近 factor 倍；若有标签会被推出可视范围，就逐级减小倍率（最小退回总览）。 */
    function computeFocusView(levelId, factor) {
      var base = computeOverview();
      var item = landmarksById[levelId];
      if (!item || !item.group.visible) return { offset: base.offset, zoom: base.zoom, factor: 1 };
      for (var attempt = factor; attempt > 1.001; attempt -= 0.02) {
        var candidate = computeAnchoredZoom(base, item, attempt);
        if (keepsLabelsInView(candidate)) return { offset: candidate.offset, zoom: candidate.zoom, factor: attempt };
      }
      return { offset: base.offset, zoom: base.zoom, factor: 1 };
    }
    function applyView(bump) {
      if (bump) {
        /* 俯冲：视线焦点不变，仰角临时抬高，读作镜头从高空落下。 */
        var elevation = ISO.elevation + bump;
        camera.position.set(
          Math.cos(elevation) * Math.sin(ISO.azimuth),
          Math.sin(elevation),
          Math.cos(elevation) * Math.cos(ISO.azimuth)
        ).multiplyScalar(ISO.distance).add(view.offset);
        camera.lookAt(view.offset);
      } else {
        camera.position.copy(canonicalPosition).add(view.offset);
        camera.quaternion.copy(canonicalQuaternion);
      }
      camera.zoom = view.zoom;
      camera.updateProjectionMatrix();
      camera.updateMatrixWorld();
      cameraBase = { x: camera.position.x, y: camera.position.y, z: camera.position.z };
    }
    function resetProjectionHistory() {
      landmarks.forEach(function (item) {
        if (item.labelEntry) {
          item.labelEntry.history.length = 0;
          item.labelEntry.placed = false;
        }
        item.ringPoints = null;
      });
      extras.forEach(function (entry) {
        entry.history.length = 0;
        entry.placed = false;
      });
    }
    function syncRegionButtons() {
      /* 聚焦视图不对应视图条上的任何按钮：三个区域与总览都不按下。 */
      var wanted = view.kind === "region" ? view.region : view.kind === "focus" ? "focus" : "overview";
      field.querySelectorAll(".zg-region-button").forEach(function (node) {
        var pressed = node.getAttribute("data-region") === wanted ? "true" : "false";
        if (node.getAttribute("aria-pressed") !== pressed) node.setAttribute("aria-pressed", pressed);
      });
    }
    /* 切换视图：减少动态效果或要求即时（挂载、尺寸变化）时直接切换，否则运镜（默认约 FLY_MS，点击推近与解锁飞越各有时长）。 */
    function startFly(target, ms) {
      if (reduced || !ms) {
        fly = null;
        view.offset.copy(target.offset);
        view.zoom = target.zoom;
        applyView();
      } else {
        fly = { from: { offset: view.offset.clone(), zoom: view.zoom }, to: target, started: performance.now(), ms: ms };
      }
      resetProjectionHistory();
      requestDraw();
    }
    /* 视图对应的雾色：区域视图取该区雾色，聚焦视图取锚定地标所在区域，总览取三区中间调。 */
    function fogForView(kind, id) {
      if (kind === "region") return regionFog[id] || fogColor;
      if (kind === "focus") {
        var item = landmarksById[id];
        return (item && regionFog[item.level.region]) || fogColor;
      }
      return fogColor;
    }
    function setView(kind, id, options) {
      var settings = options || {};
      var target;
      if (kind === "focus") {
        target = computeFocusView(id, settings.factor || FOCUS_ENTRY_FACTOR);
        view.factor = target.factor;
      } else {
        target = kind === "region" ? computeRegionView(id) : computeOverview();
        view.factor = 1;
      }
      view.kind = kind;
      view.region = kind === "region" ? id : null;
      view.focus = kind === "focus" ? id : null;
      view.pushed = kind === "focus" && !!settings.pushed;
      /* 记下进入区域视图时详情面板的开合状态，之后只在它变化时重新取景（见 syncDom），不覆盖玩家的平移缩放。 */
      view.panelOpen = kind === "region" ? !!field.querySelector(".zg-node-detail") : undefined;
      field.setAttribute("data-view", kind === "region" ? id : kind);
      if (kind === "focus") field.setAttribute("data-focus-level", id);
      else field.removeAttribute("data-focus-level");
      syncRegionButtons();
      /* 雾色随视图切换：与运镜同一规则——即时（挂载、尺寸变化）或减少动态效果下直切，否则插值过渡。 */
      setFog(fogForView(kind, id), !!settings.instant);
      /* 星尘的空中位置：数据维修带右侧、详情面板之上的天空空隙，按数据维修带的深度反投影成世界坐标。
         总以总览取景计算，之后固定为世界坐标——无论当前是哪种视图，星尘相对地图的位置不变。 */
      var overview = kind === "overview" ? target : computeOverview();
      placeCameraAt(overview);
      var repair = landmarksById["data-repair"];
      scratch.set(repair.level.scene.x, 0, repair.level.scene.z).project(camera);
      scratch.set(STARDUST_SCREEN.x * 2 - 1, 1 - STARDUST_SCREEN.y * 2, scratch.z).unproject(camera);
      stardustWorld.copy(scratch);
      startFly(target, settings.instant ? 0 : (settings.ms || FLY_MS));
    }
    function cancelFly() {
      if (!fly) return;
      fly = null;
      applyView();
    }
    function clampOffset() {
      var x = view.offset.dot(rightAxis);
      var y = view.offset.dot(upAxis);
      view.offset.addScaledVector(rightAxis, Math.max(-24, Math.min(24, x)) - x);
      view.offset.addScaledVector(upAxis, Math.max(-16, Math.min(16, y)) - y);
    }
    /* 画布的 CSS 尺寸与布局尺寸之比：游戏界面可能整体缩放，指针位移要换算到布局像素再换算成世界单位。 */
    function screenScale() {
      var box = canvas.getBoundingClientRect();
      return box.width && width ? box.width / width : 1;
    }
    /* 拖拽平移：画面跟随指针，相机沿右轴/上轴反向移动。 */
    function pan(deltaPx, deltaPy) {
      var scale = screenScale();
      var unitX = (camera.right - camera.left) / view.zoom / width;
      var unitY = (camera.top - camera.bottom) / view.zoom / height;
      view.offset.addScaledVector(rightAxis, -deltaPx / scale * unitX).addScaledVector(upAxis, deltaPy / scale * unitY);
      clampOffset();
      applyView();
    }
    /* 滚轮缩放：以指针所指的点为锚缩放，该点在画面上保持不动。 */
    function zoomBy(factor, clientX, clientY) {
      var rect = canvas.getBoundingClientRect();
      var zoom = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, view.zoom * factor));
      if (zoom === view.zoom) return;
      var scale = screenScale();
      var unitX = (camera.right - camera.left) / view.zoom / width;
      var unitY = (camera.top - camera.bottom) / view.zoom / height;
      var anchorX = ((clientX - rect.left) / scale - width / 2) * unitX;
      var anchorY = -((clientY - rect.top) / scale - height / 2) * unitY;
      var scale = 1 - view.zoom / zoom;
      view.offset.addScaledVector(rightAxis, anchorX * scale).addScaledVector(upAxis, anchorY * scale);
      view.zoom = zoom;
      applyView();
    }
    function frame() {
      width = Math.max(host.clientWidth, 1);
      height = Math.max(host.clientHeight, 1);
      var nextAspect = width / height;
      camera.left = -11 * nextAspect;
      camera.right = 11 * nextAspect;
      camera.top = 11;
      camera.bottom = -11;
      renderer.setSize(width, height, false);
      composer.setSize(width, height);
      /* 尺寸变化后按新画幅重算取景。运镜途中（挂载后 ResizeObserver 的首次回调、窗口缩放）不能用即时切换把运镜截断：
         从当前已飞到的位置续飞剩余时长到新目标。 */
      var flying = !!fly && !reduced;
      var remaining = flying ? Math.max(1, fly.ms - (performance.now() - fly.started)) : 0;
      setView(view.kind, view.kind === "focus" ? view.focus : view.region, { instant: !flying, ms: remaining, factor: view.factor });
    }

    /* ---------- 投影层：标签、轮廓环与贴附入口 ---------- */
    var ringLayer = document.createElementNS(SVG_NS, "svg");
    ringLayer.setAttribute("class", "zg-focus-rings");
    ringLayer.setAttribute("aria-hidden", "true");
    host.appendChild(ringLayer);
    var pickables = [];
    var domDirty = true;
    var narrow = false;
    var hullCorner = new THREE.Vector3();
    function landmarkById(levelId) {
      return landmarksById[levelId] || null;
    }
    /* 延迟采样：元素位置取约 PARALLAX_MS 前的投影；静止时与即时投影重合，减少动态效果下直接贴上。
        镜头静止且标签已贴合时目标点不变：整帧跳过，不向 DOM 写任何东西；标签仍滞后于锚点时继续采样直到贴合
        （标签锚点取浮岛静止姿态，漂浮不会让这里抖动）。 */
    function place(entry, x, y, now) {
      if (entry.placed && x === entry.targetX && y === entry.targetY && entry.lastX === x && entry.lastY === y) return;
      var first = !entry.placed;
      entry.placed = true;
      entry.targetX = x;
      entry.targetY = y;
      var anchorX = x.toFixed(1);
      var anchorY = y.toFixed(1);
      if (entry.el.getAttribute("data-anchor-x") !== anchorX) entry.el.setAttribute("data-anchor-x", anchorX);
      if (entry.el.getAttribute("data-anchor-y") !== anchorY) entry.el.setAttribute("data-anchor-y", anchorY);
      /* 首次贴附（挂载、切换视图或尺寸变化后）与减少动态效果一样直接贴上：视差只用于镜头连续运动期间。 */
      if (reduced || first) {
        entry.history.length = 0;
      } else {
        if (!entry.history.length) entry.history.push({ t: now - PARALLAX_MS * 2, x: entry.lastX === undefined ? x : entry.lastX, y: entry.lastY === undefined ? y : entry.lastY });
        entry.history.push({ t: now, x: x, y: y });
        while (entry.history.length > 2 && entry.history[1].t <= now - PARALLAX_MS) entry.history.shift();
      }
      var picked = entry.history[0] || { x: x, y: y };
      for (var index = 1; index < entry.history.length; index += 1) {
        if (entry.history[index].t <= now - PARALLAX_MS) picked = entry.history[index];
        else break;
      }
      entry.lastX = picked.x;
      entry.lastY = picked.y;
      var cssX = picked.x.toFixed(1) + "px";
      var cssY = picked.y.toFixed(1) + "px";
      if (entry.cssX !== cssX) {
        entry.el.style.setProperty("--project-x", cssX);
        entry.cssX = cssX;
      }
      if (entry.cssY !== cssY) {
        entry.el.style.setProperty("--project-y", cssY);
        entry.cssY = cssY;
      }
    }
    function register(el, placeName, item, anchorName) {
      el.setAttribute("data-projected", "");
      el.setAttribute("data-project-place", placeName);
      el.style.left = "0px";
      el.style.top = "0px";
      return { el: el, history: [], item: item || null, anchorName: anchorName || "top", lastX: undefined, lastY: undefined, placed: false };
    }
    function unregister(entry) {
      entry.el.removeAttribute("data-projected");
      entry.el.removeAttribute("data-project-place");
      entry.el.style.removeProperty("--project-x");
      entry.el.style.removeProperty("--project-y");
    }
    /* 贴附入口的世界坐标：标签落在建筑顶部之上；命名锚点相对地标（浮岛之下）或为固定空中点（星尘）。
        锚点取浮岛的静止姿态而非漂浮中的实时位置：±0.08 的漂浮不足以让标签离开建筑，却会让 DOM 标签持续微动、
        既影响点击稳定性也让读屏器收到无意义的位置变化；建筑轮廓环仍按实时位置绘制。 */
    function anchorOf(entry, target) {
      var item = entry.item;
      if (entry.anchorName === "stardust") return projectToScreen(stardustWorld, target);
      if (entry.anchorName === "island-bottom") {
        anchorWorld.set(item.level.scene.x, item.bottom - 0.45, item.level.scene.z);
        return projectToScreen(anchorWorld, target);
      }
      anchorWorld.set(item.level.scene.x, item.hullBox.max.y + LABEL_ANCHOR_GAP, item.level.scene.z);
      return projectToScreen(anchorWorld, target);
    }
    /* 地标轮廓环：岛面与建筑包围盒八角投影的凸包；可见（选中、聚焦或引导高亮）时每帧重算以跟随镜头与浮岛漂移，
        不可见时同样重算并只在形状变化时写 DOM，留作公开的投影结果。 */
    function updateRing(item) {
      var selected = item.label.classList.contains("is-selected");
      var focused = item.label.matches(":focus-visible");
      var tutorial = item.label.classList.contains("is-tutorial-target");
      setRingState(item.ring, "is-selected", selected);
      setRingState(item.ring, "is-focused", focused);
      setRingState(item.ring, "is-tutorial", tutorial);
      /* 每帧跟随镜头重算（公开的投影结果在任何视图下都是当前值），只在形状变化时写 DOM；可见性由类名控制。 */
      var points = [];
      for (var bit = 0; bit < 8; bit += 1) {
        hullCorner.set(
          bit & 1 ? item.hullBox.max.x : item.hullBox.min.x,
          bit & 2 ? item.hullBox.max.y : item.hullBox.min.y,
          bit & 4 ? item.hullBox.max.z : item.hullBox.min.z
        ).add(item.group.position);
        projectToScreen(hullCorner, screenPoint);
        points.push({ x: screenPoint.x, y: screenPoint.y });
      }
      var hull = convexHull(points);
      var shape = hull.map(function (point) { return point.x.toFixed(1) + "," + point.y.toFixed(1); }).join(" ");
      if (shape !== item.ringPoints) {
        item.ring.setAttribute("points", shape);
        item.ringPoints = shape;
      }
    }
    /* 建筑侧的状态与徽记由标签的 DOM 状态驱动：锁定变暗、精通更亮；完美 / 补星 / 裂隙徽记悬浮在建筑上方。 */
    function applyBuildingState(item) {
      var state = item.label.getAttribute("data-state") || "available";
      var tone = { locked: 0.5, completed: 0.82, mastered: 1.15, available: 1 }[state] || 1;
      var glow = { locked: 0.12, completed: 0.3, mastered: 0.8, available: 0.48 }[state] || 0.48;
      item.structures.concat([item.top]).forEach(function (mesh) {
        mesh.material.color.copy(mesh.userData.baseColor).multiplyScalar(tone);
        mesh.material.emissiveIntensity = glow * (item.glowScale || 1);
      });
      /* 地标自带的进度反馈（如自动化工坊开放后机械臂启动、灯光变色）：由区域模块提供，与标签状态同步。 */
      if (item.applyState) item.applyState(state);
      if (item.ring.getAttribute("data-state") !== state) item.ring.setAttribute("data-state", state);
      var wanted = Object.keys(BUILDING_BADGES).filter(function (key) { return item.label.querySelector(BUILDING_BADGES[key]); });
      var key = wanted.join(",");
      if (key !== item.badgesKey) {
        item.badgesKey = key;
        item.badgeMeshes.forEach(function (mesh) {
          item.group.remove(mesh);
          mesh.geometry.dispose();
          mesh.material.dispose();
        });
        item.badgeMeshes = wanted.map(function (name, badgeIndex) {
          var geometry = name === "perfect" ? new THREE.OctahedronGeometry(0.22)
            : name === "starboost" ? new THREE.BoxGeometry(0.32, 0.32, 0.32)
            : new THREE.TorusGeometry(0.24, 0.07, 8, 24);
          var tint = name === "perfect" ? 0xffd36a : name === "starboost" ? 0xf472b6 : 0xb987ff;
          var mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color: tint, emissive: tint, emissiveIntensity: 0.9, roughness: 0.4 }));
          mesh.position.set((badgeIndex - (wanted.length - 1) / 2) * 0.62, item.hullBox.max.y + 0.62, 0);
          item.group.add(mesh);
          return mesh;
        });
      }
      if (item.ring.getAttribute("data-badges") !== key) item.ring.setAttribute("data-badges", key);
    }
    /* DOM 与三维地标对表：标签、徽记、贴附入口与下一目标都以 DOM 为唯一事实源，建筑侧据此镜像。
       区域视图里详情面板开合会改变目标矩形：面板打开让出右侧，关闭后回到满幅。 */
    function syncDom() {
      domDirty = false;
      narrow = self.root.classList.contains("zg-narrow");
      /* 只在状态确实变化时写 DOM：重绘会触发 MutationObserver，若每次重绘都写回同样的值就会形成永不让出的微任务循环。 */
      if (field.classList.contains("is-projected") === narrow) field.classList.toggle("is-projected", !narrow);
      pickables = [];
      var nextLabel = field.querySelector(".zg-node.is-next");
      var nextItem = nextLabel ? landmarkById(nextLabel.getAttribute("data-level-id")) : null;
      ring.visible = !!nextItem && nextItem.group.visible;
      if (nextItem) {
        var ringScale = nextItem.ringRadius / 2.55;
        ring.position.set(nextItem.level.scene.x, nextItem.ringY, nextItem.level.scene.z);
        ring.scale.set(ringScale, ringScale, ringScale);
      }
      if (view.kind === "region") {
        var panelOpen = !!field.querySelector(".zg-node-detail");
        if (panelOpen !== view.panelOpen) {
          view.panelOpen = panelOpen;
          setView("region", view.region, { ms: 450 });
        }
      }
      landmarks.forEach(function (item) {
        var label = item.group.visible ? field.querySelector(".zg-node[data-level-id='" + item.level.id + "']") : null;
        if (label !== item.label) {
          if (item.labelEntry) unregister(item.labelEntry);
          item.label = label;
          item.labelEntry = null;
          if (label) {
            /* 焦点变化不是 DOM 变更：聚焦与失焦都请求一次重绘，减少动态效果下轮廓环也能立即跟随。 */
            label.addEventListener("focus", requestDraw);
            label.addEventListener("blur", requestDraw);
            if (!item.ring) {
              item.ring = document.createElementNS(SVG_NS, "polygon");
              item.ring.setAttribute("class", "zg-focus-ring");
              /* 轮廓环不带 data-level-id：那是名称标签的语义锚点，197 项测试与读屏都靠它定位。 */
              item.ring.setAttribute("data-ring-level", item.level.id);
              item.ring.setAttribute("aria-hidden", "true");
              ringLayer.appendChild(item.ring);
            }
          } else if (item.ring) {
            item.ring.remove();
            item.ring = null;
          }
        }
        if (!item.label) return;
        if (narrow) {
          if (item.labelEntry) unregister(item.labelEntry);
          item.labelEntry = null;
          RING_STATES.forEach(function (name) { if (item.ring.classList.contains(name)) item.ring.classList.remove(name); });
          return;
        }
        if (!item.labelEntry) item.labelEntry = register(item.label, "above", item);
        applyBuildingState(item);
        pickables.push(item.group);
      });
      var kept = [];
      if (!narrow) {
        field.querySelectorAll("[data-project-anchor]").forEach(function (el) {
          var item = el.getAttribute("data-project-level") ? landmarkById(el.getAttribute("data-project-level")) : null;
          var anchorName = el.getAttribute("data-project-anchor");
          if (anchorName !== "stardust" && (!item || !item.group.visible)) return;
          var entry = extras.filter(function (candidate) { return candidate.el === el; })[0];
          if (!entry) entry = register(el, el.getAttribute("data-project-place") || "center", item, anchorName);
          kept.push(entry);
        });
      }
      extras.forEach(function (entry) { if (kept.indexOf(entry) < 0) unregister(entry); });
      extras = kept;
    }
    /* 公开的投影结果：城市光云的云心（data-cloud-points）、霓虹在水面的镜面点（data-water-points）与色彩锚点广告牌的牌心
        （data-billboard-points，规格 #86 §2），
       "dawn:x,y,x,y;system:…"——与标签的 data-anchor-x/y 同一布局像素空间（原点在画布左上角，界面整体缩放时按画布盒子
       比例换算），取整。取整后的坐标不变就不写 DOM（与雾色同一做法）；云漂移时约每 100–200ms 才变一次整数像素。 */
    var pointKeys = { cloud: "", water: "", billboard: "" };
    var probeWorld = new THREE.Vector3();
    var viewDirection = new THREE.Vector3();
    function publishPoints(name, entries, worldOf) {
      var parts = [];
      var regionId = null;
      var numbers = [];
      function flush() {
        if (regionId !== null) parts.push(regionId + ":" + numbers.join(","));
      }
      entries.forEach(function (entry) {
        if (entry.region !== regionId) {
          flush();
          regionId = entry.region;
          numbers = [];
        }
        worldOf(entry, probeWorld);
        projectToScreen(probeWorld, screenPoint);
        numbers.push(Math.round(screenPoint.x), Math.round(screenPoint.y));
      });
      flush();
      var text = parts.join(";");
      if (text === pointKeys[name]) return;
      pointKeys[name] = text;
      canvas.setAttribute("data-" + name + "-points", text);
    }
    /* 霓虹点光源关于水面（y = level）的虚像，沿视线方向回到水面处：等距正交相机下全画面视线方向相同，
       低粗糙度的水面正是在那里给出镜面高光。 */
    function mirrorOnWater(entry, target) {
      viewDirection.set(0, 0, -1).applyQuaternion(camera.quaternion);
      var position = entry.position;
      var travel = (position.y - entry.level) / viewDirection.y;
      target.set(position.x + viewDirection.x * travel, entry.level, position.z + viewDirection.z * travel);
    }
    function updateOverlay(now) {
      if (domDirty) syncDom();
      if (narrow) return;
      landmarks.forEach(function (item) {
        if (!item.labelEntry) return;
        anchorOf(item.labelEntry, screenPoint);
        place(item.labelEntry, screenPoint.x, screenPoint.y, now);
        updateRing(item);
      });
      extras.forEach(function (entry) {
        anchorOf(entry, screenPoint);
        place(entry, screenPoint.x, screenPoint.y, now);
      });
      publishPoints("cloud", regionClouds, function (entry, target) { entry.object.getWorldPosition(target); });
      publishPoints("water", waterLights, mirrorOnWater);
      publishPoints("billboard", colorAnchors, function (entry, target) { entry.object.getWorldPosition(target); });
    }
    var domObserver = new MutationObserver(function () {
      domDirty = true;
      requestDraw();
    });
    domObserver.observe(field, { childList: true, subtree: true, attributes: true, attributeFilter: ["class", "data-state"] });

    /* ---------- 射线拾取：点击打到建筑本身 ---------- */
    var raycaster = new THREE.Raycaster();
    var pointer = new THREE.Vector2();
    function pick(event) {
      var rect = canvas.getBoundingClientRect();
      if (!rect.width || !rect.height) return null;
      pointer.set((event.clientX - rect.left) / rect.width * 2 - 1, -((event.clientY - rect.top) / rect.height) * 2 + 1);
      raycaster.setFromCamera(pointer, camera);
      var hits = raycaster.intersectObjects(pickables, true);
      if (!hits.length) return null;
      var object = hits[0].object;
      while (object && !object.userData.landmark) object = object.parent;
      return object ? object.userData.landmark : null;
    }
    /* 地标组登记到 userData，拾取后沿父链回溯到地标。 */
    landmarks.forEach(function (item) { item.group.userData.landmark = item; });

    /* ---------- 镜头控制：拖拽平移、滚轮缩放；任一输入立即中断运镜 ---------- */
    var drag = null;
    var suppressClick = false;
    canvas.addEventListener("pointerdown", function (event) {
      if (event.button !== 0) return;
      cancelFly();
      drag = { x: event.clientX, y: event.clientY, moved: false };
      try { canvas.setPointerCapture(event.pointerId); } catch (error) { /* 指针捕获不可用时仍按指针事件移动 */ }
    });
    canvas.addEventListener("pointermove", function (event) {
      if (drag) {
        var dx = event.clientX - drag.x;
        var dy = event.clientY - drag.y;
        if (!drag.moved && Math.abs(dx) + Math.abs(dy) < 4) return;
        drag.moved = true;
        pan(dx, dy);
        drag.x = event.clientX;
        drag.y = event.clientY;
        requestDraw();
        return;
      }
      canvas.style.cursor = pick(event) ? "pointer" : "";
    });
    function endDrag() {
      if (drag && drag.moved) suppressClick = true;
      drag = null;
    }
    canvas.addEventListener("pointerup", endDrag);
    canvas.addEventListener("pointercancel", endDrag);
    canvas.addEventListener("click", function (event) {
      if (suppressClick) {
        suppressClick = false;
        return;
      }
      var item = pick(event);
      if (item && item.label) {
        if (self.mapFx) self.mapFx.pushIn(item.level.id);
        self.showNodeDetails(item.level.id);
      }
    });
    canvas.addEventListener("wheel", function (event) {
      event.preventDefault();
      cancelFly();
      zoomBy(Math.exp(-event.deltaY * 0.0012), event.clientX, event.clientY);
      requestDraw();
    }, { passive: false });
    field.querySelectorAll(".zg-region-button").forEach(function (node) {
      node.addEventListener("click", function () {
        var id = node.getAttribute("data-region");
        setView(id === "overview" ? "overview" : "region", id);
      });
    });

    var disposed = false;
    var playing = false;
    var looping = false;
    var frameId = 0;
    var shake = null;
    var bursts = [];
    /* 大型粒子爆发：在地标上空炸开一簇光点，约 1.2 秒内衰减；减少动态效果时不生成。 */
    function burst(levelId) {
      if (disposed || reduced) return;
      var level = window.ZhiyuCampaign.get(levelId);
      if (!level) return;
      var item = landmarksById[levelId];
      var count = 80;
      var geometry = new THREE.BufferGeometry();
      var cloud = new Float32Array(count * 3);
      var velocities = [];
      var originY = item ? item.hullBox.max.y * 0.55 + 0.6 : 1.6;
      for (var particleIndex = 0; particleIndex < count; particleIndex += 1) {
        cloud[particleIndex * 3] = level.scene.x;
        cloud[particleIndex * 3 + 1] = originY;
        cloud[particleIndex * 3 + 2] = level.scene.z;
        velocities.push(new THREE.Vector3((Math.random() - 0.5) * 3.2, Math.random() * 3.4 + 0.8, (Math.random() - 0.5) * 3.2));
      }
      geometry.setAttribute("position", new THREE.BufferAttribute(cloud, 3));
      var material = new THREE.PointsMaterial({ color: level.scene.color, size: 0.16, transparent: true, opacity: 0.95 });
      var points = new THREE.Points(geometry, material);
      scene.add(points);
      bursts.push({ points: points, velocities: velocities, born: performance.now(), count: count });
    }
    function updateBursts(now) {
      bursts = bursts.filter(function (item) {
        var age = (now - item.born) / 1200;
        if (age >= 1) {
          scene.remove(item.points);
          item.points.geometry.dispose();
          item.points.material.dispose();
          return false;
        }
        var attribute = item.points.geometry.attributes.position;
        for (var particleIndex = 0; particleIndex < item.count; particleIndex += 1) {
          var velocity = item.velocities[particleIndex];
          attribute.array[particleIndex * 3] += velocity.x * 0.016;
          attribute.array[particleIndex * 3 + 1] += velocity.y * 0.016;
          attribute.array[particleIndex * 3 + 2] += velocity.z * 0.016;
          velocity.y -= 0.09;
        }
        attribute.needsUpdate = true;
        item.points.material.opacity = 0.95 * (1 - age);
        return true;
      });
    }
    /* 运镜、区域动态物、地标自身的动态件、浮岛漂浮与镜头冲击只在动画循环中推进；减少动态效果时保持单帧静态渲染，状态反馈照常呈现。 */
    function animate(now) {
      landmarks.forEach(function (item) {
        item.badgeMeshes.forEach(function (mesh) { mesh.rotation.y = now * 0.002; });
      });
      updateFog(now);
      if (reduced) {
        regions.forEach(function (entry) { entry.update(0); });
        landmarks.forEach(function (item) { if (item.update) item.update(0); });
        return;
      }
      if (fly) {
        var progress = Math.min(1, (now - fly.started) / fly.ms);
        var eased = easeInOutCubic(progress);
        view.offset.lerpVectors(fly.from.offset, fly.to.offset, eased);
        view.zoom = fly.from.zoom + (fly.to.zoom - fly.from.zoom) * eased;
        if (progress >= 1) {
          fly = null;
          applyView();
        } else {
          applyView(Math.sin(progress * Math.PI) * FLY_BUMP);
        }
      }
      regions.forEach(function (entry) { entry.update(now); });
      landmarks.forEach(function (item) { if (item.update) item.update(now); });
      islands.forEach(function (item) {
        if (item.floating) item.group.position.y = Math.sin(now * 0.0007 + item.phase) * 0.08;
      });
      if (shake) {
        var shakeProgress = (now - shake.started) / 420;
        if (shakeProgress >= 1) {
          camera.position.set(cameraBase.x, cameraBase.y, cameraBase.z);
          shake = null;
        } else {
          var decay = (1 - shakeProgress) * 0.32;
          camera.position.set(cameraBase.x + Math.sin(now * 0.09) * decay, cameraBase.y + Math.cos(now * 0.11) * decay * 0.5, cameraBase.z);
        }
      }
      updateBursts(now);
    }
    /* 动画循环未运行（减少动态效果、页面隐藏）时，焦点或 DOM 变化只重绘一帧；重绘自身会改动 DOM，重入时忽略。 */
    var drawing = false;
    function requestDraw() {
      if (disposed || looping || drawing) return;
      draw();
    }
    function draw(now) {
      if (disposed) return;
      if (now === undefined) now = performance.now();
      animate(now);
      composer.render();
      drawing = true;
      try {
        updateOverlay(now);
      } finally {
        drawing = false;
      }
    }
    function loop(now) {
      if (!playing || disposed || reduced || !looping) return;
      draw(now);
      frameId = window.requestAnimationFrame(loop);
    }
    function startLoop() {
      if (looping || disposed || reduced || !playing) return;
      looping = true;
      frameId = window.requestAnimationFrame(loop);
    }
    function stopLoop() {
      if (looping) window.cancelAnimationFrame(frameId);
      looping = false;
    }
    function play() {
      if (disposed || playing || document.hidden) return;
      playing = true;
      draw();
      startLoop();
    }
    function pause() {
      playing = false;
      stopLoop();
    }
    function visibility() {
      if (document.hidden) pause(); else play();
    }
    document.addEventListener("visibilitychange", visibility);
    var resizeObserver = new ResizeObserver(function (entries) {
      var box = entries[0].contentRect;
      if (!box.width || !box.height) return;
      frame();
      domDirty = true;
      draw();
    });
    resizeObserver.observe(host);
    var intersectionObserver = new IntersectionObserver(function (entries) {
      if (entries[0].isIntersecting) play(); else pause();
    });
    intersectionObserver.observe(host);
    frame();
    syncDom();
    play();

    /* 地图特效句柄：设置面板切换偏好时实时生效；镜头冲击与粒子爆发尊重减少动态效果。
       showRegion 切换总览/区域视图（instant 为真时直接切换，用于重建地图后恢复原视图）；restore 恢复任一种视图
       （含聚焦：focusId 指向锚定地标）；pushIn 是点击地标的轻微推近；tier 是当前生效的渲染档位；setPost 是后处理与阴影的运行时开关。 */
    this.mapFx = {
      tier: tier,
      showRegion: function (id, instant) {
        if (disposed) return;
        setView(id ? "region" : "overview", id || null, { instant: !!instant });
      },
      restore: function (id, focusId, instant) {
        if (disposed) return;
        if (id === "focus") setView("focus", focusId, { instant: true });
        else setView(id ? "region" : "overview", id || null, { instant: true });
      },
      /* 点击地标：镜头以它为锚轻微推近（约 0.45 秒），详情面板照常立即打开——面板的开合不等运镜结束，
         拖拽接管运镜也不会吞掉这次点击。点击只推近一次：已经因点击聚焦在该地标时再点，镜头不动。
         区域视图里面板打开本来就要让出右侧重新取景，推近叠加在面板取景上，而不是跳回基于总览的聚焦取景；
         其余视图转为聚焦该地标，相对当前取景至少推近 FOCUS_PUSH_RATIO。 */
      pushIn: function (levelId) {
        if (disposed) return;
        var item = landmarksById[levelId];
        if (!item || !item.group.visible) return;
        if (view.kind === "region") {
          var base = computeRegionView(view.region, true);
          var pushed = computeAnchoredZoom(base, item, FOCUS_PUSH_RATIO);
          if (!keepsLabelsInView(pushed)) pushed = base;
          view.panelOpen = true;
          startFly(pushed, PUSH_MS);
          return;
        }
        if (view.kind === "focus" && view.focus === levelId && view.pushed) return;
        setView("focus", levelId, { factor: Math.max(FOCUS_CLICK_FACTOR, view.factor * FOCUS_PUSH_RATIO), ms: PUSH_MS, pushed: true });
      },
      setPost: function (settings) {
        var next = settings || {};
        if (next.sao !== undefined && saoPass) saoPass.enabled = !!next.sao;
        if (next.bloom !== undefined) bloomPass.enabled = !!next.bloom;
        if (next.shadows !== undefined && renderer.shadowMap.enabled !== !!next.shadows) {
          renderer.shadowMap.enabled = !!next.shadows;
          scene.traverse(function (object) {
            if (object.material) (Array.isArray(object.material) ? object.material : [object.material]).forEach(function (material) { material.needsUpdate = true; });
          });
        }
        requestDraw();
      },
      setReduced: function (value) {
        reduced = !!value;
        if (reduced) {
          if (fly) {
            fly = null;
            applyView();
          }
          /* 雾色过渡同样退化为直切：直接落到目标雾色。 */
          if (fog.from) {
            fog.from = null;
            applyFog(fog.to);
            publishFog();
          }
          stopLoop();
          islands.forEach(function (item) { item.group.position.y = 0; });
          if (shake) {
            camera.position.set(cameraBase.x, cameraBase.y, cameraBase.z);
            shake = null;
          }
          regions.forEach(function (entry) { entry.update(0); });
        } else {
          startLoop();
        }
        draw();
      },
      shake: function () {
        if (disposed || reduced) return;
        shake = { started: performance.now() };
      },
      burst: burst
    };
    var pendingFx = this.pendingMapFx || [];
    this.pendingMapFx = [];
    pendingFx.forEach(function (entry) {
      if (entry === "shake") self.mapFx.shake();
      else self.mapFx.burst(entry);
    });
    if (this.pendingRegion !== undefined) {
      this.mapFx.restore(this.pendingRegion, this.pendingFocus, this.pendingRegionInstant);
      this.pendingRegion = undefined;
      this.pendingRegionInstant = false;
      this.pendingFocus = null;
    } else {
      /* 进入地图的默认取景：有下一可玩地标就聚焦它（规格 #61 §5），否则总览；「地图总览」随时可回。
         首次通关解锁了新地标时，镜头先落在总览，再飞越地形到新地标（约 1.8 秒；减少动态效果下由 startFly 直接切换）。 */
      var nextLabel = field.querySelector(".zg-node.is-next");
      var nextId = nextLabel ? nextLabel.getAttribute("data-level-id") : null;
      if (this.pendingUnlockFly && nextId) {
        setView("overview", null, { instant: true });
        setView("focus", nextId, { ms: UNLOCK_FLY_MS });
      } else {
        setView(nextId ? "focus" : "overview", nextId, { instant: true });
      }
    }
    this.pendingUnlockFly = false;

    this.mapCleanup = function () {
      disposed = true;
      pause();
      domObserver.disconnect();
      document.removeEventListener("visibilitychange", visibility);
      resizeObserver.disconnect();
      intersectionObserver.disconnect();
      bursts.forEach(function (item) {
        scene.remove(item.points);
        item.points.geometry.dispose();
        item.points.material.dispose();
      });
      bursts = [];
      extras.forEach(unregister);
      regions.forEach(function (entry) {
        scene.remove(entry.group);
        entry.dispose();
      });
      scene.traverse(function (object) {
        if (object.geometry) object.geometry.dispose();
        if (object.material) {
          var materials = Array.isArray(object.material) ? object.material : [object.material];
          materials.forEach(function (material) {
            ["map", "emissiveMap", "alphaMap", "normalMap"].forEach(function (slot) { if (material[slot]) material[slot].dispose(); });
            material.dispose();
          });
        }
      });
      environment.dispose();
      composer.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      field.classList.remove("is-projected");
      field.removeAttribute("data-view");
      field.removeAttribute("data-focus-level");
      host.remove();
      if (self.mapFx) self.mapFx = null;
      self.mapCleanup = null;
    };
  };

  /* 区域视图条：曙光港区 / 系统中枢 / 暗潮深渊 与地图总览。接在全部地标标签之后进入 DOM（Tab 顺序不变），
     视图切换经 mapFx.showRegion 运镜；三维地图尚未挂载时先记下目标区域，挂载后兑现。 */
  Game.prototype.appendRegionBar = function (field) {
    var self = this;
    if (field.querySelector(".zg-region-bar")) return;
    var bar = element("div", "zg-region-bar");
    bar.setAttribute("role", "group");
    bar.setAttribute("aria-label", "区域视图");
    window.ZhiyuCampaign.regions.forEach(function (region) {
      var node = button(region.name, "zg-region-button zg-world", function () { self.showRegion(region.id); });
      node.setAttribute("data-region", region.id);
      node.setAttribute("aria-pressed", "false");
      bar.appendChild(node);
    });
    var overview = button("地图总览", "zg-region-button zg-region-overview zg-world", function () { self.showRegion(null); });
    overview.setAttribute("data-region", "overview");
    overview.setAttribute("aria-pressed", "true");
    bar.appendChild(overview);
    field.appendChild(bar);
  };

  Game.prototype.showRegion = function (id) {
    if (this.mapFx) this.mapFx.showRegion(id);
    else this.pendingRegion = id;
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
      this.renderIllustratedMap(host);
      this.pendingMapFx = [];
      return;
    }
    /* 三维模块加载期间标签尚未投影：先隐藏，避免闪现在旧的网格位置；加载失败走 SVG 降级时恢复显示。 */
    /* 区域视图条只在三维地图上出现：SVG 降级没有镜头可运。 */
    self.appendRegionBar(field);
    field.classList.add("zg-map-pending");
    loadThree().then(function (api) {
      if (token !== self.mapToken || !host.isConnected || !api) return;
      try {
        host.appendChild(canvas);
        self.startThreeMap(api, host, canvas, context);
      } catch (error) {
        /* 挂载途中的异常意味着渲染代码有缺陷：留下原因再回退，而不是让「标签没有投影」成为唯一线索。 */
        console.error("三维地图挂载失败，回退为等距插画：", error);
        host.textContent = "";
        field.querySelector(".zg-region-bar").remove();
        self.renderIllustratedMap(host);
      }
      field.classList.remove("zg-map-pending");
    }).catch(function () {
      if (token !== self.mapToken || !host.isConnected) return;
      host.textContent = "";
      self.renderIllustratedMap(host);
      field.classList.remove("zg-map-pending");
    });
  };

  Game.prototype.getLevel = function (levelId) {
    return window.ZhiyuCampaign.get(levelId || this.levelId || (this.state && this.state.levelId) || "terminal-rift");
  };

  Game.prototype.getProgress = function (levelId) {
    return levelProgress(this.state, (levelId || this.levelId || "terminal-rift"));
  };

  Game.prototype.isTrialComplete = function (levelId) {
    var best = this.getProgress(levelId).best;
    return !!(best && best.attempts > 0);
  };

  /* 旧世界档案不在主线序列内：全部主线试炼（含猎手核心）完成后才开放，不依赖星级。 */
  Game.prototype.isArchiveUnlocked = function () {
    return window.ZhiyuCampaign.order.every(this.isTrialComplete, this);
  };

  Game.prototype.isArchiveViewed = function () {
    return !!(this.state && this.state.legacyArchive && this.state.legacyArchive.viewed);
  };

  Game.prototype.isUnlocked = function (levelId) {
    var level = this.getLevel(levelId);
    if (level.unlockAfterAllMainline) return this.isArchiveUnlocked();
    var previousId = level.unlockAfter || window.ZhiyuCampaign.previous(levelId);
    if (!previousId) return true;
    return this.isTrialComplete(previousId);
  };

  Game.prototype.nodeState = function (levelId) {
    var level = this.getLevel(levelId);
    if (!this.isUnlocked(levelId)) return "locked";
    if (level.kind === "archive") return this.isArchiveViewed() ? "completed" : "available";
    var best = this.getProgress(levelId).best;
    /* 地图展示星级由补星模块定义；模块缺席时退回原始星级，精通判定不因此失效。 */
    var shownStars = best && window.ZhiyuStarboost ? window.ZhiyuStarboost.displayStars(best) : (best ? best.stars : 0);
    if (shownStars >= 3) return "mastered";
    if (best && best.attempts > 0) return "completed";
    return "available";
  };

  Game.prototype.unlockText = function (levelId) {
    var level = this.getLevel(levelId);
    if (level.unlockAfterAllMainline) return "完成全部十处主线试炼（含猎手核心）后开放；任意关卡星级均可。";
    var previousId = level.unlockAfter || window.ZhiyuCampaign.previous(levelId);
    if (!previousId) return "曙光港区入口已开放。";
    var requirement = "完成" + this.getLevel(previousId).name + "试炼后开放；任意关卡星级均可。";
    if (level.kind === "side") requirement += "支线不影响镜像浮岛主线。";
    return requirement;
  };

  /* 分舱字段（规格 #86 §11）：面板里的一行「标签 + 值」，行间细线由 aissop-ui.css 画。spec.label 是文案自带的真标签（如「历史最高 」，
     带着它后面的空格，拆成两段后拼回去与原文一字不差）；spec.name 是由 CSS 按行的 data-field 生成的标签（状态 / 章节 / 裂隙），
     带空的替代文本，不进入可访问名称，也不改动文案。二者只给其一。 */
  Game.prototype.appendDetailField = function (container, spec) {
    var row = element("div", "zg-field");
    if (spec.name) row.setAttribute("data-field", spec.name);
    if (spec.label) row.appendChild(element("span", "zg-field-label", spec.label));
    row.appendChild(element("span", "zg-field-value", spec.value));
    container.appendChild(row);
    return row;
  };

  Game.prototype.showNodeDetails = function (levelId) {
    var level = this.getLevel(levelId);
    this.levelId = level.id;
    /* 旧世界档案不是试炼关卡：不把它记为“最近停留节点”，否则经济模块会为它生成关卡记录。 */
    if (level.kind !== "archive") {
      this.state.levelId = level.id;
      this.save();
    }
    var old = this.stage.querySelector(".zg-node-detail");
    if (old) old.remove();
    this.stage.querySelectorAll(".zg-node").forEach(function (node) {
      var selected = node.getAttribute("data-level-id") === level.id;
      node.classList.toggle("is-selected", selected);
      node.setAttribute("aria-pressed", selected ? "true" : "false");
    });
    var self = this;
    var unlocked = this.isUnlocked(level.id);
    var progressState = level.kind === "archive" ? null : this.getProgress(level.id);
    var details = element("aside", "zg-node-detail");
    details.setAttribute("aria-label", "节点详情");
    var availability = unlocked ? "当前可进入" : "节点锁定";
    if (level.kind === "side") availability = "支线 · " + availability;
    if (level.kind === "archive") availability = "隐藏档案 · " + (unlocked ? "已开放" : "未开放");
    /* 分舱式版面（规格 #86 §11）：名称之下是带标签的字段行——状态、章节、历史最高（有成绩后）与裂隙状态（裂隙模块追加）——
       行间细线；说明性文字（解锁条件、档案说明）压成一行小数据（.zg-node-note），不写段落。文案一字不改。 */
    details.appendChild(element("h3", "", level.name));
    var fields = element("div", "zg-fields");
    this.appendDetailField(fields, { name: "状态", value: availability });
    this.appendDetailField(fields, { name: "章节", value: level.formalTitle });
    details.appendChild(fields);
    if (!unlocked) {
      details.appendChild(element("p", "zg-node-note", this.unlockText(level.id)));
    } else if (level.kind === "archive") {
      /* 档案只供查阅：不评星、不设试炼、不发金币，因此没有历史成绩与加星入口。 */
      details.appendChild(element("p", "zg-node-note", this.isArchiveViewed() ? "档案已查阅 · 不设试炼与星级" : "档案已开放 · 不设试炼与星级"));
      details.appendChild(element("p", "zg-node-note zg-archive-note", level.archiveNote));
      details.appendChild(button("查阅旧世界档案", "zg-primary", function () { self.showIntel(null, level.id); }));
    } else {
      var best = progressState.best;
      if (progressState.draft) {
        details.appendChild(element("p", "zg-node-note", "检测到未交卷试炼，可继续当前进度。"));
      } else if (best && best.attempts) {
        this.appendDetailField(fields, { label: "历史最高 ", value: best.correct + " / 10 · 原始 " + best.stars + " 星" });
      } else {
        details.appendChild(element("p", "zg-node-note", "原始星级尚未建立，可直接进入试炼。"));
      }
      if (best && best.attempts && window.ZhiyuStarboost) {
        window.ZhiyuStarboost.appendDetails(details, best);
        var boostEligibility = window.ZhiyuStarboost.eligibility(this.state, level.id);
        var boostLabel = boostEligibility.ok ? "使用加星卡补至 3 星（持有 " + this.state.inventory.starboost + "）" : "使用加星卡（当前不可用）";
        if (boostEligibility.reason === "already-boosted") boostLabel = "本关已完成道具补星";
        if (boostEligibility.reason === "already-original-three") boostLabel = "原始 3 星无需补星";
        if (boostEligibility.reason === "requires-original-two") boostLabel = "使用加星卡（仅限原始 2 星）";
        var boostButton = button(boostLabel, "zg-starboost-use", function () {
          var confirmed = false;
          var confirm = button("确认使用加星卡", "zg-danger", function () {
            if (confirmed) return;
            confirmed = true;
            var outcome = window.ZhiyuStarboost.useCard(self.state, level.id);
            if (!outcome.ok) return;
            if (window.ZhiyuAchievements) window.ZhiyuAchievements.evaluate(self.state);
            self.save();
            self.showMap("道具补星完成：地图展示 3 星，原始成绩与无协助记录不变。");
            self.showNodeDetails(level.id);
          });
          var cancel = button("保留加星卡", "", function () { self.closeModal(); });
          self.openModal("道具补星", window.ZhiyuStarboost.warning, [confirm, cancel], "道具补星");
        });
        boostButton.disabled = !boostEligibility.ok;
        boostButton.title = boostEligibility.message;
        details.appendChild(boostButton);
      }
      details.appendChild(button("进入情报站", "zg-primary", function () { self.showIntel(null, level.id); }));
      details.appendChild(button(progressState.draft ? "继续试炼" : "开始试炼", "", function () { self.showTrial(level.id); }));
    }
    this.stage.querySelector(".zg-map-field").appendChild(details);
  };

  Game.prototype.showIntel = function (reference, levelId) {
    this.closeModal(false);
    this.clearScreen();
    var level = this.getLevel(levelId);
    if (!this.isUnlocked(level.id)) {
      this.showMap();
      return;
    }
    this.levelId = level.id;
    if (level.kind !== "archive") this.state.levelId = level.id;
    this.intelNotice = "";
    this.intelRewardNotice = "";
    this.save();
    var token = this.intelLoadToken;
    var self = this;
    var screenName = level.name + (level.kind === "archive" ? "" : "情报站");
    /* Esc 等同于「返回地图」：旧世界档案只是查阅，焦点回到档案节点；情报站则回到节点详情的「进入情报站」。 */
    this.setEscape(function () {
      if (level.kind === "archive") {
        self.showMap();
        self.queueFocus(function () { return self.stage.querySelector("[data-level-id='" + level.id + "']"); });
        return;
      }
      self.returnToNode(level.id, "进入情报站");
    });
    var loading = element("section", "zg-screen zg-intel");
    loading.setAttribute("role", "region");
    loading.setAttribute("aria-label", screenName);
    loading.appendChild(element("p", "zg-loading", level.kind === "archive" ? "正在调取旧世界档案…" : "正在接收情报…"));
    this.screen.appendChild(loading);
    window.ZhiyuIntel.load(level.id).then(function (model) {
      if (token !== self.intelLoadToken || !self.root.isConnected) return;
      self.intel = model;
      self.intelIndex = reference ? window.ZhiyuIntel.findReference(model, reference) : 0;
      if (level.kind === "archive") self.markArchiveViewed();
      self.renderIntel();
    }).catch(function () {
      if (token !== self.intelLoadToken || !self.root.isConnected) return;
      self.screen.textContent = "";
      var errorScreen = element("section", "zg-screen zg-intel");
      errorScreen.setAttribute("role", "region");
      errorScreen.setAttribute("aria-label", screenName);
      errorScreen.appendChild(element("h2", "", level.kind === "archive" ? "档案调取中断" : "情报接收中断"));
      errorScreen.appendChild(element("p", "", level.kind === "archive" ? "档案信号暂时不可用，可在本窗口重试。" : "信号暂时不可用，可在本窗口重试。"));
      errorScreen.appendChild(button("重新接收", "zg-primary", function () { self.showIntel(reference, level.id); }));
      errorScreen.appendChild(button("返回地图", "", function () { self.showMap(); }));
      self.screen.appendChild(errorScreen);
    });
  };

  Game.prototype.completeIntel = function (levelId) {
    var progress = this.getProgress(levelId);
    if (progress.intel.completed || !this.intel.pages.every(function (page) {
      return progress.intel.visited.indexOf(page.id) >= 0;
    })) return;
    var award = window.ZhiyuEconomy.completeIntel(this.state, levelId);
    if (window.ZhiyuAchievements) window.ZhiyuAchievements.evaluate(this.state);
    this.save();
    this.intelNotice = "破译完成，档案已更新。";
    this.intelRewardNotice = award.earned ? "情报首通 +" + award.earned + " 金币" : "本节点情报奖励已领取";
    this.renderIntel();
    /* 首通金币在界面重绘后弹出反馈并播放音效；重复完成不发金币也不出声。 */
    if (award.earned > 0) {
      this.showCoinFeedback(award.earned);
      if (window.ZhiyuAudio) window.ZhiyuAudio.play("coin");
    }
  };

  /* 查看旧世界档案只记录“已查阅”标记（供隐藏成就判定），不发金币、不写关卡成绩。 */
  Game.prototype.markArchiveViewed = function () {
    if (!this.state) return;
    if (!this.state.legacyArchive || typeof this.state.legacyArchive !== "object") this.state.legacyArchive = { viewed: false };
    if (this.state.legacyArchive.viewed) return;
    this.state.legacyArchive.viewed = true;
    if (window.ZhiyuAchievements) window.ZhiyuAchievements.evaluate(this.state);
    this.save();
  };

  Game.prototype.renderIntel = function () {
    this.screen.textContent = "";
    var self = this;
    var level = this.getLevel(this.intel.levelId);
    var isArchive = level.kind === "archive";
    var page = this.intel.pages[this.intelIndex];
    if (!isArchive) window.ZhiyuEconomy.visitIntel(this.state, level.id, page.id);
    this.save();
    var intelProgress = isArchive ? null : this.getProgress(level.id).intel;
    var screen = element("section", "zg-screen zg-intel");
    screen.setAttribute("role", "region");
    screen.setAttribute("aria-label", level.name + (isArchive ? "" : "情报站"));
    var topbar = element("header", "zg-topbar");
    topbar.appendChild(element("div", "zg-brand-small", (isArchive ? "智域守望" : level.name) + (isArchive ? " // 旧世界档案" : " // 情报站")));
    var intelActions = element("div", "zg-topbar-actions");
    if (isArchive) {
      intelActions.appendChild(button("返回地图", "", function () { self.showMap(); }));
      topbar.appendChild(intelActions);
      screen.appendChild(topbar);
    } else {
    var completeButton = button(intelProgress.completed ? "已完成破译" : "完成破译", "", function () { self.completeIntel(level.id); });
    completeButton.disabled = intelProgress.completed || !this.intel.pages.every(function (intelPage) {
      return intelProgress.visited.indexOf(intelPage.id) >= 0;
    });
    completeButton.title = intelProgress.completed ? "本节点情报已完成破译" : "浏览全部情报页后可完成破译";
    intelActions.appendChild(completeButton);
    intelActions.appendChild(button("前往试炼", "zg-primary", function () { self.showTrial(level.id); }));
    intelActions.appendChild(button("返回地图", "", function () { self.showMap(); }));
    topbar.appendChild(intelActions);
    screen.appendChild(topbar);
    }
    var headingBox = element("div", "zg-intel-heading");
    headingBox.appendChild(element("h2", "", isArchive ? "旧世界档案 · " + level.formalTitle : level.name + " · 情报站"));
    if (isArchive) {
      headingBox.appendChild(element("p", "", page.sectionTitle + " · 档案页 " + (this.intelIndex + 1) + " / " + this.intel.pages.length + " · 当前区域子页 " + page.verticalIndex + " / " + page.verticalCount));
    } else {
      headingBox.appendChild(element("p", "", page.sectionTitle + " · 情报页 " + (this.intelIndex + 1) + " / " + this.intel.pages.length + " · 当前区域子页 " + page.verticalIndex + " / " + page.verticalCount + " · 已浏览 " + intelProgress.visited.length + " / " + this.intel.pages.length));
    }
    screen.appendChild(headingBox);
    if (!isArchive) {
      /* 情报正文逐字来自原章节资料，不做词汇改写（规格 §4 / US14）；原讲稿里的「下方页面」在这里按翻页顺序对照。 */
      var sourceNote = element("p", "zg-intel-source-note", "情报正文为原章节资料原文，未作改写；文中提及的「下方页面 / 网页」指原讲稿的纵向页面，可按本站翻页顺序对照阅读。");
      sourceNote.setAttribute("role", "note");
      sourceNote.setAttribute("aria-label", "情报来源说明");
      screen.appendChild(sourceNote);
    }
    if (isArchive) {
      var archiveNote = element("p", "zg-intel-notice", level.archiveNote);
      archiveNote.setAttribute("role", "note");
      screen.appendChild(archiveNote);
    }
    if (this.intelNotice) {
      var notice = element("p", "zg-intel-notice", this.intelNotice);
      notice.setAttribute("role", "status");
      screen.appendChild(notice);
    }
    if (this.intelRewardNotice) {
      var rewardNotice = element("p", "zg-intel-notice", this.intelRewardNotice);
      rewardNotice.setAttribute("role", "status");
      screen.appendChild(rewardNotice);
    }
    var article = element("article", "zg-intel-card");
    page.blocks.forEach(function (block) {
      /* 行动安全边界属于外壳（规格 §12）：在深色壳层以警示样式突出，不进入浅色纸面。 */
      if (block.classList && block.classList.contains("zg-intel-safety")) screen.appendChild(block);
      else article.appendChild(block);
    });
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
    this.screen.appendChild(screen);
  };

  Game.prototype.createDraft = function (questions, levelId) {
    var progress = this.getProgress(levelId);
    var order = shuffled(questions.map(function (question) { return question.id; }), this.state);
    if (sameOrder(order, progress.lastQuestionOrder || [])) order.push(order.shift());
    var optionOrder = {};
    questions.forEach(function (question) {
      optionOrder[question.id] = shuffled(question.opts.map(function (_, index) { return index; }), this.state);
    }, this);
    var optionOrders = Object.keys(optionOrder).map(function (id) { return optionOrder[id]; });
    if (optionOrders.every(function (options) { return options.every(function (value, index) { return value === index; }); })) {
      optionOrder[order[0]].push(optionOrder[order[0]].shift());
    }
    var draft = {
      id: "try-" + levelId + "-" + Date.now().toString(36) + "-" + this.state.rngState.toString(36),
      levelId: levelId,
      seed: this.state.rngState,
      questionOrder: order,
      optionOrder: optionOrder,
      answers: {},
      assisted: false,
      clues: {},
      hiddenOptions: {},
      currentIndex: 0
    };
    progress.lastQuestionOrder = order.slice();
    progress.draft = draft;
    this.save();
    return draft;
  };

  Game.prototype.showTrial = function (levelId) {
    this.closeModal(false);
    this.clearScreen();
    if (!this.state) {
      this.state = freshArchive();
      this.save();
    }
    var level = this.getLevel(levelId);
    if (level.kind === "archive" || !this.isUnlocked(level.id)) {
      this.showMap();
      return;
    }
    this.levelId = level.id;
    this.state.levelId = level.id;
    var progress = this.getProgress(level.id);
    this.save();
    var token = this.trialLoadToken;
    var self = this;
    /* Esc 等同于「返回地图」：未交卷草稿原样保留，焦点回到节点详情的试炼按钮。 */
    this.setEscape(function () {
      self.returnToNode(level.id, self.getProgress(level.id).draft ? "继续试炼" : "开始试炼");
    });
    var loading = element("section", "zg-screen zg-trial");
    loading.setAttribute("role", "region");
    loading.setAttribute("aria-label", level.name + "试炼");
    loading.appendChild(element("p", "zg-loading", "正在组建 10 题试炼…"));
    this.screen.appendChild(loading);
    window.ZhiyuIntel.loadQuestions(level.id).then(function (questions) {
      if (token !== self.trialLoadToken || !self.root.isConnected) return;
      self.questions = questions;
      progress = self.getProgress(level.id);
      if (!progress.draft) self.createDraft(questions, level.id);
      progress = self.getProgress(level.id);
      self.trialIndex = Math.min(Math.max(progress.draft.currentIndex || 0, 0), 9);
      self.renderTrial();
    }).catch(function () {
      if (token !== self.trialLoadToken || !self.root.isConnected) return;
      self.screen.textContent = "";
      var errorScreen = element("section", "zg-screen zg-trial");
      errorScreen.setAttribute("role", "region");
      errorScreen.setAttribute("aria-label", level.name + "试炼");
      errorScreen.appendChild(element("h2", "", "试炼信号中断"));
      errorScreen.appendChild(element("p", "", "题库未能完整校验，当前档案保持不变。"));
      errorScreen.appendChild(button("重新连接", "zg-primary", function () { self.showTrial(level.id); }));
      errorScreen.appendChild(button("返回地图", "", function () { self.showMap(); }));
      self.screen.appendChild(errorScreen);
    });
  };

  /* 线索卡与解题卡（I/II/III 级）的使用入口，普通试炼与裂隙共用同一份（规格 §8 / §9）：
     每级一张按钮、库存为 0 时禁用；本题用过解题卡后折叠为一条状态；III 级额外给出「定位相关情报」入口，跳到该题关联的情报页。 */
  Game.prototype.itemTools = function (question, draft, onUsed) {
    var self = this;
    var tools = element("div", "zg-trial-tools");
    var clueUsed = draft.clues && draft.clues[question.id];
    var clueButton = button(clueUsed ? "本题线索已显示" : "使用线索卡（剩余 " + this.state.inventory.clue + "）", "", function () {
      window.ZhiyuEconomy.useClue(self.state, self.levelId, question, draft);
      self.save();
      onUsed();
    });
    clueButton.disabled = !!clueUsed || this.state.inventory.clue <= 0;
    tools.appendChild(clueButton);
    var hidden = (draft.hiddenOptions && draft.hiddenOptions[question.id]) || [];
    /* FIX-8 之前的草稿只用过 I 级且没有记录等级：按 I 级展示，不会让玩家再扣一张卡。 */
    var usedGrade = (draft.solutionGrade && draft.solutionGrade[question.id]) || (hidden.length ? "I" : null);
    if (usedGrade) {
      var usedButton = button("本题已隐藏 " + hidden.length + " 个错误项", "", null);
      usedButton.disabled = true;
      tools.appendChild(usedButton);
      if (usedGrade === "III") {
        var locate = button("定位相关情报", "zg-intel-locate", function () { self.showIntel(question.intelRef, self.levelId); });
        locate.setAttribute("aria-label", "定位相关情报：" + question.q);
        tools.appendChild(locate);
      }
    } else {
      ["I", "II", "III"].forEach(function (grade) {
        var solutionButton = button("使用 " + grade + " 级解题卡（剩余 " + self.state.inventory.solution[grade] + "）", "", function () {
          window.ZhiyuEconomy.useSolution(self.state, self.levelId, question, draft, grade);
          self.save();
          onUsed();
        });
        solutionButton.disabled = self.state.inventory.solution[grade] <= 0;
        tools.appendChild(solutionButton);
      });
    }
    if (draft.assisted) tools.appendChild(element("span", "zg-assisted", "本次将记录协助通关"));
    return tools;
  };

  Game.prototype.clueHint = function (draft, question) {
    var clueUsed = draft.clues && draft.clues[question.id];
    if (!clueUsed) return null;
    var hint = element("p", "zg-clue-hint", "原理提示：" + clueUsed);
    hint.setAttribute("role", "note");
    hint.setAttribute("aria-label", "原理提示");
    return hint;
  };

  Game.prototype.renderTrial = function () {
    this.screen.textContent = "";
    var self = this;
    var level = this.getLevel();
    var draft = this.getProgress(level.id).draft;
    var questionId = draft.questionOrder[this.trialIndex];
    var question = this.questions.filter(function (item) { return item.id === questionId; })[0];
    if (!question) {
      this.showMap();
      return;
    }
    var screen = element("section", "zg-screen zg-trial");
    screen.setAttribute("role", "region");
    screen.setAttribute("aria-label", level.name + "试炼");
    var topbar = element("header", "zg-topbar");
    topbar.appendChild(element("div", "zg-brand-small", level.name + " // 试炼"));
    topbar.appendChild(button("返回地图", "", function () { self.showMap(); }));
    screen.appendChild(topbar);
    var heading = element("div", "zg-trial-heading");
    heading.appendChild(element("h2", "", level.trialTitle));
    var answeredCount = Object.keys(draft.answers).length;
    var status = element("p", "", "第 " + (this.trialIndex + 1) + " / 10 题 · 已作答 " + answeredCount + " / 10");
    status.setAttribute("role", "status");
    status.setAttribute("aria-label", "试炼进度");
    heading.appendChild(status);
    screen.appendChild(heading);

    screen.appendChild(this.itemTools(question, draft, function () { self.renderTrial(); }));
    var hint = this.clueHint(draft, question);
    if (hint) screen.appendChild(hint);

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
    var level = this.getLevel();
    var progress = this.getProgress(level.id);
    var draft = progress.draft;
    if (!draft) return;
    var unanswered = 10 - Object.keys(draft.answers).length;
    if (unanswered > 0) {
      var status = this.stage.querySelector("[aria-label='试炼进度']");
      if (status) status.textContent = "还有 " + unanswered + " 题未作答，可返回前面继续修改。";
      return;
    }
    var result = window.ZhiyuEconomy.settleTrial(this.state, level.id, draft, this.questions);
    if (!result) return;
    if (result.duplicate) {
      progress.draft = null;
      this.save();
      this.showMap("该次试炼已经结算，未重复入账。");
      return;
    }
    result.levelId = level.id;
    result.best = this.getProgress(level.id).best;
    this.lastResult = result;
    if (window.ZhiyuAchievements) window.ZhiyuAchievements.evaluate(this.state);
    this.save();
    this.renderResult();
    if (result.earned > 0) {
      this.showCoinFeedback(result.earned);
      if (window.ZhiyuAudio) window.ZhiyuAudio.play("coin");
    }
  };

  Game.prototype.renderResult = function () {
    this.clearScreen();
    var self = this;
    var result = this.lastResult;
    var level = this.getLevel(result.levelId);
    this.setEscape(function () { self.returnToNode(level.id, "开始试炼"); });
    /* 回到地图时在该节点上空放一簇粒子；减少动态效果时由地图特效句柄自行忽略。 */
    var pending = this.pendingMapFx || (this.pendingMapFx = []);
    pending.push(level.id);
    /* 首次通关并由此解锁了新地标（主线后继、支线 unlockAfter 或全通后的旧世界档案）：回到地图时镜头从总览飞越地形到新地标。 */
    var mainline = window.ZhiyuCampaign.order;
    var lastMainline = mainline[mainline.length - 1];
    this.pendingUnlockFly = this.getProgress(level.id).best.attempts === 1 && window.ZhiyuCampaign.nodeOrder.some(function (candidate) {
      if (candidate === level.id) return false;
      var target = self.getLevel(candidate);
      var depends = target.unlockAfterAllMainline ? lastMainline : (target.unlockAfter || window.ZhiyuCampaign.previous(candidate));
      return depends === level.id && self.isUnlocked(candidate);
    });
    var screen = element("section", "zg-screen zg-result");
    screen.setAttribute("role", "region");
    screen.setAttribute("aria-label", "试炼结算");
    screen.setAttribute("aria-live", "polite");
    screen.appendChild(element("div", "zg-eyebrow", level.name + " // 信号结算"));
    screen.appendChild(element("h2", "", "试炼结算"));
    var summary = element("div", "zg-result-summary");
    summary.appendChild(element("strong", "zg-result-score", "正确 " + result.correct + " / 10"));
    summary.appendChild(element("span", "zg-result-stars", "原始星级：" + result.stars + " 星（" + "★".repeat(result.stars) + "☆".repeat(3 - result.stars) + "）"));
    if (result.perfect) summary.appendChild(element("span", "zg-perfect-badge", "完美通关"));
    if (result.assisted) summary.appendChild(element("span", "zg-assisted-badge", "协助通关"));
    if (result.doubleApplied) summary.appendChild(element("span", "zg-double-badge", "双倍核心已生效"));
    summary.appendChild(element("span", "zg-reward", "本次金币 +" + result.earned));
    summary.appendChild(element("span", "zg-best", "历史最佳：" + result.best.correct + " / 10 · 原始 " + result.best.stars + " 星"));
    if (window.ZhiyuStarboost) window.ZhiyuStarboost.appendResult(summary, result);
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
      var intelButton = button("回到相关情报", "", function () { self.showIntel(detail.question.intelRef, level.id); });
      intelButton.setAttribute("aria-label", "回到相关情报：" + detail.question.q);
      item.appendChild(intelButton);
      review.appendChild(item);
    });
    screen.appendChild(review);
    var actions = element("div", "zg-result-actions");
    actions.appendChild(button("再次挑战", "zg-primary", function () { self.showTrial(level.id); }));
    actions.appendChild(button("返回地图", "", function () { self.showMap(); }));
    screen.appendChild(actions);
    this.screen.appendChild(screen);
  };

  Game.prototype.showShop = function () {
    this.closeModal(false);
    this.clearScreen();
    var self = this;
    this.setEscape(function () {
      self.showMap();
      self.queueFocus(function () { return self.topbarButton("补给站"); });
    });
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
    /* 购买或激活后整屏重绘，焦点会丢回文档开头：重绘后把它留在同一张道具卡的第一个可用控件上（键盘玩家不必从页面顶部
       重新 Tab 过来）；这张卡里没有可用控件时顺延到后面卡片的第一个可用按钮，全都没有则交给顶栏「返回地图」。 */
    var refocusItem = function (itemId) {
      self.showShop();
      self.queueFocus(function () {
        var name = window.ZhiyuEconomy.catalog[itemId].name;
        var cards = this.screen.querySelectorAll(".zg-shop-item");
        var start = 0;
        for (var index = 0; index < cards.length; index += 1) {
          if (cards[index].querySelector("h3").textContent === name) { start = index; break; }
        }
        for (var offset = 0; offset < cards.length; offset += 1) {
          var enabled = cards[(start + offset) % cards.length].querySelector("button:not(:disabled)");
          if (enabled) return enabled;
        }
        return this.screen.querySelector(".zg-topbar button");
      });
    };
    Object.keys(window.ZhiyuEconomy.catalog).forEach(function (itemId) {
      var item = window.ZhiyuEconomy.catalog[itemId];
      var count = window.ZhiyuEconomy.inventoryCount(self.state, item.family);
      var card = element("article", "zg-shop-item");
      card.appendChild(element("h3", "", item.name));
      /* 道具说明压成一行小数据（.zg-shop-desc），持有数是「标签 + 值」的字段行——拼回去仍是「持有 N / 9」。 */
      card.appendChild(element("p", "zg-shop-desc", item.description));
      card.appendChild(element("strong", "zg-shop-price", item.price + " 金币"));
      self.appendDetailField(card, { label: "持有 ", value: count + " / 9" });
      var buy = button("购买 " + item.name + " · " + item.price + " 金币", "zg-primary", function () {
        window.ZhiyuEconomy.purchase(self.state, itemId);
        self.save();
        refocusItem(itemId);
      });
      buy.disabled = count >= 9 || self.state.coins < item.price;
      card.appendChild(buy);
      if (itemId === "double-core") {
        var arm = button(self.state.doubleCorePending ? "双倍核心待发" : "激活双倍核心", "", function () {
          window.ZhiyuEconomy.armDoubleCore(self.state);
          self.save();
          refocusItem(itemId);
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
        /* 导入是玩家明确确认的替换动作：无法读取的原始存档在此让位（与「重新开始」同一口径）。 */
        self.unreadableArchive = null;
        self.state = self.pendingImport;
        self.pendingImport = null;
        /* 导入是明确的状态变更点：档案里尚未记录的真实进度在此派生成就。 */
        if (window.ZhiyuAchievements) window.ZhiyuAchievements.evaluate(self.state);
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
    this.setEscape(function () {
      self.showMenu();
      self.queueFocus(function () { return self.menuButton("冒险档案"); });
    });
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
    var best = this.state && this.getProgress(this.state.levelId).best;
    var bestText = best && best.attempts ? "历史最佳 " + best.correct + " / 10 · 原始 " + best.stars + " 星" : "尚未建立试炼记录";
    panel.appendChild(element("p", "zg-archive-best", bestText));
    if (best && best.attempts && window.ZhiyuStarboost) window.ZhiyuStarboost.appendArchive(panel, best);
    var levelList = element("div", "zg-archive-levels");
    levelList.setAttribute("aria-label", "各节点远征状态");
    if (this.state) {
      window.ZhiyuCampaign.nodeOrder.forEach(function (levelId) {
        var level = window.ZhiyuCampaign.get(levelId);
        if (level.kind === "archive") return;
        var progress = this.getProgress(levelId);
        var row = element("section", "zg-archive-level");
        row.setAttribute("data-archive-level", levelId);
        row.appendChild(element("h3", "", level.name + (level.kind === "side" ? " · 支线" : "")));
        var levelBest = progress.best;
        var levelBestText = levelBest && levelBest.attempts ?
          "历史最佳 " + levelBest.correct + " / 10 · 原始 " + levelBest.stars + " 星" : "尚未建立试炼记录";
        if (levelBest && levelBest.perfect) levelBestText += " · 完美通关";
        row.appendChild(element("p", "", levelBestText));
        var status = progress.intel && progress.intel.completed ? "情报已破译" : "情报未破译";
        status += progress.draft ? " · 试炼草稿待续" : " · 无待续试炼";
        status += progress.rift && progress.rift.completed ? " · 裂隙已记录" : " · 裂隙未记录";
        row.appendChild(element("p", "zg-archive-level-status", status));
        levelList.appendChild(row);
      }, this);
      var archiveLevel = window.ZhiyuCampaign.get("old-world-archive");
      var archiveRow = element("section", "zg-archive-level zg-archive-legacy");
      archiveRow.setAttribute("data-archive-level", "old-world-archive");
      archiveRow.appendChild(element("h3", "", archiveLevel.name + " · 隐藏档案"));
      var archiveStatus = !this.isArchiveUnlocked() ? "尚未开放 · 完成全部十处主线试炼后开放"
        : this.isArchiveViewed() ? "已查阅 · 不设试炼与星级" : "已开放 · 尚未查阅";
      archiveRow.appendChild(element("p", "zg-archive-level-status", archiveStatus));
      levelList.appendChild(archiveRow);
    } else {
      levelList.appendChild(element("p", "", "尚未建立冒险档案，可在导入后查看各节点状态。"));
    }
    panel.appendChild(levelList);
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
    /* 主菜单不承接地图特效：结算后未消费的粒子庆祝与解锁飞越在这里作废，不会在下一次进图时迟到播放。 */
    this.pendingMapFx = [];
    this.pendingUnlockFly = false;
    var screen = element("main", "zg-screen zg-menu");
    screen.setAttribute("aria-label", "主菜单");
    var panel = element("section", "zg-menu-panel");
    panel.appendChild(element("div", "zg-eyebrow", "守望者 · 远征协议已就绪"));
    panel.appendChild(element("h1", "zg-title", "智域守望"));
    panel.appendChild(element("p", "zg-subtitle", "智能系统安全运维与实践"));
    var actions = element("div", "zg-menu-actions");
    var self = this;
    if (this.unreadableArchive) {
      /* 规格 §13：无法读取的本机存档进入可恢复的提示界面——说明原因、承诺原文未被覆盖，只给出导出与重新开始两个明确动作；
         不提供「开始游戏」或设置等会隐式新建档案的入口。 */
      var problem = this.unreadableArchive.problem === "incompatible" ? "存档版本与当前游戏不兼容" : "存档内容已损坏，无法解析";
      var alertNode = element("div", "zg-menu-alert");
      alertNode.setAttribute("role", "alert");
      alertNode.setAttribute("aria-label", "存档无法读取");
      alertNode.appendChild(element("strong", "", "本机冒险档案无法读取"));
      alertNode.appendChild(element("p", "", problem + "。原始数据仍保留在本机浏览器中，未被覆盖；可导出留存，或确认后重新开始。"));
      panel.appendChild(alertNode);
      actions.appendChild(button("导出原始存档", "zg-primary", function () { self.exportRawArchive(); }));
      actions.appendChild(button("重新开始", "", function () { self.confirmRestart(); }));
    } else if (this.state) {
      actions.appendChild(button("继续远征", "zg-primary", function () {
        /* 恢复优先级固定：裂隙 > 主线/支线试炼草稿 > 实验草稿 > 地图。 */
        if (window.ZhiyuRift && window.ZhiyuRift.resume(self)) return;
        var resumeId = self.state.levelId || "terminal-rift";
        /* 只在有试炼的关卡中查找未交卷草稿；旧世界档案不设试炼，不能为它生成关卡记录。 */
        if (self.getLevel(resumeId).kind === "archive" || !self.getProgress(resumeId).draft) {
          resumeId = window.ZhiyuCampaign.nodeOrder.filter(function (levelId) {
            return self.getLevel(levelId).kind !== "archive" && self.getProgress(levelId).draft;
          })[0] || "terminal-rift";
        }
        if (self.getProgress(resumeId).draft) {
          self.showTrial(resumeId);
          return;
        }
        if (window.ZhiyuLabs && typeof window.ZhiyuLabs.resume === "function" && window.ZhiyuLabs.resume(self)) return;
        self.showMap();
      }));
      actions.appendChild(button("新的远征", "", function () { self.confirmNewExpedition(); }));
    } else {
      actions.appendChild(button("开始游戏", "zg-primary", function () {
        self.state = freshArchive();
        self.save();
        self.showMap();
      }));
    }
    /* 设置会写入冒险档案：存档无法读取时不提供，避免在玩家确认前隐式新建档案。冒险档案保留作导入备份的恢复入口。 */
    if (!this.unreadableArchive) actions.appendChild(button("设置", "", function () { self.showSettings(); }));
    actions.appendChild(button("冒险档案", "", function () { self.showArchive(); }));
    panel.appendChild(actions);
    panel.appendChild(element("p", "zg-menu-note", "进度仅保存在本机，用于个人远征反馈。"));
    screen.appendChild(panel);
    this.screen.appendChild(screen);
  };

  Game.prototype.showLabs = function () {
    if (window.ZhiyuLabs) window.ZhiyuLabs.showHub(this);
  };

  Game.prototype.showMap = function (notice, options) {
    /* 渲染档位变更时地图在设置对话框下方重建：对话框（及其焦点返还）保持不动。 */
    if (!(options && options.keepModal)) this.closeModal(false);
    if (!this.state) {
      this.state = freshArchive();
      this.save();
    }
    ensureArchiveShape(this.state);
    this.clearScreen();
    var self = this;
    var screen = element("section", "zg-screen zg-map zg-region-campaign");
    screen.setAttribute("role", "region");
    screen.setAttribute("aria-label", "世界地图");
    var archiveUnlocked = this.isArchiveUnlocked();
    if (archiveUnlocked) screen.classList.add("zg-archive-open");
    var topbar = element("header", "zg-topbar");
    topbar.appendChild(element("div", "zg-brand-small", "智域守望 // 曙光港区 · 系统中枢 · 暗潮深渊"));
    var actions = element("div", "zg-topbar-actions");
    actions.appendChild(button("补给站", "", function () { self.showShop(); }));
    actions.appendChild(button("实验室", "", function () { self.showLabs(); }));
    actions.appendChild(button("冒险档案", "", function () { self.showArchive(); }));
    actions.appendChild(button("设置", "", function () { self.showSettings("map"); }));
    /* 全屏开关放在设置里：顶栏保持单行，避免品牌文字换行把标题区挤到节点上。 */
    actions.appendChild(button("返回主菜单", "", function () { self.showMenu(); }));
    topbar.appendChild(actions);
    screen.appendChild(topbar);
    /* 地图上的 Esc 只收起节点详情并把焦点交还给该节点；没有详情时不做任何事。
       Esc 处理器是一次性的，而玩家会反复打开、收起详情：每次执行后重新登记，直到离开地图
       （情报站、试炼等界面进入时会用自己的处理器覆盖）。 */
    var closeDetails = function () {
      self.setEscape(closeDetails);
      var details = self.stage.querySelector(".zg-node-detail");
      if (!details) return;
      var levelId = self.levelId;
      details.remove();
      self.stage.querySelectorAll(".zg-node.is-selected").forEach(function (node) {
        node.classList.remove("is-selected");
        node.setAttribute("aria-pressed", "false");
      });
      var node = self.stage.querySelector("[data-level-id='" + levelId + "']");
      if (node) node.focus();
    };
    this.setEscape(closeDetails);
    screen.appendChild(element("h2", "zg-map-title", "曙光港区 · 系统中枢 · 暗潮深渊"));
    screen.appendChild(element("p", "zg-map-caption", "沿十处主线节点恢复城市信号；管线铸厂旁的自动化工坊为独立支线，全部主线完成后开放旧世界档案。"));
    if (notice) {
      var mapNotice = element("p", "zg-map-notice", notice);
      mapNotice.setAttribute("role", "status");
      screen.appendChild(mapNotice);
    }
    if (this.state.best && this.state.best.attempts > 0) {
      screen.appendChild(element("p", "zg-map-best", "历史最高 " + this.state.best.correct + " / 10 · 原始 " + this.state.best.stars + " 星"));
    }
    var field = element("div", "zg-map-field");
    var nextId = null;
    window.ZhiyuCampaign.order.some(function (levelId) {
      if (self.nodeState(levelId) === "available") {
        nextId = levelId;
        return true;
      }
      return false;
    });
    /* 旧世界档案在全部主线完成前完全隐藏；开放后若没有其它可玩目标，由它承接最强提示。 */
    var visibleNodes = window.ZhiyuCampaign.nodeOrder.filter(function (levelId) {
      return self.getLevel(levelId).kind !== "archive" || archiveUnlocked;
    });
    if (archiveUnlocked && !nextId && !this.isArchiveViewed()) nextId = "old-world-archive";
    visibleNodes.forEach(function (levelId) {
      var level = self.getLevel(levelId);
      var state = self.nodeState(levelId);
      var node = button("", "zg-node zg-world zg-node-" + level.visual + " is-" + state + (levelId === nextId ? " is-next" : ""), function () {
        /* 点名称标签与点建筑本身是同一件事：镜头先以该地标为锚轻微推近，详情面板随即打开。 */
        if (self.mapFx) self.mapFx.pushIn(levelId);
        self.showNodeDetails(levelId);
      });
      node.setAttribute("data-level-id", levelId);
      node.setAttribute("data-state", state);
      node.setAttribute("data-kind", level.kind);
      node.setAttribute("data-region", level.region || "");
      node.setAttribute("aria-label", level.name);
      node.setAttribute("aria-pressed", "false");
      node.style.left = level.position.left + "%";
      node.style.top = level.position.top + "%";
      var markerText = level.marker || (level.id === "terminal-rift" ? "CLI" : level.chapter.replace(/[^0-9]/g, ""));
      var marker = element("span", "zg-node-marker", markerText);
      marker.setAttribute("aria-hidden", "true");
      node.appendChild(marker);
      node.appendChild(element("span", "zg-node-name", level.name));
      var stateLabels = { locked: "锁定", available: "可进入", completed: "已完成", mastered: "已精通" };
      var stateLabel = element("span", "zg-node-state", level.kind === "archive" ? "隐藏档案" : stateLabels[state]);
      stateLabel.setAttribute("aria-hidden", "true");
      node.appendChild(stateLabel);
      if (level.kind !== "archive" && window.ZhiyuStarboost) window.ZhiyuStarboost.appendNode(node, self.getProgress(levelId).best);
      field.appendChild(node);
    });
    screen.appendChild(field);
    this.screen.appendChild(screen);
    this.mountMap(field);
  };

  /* ---------- 统一接缝注册：取代各模块对同一方法的层层猴补丁 ----------
     模块在自己的 install 里声明式登记钩子，登记顺序即执行顺序，链序一眼可见；
     全部登记完成后由 sealHooks 一次性包住目标方法。作用于任意对象（window.ZhiyuHooks.*）：
       before(target, method, hook)  hook.apply(this, args)             —— 基方法之前，忽略返回值
       after(target, method, hook)   hook.call(this, result, args)      —— 基方法之后；返回非 undefined 则替换结果
       wrap(target, method, hook)    hook.call(this, args, next)        —— 完全接管，自行调用 next 并返回结果
     Game.before / after / wrap 是作用于 Game.prototype 的快捷方式，钩子直接收到与基方法相同的位置参数。 */
  var registeredHooks = [];
  function registerHook(target, method, kind, hook) {
    registeredHooks.push({ target: target, method: method, kind: kind, hook: hook });
  }
  function sealHooks() {
    var groups = [];
    registeredHooks.forEach(function (entry) {
      var group = groups.filter(function (item) { return item.target === entry.target && item.method === entry.method; })[0];
      if (!group) {
        group = { target: entry.target, method: entry.method, base: entry.target[entry.method], entries: [] };
        groups.push(group);
      }
      group.entries.push(entry);
    });
    groups.forEach(function (group) {
      var base = group.base;
      if (typeof base !== "function") throw new Error("接缝目标不存在：" + group.method);
      group.target[group.method] = function () {
        var self = this;
        var args = arguments;
        group.entries.forEach(function (entry) {
          if (entry.kind === "before") entry.hook.apply(self, args);
        });
        /* 先登记的 wrap 包在内层（先登记者先包住基方法），后登记者包在外层，与原来逐层覆盖的顺序一致。 */
        var next = base;
        group.entries.forEach(function (entry) {
          if (entry.kind !== "wrap") return;
          next = (function (hook, inner) {
            return function () { return hook.call(this, arguments, inner); };
          })(entry.hook, next);
        });
        var result = next.apply(self, args);
        group.entries.forEach(function (entry) {
          if (entry.kind !== "after") return;
          var returned = entry.hook.call(self, result, args);
          if (returned !== undefined) result = returned;
        });
        return result;
      };
    });
  }
  var hooks = {
    before: function (target, method, hook) { registerHook(target, method, "before", hook); },
    after: function (target, method, hook) { registerHook(target, method, "after", hook); },
    wrap: function (target, method, hook) { registerHook(target, method, "wrap", hook); }
  };
  window.ZhiyuHooks = hooks;
  /* Game.prototype 上的便捷登记：Game 的界面方法不依赖返回值，钩子直接拿到与基方法相同的位置参数（this 为游戏实例）。 */
  Game.before = function (method, hook) { hooks.before(Game.prototype, method, hook); };
  Game.after = function (method, hook) {
    hooks.after(Game.prototype, method, function (result, args) { return hook.apply(this, args); });
  };
  Game.wrap = function (method, hook) { hooks.wrap(Game.prototype, method, hook); };

  if (window.ZhiyuRift) window.ZhiyuRift.install(Game);
  if (window.ZhiyuDrop) window.ZhiyuDrop.install(Game);
  if (window.ZhiyuAnomaly) window.ZhiyuAnomaly.install(Game);
  if (window.ZhiyuAchievements) window.ZhiyuAchievements.install(Game);
  if (window.ZhiyuTutorial) window.ZhiyuTutorial.install(Game);
  if (window.ZhiyuAudio && typeof window.ZhiyuAudio.install === "function") window.ZhiyuAudio.install(Game);
  if (window.ZhiyuFeedback) window.ZhiyuFeedback.install(Game);
  sealHooks();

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
