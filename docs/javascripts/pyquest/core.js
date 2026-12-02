/* ============================================================
 * core.js — PyQuestCore：《蟒蛇远征》核心服务（无业务 UI）
 *
 * ------------------------------------------------------------
 * 后续工单的接缝（T02–T16 只依赖这里公开的东西，不要猴子补丁）
 * ------------------------------------------------------------
 *
 * 站点根
 *   PyQuestCore.siteRoot  —— 站点根 URL（含 /courses-wiki/ 子路径，末尾带 /）
 *   PyQuestCore.jsRoot    —— docs/javascripts/ 的 URL（末尾带 /）
 *   PyQuestCore.assetVersion —— 加载器当前 ?v= 版本号
 *   由 pyquest-loader.js 从 document.currentScript.src 推导后注入；此处仅兜底。
 *
 * 屏幕钩子（跨模块扩展的唯一方式）
 *   PyQuestCore.hooks.before(screenName, fn) / .after(screenName, fn)
 *   screenName ∈ showMenu / showMap / showArchive / showSettings / showAbout
 *                以及后续工单新增的 showJourney / showTrial / showResult / showShop /
 *                showLabs / showRift / showHall / showDeck（约定：方法名即钩子名）
 *   fn(game) 在 Game 对应 show*() 的清屏前 / 建屏后调用；返回取消订阅函数。
 *   新增屏幕：在 game.js 原型上加 showXxx()，并在 SCREEN_NAMES 里登记，
 *   钩子自动生效（Game#show 统一跑钩子）。
 *
 * 档案模块注册
 *   PyQuestCore.registerStateModule({ name, ensureState(state), validateArchive(value) })
 *   ensureState    —— 幂等补形：缺失字段补默认值，不抛错（每次读档后调用）
 *   validateArchive —— 导入即抛：非法形状 throw（建议 throw PyQuestCore.ValidationError）
 *   核心的 ensureArchiveShape / validateArchive 会按注册顺序串联所有模块。
 *   PyQuestCore.isPlainObject(value) / PyQuestCore.isUint(value) —— 档案形状判断，全部模块共用，不要各自重写一份
 *
 * HUD 刷新登记
 *   PyQuestCore.onHudRefresh(fn) → 取消函数。grantCoins / spendCoins 改完金币后调用全部已登记的 fn
 *   （game.js 用它把标题栏刷新接进来：core.js 不能反向去摸 window.PyQuestGame.active）。
 *
 * 随机数
 *   PyQuestCore.random(archive) → [0,1) 浮点；PyQuestCore.randInt(archive, n) → 0..n-1
 *   PyQuestCore.shuffle(archive, array) → 新数组（Fisher-Yates）
 *   全部推进并持久化 archive.rngState（xorshift32），洗题 / 掉落可从存档复现。
 *
 * 档案
 *   STORAGE_KEY = "pyquest:archive:v1"（全游戏唯一存储键）
 *   createArchive / loadArchive / saveArchive / clearArchive /
 *   exportArchive（下载 pyquest-archive-v1.json）/ parseArchive（只校验）/
 *   importArchive（校验 + 写入替换）
 *
 * DOM / 弹窗 / 动效
 *   element(tag, className, text) / button(label, className, handler) —— 只用 textContent
 *   openModal({ title, content, actions:[{label, className, onClick(close), autofocus}], onClose })
 *     → { close, dialog }；role=dialog aria-modal、焦点归还、Esc 关闭、Tab 焦点圈
 *   closeAllModals() / prefersReducedMotion() / isReducedMotion(archive)
 * ============================================================ */
