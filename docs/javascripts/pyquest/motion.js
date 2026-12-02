/* ============================================================
 * motion.js — PyQuestMotion：动效规范（GDD §14 · #80）的 JS 侧
 *
 * 时长 / 缓动 token 在 base.css（.pq-root 上的 --pq-dur-* / --pq-ease-*）。
 * CSS 动画（屏幕推入 / 面板滑入 / 星级弹出与火花 / 按压 / HUD 脉冲）在 motion.css，
 * 由 base.css 的两条动效减弱规则统一杀掉。这里只做必须用 JS 的三件事，每一件都先问 reduced()：
 *   1. 金币飞行：结算页金币开始计数时，若干枚金币精灵（span.pq-coin-fly）从 [data-pq-coin-count]
 *      沿弧线飞进标题栏金币（目标 = game.coinTarget），每枚到达时 HUD 脉冲（.pq-coins.is-pulse）；
 *   2. 星级火花：[data-pq-beat=stars] 里每颗星的 pq-star-pop 动画开始时在星心迸出 .pq-spark；
 *   3. 焦点环淡入：键盘聚焦时 outline-color 用 WAAPI 从透明淡到金色 150 ms——用 WAAPI 而不是 CSS，
 *      因为 .pq-beat 这类元素自己有 animation，再叠一条 :focus-visible 动画会把它顶掉。
 *
 * ------------------------------------------------------------
 * 公开接口（后续工单统一用它取时长 / 判断减弱，不要各自写秒数）
 * ------------------------------------------------------------
 * PyQuestMotion.reduced()          当前是否动效减弱（系统偏好或用户开关，与 Game#applyMotion 同一口径）
 * PyQuestMotion.duration(name)     token 换算成毫秒：screen 350 / panel 250 / star 600 / coin 800 /
 *                                  fly 1200 / press 120 / focus 150 / pulse 400（读 base.css，读不到用同名兜底值）
 * PyQuestMotion.easing(name)       缓动 token 的原始值（'out' | 'in-out' | 'spring'），可直接作 WAAPI easing
 * PyQuestMotion.pulseHud()         让标题栏金币脉冲一次（其它发币入口可调；动效减弱时无动作）
 * PyQuestMotion.burst(el, parent)  在 el 中心迸一簇火花（parent 默认 el.parentElement，须 position:relative）
 *
 * 钩子点：PyQuestTrial.onResult（结算 DOM 建好：挂星火与金币计数观察）、hooks.after('renderHud')
 *        （金币变动：飞行之外的发币也脉冲一次）、hooks.before(<每个屏幕名>)（换屏时取消未完成的飞行）、
 *        document 上的 focusin（捕获）。
 * ============================================================ */
