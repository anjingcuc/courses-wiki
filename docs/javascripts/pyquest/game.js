/* ============================================================
 * game.js — PyQuestGame：舞台路由（挂载 / 缩放 / 全屏 / 屏幕 show*）
 *
 * 生命周期：pyquest-loader.js 在 document$ 每次触发时调用
 *   PyQuestGame.mount(root)  —— root 为 null 表示离开游戏页：销毁旧实例
 *
 * 后续工单的接缝：
 *   - 新屏幕：在 Game.prototype 上加 showXxx()，内部调用 this.show("showXxx", "无障碍名", "css后缀")
 *     得到 <section class="pq-screen pq-<后缀>" role="region" aria-label>，再往里建 DOM；
 *     屏幕钩子（PyQuestCore.hooks.before/after("showXxx", fn)）由 this.show 自动跑。
 *   - 异步屏幕：用 var token = this.token 捕获，回调里 token !== this.token 即过期丢弃。
 *   - 标题栏金币：金币只经 PyQuestCore.grantCoins / spendCoins 出入，它们会调用 PyQuestCore.onHudRefresh 登记的
 *     刷新函数——本文件在加载时登记 game.renderHud()（它会跑 hooks.after('renderHud', fn)，与金币同栏的状态标记，
 *     如 #53 的双倍金币 ×2，在那里刷新）。其他需要重绘标题栏的理由直接调 game.renderHud()。
 *   - 动效：archive.settings.reducedMotion 变化后调用 game.applyMotion()。
 *   - 地图：this.show("showMap", …) 已建好区域与「返回主菜单」，
 *     T03 通过 hooks.after("showMap", fn(game)) 渲染并移除 [data-pq-placeholder]。
 *   - 标题栏上下文（#72，全窗口模式）：setTitlebarContext(fragment) 把一片「返回 + 标题 + 进度」挂进
 *     header.pq-titlebar（加类 pq-titlebar--context，片段带 data-pq-titlebar-context），传 null 复位；
 *     每次 Game#show 建屏都会先复位，所以普通屏幕不受影响。showDeck(context) 是完整课件的全窗口屏幕
 *     （section.pq-screen.pq-deck-mode，内容与标题栏片段由 deck-skin.js 提供）。
 *   - UI v2（#75）：表面外观全在 stylesheets/pyquest/chrome.css（木 / 钢 chrome 框、卷轴标题牌、
 *     羊皮纸面、钢板图标按钮、空态插画）。本文件只加两处标记：showMap 在全部 after 钩子跑完后把
 *     [data-pq-*-entry] 入口按钮包进 div.pq-icon-plate（图标是按钮的兄弟）；mount() 用观察器给
 *     .pq-loading / .pq-trial__empty / .pq-drops__empty / .pq-beat__placeholder 加 .pq-state 与
 *     --pq-state-art（PyQuestArt 图标 data URL）——其它模块的占位元素（.pq-loading / .pq-trial__empty /
 *     .pq-drops__empty / .pq-beat__placeholder / 课程旅程加载失败的 .pq-alert）不用自己处理。
 *   - 动效规范（#80，GDD §14）：Game#show 建屏后给 section 加 is-entering（0.35 s 推入，样式在 motion.css、
 *     时长 token 在 base.css），动画结束即移除；.pq-reduced-motion 时不加。game.coinTarget（标题栏金币胶囊）
 *     是金币精灵的飞行终点与 HUD 脉冲目标。时长 / 减弱判断统一走 window.PyQuestMotion（motion.js）。
 * ============================================================ */