(function () {
  "use strict";

  var STORAGE_KEY = "pyquest:archive:v1";
  var EXPORT_FILENAME = "pyquest-archive-v1.json";
  var ARCHIVE_VERSION = 1;
  var STAGE = { width: 1600, height: 900 };
  var NARROW_MAX = 700; // 视口宽 ≤ 此值时舞台重排为纵向滚动列

  // 站点根兜底：正常由加载器注入，这里只在 core.js 被直接引用时生效
  var me = document.currentScript;
  var fallbackSiteRoot = me ? new URL("../", new URL("./", me.src).href).href : "";

  function ValidationError(message) {
    this.name = "ValidationError";
    this.message = message;
    if (Error.captureStackTrace) Error.captureStackTrace(this, ValidationError);
  }
  ValidationError.prototype = Object.create(Error.prototype);
  ValidationError.prototype.constructor = ValidationError;

  function isPlainObject(value) {
    return typeof value === "object" && value !== null && !Array.isArray(value);
  }
  function isUint(value) {
    return typeof value === "number" && isFinite(value) && value >= 0 && Math.floor(value) === value;
  }
  // 上面两个是全部状态模块共用的档案形状判断；模块里不要各自再写一份（PyQuestCore.isUint / isPlainObject）
  function nowIso() { return new Date().toISOString(); }

  /* ---------- 屏幕钩子 ---------- */

  // showLevelPanel 由 map.js 在地图之上弹关卡面板时触发（钩子参数是上下文对象，见 map.js 头注释）；
  // showLabs / showLab 由 labs.js 装到 Game.prototype 上（实验室总览 / 实验室屏幕）；
  // showTrial / showResult 由 trial.js、showRift / showRiftResult 由 rift.js、showShop 由 shop.js、showHall 由 achievements.js、
  // showDeck（完整课件全窗口模式）由 game.js 建屏、deck-skin.js 填内容，
  // 经 Game#show 建屏时跑（约定：方法名即钩子名）。deck-skin.js / skin.js 按这张表给每个屏幕注册「离开时拆掉课件模式 / 展开弹层」，
  // 漏登记的屏幕就不会自动清理——新增屏幕必须登记。
  var SCREEN_NAMES = ["showMenu", "showMap", "showArchive", "showSettings", "showAbout", "showLevelPanel", "showLabs", "showLab", "showJourney", "showTrial", "showResult", "showShop", "showRift", "showRiftResult", "showHall", "showDeck"];

  function createHooks() {
    var registry = { before: {}, after: {} };
    function on(when, screenName, fn) {
      if (typeof fn !== "function") throw new TypeError("hooks." + when + " 需要函数");
      var list = registry[when][screenName] || (registry[when][screenName] = []);
      list.push(fn);
      return function off() {
        var i = list.indexOf(fn);
        if (i >= 0) list.splice(i, 1);
      };
    }
    function run(when, screenName, game) {
      var list = registry[when][screenName];
      if (!list || !list.length) return;
      list.slice().forEach(function (fn) {
        try { fn(game); } catch (error) { console.error("[pyquest] hook " + when + " " + screenName, error); }
      });
    }
    return {
      before: function (screenName, fn) { return on("before", screenName, fn); },
      after: function (screenName, fn) { return on("after", screenName, fn); },
      runBefore: function (screenName, game) { run("before", screenName, game); },
      runAfter: function (screenName, game) { run("after", screenName, game); },
    };
  }
  var hooks = createHooks();

  /* ---------- 档案模块注册表 ---------- */

  var stateModules = [];
  function registerStateModule(mod) {
    if (!mod || typeof mod.name !== "string") throw new TypeError("状态模块需要 name");
    if (typeof mod.ensureState !== "function" || typeof mod.validateArchive !== "function") {
      throw new TypeError("状态模块 " + mod.name + " 需要 ensureState 与 validateArchive");
    }
    stateModules = stateModules.filter(function (m) { return m.name !== mod.name; });
    stateModules.push(mod);
    return function unregister() {
      stateModules = stateModules.filter(function (m) { return m !== mod; });
    };
  }

  /* ---------- xorshift32 持久化随机 ---------- */

  function newSeed() {
    // 种子必须非零；混合时间与 Math.random，避免同一秒开局的两份档案洗出同样的题序
    var seed = (Date.now() ^ Math.floor(Math.random() * 0x100000000)) >>> 0;
    return seed === 0 ? 0x9E3779B9 : seed;
  }
  function xorshift32(state) {
    var x = state >>> 0;
    if (x === 0) x = 0x9E3779B9; // 零是退化态，换成固定非零种子
    x = (x ^ (x << 13)) >>> 0;
    x = (x ^ (x >>> 17)) >>> 0;
    x = (x ^ (x << 5)) >>> 0;
    return x;
  }
  function random(archive) {
    var next = xorshift32(archive.rngState);
    archive.rngState = next;
    return next / 4294967296;
  }
  function randInt(archive, n) {
    if (!(n > 0)) throw new RangeError("randInt 需要 n > 0");
    return Math.floor(random(archive) * n);
  }
  function shuffle(archive, array) {
    var out = array.slice();
    for (var i = out.length - 1; i > 0; i--) {
      var j = randInt(archive, i + 1);
      var tmp = out[i]; out[i] = out[j]; out[j] = tmp;
    }
    return out;
  }

  /* ---------- 冒险档案（GDD §13） ---------- */

  function createArchive() {
    var stamp = nowIso();
    return {
      version: ARCHIVE_VERSION,
      levelId: "w01",
      settings: { reducedMotion: false, sfx: true, music: true },
      coins: 0,
      rngState: newSeed(),
      inventory: {},
      skins: ["default"],
      activeSkin: "default",
      doubleArmed: false,
      levels: {},
      labs: {},
      achievements: { claimed: [] },
      drops: { misses: 0, pending: [] },
      createdAt: stamp,
      updatedAt: stamp,
    };
  }

  function ensureArchiveShape(state) {
    if (!isPlainObject(state)) return state;
    var fresh = createArchive();
    if (typeof state.version !== "number") state.version = ARCHIVE_VERSION;
    if (typeof state.levelId !== "string" || !state.levelId) state.levelId = fresh.levelId;
    if (!isPlainObject(state.settings)) state.settings = {};
    ["reducedMotion", "sfx", "music"].forEach(function (key) {
      if (typeof state.settings[key] !== "boolean") state.settings[key] = fresh.settings[key];
    });
    if (!isUint(state.coins)) state.coins = 0;
    if (!isUint(state.rngState)) state.rngState = fresh.rngState;
    if (!isPlainObject(state.inventory)) state.inventory = {};
    if (!Array.isArray(state.skins) || !state.skins.length) state.skins = ["default"];
    if (typeof state.activeSkin !== "string" || state.skins.indexOf(state.activeSkin) < 0) state.activeSkin = state.skins[0];
    if (typeof state.doubleArmed !== "boolean") state.doubleArmed = false;
    if (!isPlainObject(state.levels)) state.levels = {};
    if (!isPlainObject(state.labs)) state.labs = {};
    if (!isPlainObject(state.achievements)) state.achievements = {};
    if (!Array.isArray(state.achievements.claimed)) state.achievements.claimed = [];
    if (!isPlainObject(state.drops)) state.drops = {};
    if (!isUint(state.drops.misses)) state.drops.misses = 0;
    if (!Array.isArray(state.drops.pending)) state.drops.pending = [];
    if (typeof state.createdAt !== "string") state.createdAt = fresh.createdAt;
    if (typeof state.updatedAt !== "string") state.updatedAt = fresh.updatedAt;
    stateModules.forEach(function (mod) { mod.ensureState(state); });
    return state;
  }

  function validateArchive(value) {
    if (!isPlainObject(value)) throw new ValidationError("档案损坏：不是有效的档案对象");
    if (value.version !== ARCHIVE_VERSION) {
      throw new ValidationError(value.version > ARCHIVE_VERSION
        ? "档案来自更新版本的游戏（版本 " + value.version + "），请先升级站点"
        : "未知档案版本：" + value.version);
    }
    if (typeof value.levelId !== "string" || !/^w\d{2}$/.test(value.levelId)) {
      throw new ValidationError("档案损坏：当前关卡标识非法");
    }
    if (!isPlainObject(value.settings)) throw new ValidationError("档案损坏：缺少设置");
    ["reducedMotion", "sfx", "music"].forEach(function (key) {
      if (typeof value.settings[key] !== "boolean") throw new ValidationError("档案损坏：设置 " + key + " 非法");
    });
    if (!isUint(value.coins)) throw new ValidationError("档案损坏：金币必须是非负整数");
    if (!isUint(value.rngState) || value.rngState > 0xFFFFFFFF) throw new ValidationError("档案损坏：随机种子非法");
    if (!isPlainObject(value.inventory)) throw new ValidationError("档案损坏：道具栏非法");
    Object.keys(value.inventory).forEach(function (id) {
      if (!isUint(value.inventory[id])) throw new ValidationError("档案损坏：道具 " + id + " 的数量非法");
    });
    if (!Array.isArray(value.skins) || !value.skins.length || value.skins.some(function (s) { return typeof s !== "string" || !s; })) {
      throw new ValidationError("档案损坏：皮肤列表非法");
    }
    if (typeof value.activeSkin !== "string" || value.skins.indexOf(value.activeSkin) < 0) {
      throw new ValidationError("档案损坏：当前皮肤不在皮肤列表中");
    }
    if (typeof value.doubleArmed !== "boolean") throw new ValidationError("档案损坏：双倍金币标记非法");
    if (!isPlainObject(value.levels)) throw new ValidationError("档案损坏：关卡记录非法");
    if (!isPlainObject(value.labs)) throw new ValidationError("档案损坏：实验室记录非法");
    if (!isPlainObject(value.achievements) || !Array.isArray(value.achievements.claimed)
        || value.achievements.claimed.some(function (id) { return typeof id !== "string"; })) {
      throw new ValidationError("档案损坏：成就领取记录非法");
    }
    if (!isPlainObject(value.drops) || !isUint(value.drops.misses) || !Array.isArray(value.drops.pending)) {
      throw new ValidationError("档案损坏：掉落记录非法");
    }
    if (typeof value.createdAt !== "string" || !isFinite(Date.parse(value.createdAt))
        || typeof value.updatedAt !== "string" || !isFinite(Date.parse(value.updatedAt))) {
      throw new ValidationError("档案损坏：时间戳非法");
    }
    stateModules.forEach(function (mod) {
      try { mod.validateArchive(value); }
      catch (error) {
        if (error instanceof ValidationError) throw error;
        throw new ValidationError("档案损坏：" + (mod.name ? mod.name + "：" : "") + (error && error.message ? error.message : error));
      }
    });
    return value;
  }

  function loadArchive() {
    var raw;
    try { raw = window.localStorage.getItem(STORAGE_KEY); } catch (error) { return null; }
    if (!raw) return null;
    try {
      var parsed = JSON.parse(raw);
      if (!isPlainObject(parsed)) return null;
      return ensureArchiveShape(parsed);
    } catch (error) { return null; } // 本地档案损坏视作无档案，下次开局覆盖
  }

  function saveArchive(state, options) {
    // 新建档案的首次落盘不算「更新」：touch:false 保留 updatedAt === createdAt
    if (!options || options.touch !== false) state.updatedAt = nowIso();
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    return state;
  }

  function clearArchive() {
    window.localStorage.removeItem(STORAGE_KEY);
  }

  function exportArchive(state) {
    var blob = new Blob([JSON.stringify(state, null, 2)], { type: "application/json" });
    var url = URL.createObjectURL(blob);
    var anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = EXPORT_FILENAME;
    anchor.hidden = true;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
  }

  function parseArchive(text) {
    var value;
    try { value = JSON.parse(text); }
    catch (error) { throw new ValidationError("档案损坏：无法解析为 JSON"); }
    return validateArchive(value);
  }

  function importArchive(text) {
    var state = parseArchive(text);
    ensureArchiveShape(state);
    return saveArchive(state);
  }

  /* ---------- 金币唯一出入口（所有模块只通过这两个函数改 coins） ---------- */

  // 金币变动后要刷新标题栏，但 core.js 不认识 Game（game.js 依赖 core.js，不能反向 reach-through window.PyQuestGame.active）：
  // game.js 在模块加载时登记一个刷新函数；返回取消函数，行为与直接调 game.renderHud() 一致
  var hudRefreshers = [];
  function onHudRefresh(fn) {
    if (typeof fn !== "function") throw new TypeError("onHudRefresh 需要函数");
    hudRefreshers.push(fn);
    return function off() {
      var i = hudRefreshers.indexOf(fn);
      if (i >= 0) hudRefreshers.splice(i, 1);
    };
  }
  function refreshHud() {
    hudRefreshers.slice().forEach(function (fn) {
      try { fn(); } catch (error) { console.error("[pyquest] onHudRefresh", error); }
    });
  }

  function grantCoins(state, amount) {
    // 发放金币：非负整数，立即落盘并刷新 HUD。「何时发、发多少」的规则归各模块，这里只负责「发」。返回实发数量。
    var n = Math.floor(Number(amount) || 0);
    if (n <= 0) return 0;
    state.coins = Math.max(0, (Number(state.coins) || 0) + n);
    saveArchive(state);
    refreshHud();
    return n;
  }

  function spendCoins(state, amount) {
    // 消费金币：余额不足返回 false 且不改档；成功则扣减、落盘、刷新 HUD 并返回 true。
    var n = Math.floor(Number(amount) || 0);
    if (n < 0 || (Number(state.coins) || 0) < n) return false;
    state.coins -= n;
    saveArchive(state);
    refreshHud();
    return true;
  }

  /* ---------- DOM 小工具（只用 textContent） ---------- */

  function element(tag, className, text) {
    var el = document.createElement(tag);
    if (className) el.className = className;
    if (text !== undefined && text !== null) el.textContent = String(text);
    return el;
  }
  function button(label, className, handler) {
    var btn = element("button", className, label);
    btn.type = "button";
    if (handler) btn.addEventListener("click", handler);
    return btn;
  }
  function clear(node) {
    while (node.firstChild) node.removeChild(node.firstChild);
    return node;
  }

  /* ---------- 弹窗 ---------- */

  var modalStack = [];
  var modalSeq = 0; // 关卡面板之上还会叠开对照章节弹窗：标题 id 必须唯一，aria-labelledby 才指对
  var FOCUSABLE = "a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex='-1'])";

  function openModal(options) {
    var opts = options || {};
    var host = opts.host || document.querySelector("[data-pq-modal]");
    var previousFocus = document.activeElement;
    var titleId = "pq-dialog-title-" + (++modalSeq);
    var backdrop = element("div", "pq-modal-backdrop");
    var dialog = element("div", "pq-modal");
    dialog.setAttribute("role", "dialog");
    dialog.setAttribute("aria-modal", "true");
    dialog.setAttribute("aria-labelledby", titleId);
    dialog.tabIndex = -1;
    var heading = element("h2", "pq-modal__title pq-display", opts.title || ""); // 标题牌用展示字体（#78）
    heading.id = titleId;
    var body = element("div", "pq-modal__body");
    if (typeof opts.content === "string") body.textContent = opts.content;
    else if (opts.content) body.appendChild(opts.content);
    var actions = element("div", "pq-modal__actions");
    dialog.appendChild(heading);
    dialog.appendChild(body);
    dialog.appendChild(actions);
    backdrop.appendChild(dialog);

    var closed = false;
    function close() {
      if (closed) return;
      closed = true;
      document.removeEventListener("keydown", onKeydown, true);
      dialog.removeEventListener("load", onFrameLoad, true);
      Array.prototype.forEach.call(dialog.querySelectorAll("iframe"), detachFrame);
      backdrop.remove();
      var i = modalStack.indexOf(api);
      if (i >= 0) modalStack.splice(i, 1);
      if (opts.onClose) opts.onClose();
      if (previousFocus && document.contains(previousFocus) && typeof previousFocus.focus === "function") previousFocus.focus();
    }
    // 弹层里的同源 iframe（完整课件 / 演示）拿到焦点后，键盘事件只到达 iframe 文档：
    // 把 Escape 与「即将离开 iframe 的 Tab」也接到 iframe 文档上（捕获 iframe 的 load 事件挂监听；跨源则跳过）。
    // 否则嵌入页就绪前 Esc 关不掉弹窗，Shift+Tab 会从 iframe 倒退穿出弹窗、落到遮罩后面的控件上。
    function onFrameKeydown(event) {
      // 嵌入页自己处于浏览器全屏时，这一下 Esc 只用来退出全屏（与 deck-skin 的握手监听同一规则）
      if (event.key === "Escape" && !event.defaultPrevented && !event.currentTarget.fullscreenElement) { onKeydown(event); return; }
      var view = event.currentTarget.defaultView; // frameElement 挂在 Window 上，不在 Document 上
      if (event.key === "Tab" && atInnerBoundary(view && view.frameElement, event.shiftKey)) onKeydown(event); // 父文档的 activeElement 就是 iframe
    }
    // 嵌入页的焦点已在它自己的第一个（倒退）/ 最后一个（前进）可聚焦项上：默认的 Tab 会离开 iframe
    function atInnerBoundary(frame, backwards) {
      var doc;
      try { doc = frame && frame.contentDocument; } catch (error) { return false; }
      if (!doc) return false;
      var active = doc.activeElement;
      var nodes = Array.prototype.slice.call(doc.querySelectorAll(FOCUSABLE)).filter(function (el) { return el.offsetParent !== null; });
      if (!nodes.length) return true;
      var edge = backwards ? nodes[0] : nodes[nodes.length - 1];
      return active === edge || active === doc.body || active === doc.documentElement;
    }
    function attachFrame(frame) {
      try {
        if (frame.contentDocument) frame.contentDocument.addEventListener("keydown", onFrameKeydown, true);
      } catch (error) { /* 跨源文档不可访问：忽略 */ }
    }
    function detachFrame(frame) {
      try {
        if (frame.contentDocument) frame.contentDocument.removeEventListener("keydown", onFrameKeydown, true);
      } catch (error) { /* 跨源文档不可访问：忽略 */ }
    }
    function onFrameLoad(event) {
      if (event.target && event.target.tagName === "IFRAME") attachFrame(event.target);
    }
    function onKeydown(event) {
      if (modalStack[modalStack.length - 1] !== api) return; // 只响应最上层弹窗
      if (event.key === "Escape") { event.preventDefault(); close(); return; }
      if (event.key !== "Tab") return;
      var focusables = Array.prototype.slice.call(dialog.querySelectorAll(FOCUSABLE)).filter(function (el) { return el.offsetParent !== null; });
      if (!focusables.length) { event.preventDefault(); dialog.focus(); return; }
      var first = focusables[0], last = focusables[focusables.length - 1];
      if (event.shiftKey && (document.activeElement === first || document.activeElement === dialog)) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    }

    var api = { close: close, dialog: dialog, backdrop: backdrop };
    (opts.actions || []).forEach(function (action) {
      var btn = button(action.label, action.className || "pq-btn", function () {
        if (action.onClick) action.onClick(close); else close();
      });
      if (action.autofocus) btn.setAttribute("data-pq-autofocus", "");
      actions.appendChild(btn);
    });
    (host || document.body).appendChild(backdrop);
    dialog.addEventListener("load", onFrameLoad, true); // load 不冒泡，但捕获阶段能接到后代 iframe 的 load
    Array.prototype.forEach.call(dialog.querySelectorAll("iframe"), attachFrame); // 已挂进来的（about:blank 同源）
    document.addEventListener("keydown", onKeydown, true);
    modalStack.push(api);
    var target = dialog.querySelector("[data-pq-autofocus]") || dialog.querySelector(FOCUSABLE) || dialog;
    target.focus();
    return api;
  }

  function closeAllModals() {
    modalStack.slice().reverse().forEach(function (m) { m.close(); });
  }

  /* ---------- 动效 ---------- */

  var reducedMotionQuery = window.matchMedia ? window.matchMedia("(prefers-reduced-motion: reduce)") : null;
  function prefersReducedMotion() {
    return !!(reducedMotionQuery && reducedMotionQuery.matches);
  }
  function isReducedMotion(archive) {
    return prefersReducedMotion() || !!(archive && archive.settings && archive.settings.reducedMotion);
  }

  window.PyQuestCore = {
    STORAGE_KEY: STORAGE_KEY,
    EXPORT_FILENAME: EXPORT_FILENAME,
    ARCHIVE_VERSION: ARCHIVE_VERSION,
    STAGE: STAGE,
    NARROW_MAX: NARROW_MAX,
    SCREEN_NAMES: SCREEN_NAMES,
    ValidationError: ValidationError,
    siteRoot: fallbackSiteRoot,
    jsRoot: me ? new URL("./", me.src).href : "",
    assetVersion: "",

    hooks: hooks,
    registerStateModule: registerStateModule,
    stateModules: function () { return stateModules.slice(); },
    isPlainObject: isPlainObject,
    isUint: isUint,
    onHudRefresh: onHudRefresh,

    random: random,
    randInt: randInt,
    shuffle: shuffle,
    xorshift32: xorshift32,

    createArchive: createArchive,
    ensureArchiveShape: ensureArchiveShape,
    validateArchive: validateArchive,
    loadArchive: loadArchive,
    saveArchive: saveArchive,
    clearArchive: clearArchive,
    exportArchive: exportArchive,
    parseArchive: parseArchive,
    importArchive: importArchive,
    grantCoins: grantCoins,
    spendCoins: spendCoins,

    element: element,
    button: button,
    clear: clear,
    openModal: openModal,
    closeAllModals: closeAllModals,
    prefersReducedMotion: prefersReducedMotion,
    isReducedMotion: isReducedMotion,
  };
})();
