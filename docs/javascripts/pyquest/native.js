/* ============================================================
 * native.js — PyQuestNative：原生演示容器 + 注册表（GDD §7「原生演示」，#71）
 *
 * 原生演示 = 在游戏内按原演示的教学内容重制、不含 iframe 的交互节拍（#72 RAG 检索台、#74 解释器流水线、
 * #81 Base64、#82 对象空间各自注册）。本文件只提供容器与注册表，不含任何教学内容：
 *   - 标题条：标题 + 地区色 + 「重置」+ 「展开」
 *   - 状态机：loading（mount 返回 Promise 时）→ ready | error（mount 抛错 / Promise 拒绝 / id 未注册）
 *   - 「展开」：宽弹层里再挂一份独立实例；「返回游戏」/ Esc 关闭并卸载
 *   - 卸载：换拍（journey.js 调 destroy）、切屏（hooks.before 全部屏幕）、容器脱离文档（游戏销毁）时
 *     调用 mount 返回的 cleanup 与 unmount
 *
 * ------------------------------------------------------------
 * 接缝（#72 / #74 / #81 / #82 只依赖这里公开的东西）
 * ------------------------------------------------------------
 * PyQuestNative.register({ id, title, mount(container, ctx) → cleanup? | Promise<cleanup?>, unmount?, reset? })
 *   id       小写字母数字与连字符（^[a-z0-9][a-z0-9-]*$），与旅程 JSON 的 demo.native 对应
 *   title    标题条文字（可省略，默认 id）
 *   mount    把交互挂到 container（div.pq-native__stage）；可返回 cleanup 函数，或 resolve 为 cleanup 的 Promise
 *   unmount  卸载时调用（与 cleanup 都会被调用）；reset 可省略——省略时「重置」= 卸载后重新 mount
 *   ctx      { game, journey?, beat?, …（宿主传入）, id, host: container, expanded: 是否在「展开」弹层里 }
 *   返回取消注册函数。
 * PyQuestNative.has(id) / get(id) / all()      —— 注册表查询（内容校验用 has）
 * PyQuestNative.mount(host, { id, title?, accent?, ctx?, expanded? }) → 实例
 *   实例 = { id, def, el, stage, ctx, state, reset(), destroy() }
 * PyQuestNative.active()   → [{ id, state }]（当前挂着的实例，含弹层里的）
 * PyQuestNative.releaseAll()  卸载全部（关掉展开弹层）
 *
 * 容器 DOM（复用换肤容器的外壳类 .pq-skin，样式在 skin.css）
 *   div.pq-skin.pq-native[data-pq-native=id][data-pq-native-state=loading|ready|error]
 *     div.pq-native__bar.pq-skin__bar[role=group] > span.pq-skin__accent + span.pq-native__title
 *       + button.pq-native__reset[data-pq-native-reset]「重置」+ button.pq-native__expand[data-pq-native-expand]「展开」
 *     div.pq-native__status[data-pq-native-status]  （loading：div.pq-loading[role=status]；error：p.pq-alert[role=alert]）
 *     div.pq-native__stage[data-pq-native-stage]    （mount 的落点；ready 时才显示）
 *
 * 随模块附带一个只给测试用的示例注册 native-example（按钮计数器）；内容文件不引用它。
 * ============================================================ */