(function () {
  "use strict";

  var Core = window.PyQuestCore;
  var Game = window.PyQuestGame;
  if (!Core || !Game) { console.error("[pyquest] core.js / game.js 未加载"); return; }

  var TOKEN = {
    screen: "--pq-dur-screen", panel: "--pq-dur-panel", star: "--pq-dur-star", coin: "--pq-dur-coin", fly: "--pq-dur-fly",
    press: "--pq-dur-press", focus: "--pq-dur-focus", pulse: "--pq-dur-pulse",
  };
  var FALLBACK = { screen: 350, panel: 250, star: 600, coin: 800, fly: 1200, press: 120, focus: 150, pulse: 400 };
  var EASE_TOKEN = { out: "--pq-ease-out", "in-out": "--pq-ease-in-out", spring: "--pq-ease-spring" };
  var EASE_FALLBACK = { out: "ease-out", "in-out": "ease-in-out", spring: "ease-out" };
  var durations = {}, easings = {};

  function activeGame() { return Game.active; }
  function root() { var g = activeGame(); return g ? g.root : document.querySelector("[data-pyquest-game]"); }

  // 与 Game#applyMotion 同一口径：系统偏好 或 用户开关（无档案时看开局前的临时设置）
  function reduced() {
    var g = activeGame();
    if (g && g.state) return Core.isReducedMotion(g.state);
    return !!Core.prefersReducedMotion() || !!(g && g.guestSettings && g.guestSettings.reducedMotion);
  }

  function readToken(name) {
    var r = root();
    if (!r) return "";
    return window.getComputedStyle(r).getPropertyValue(name).trim();
  }

  // "0.35s" / "120ms" → 毫秒；token 读不到（样式表未就绪）时用 GDD §14 的同名兜底值
  function duration(name) {
    if (Object.prototype.hasOwnProperty.call(durations, name)) return durations[name];
    var ms = FALLBACK[name] || 0;
    var match = /^([\d.]+)\s*(ms|s)$/.exec(readToken(TOKEN[name]));
    if (match) ms = Math.round(parseFloat(match[1]) * (match[2] === "s" ? 1000 : 1));
    if (root()) durations[name] = ms;
    return ms;
  }

  function easing(name) {
    if (Object.prototype.hasOwnProperty.call(easings, name)) return easings[name];
    var value = readToken(EASE_TOKEN[name]) || EASE_FALLBACK[name] || "ease";
    if (root()) easings[name] = value;
    return value;
  }

  /* ---------- HUD 脉冲 ---------- */

  var flights = []; // 进行中的金币飞行（WAAPI 动画）；换屏时整体取消
  function cancelFlights() {
    flights.splice(0).forEach(function (anim) { try { anim.cancel(); } catch (error) { /* 已结束 */ } });
  }

  var pulseSeq = 0;
  function pulseHud(game) {
    if (reduced()) return;
    var g = game || activeGame();
    var hud = g && g.coinTarget;
    if (!hud || hud.classList.contains("is-pulse")) return;
    var seq = ++pulseSeq;
    hud.classList.add("is-pulse");
    var done = function (event) {
      if (event && event.target !== hud) return; // 子元素（金币图标）的动画不归我们
      hud.classList.remove("is-pulse");
      hud.removeEventListener("animationend", done);
      hud.removeEventListener("animationcancel", done);
    };
    hud.addEventListener("animationend", done);
    hud.addEventListener("animationcancel", done);
    window.setTimeout(function () { if (seq === pulseSeq) done(); }, duration("pulse") + 80); // 兜底：动画被杀（中途开启动效减弱）时也要摘掉类；不让旧脉冲的计时器截断新脉冲
  }

  // 金币变动（领取成就 / 实验室等所有发币入口）：HUD 数字增加就脉冲一下。结算页例外——那里的金币先计数再飞入，
  // 到达时才脉冲；结算的金币在 showResult 之前就已入账，所以推迟一拍再判断当前屏幕。
  var lastHud = null;
  Core.hooks.after("renderHud", function (game) {
    var text = game.coinValue ? game.coinValue.textContent : "";
    var changed = lastHud !== null && text !== lastHud && Number(text) > Number(lastHud);
    lastHud = text;
    if (!changed) return;
    window.setTimeout(function () {
      if (game.current !== "showResult" && !flights.length && game.state) pulseHud(game);
    }, 0);
  });

  /* ---------- 金币飞行 ---------- */

  Core.SCREEN_NAMES.forEach(function (name) { Core.hooks.before(name, cancelFlights); });

  function center(rect) { return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }; }

  // 二次贝塞尔：起点、控制点、终点
  function bezier(a, c, b, t) {
    var u = 1 - t;
    return { x: u * u * a.x + 2 * u * t * c.x + t * t * b.x, y: u * u * a.y + 2 * u * t * c.y + t * t * b.y };
  }

  function flyCoins(game, fromEl, coins) {
    var Art = window.PyQuestArt;
    if (reduced() || !(coins > 0) || !Art || typeof Art.icon !== "function") return;
    var target = game.coinTarget && game.coinTarget.querySelector("svg"); // 标题栏金币图标（art.js 装饰后是 svg.pq-icon[data-pq-icon=coin]）
    var host = game.modalHost; // 覆盖层（pointer-events:none），弹窗也住在这里
    if (!target || !host || !fromEl || !fromEl.isConnected) return;
    var from = center(fromEl.getBoundingClientRect());
    var to = center(target.getBoundingClientRect());
    var count = Math.max(3, Math.min(12, Math.round(coins / 25))); // 200 枚 → 8 枚精灵：数量随金额有上限
    var dur = duration("coin"), stagger = dur / count / 2;
    var control = { x: (from.x + to.x) / 2 + (to.y - from.y) * 0.15, y: (from.y + to.y) / 2 - 60 }; // 弧顶在行进方向的上侧
    for (var i = 0; i < count; i++) flyOne(host, Art, from, control, to, i * stagger, dur, game);
  }

  function flyOne(host, Art, from, control, to, delay, dur, game) {
    var sprite = Core.element("span", "pq-coin-fly");
    sprite.setAttribute("aria-hidden", "true");
    sprite.appendChild(Art.icon("coin", "pq-coin-fly__icon"));
    var frames = [];
    for (var step = 0; step <= 4; step++) {
      var t = step / 4, p = bezier(from, control, to, t);
      frames.push({ transform: "translate(" + p.x.toFixed(1) + "px, " + p.y.toFixed(1) + "px)", offset: t });
    }
    host.appendChild(sprite);
    var anim = sprite.animate(frames, { duration: dur, delay: delay, easing: easing("in-out"), fill: "backwards" });
    flights.push(anim);
    var done = function () {
      sprite.remove();
      var i = flights.indexOf(anim);
      if (i >= 0) flights.splice(i, 1);
    };
    anim.onfinish = function () { done(); pulseHud(game); };
    anim.oncancel = done;
  }

  // 结算页金币开始计数（[data-pq-coin-count] 第一次变字）→ 起飞；动效减弱时 trial.js 直接写终值，这里看到一次变化就收手
  function watchCount(game, countEl, coins) {
    if (!countEl) return;
    var observer = new MutationObserver(function () {
      observer.disconnect();
      if (!countEl.isConnected) return;
      flyCoins(game, countEl, coins);
    });
    observer.observe(countEl, { characterData: true, childList: true, subtree: true });
  }

  /* ---------- 火花 ---------- */

  // 在 el 中心迸一簇金色火花：12 颗 .pq-spark 各沿随机方向飞出并缩小、淡去（WAAPI，终点逐颗不同）。
  // 随机只作装饰，不消耗档案种子；动画结束即清理，动效减弱时不生成。
  function burst(el, parent) {
    if (reduced() || !el || !el.isConnected) return;
    parent = parent || el.parentElement;
    if (!parent) return;
    var holder = Core.element("span", "pq-particles");
    holder.setAttribute("aria-hidden", "true");
    holder.style.left = (el.offsetLeft + el.offsetWidth / 2) + "px";
    holder.style.top = (el.offsetTop + el.offsetHeight / 2) + "px";
    var count = 12, dur = duration("star"), ease = easing("in-out"); // 不用 ease-out：那条曲线在 1/4 时间就走完 80%，火花几乎立刻消失
    for (var i = 0; i < count; i++) {
      var spark = Core.element("span", "pq-spark");
      var angle = (Math.PI * 2 * i) / count + Math.random() * 0.6;
      var radius = 26 + Math.random() * 18;
      var size = 5 + Math.round(Math.random() * 3);
      spark.style.width = spark.style.height = size + "px";
      spark.style.marginLeft = spark.style.marginTop = (-size / 2) + "px"; // 星心对中
      var dx = (Math.cos(angle) * radius).toFixed(1), dy = (Math.sin(angle) * radius - 6).toFixed(1);
      holder.appendChild(spark);
      var anim = spark.animate(
        [{ transform: "translate(0px, 0px) scale(1)", opacity: 1 }, { transform: "translate(" + dx + "px, " + dy + "px) scale(0.4)", opacity: 0 }],
        { duration: dur, easing: ease, fill: "forwards" }
      );
      anim.onfinish = (function (node) { return function () { node.remove(); if (!holder.firstChild) holder.remove(); }; })(spark);
    }
    parent.appendChild(holder);
    window.setTimeout(function () { if (holder.isConnected) holder.remove(); }, dur + 100); // 兜底
  }

  /* ---------- 结算页：星火 + 金币飞行（PyQuestTrial.onResult = 结算 DOM 建好） ---------- */

  if (window.PyQuestTrial && typeof window.PyQuestTrial.onResult === "function") {
    window.PyQuestTrial.onResult(function (ctx) {
      if (!ctx || !ctx.section) return;
      var beatStars = ctx.section.querySelector('[data-pq-beat="stars"]');
      if (beatStars) {
        // 星的弹出动画开始即迸火花：与 trial.js 的节拍天然同步；动效减弱时没有 CSS 动画，也就没有火花
        beatStars.addEventListener("animationstart", function (event) {
          if (event.animationName === "pq-star-pop") burst(event.target);
        });
      }
      var coinBeat = ctx.section.querySelector('[data-pq-beat="coins"]');
      var countEl = ctx.section.querySelector("[data-pq-coin-count]");
      var coins = Number(coinBeat && coinBeat.getAttribute("data-pq-coins")) || 0;
      if (coins > 0) watchCount(ctx.game, countEl, coins);
    });
  }

  /* ---------- 焦点环淡入（键盘聚焦） ---------- */

  // 淡入只动 outline-color：从焦点环颜色本身的透明版到它自己（样式表的 --pq-focus-ring），结束即交回样式表
  function fadeFocusIn(el) {
    if (reduced() || !el || el.nodeType !== 1 || typeof el.matches !== "function" || !el.matches(":focus-visible")) return;
    var color = window.getComputedStyle(el).outlineColor;
    var parts = /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/.exec(color);
    if (!parts) return; // 非Rgb 序列化（极少见）：不淡入，环照常显示
    var anim = el.animate(
      [{ outlineColor: "rgba(" + parts[1] + ", " + parts[2] + ", " + parts[3] + ", 0)" }, { outlineColor: color }],
      { duration: duration("focus"), easing: easing("out") }
    );
    anim.onfinish = function () { anim.cancel(); }; // 不留 fill：之后完全由 :focus-visible 的样式表值接管
  }
  document.addEventListener("focusin", function (event) {
    var r = root();
    if (r && event.target && r.contains(event.target)) fadeFocusIn(event.target);
  }, true);
  window.addEventListener("pageshow", function () { lastHud = null; });

  window.PyQuestMotion = {
    reduced: reduced,
    duration: duration,
    easing: easing,
    pulseHud: pulseHud,
    burst: burst,
  };
})();