(function () {
  "use strict";

  var Core = window.PyQuestCore;
  if (!Core) { console.error("[pyquest] core.js 未加载"); return; }

  function noop() {}

  function Game(root) {
    this.root = root;
    this.wrap = root.querySelector(".pq-frame-wrap");
    this.frame = root.querySelector("[data-pq-frame]");
    this.stage = root.querySelector("[data-pq-stage]");
    this.screen = root.querySelector("[data-pq-screen]");
    this.titlebar = root.querySelector("[data-pq-titlebar]");
    this.modalHost = root.querySelector("[data-pq-modal]");
    this.coinValue = root.querySelector("[data-pq-coin-value]");
    this.coinTarget = root.querySelector("[data-pq-coins]"); // 标题栏金币胶囊：金币精灵的飞行终点与 HUD 脉冲目标（#80 motion.js）
    this.settingsBtn = root.querySelector("[data-pq-settings]");
    this.fullscreenBtn = root.querySelector("[data-pq-fullscreen]");
    this.state = null;            // 当前冒险档案（无档案时为 null）
    this.guestSettings = { reducedMotion: false }; // 无档案时的临时设置，开局后写入档案
    this.token = 0;               // 屏幕令牌：每次清屏 +1，异步回调据此丢弃过期结果
    this.current = null;          // 当前屏幕方法名
    this.resizeFrame = 0;
    this.onResize = this.resize.bind(this);
    this.onFullscreenChange = this.handleFullscreenChange.bind(this);
  }

  /* ---------- 挂载 / 销毁 ---------- */

  Game.prototype.mount = function () {
    var self = this;
    document.body.classList.add("pq-active");
    window.addEventListener("resize", this.onResize);
    document.addEventListener("fullscreenchange", this.onFullscreenChange);
    // 挂载根是页面里的静态 DOM，同一个根可能被先后两个实例复用：按钮监听也必须可移除
    this.onSettingsClick = this.openSettingsDialog.bind(this);
    this.onFullscreenClick = this.toggleFullscreen.bind(this);
    this.settingsBtn.addEventListener("click", this.onSettingsClick);
    this.fullscreenBtn.addEventListener("click", this.onFullscreenClick);
    // 即时导航会把整块内容换掉：挂载根一旦脱离文档就自行销毁。
    // 不能只依赖 document$——Material 换页后若在某一步抛错，document$ 根本不会触发。
    this.detachObserver = new MutationObserver(function () {
      if (!self.root.isConnected && window.PyQuestGame && window.PyQuestGame.active === self) {
        window.PyQuestGame.mount(null);
      }
    });
    this.detachObserver.observe(document.documentElement, { childList: true, subtree: true });
    // UI v2（#75）：各模块异步插入的加载 / 空态占位由观察器补插画（幂等；只在子树增删时触发）
    this.stateObserver = new MutationObserver(function () {
      decorateStates(self.screen);
      decorateStates(self.modalHost);
    });
    this.stateObserver.observe(this.screen, { childList: true, subtree: true });
    this.stateObserver.observe(this.modalHost, { childList: true, subtree: true });
    this.state = Core.loadArchive();
    if (window.PyQuestArt) window.PyQuestArt.decorateTitlebar(this.root); // 标题栏线稿占位 → 贴纸图标（#52）
    this.renderHud();
    this.applyMotion();
    this.layout(); // 首次布局同步完成，首帧就是缩放后的舞台；之后的 resize 再按帧合并
    this.showMenu();
    return this;
  };

  Game.prototype.destroy = function () {
    this.token++;
    if (this.detachObserver) { this.detachObserver.disconnect(); this.detachObserver = null; }
    if (this.stateObserver) { this.stateObserver.disconnect(); this.stateObserver = null; }
    window.removeEventListener("resize", this.onResize);
    document.removeEventListener("fullscreenchange", this.onFullscreenChange);
    this.settingsBtn.removeEventListener("click", this.onSettingsClick);
    this.fullscreenBtn.removeEventListener("click", this.onFullscreenClick);
    if (this.resizeFrame) { window.cancelAnimationFrame(this.resizeFrame); this.resizeFrame = 0; }
    Core.closeAllModals();
    this.setTitlebarContext(null);
    Core.clear(this.screen);
    document.body.classList.remove("pq-active");
    this.current = null;
    this.state = null;
  };

  /* ---------- 舞台缩放 / 全屏 ---------- */

  Game.prototype.resize = function () {
    if (this.resizeFrame) return; // 合并同一帧内的多次 resize / fullscreenchange
    var self = this;
    this.resizeFrame = window.requestAnimationFrame(function () {
      self.resizeFrame = 0;
      self.layout();
    });
  };

  Game.prototype.layout = function () {
    var narrow = window.innerWidth <= Core.NARROW_MAX;
    this.root.classList.toggle("pq-narrow", narrow);
    if (narrow) {
      // 纵向滚动列由 CSS 接管（100%×100%），清除内联缩放
      this.frame.style.width = "";
      this.frame.style.height = "";
      this.stage.style.transform = "";
      return;
    }
    var cs = window.getComputedStyle(this.wrap);
    var availW = this.wrap.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
    var availH = this.wrap.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
    var scale = Math.min(availW / Core.STAGE.width, availH / Core.STAGE.height);
    scale = Math.max(0.1, Math.floor(scale * 1000) / 1000); // 向下取整避免亚像素溢出
    this.frame.style.width = Math.floor(Core.STAGE.width * scale) + "px";
    this.frame.style.height = Math.floor(Core.STAGE.height * scale) + "px";
    this.stage.style.transform = "scale(" + scale + ")";
    this.scale = scale;
  };

  Game.prototype.toggleFullscreen = function () {
    var root = this.root;
    if (document.fullscreenElement === root) {
      var exiting = document.exitFullscreen();
      if (exiting && exiting.catch) exiting.catch(noop);
      return;
    }
    if (typeof root.requestFullscreen !== "function") return;
    var request = root.requestFullscreen();
    if (request && request.catch) request.catch(noop); // 用户代理拒绝时保持窗口模式，不报错
  };

  Game.prototype.handleFullscreenChange = function () {
    var on = document.fullscreenElement === this.root;
    this.root.classList.toggle("pq-is-fullscreen", on);
    this.fullscreenBtn.setAttribute("aria-pressed", on ? "true" : "false");
    this.resize();
  };

  /* ---------- 屏幕路由 ---------- */

  Game.prototype.show = function (methodName, label, className) {
    this.token++;
    Core.hooks.runBefore(methodName, this);
    this.setTitlebarContext(null); // 标题栏随屏幕切换复位（全窗口模式的上下文不残留到下一个屏幕）
    Core.clear(this.screen);
    var section = Core.element("section", "pq-screen pq-" + className);
    section.setAttribute("role", "region");
    section.setAttribute("aria-label", label);
    this.screen.appendChild(section);
    this.current = methodName;
    enterScreen(this, section);
    return section;
  };

  // 屏幕切换 0.35 s 推入（GDD §14 · #80）：进场 section 加 is-entering，样式与时长 token 在 motion.css / base.css；
  // 动画结束或被取消即移除。动效减弱（.pq-reduced-motion 由 applyMotion 维护）时没有动画，不加类。
  // 只动 transform / opacity：焦点仍在 section 里，布局盒不变。
  function enterScreen(game, section) {
    if (game.root.classList.contains("pq-reduced-motion")) return;
    section.classList.add("is-entering");
    var done = function (event) {
      if (event && (event.target !== section || event.animationName !== "pq-screen-enter")) return; // 后代自己的动画不算
      section.classList.remove("is-entering");
      section.removeEventListener("animationend", done);
      section.removeEventListener("animationcancel", done);
    };
    section.addEventListener("animationend", done);
    section.addEventListener("animationcancel", done);
    var ms = window.PyQuestMotion && typeof window.PyQuestMotion.duration === "function" ? window.PyQuestMotion.duration("screen") : 350;
    window.setTimeout(done, ms + 80); // 兜底：样式表未就绪或动画被别的规则杀掉时也要摘掉类
  }

  // 标题栏上下文：全窗口模式（完整课件）把「返回 + 标题 + 进度」挂进标题栏、放在金币之前；
  // 传 null 复位（移除片段、去掉 pq-titlebar--context 与模式写上的地区色）。片段本身由调用方构建。
  Game.prototype.setTitlebarContext = function (fragment) {
    var bar = this.titlebar;
    if (!bar) return null;
    var previous = bar.querySelector("[data-pq-titlebar-context]");
    if (previous) previous.remove();
    bar.classList.toggle("pq-titlebar--context", !!fragment);
    if (!fragment) {
      bar.style.removeProperty("--pq-accent");
      return null;
    }
    fragment.setAttribute("data-pq-titlebar-context", "");
    bar.insertBefore(fragment, bar.querySelector(".pq-coins") || bar.querySelector(".pq-titlebar__spacer"));
    return fragment;
  };

  /* ---------- 完整课件：全窗口模式（GDD §7，#72） ---------- */

  // context = { accent: 地区色, titlebar: 标题栏片段 }。只建屏与标题栏上下文——tabs / iframe / 进度由 deck-skin.js
  // 填进 section，填完后由它跑 hooks.after("showDeck", entry)（与课程旅程同一约定：after 表示内容就绪）。
  Game.prototype.showDeck = function (context) {
    context = context || {};
    var section = this.show("showDeck", "完整课件", "deck-mode");
    if (context.accent) {
      section.style.setProperty("--pq-accent", context.accent);
      if (this.titlebar) this.titlebar.style.setProperty("--pq-accent", context.accent); // 标题栏的地区色强调
    }
    this.setTitlebarContext(context.titlebar || null);
    return section;
  };

  Game.prototype.renderHud = function () {
    this.coinValue.textContent = String(this.state ? this.state.coins : 0);
    Core.hooks.runAfter("renderHud", this); // 标题栏里依赖档案的其他标记（#53 双倍金币 ×2）
  };

  Game.prototype.applyMotion = function () {
    var reduced = this.state ? Core.isReducedMotion(this.state) : this.guestSettings.reducedMotion || Core.prefersReducedMotion();
    this.root.classList.toggle("pq-reduced-motion", reduced);
  };

  /* ---------- 主菜单 ---------- */

  Game.prototype.showMenu = function () {
    var self = this;
    var section = this.show("showMenu", "主菜单", "menu");
    var title = Core.element("h1", "pq-menu__title pq-display", "蟒蛇远征");
    var subtitle = Core.element("p", "pq-menu__subtitle", "沿八个地区的路径逐周闯关");
    var actions = Core.element("nav", "pq-menu__actions");
    actions.setAttribute("aria-label", "主菜单");
    if (this.state) {
      actions.appendChild(Core.button("继续游戏", "pq-btn pq-btn--primary", function () { self.showMap(); }));
      // 集市（#53）：屏幕方法由 shop.js 装到原型上；'menu' 让返回按钮回到主菜单
      actions.appendChild(Core.button("集市", "pq-btn", function () { self.showShop("menu"); }));
      actions.appendChild(Core.button("新游戏", "pq-btn", function () { self.confirmNewGame(); }));
    } else {
      actions.appendChild(Core.button("开始游戏", "pq-btn pq-btn--primary", function () { self.startNewGame(); }));
    }
    actions.appendChild(Core.button("冒险档案", "pq-btn", function () { self.showArchive(); }));
    // 荣耀殿堂（#58）：屏幕方法由 achievements.js 装到原型上；无档案也能看全部成就（均为未解锁）
    actions.appendChild(Core.button("荣耀殿堂", "pq-btn", function () { self.showHall("menu"); }));
    actions.appendChild(Core.button("设置", "pq-btn", function () { self.showSettings(); }));
    actions.appendChild(Core.button("关于", "pq-btn", function () { self.showAbout(); }));
    var note = Core.element("p", "pq-menu__note", "冒险档案保存在本机浏览器中，可导出备份或导入恢复。");
    section.appendChild(title);
    section.appendChild(subtitle);
    section.appendChild(actions);
    section.appendChild(note);
    Core.hooks.runAfter("showMenu", this);
    return section;
  };

  Game.prototype.startNewGame = function () {
    // 新档案沿用玩家已选的设置：无档案时是开局前在「设置」里记下的临时设置（#59），
    // 有档案重开时是旧档案的设置——重置进度不重置动效减弱这类无障碍偏好。只拷显式的布尔值，其余留默认。
    var carried = this.state ? this.state.settings : this.guestSettings;
    this.state = Core.createArchive();
    ["reducedMotion", "sfx", "music"].forEach(function (key) {
      if (carried && typeof carried[key] === "boolean") this.state.settings[key] = carried[key];
    }, this);
    Core.saveArchive(this.state, { touch: false });
    this.renderHud();
    this.applyMotion();
    this.showMap();
  };

  Game.prototype.confirmNewGame = function () {
    var self = this;
    Core.openModal({
      title: "新游戏",
      content: "将建立一份新的冒险档案并替换当前进度，此操作无法撤销。如需保留进度，请先到「冒险档案」导出。",
      host: this.modalHost,
      actions: [
        { label: "取消", className: "pq-btn pq-btn--ghost" },
        {
          label: "确认新游戏", className: "pq-btn pq-btn--danger", autofocus: true,
          onClick: function (close) { close(); self.startNewGame(); },
        },
      ],
    });
  };

  /* ---------- 地图（占位：T03 通过 hooks.after("showMap") 渲染） ---------- */

  Game.prototype.showMap = function () {
    var self = this;
    var section = this.show("showMap", "地图", "map");
    var bar = Core.element("div", "pq-map__bar");
    var back = Core.button("返回主菜单", "pq-btn pq-btn--ghost pq-btn--sm", function () { self.showMenu(); });
    if (window.PyQuestArt && window.PyQuestArt.icon("back")) back.prepend(window.PyQuestArt.icon("back"));
    bar.appendChild(back);
    var placeholder = Core.element("div", "pq-loading", "地图正在准备中…");
    placeholder.setAttribute("data-pq-placeholder", "");
    section.appendChild(bar);
    section.appendChild(placeholder);
    Core.hooks.runAfter("showMap", this);
    decorateMapBar(bar); // 各模块的入口都追加完之后，再包成钢板图标按钮（#75）
    return section;
  };

  /* ---------- 冒险档案 ---------- */

  Game.prototype.describeArchive = function (state) {
    var dl = Core.element("dl", "pq-archive__facts");
    [["金币", String(state.coins)], ["当前关卡", state.levelId],
     ["建档时间", formatStamp(state.createdAt)], ["最近更新", formatStamp(state.updatedAt)]]
      .forEach(function (pair) {
        var row = Core.element("div", "pq-archive__row");
        row.appendChild(Core.element("dt", "", pair[0]));
        row.appendChild(Core.element("dd", "", pair[1]));
        dl.appendChild(row);
      });
    return dl;
  };

  Game.prototype.setStatus = function (message) {
    var node = this.screen.querySelector("[data-pq-status]");
    if (node) node.textContent = message;
  };

  Game.prototype.setAlert = function (message) {
    var node = this.screen.querySelector("[data-pq-alert]");
    if (node) node.textContent = message;
  };

  Game.prototype.showArchive = function () {
    var self = this;
    var section = this.show("showArchive", "冒险档案", "archive");
    section.appendChild(Core.element("h2", "pq-screen__title pq-display", "冒险档案"));
    if (this.state) {
      section.appendChild(this.describeArchive(this.state));
    } else {
      section.appendChild(Core.element("p", "pq-screen__lead", "尚无冒险档案。开始游戏后将在此保存进度；也可以导入一份已有的档案。"));
    }
    var actions = Core.element("div", "pq-actions");
    var exportBtn = Core.button("导出档案", "pq-btn", function () {
      try { Core.exportArchive(self.state); self.setStatus("已导出 pyquest-archive-v1.json"); }
      catch (error) { self.setAlert("导出失败：" + error.message); }
    });
    exportBtn.disabled = !this.state;
    actions.appendChild(exportBtn);

    var input = document.createElement("input");
    input.type = "file";
    input.id = "pq-import-input";
    input.className = "pq-visually-hidden";
    input.accept = "application/json,.json";
    input.setAttribute("aria-label", "选择要导入的 JSON 档案");
    var importLabel = Core.element("label", "pq-btn", "导入档案");
    importLabel.htmlFor = input.id;
    actions.appendChild(input);
    actions.appendChild(importLabel);
    input.addEventListener("change", function () {
      self.readImportFile(input.files && input.files[0]);
      input.value = ""; // 允许再次选择同一文件（例如修正后再导入）
    });

    if (this.state) {
      actions.appendChild(Core.button("清档", "pq-btn pq-btn--danger", function () { self.confirmClear(); }));
    }
    actions.appendChild(Core.button("返回主菜单", "pq-btn pq-btn--ghost", function () { self.showMenu(); }));

    var status = Core.element("div", "pq-status");
    status.setAttribute("role", "status");
    status.setAttribute("aria-live", "polite");
    status.setAttribute("data-pq-status", "");
    var alert = Core.element("div", "pq-alert");
    alert.setAttribute("role", "alert");
    alert.setAttribute("data-pq-alert", "");

    section.appendChild(actions);
    section.appendChild(status);
    section.appendChild(alert);
    Core.hooks.runAfter("showArchive", this);
    return section;
  };

  Game.prototype.readImportFile = function (file) {
    if (!file) return;
    var self = this;
    var token = this.token;
    var reader = new FileReader();
    reader.onload = function () {
      if (token !== self.token) return; // 用户已离开档案页：丢弃
      var incoming;
      try { incoming = Core.parseArchive(String(reader.result)); }
      catch (error) { self.setAlert(error && error.message ? error.message : "档案损坏"); return; } // 进度未动
      self.confirmImport(incoming);
    };
    reader.onerror = function () { if (token === self.token) self.setAlert("无法读取文件"); };
    reader.readAsText(file);
  };

  Game.prototype.confirmImport = function (incoming) {
    var self = this;
    var content = Core.element("div");
    content.appendChild(Core.element("p", "", "将用所选档案替换当前进度："));
    content.appendChild(self.describeArchive(incoming));
    Core.openModal({
      title: "导入冒险档案",
      content: content,
      host: this.modalHost,
      actions: [
        { label: "取消", className: "pq-btn pq-btn--ghost" },
        {
          label: "确认导入并替换", className: "pq-btn pq-btn--primary", autofocus: true,
          onClick: function (close) {
            close();
            Core.saveArchive(incoming);
            self.state = incoming;
            self.renderHud();
            self.applyMotion();
            self.showArchive();
            self.setStatus("导入完成");
          },
        },
      ],
    });
  };

  Game.prototype.confirmClear = function () {
    var self = this;
    Core.openModal({
      title: "清档",
      content: "将删除本机的冒险档案（金币、关卡进度与道具），此操作无法撤销。如需保留，请先导出档案。",
      host: this.modalHost,
      actions: [
        { label: "取消", className: "pq-btn pq-btn--ghost" },
        {
          label: "确认清档", className: "pq-btn pq-btn--danger", autofocus: true,
          onClick: function (close) {
            close();
            Core.clearArchive();
            self.state = null;
            self.renderHud();
            self.showMenu();
          },
        },
      ],
    });
  };

  /* ---------- 设置 ---------- */

  Game.prototype.settingsPanel = function () {
    var self = this;
    var panel = Core.element("div", "pq-settings-panel");
    var settings = this.state ? this.state.settings : this.guestSettings;
    var motionRow = buildSwitch("动效减弱", "关闭过渡与漂浮动画", settings.reducedMotion, function (checked) {
      settings.reducedMotion = checked;
      if (self.state) Core.saveArchive(self.state);
      self.applyMotion();
    });
    panel.appendChild(motionRow);
    // 音效 / 音乐（#46）：开关立即生效并随冒险档案记忆；无档案时先记在临时设置里
    var audio = window.PyQuestAudio;
    var saveSettings = function () { if (self.state) Core.saveArchive(self.state); };
    panel.appendChild(buildSwitch("音效", "按钮与反馈提示音", settings.sfx !== false, function (checked) {
      settings.sfx = checked;
      saveSettings();
      if (audio) audio.setSfx(checked);
    }));
    panel.appendChild(buildSwitch("音乐", "五声音阶环境乐与地区音层", settings.music !== false, function (checked) {
      settings.music = checked;
      saveSettings();
      if (audio) audio.setMusic(checked);
    }));
    // 皮肤（GDD §5）：列出已拥有的化身皮肤，穿戴动作走 PyQuestEconomy.wearSkin（集市同一个入口，不另写一份逻辑）；无档案时没有皮肤可换
    if (this.state) panel.appendChild(buildSkinSection(this));
    if (!this.state) panel.appendChild(Core.element("p", "pq-settings__note", "开始游戏后，设置会随冒险档案一起保存。"));
    return panel;
  };

  // 皮肤选择区：archive.skins ∪ default；穿戴中的那款 aria-pressed=true。换装后就地重建这一块并把焦点留在同一款上
  function buildSkinSection(game) {
    var art = window.PyQuestArt;
    var section = Core.element("div", "pq-settings__skins");
    section.setAttribute("role", "group");
    section.setAttribute("aria-label", "皮肤");
    section.setAttribute("data-pq-skin-picker", "");
    section.appendChild(Core.element("p", "pq-settings__legend", "皮肤"));
    section.appendChild(Core.element("p", "pq-settings__hint", "化身的装扮 · 纯装饰 · 新皮肤在集市购买"));
    var list = Core.element("div", "pq-settings__skin-list");
    var owned = game.state.skins.slice();
    if (owned.indexOf("default") < 0) owned.unshift("default");
    owned.forEach(function (key) {
      var active = game.state.activeSkin === key;
      var btn = Core.button("", "pq-skin-choice" + (active ? " is-active" : ""));
      btn.setAttribute("data-pq-skin-choice", key);
      btn.setAttribute("aria-pressed", active ? "true" : "false");
      if (art && art.skinSvg) btn.appendChild(art.skinSvg(key, "pq-skin-choice__icon"));
      var meta = art && art.skinMeta ? art.skinMeta(key) : { key: key, name: key };
      btn.appendChild(Core.element("span", "pq-skin-choice__name", meta.name || key));
      btn.appendChild(Core.element("span", "pq-skin-choice__state", active ? "穿戴中" : "穿戴"));
      btn.addEventListener("click", function () { wearSkinFromSettings(game, key, section); });
      list.appendChild(btn);
    });
    section.appendChild(list);
    return section;
  }

  function wearSkinFromSettings(game, key, section) {
    var Economy = window.PyQuestEconomy;
    if (!Economy || typeof Economy.wearSkin !== "function" || !Economy.wearSkin(game.state, key)) return; // 未拥有的皮肤：wearSkin 拒绝，不改档
    if (window.PyQuestAudio && typeof window.PyQuestAudio.play === "function") window.PyQuestAudio.play("unlock");
    if (window.PyQuestMap && typeof window.PyQuestMap.refresh === "function") window.PyQuestMap.refresh(game); // 地图化身随之换装
    var replacement = buildSkinSection(game);
    section.replaceWith(replacement);
    var again = replacement.querySelector('[data-pq-skin-choice="' + key + '"]');
    if (again) again.focus();
  }

  function buildSwitch(label, hint, checked, onChange) {
    var row = Core.element("div", "pq-switch");
    var input = document.createElement("input");
    input.type = "checkbox";
    input.className = "pq-switch__input";
    input.checked = !!checked;
    input.setAttribute("aria-label", label);
    if (onChange) input.addEventListener("change", function () { onChange(input.checked); });
    var text = Core.element("span", "pq-switch__text");
    text.appendChild(Core.element("span", "pq-switch__label", label));
    text.appendChild(Core.element("span", "pq-switch__hint", hint));
    row.appendChild(input);
    row.appendChild(text);
    return row;
  }

  Game.prototype.showSettings = function () {
    var self = this;
    var section = this.show("showSettings", "设置", "settings");
    section.appendChild(Core.element("h2", "pq-screen__title pq-display", "设置"));
    section.appendChild(this.settingsPanel());
    section.appendChild(Core.button("完成", "pq-btn pq-btn--primary", function () { self.showMenu(); }));
    Core.hooks.runAfter("showSettings", this);
    return section;
  };

  Game.prototype.openSettingsDialog = function () {
    Core.openModal({
      title: "设置",
      content: this.settingsPanel(),
      host: this.modalHost,
      actions: [{ label: "完成", className: "pq-btn pq-btn--primary" }],
    });
  };

  /* ---------- 关于 ---------- */

  Game.prototype.showAbout = function () {
    var self = this;
    var section = this.show("showAbout", "关于", "about");
    section.appendChild(Core.element("h2", "pq-screen__title pq-display", "关于"));
    section.appendChild(Core.element("p", "pq-screen__lead",
      "《蟒蛇远征》是《Python 程序设计》课程的闯关游戏：沿八个地区的路径逐周闯关，每个关卡由课程旅程与试炼组成，另有实验室、集市与荣耀殿堂。"));
    section.appendChild(Core.element("p", "", "冒险档案只保存在本机浏览器中，可导出备份或导入恢复；换一台设备时请先导出。"));
    var link = document.createElement("a");
    link.className = "pq-link";
    link.href = Core.siteRoot + "python/";
    link.textContent = "返回《Python 程序设计》课程主页";
    section.appendChild(link);
    section.appendChild(Core.button("返回主菜单", "pq-btn pq-btn--ghost", function () { self.showMenu(); }));
    Core.hooks.runAfter("showAbout", this);
    return section;
  };

  function formatStamp(iso) {
    var d = new Date(iso);
    if (isNaN(d.getTime())) return String(iso);
    var pad = function (n) { return (n < 10 ? "0" : "") + n; };
    return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()) + " " + pad(d.getHours()) + ":" + pad(d.getMinutes());
  }

  /* ---------- UI v2（#75）：空态 / 加载态插画、地图工具条钢板图标按钮 ----------
   * 插画来自 PyQuestArt 贴纸图标（单一美术来源），以 data URL 写进 --pq-state-art，
   * 样式在 chrome.css（.pq-state：图标 + 地区色光晕）。各模块（journey / trial / drop）的
   * 占位元素由 mount() 里的观察器补上，它们自己不用知道。 */
  var STATE_ART = [
    { sel: ".pq-loading", icon: "hourglass", live: true },
    { sel: ".pq-trial__empty", icon: "phantom" },
    { sel: ".pq-drops__empty", icon: "scroll" },
    { sel: ".pq-beat__placeholder", icon: "lab" },
    { sel: "[data-pq-journey-state='error'] > .pq-alert", icon: "phantom" },
  ];
  // 钢板图标按钮用的图标 v2（#77）：集市 / 荣耀殿堂 / 实验室用外壳图标，「待领取」（掉落）用卷轴
  var PLATE_ART = { "data-pq-shop-entry": "shop", "data-pq-hall-entry": "hall", "data-pq-labs-entry": "labs", "data-pq-drops-entry": "scroll" };

  // 地区色：课程旅程的 section 自带 --pq-accent；试炼 / 裂隙的 section 没有，按当前关卡的地区补上，插画光晕才是地区色的
  function regionAccent() {
    var active = window.PyQuestGame && window.PyQuestGame.active;
    var id = active && active.state && active.state.levelId;
    var region = window.PyQuestCampaign && id ? window.PyQuestCampaign.regionOf(id) : null;
    return region && region.accent ? region.accent : null;
  }

  function decorateStates(root) {
    var art = window.PyQuestArt;
    if (!root || !art || typeof art.iconUrl !== "function") return;
    STATE_ART.forEach(function (item) {
      Array.prototype.forEach.call(root.querySelectorAll(item.sel), function (el) {
        if (el.hasAttribute("data-pq-state-art")) return;
        var url = art.iconUrl(item.icon);
        if (!url) return;
        el.setAttribute("data-pq-state-art", item.icon);
        el.classList.add("pq-state");
        el.style.setProperty("--pq-state-art", 'url("' + url + '")');
        var accent = regionAccent();
        if (accent && getComputedStyle(el).getPropertyValue("--pq-accent").trim() !== accent) el.style.setProperty("--pq-accent", accent);
        if (item.live && !el.hasAttribute("role")) el.setAttribute("role", "status"); // 加载文案礼貌播报
      });
    });
  }

  // 入口按钮（集市 / 荣耀殿堂 / 实验室 / 待领取）包进 .pq-icon-plate：贴纸图标坐在深钢板上，按钮是下方的标签牌。
  // 图标是按钮的兄弟而不是后代——.pq-map__bar .pq-btn .pq-icon 仍是「返回主菜单 · 总览」两枚（#52 契约）。
  function decorateMapBar(bar) {
    var art = window.PyQuestArt;
    if (!bar || !art) return;
    Object.keys(PLATE_ART).forEach(function (attr) {
      var btn = bar.querySelector("[" + attr + "]");
      if (!btn || (btn.parentElement && btn.parentElement.classList.contains("pq-icon-plate"))) return;
      var plate = Core.element("div", "pq-icon-plate");
      plate.setAttribute("data-pq-plate", PLATE_ART[attr]);
      bar.insertBefore(plate, btn);
      plate.appendChild(art.icon(PLATE_ART[attr], "pq-icon-plate__art"));
      plate.appendChild(btn);
      plate.addEventListener("click", function (event) { // 点在图标上也算点按钮（图标对指针透明，事件落在钢板上）
        if (!btn.contains(event.target)) btn.click();
      });
    });
  }

  /* ---------- 入口 ---------- */

  window.PyQuestGame = {
    Game: Game,
    active: null,
    mount: function (root) {
      if (this.active) { this.active.destroy(); this.active = null; }
      if (root) this.active = new Game(root).mount();
      return this.active;
    },
  };

  // 金币变动 → 标题栏刷新：依赖方向是 game.js → core.js，core.js 不能反向去摸 PyQuestGame.active，所以由这里登记
  Core.onHudRefresh(function () {
    var active = window.PyQuestGame && window.PyQuestGame.active;
    if (active) active.renderHud();
  });
})();