(function () {
  "use strict";

  var Core = window.PyQuestCore;
  if (!Core) { console.error("[pyquest] core.js 未加载"); return; }

  var ID_RE = /^[a-z0-9][a-z0-9-]*$/;
  var RESET_LABEL = "重置";
  var EXPAND_LABEL = "展开";
  var BACK_LABEL = "返回游戏";
  var LOADING_TEXT = "演示加载中…";

  /* ---------- 注册表 ---------- */

  var registry = {};
  var order = [];

  function register(def) {
    if (!def || typeof def.id !== "string" || !ID_RE.test(def.id)) throw new TypeError("原生演示需要小写 id（字母、数字、连字符）");
    if (typeof def.mount !== "function") throw new TypeError("原生演示 " + def.id + " 需要 mount(container, ctx)");
    var entry = {
      id: def.id,
      title: def.title || def.id,
      mount: def.mount,
      unmount: typeof def.unmount === "function" ? def.unmount : null,
      reset: typeof def.reset === "function" ? def.reset : null,
    };
    if (!registry[def.id]) order.push(def.id);
    registry[def.id] = entry;
    return function unregister() {
      if (registry[def.id] !== entry) return;
      delete registry[def.id];
      order = order.filter(function (id) { return id !== def.id; });
    };
  }
  function has(id) { return !!(id && registry[id]); }
  function get(id) { return (id && registry[id]) || null; }
  function all() { return order.map(function (id) { return registry[id]; }); }

  /* ---------- 实例 ---------- */

  var instances = [];   // 当前挂着的实例（原位 + 弹层）
  var openExpand = null; // 当前「展开」弹层

  function isHex(value) { return /^#[0-9a-f]{6}$/i.test(value || ""); }
  function warn(where, error) { console.warn("[pyquest] 原生演示 " + where, error); }

  function setState(inst, state) {
    inst.state = state;
    inst.el.setAttribute("data-pq-native-state", state);
  }

  function renderStatus(inst) {
    Core.clear(inst.status);
    if (inst.state === "loading") {
      var loading = Core.element("div", "pq-loading", LOADING_TEXT);
      loading.setAttribute("role", "status");
      inst.status.appendChild(loading);
    } else if (inst.state === "error") {
      var alert = Core.element("p", "pq-alert", "原生演示暂时无法打开：" + (inst.error || "未知错误"));
      alert.setAttribute("role", "alert");
      inst.status.appendChild(alert);
    }
    inst.status.setAttribute("data-pq-native-status", inst.state);
    inst.expandBtn.disabled = inst.state !== "ready";
    inst.resetBtn.disabled = inst.state === "loading";
  }

  function accentFrom(el) {
    if (!el || !el.isConnected || !window.getComputedStyle) return "";
    var v = window.getComputedStyle(el).getPropertyValue("--pq-accent").trim();
    return isHex(v) ? v.toLowerCase() : "";
  }

  function buildBar(inst) {
    var title = inst.title;
    var bar = Core.element("div", "pq-native__bar pq-skin__bar");
    bar.setAttribute("role", "group");
    bar.setAttribute("aria-label", "原生演示工具条");
    var dot = Core.element("span", "pq-skin__accent");
    dot.setAttribute("aria-hidden", "true");
    bar.appendChild(dot);
    bar.appendChild(Core.element("span", "pq-native__title pq-skin__title", title));
    inst.resetBtn = Core.button(RESET_LABEL, "pq-btn pq-btn--sm pq-native__reset", function () { reset(inst); });
    inst.resetBtn.setAttribute("data-pq-native-reset", "");
    inst.resetBtn.setAttribute("aria-label", RESET_LABEL + "：" + title);
    bar.appendChild(inst.resetBtn);
    inst.expandBtn = Core.button(EXPAND_LABEL, "pq-btn pq-btn--sm pq-native__expand", function () { expand(inst); });
    inst.expandBtn.setAttribute("data-pq-native-expand", "");
    inst.expandBtn.setAttribute("aria-haspopup", "dialog");
    inst.expandBtn.setAttribute("aria-label", EXPAND_LABEL + "：" + title);
    if (inst.ctx.expanded) inst.expandBtn.hidden = true; // 弹层里不再套弹层
    bar.appendChild(inst.expandBtn);
    return bar;
  }

  function unmountContent(inst) {
    if (inst.unmounted) return;
    inst.unmounted = true;
    inst.token++;
    if (typeof inst.cleanup === "function") {
      try { inst.cleanup(inst.stage, inst.ctx); } catch (error) { warn(inst.id + " 的 cleanup 抛错", error); }
    }
    if (inst.def && inst.def.unmount) {
      try { inst.def.unmount(inst.stage, inst.ctx); } catch (error) { warn(inst.id + " 的 unmount 抛错", error); }
    }
  }

  function fail(inst, message) {
    inst.error = message && message.message ? message.message : String(message || "未知错误");
    setState(inst, "error");
    renderStatus(inst);
  }

  function ready(inst) {
    setState(inst, "ready");
    renderStatus(inst);
  }

  function runMount(inst) {
    inst.unmounted = false;
    inst.cleanup = null;
    inst.error = "";
    setState(inst, "loading");
    renderStatus(inst);
    var def = inst.def;
    if (!def) { fail(inst, "未注册的原生演示 " + inst.id); return; }
    var result;
    try { result = def.mount(inst.stage, inst.ctx); }
    catch (error) { fail(inst, error); return; }
    if (result && typeof result.then === "function") {
      var token = inst.token;
      result.then(function (cleanup) {
        if (inst.destroyed || inst.unmounted || token !== inst.token) return; // 已卸载：迟到的结果丢弃
        if (typeof cleanup === "function") inst.cleanup = cleanup;
        ready(inst);
      }, function (error) {
        if (inst.destroyed || inst.unmounted || token !== inst.token) return;
        fail(inst, error);
      });
      return;
    }
    if (typeof result === "function") inst.cleanup = result;
    ready(inst);
  }

  function mount(host, opts) {
    opts = opts || {};
    var def = get(opts.id);
    var el = Core.element("div", "pq-skin pq-native");
    el.setAttribute("data-pq-native", opts.id || "");
    var accent = isHex(opts.accent) ? opts.accent.toLowerCase() : "";
    if (accent) el.style.setProperty("--pq-accent", accent);
    var inst = {
      id: opts.id || "", def: def, el: el, title: opts.title || (def && def.title) || opts.id || "原生演示",
      state: "loading", error: "", cleanup: null, unmounted: true, destroyed: false, token: 0,
      opts: opts,
      ctx: Object.assign({}, opts.ctx || {}, { id: opts.id, expanded: !!opts.expanded }),
    };
    el.appendChild(buildBar(inst));
    inst.status = Core.element("div", "pq-native__status");
    inst.status.setAttribute("data-pq-native-status", "loading");
    el.appendChild(inst.status);
    inst.stage = Core.element("div", "pq-native__stage");
    inst.stage.setAttribute("data-pq-native-stage", "");
    inst.ctx.host = inst.stage;
    el.appendChild(inst.stage);
    inst.reset = function () { reset(inst); };
    inst.destroy = function () { destroy(inst); };
    host.appendChild(el);
    instances.push(inst);
    runMount(inst);
    watchDetached();
    return inst;
  }

  // 「重置」：注册了 reset 就交给它；否则卸载后重新 mount（状态机再走一遍）
  function reset(inst) {
    if (inst.destroyed || inst.state === "loading") return;
    unmountContent(inst);
    if (inst.def && inst.def.reset) {
      try { inst.def.reset(inst.stage, inst.ctx); } catch (error) { fail(inst, error); return; }
      setState(inst, "ready");
      renderStatus(inst);
      return;
    }
    Core.clear(inst.stage);
    runMount(inst);
  }

  function destroy(inst) {
    if (inst.destroyed) return;
    inst.destroyed = true;
    unmountContent(inst);
    instances = instances.filter(function (i) { return i !== inst; });
    if (inst.el.isConnected) inst.el.remove();
    if (!instances.length && sweeper) { sweeper.disconnect(); sweeper = null; }
  }

  /* ---------- 展开：宽弹层里再挂一份 ---------- */

  function closeExpand() {
    if (openExpand) openExpand.api.close();
  }

  function expand(inst) {
    if (inst.state !== "ready" || inst.destroyed) return null;
    closeExpand();
    var accent = accentFrom(inst.el);
    var holder = Core.element("div", "pq-native-modal");
    var big = mount(holder, { id: inst.id, title: inst.title, accent: accent, ctx: inst.opts.ctx, expanded: true });
    var api = Core.openModal({
      title: EXPAND_LABEL + " · " + inst.title,
      content: holder,
      actions: [{ label: BACK_LABEL, className: "pq-btn pq-btn--primary", onClick: function (close) { close(); } }],
      onClose: function () {
        destroy(big);
        if (openExpand && openExpand.api === api) openExpand = null;
      },
    });
    api.dialog.classList.add("pq-modal--skin");
    if (accent) api.dialog.style.setProperty("--pq-accent", accent);
    openExpand = { api: api, inst: inst };
    return api;
  }

  function releaseAll() {
    closeExpand();
    instances.slice().forEach(destroy);
  }

  // 切屏（任何 Game#show 路径）时卸载；换拍由 journey.js 调 view.native.destroy()
  Core.SCREEN_NAMES.forEach(function (name) {
    Core.hooks.before(name, function () { releaseAll(); });
  });

  /* ---------- 容器脱离文档（游戏销毁：挂载根被即时导航换掉，没有钩子）→ 也卸载 ---------- */

  var sweeper = null;
  function watchDetached() {
    if (sweeper || !window.MutationObserver) return;
    sweeper = new MutationObserver(function () {
      if (!instances.length) { sweeper.disconnect(); sweeper = null; return; }
      instances.slice().forEach(function (inst) { if (!inst.el.isConnected) destroy(inst); });
    });
    sweeper.observe(document.documentElement, { childList: true, subtree: true });
  }

  window.PyQuestNative = {
    register: register,
    has: has,
    get: get,
    all: all,
    mount: mount,
    releaseAll: releaseAll,
    active: function () { return instances.map(function (i) { return { id: i.id, state: i.state }; }); },
  };

  /* ---------- 示例注册：只给测试用（按钮计数器），内容文件不引用 ---------- */

  register({
    id: "native-example",
    title: "原生演示示例 · 计数器",
    mount: function (container) {
      var count = 0;
      var label = Core.element("p", "pq-native-example__count", "点了 0 次");
      label.setAttribute("role", "status");
      var btn = Core.button("点我 +1", "pq-btn pq-btn--primary pq-native-example__btn", function () {
        count += 1;
        label.textContent = "点了 " + count + " 次";
      });
      container.appendChild(btn);
      container.appendChild(label);
    },
  });
})();
