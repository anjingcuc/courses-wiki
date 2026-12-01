/* ============================================================
 * deck-skin.js — PyQuestDeck：完整课件弹层 + 迷你运行场宿主（GDD §7，#54）
 *
 * ------------------------------------------------------------
 * 接缝（只依赖 journey.js / core.js 公开的东西）
 * ------------------------------------------------------------
 * 完整课件
 *   hooks.after("showJourney", view) —— 启用 button[data-pq-journey-deck]（每份课件一个）
 *     与 button[role=tab][data-pq-journey-tab]（多课件周，W07），提示 #pq-journey-deck-hint 改写；
 *     点击任一都在游戏内弹层打开该周周课件原件，不发金币、不改旅程完成状态。
 *   PyQuestDeck.open(view, index) → Core.openModal 的 { close, dialog }：
 *     div.pq-modal.pq-modal--deck[data-pq-deck-modal=wXX][role=dialog]
 *       h2.pq-modal__title「完整课件 · W07 标题 · A 段 · …」
 *       div.pq-deck[data-pq-deck=w07.html]
 *         div.pq-deck__tabs[role=tablist] > button[role=tab][data-pq-deck-tab=i]
 *           [aria-selected][aria-controls=框架 id]（多课件周才有；切换 iframe 的 src）
 *         iframe.pq-deck__frame#pq-deck-frame-n[src=站点根 + python/v2/slides/<deck>]
 *           [allowfullscreen][allow=fullscreen][tabindex=0][title]
 *       弹层底部动作「返回游戏」（data-pq-deck-close）关闭弹层
 *     iframe load 后同源注入：style[data-pq-skin]（20 个 --pyv2-* token → 游戏调色，
 *     header.sl-top 隐藏，body/全屏底色羊皮纸）、浮动 button[data-pq-deck-back]「返回游戏」
 *     （挂在 .pyv2-slides 内，全屏时仍可见）、Esc 转发关闭、课件内链接不在 iframe 内导航。
 *     跨源（课件被导航到别处）时不注入。顶栏 tab 的 aria-selected 随弹层同步；关闭后全部 false。
 *   PyQuestDeck.skinCss(accent, palette) → 皮肤样式文本（纯函数）
 *
 * 迷你运行场
 *   hooks.after("showJourneyBeat", { game, id, journey, index, beat, article })：
 *     playground 节拍的 div[data-pq-playground-placeholder] 换成
 *     div.pq-beat__playground[data-pq-playground=beat.id] > iframe.pq-playground__frame
 *       [data-pq-playground-host=beat.id][src=站点根 + pyquest/lab/playground.html?id=beat.id]
 *     放在 pre.pq-beat__code 之前（只读代码保留为复制源）。
 *   握手：宿主页 DOMContentLoaded 后 postMessage({type:'pq-playground-ready', id})；
 *     游戏回传 {type:'pq-playground', id, code, expect, title}（targetOrigin = 本站源），
 *     iframe load 时也补发一次；宿主页 1.5s 内没收到则按 ?id= 读旅程 JSON 兜底。
 *   Pyodide 由宿主页探测 CDN 后再加载 pyv2 运行场组件；不可达显示「运行场需要联网」。
 *   任何奖励不依赖它：节拍照旧只计「已看」。
 * ============================================================ */
(function () {
  "use strict";

  var Core = window.PyQuestCore;
  var Campaign = window.PyQuestCampaign;
  if (!Core || !Campaign) { console.error("[pyquest] core.js / campaign.js 未加载"); return; }

  var DECK_PATH = "python/v2/slides/";
  var HOST_PATH = "pyquest/lab/playground.html";
  var BACK_LABEL = "返回游戏";
  var DECK_HINT = "在游戏内弹层打开本周课件原件；F / ⛶ 全屏，Esc 或「返回游戏」回来";
  var READY = "pq-playground-ready";
  var SEND = "pq-playground";

  /* ---------- 调色 ---------- */

  // GDD §14 调色兜底：正常从 .pq-root 的 --pq-* token 读取（base.css 是单一事实源）
  var FALLBACK = {
    parchment: "#f3e7c9", parchmentDeep: "#e8d5a8", ink: "#2b1d0e",
    forest: "#2f6b3a", gold: "#e3a33b", rock: "#8a7a66", danger: "#b23a3a", camp: "#e07a2f",
  };
  // 羊皮纸家族里 token 表没有的几档：卡纸（比羊皮纸亮一档）、金线褐、墨的弱化档、王城靛（GDD §2）
  var PAPER = "#fbf4e3", BORDER = "#d9c79c", BORDER_2 = "#b89f6a", MUTED = "#6b5a42", INDIGO = "#6b3fa0", INDIGO_DEEP = "#56328a";

  function palette() {
    var root = document.querySelector(".pq-root");
    var cs = root ? window.getComputedStyle(root) : null;
    function pick(token, fallback) {
      var v = cs ? cs.getPropertyValue(token).trim() : "";
      return /^#[0-9a-f]{6}$/i.test(v) ? v.toLowerCase() : fallback;
    }
    return {
      parchment: pick("--pq-parchment", FALLBACK.parchment),
      parchmentDeep: pick("--pq-parchment-deep", FALLBACK.parchmentDeep),
      ink: pick("--pq-ink", FALLBACK.ink),
      forest: pick("--pq-forest", FALLBACK.forest),
      gold: pick("--pq-gold", FALLBACK.gold),
      rock: pick("--pq-rock", FALLBACK.rock),
      danger: pick("--pq-danger", FALLBACK.danger),
    };
  }

  function hexToRgb(hex) {
    var m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
    return m ? [parseInt(m[1], 16), parseInt(m[2], 16), parseInt(m[3], 16)] : [0, 0, 0];
  }
  function shade(hex, factor) { // 变暗：强调色的 deep 档
    return "#" + hexToRgb(hex).map(function (c) { return Math.round(c * factor).toString(16).padStart(2, "0"); }).join("");
  }
  function rgba(hex, alpha) {
    var rgb = hexToRgb(hex);
    return "rgba(" + rgb[0] + "," + rgb[1] + "," + rgb[2] + "," + alpha + ")";
  }
  function accentOf(view) {
    return (view && view.region && /^#[0-9a-f]{6}$/i.test(view.region.accent || "") && view.region.accent.toLowerCase()) || FALLBACK.camp;
  }

  // 课件 CSS（pyv2.css）:root 的 20 个 token 全部覆盖；pyv2.css 里写死的白/蓝也一并落到羊皮纸与墨
  function skinCss(accent, p) {
    var deep = shade(accent, 0.72);
    var body = "body.sl-page,.pyv2-slides:fullscreen";
    return [
      ":root{",
      "--pyv2-bg:" + p.parchment + ";",
      "--pyv2-bg-soft:" + p.parchmentDeep + ";",
      "--pyv2-surface:" + PAPER + ";",
      "--pyv2-surface-2:" + p.parchmentDeep + ";",
      "--pyv2-border:" + BORDER + ";",
      "--pyv2-border-2:" + BORDER_2 + ";",
      "--pyv2-sky:" + accent + ";",
      "--pyv2-sky-deep:" + deep + ";",
      "--pyv2-violet:" + INDIGO + ";",
      "--pyv2-violet-deep:" + INDIGO_DEEP + ";",
      "--pyv2-green:" + p.forest + ";",
      "--pyv2-red:" + p.danger + ";",
      "--pyv2-amber:" + p.gold + ";",
      "--pyv2-text:" + p.ink + ";",
      "--pyv2-body:" + p.ink + ";",
      "--pyv2-muted:" + MUTED + ";",
      "--pyv2-muted-2:" + p.rock + ";",
      "--pyv2-grad:linear-gradient(92deg, " + accent + ", " + p.gold + ");",
      "--pyv2-radius:14px;",
      '--pyv2-font-mono:"JetBrains Mono","Fira Mono",ui-monospace,"Cascadia Code",Consolas,monospace;',
      "}",
      "header.sl-top{display:none !important;}", // 课件自带头部：周次/站内导航由游戏接管
      ".pyv2-slides{height:100vh !important;}", // 头部隐藏后课件铺满
      body + "{background:" + p.parchment + ";}",
      ".pyv2-slides section.slide::-webkit-scrollbar-thumb{background:" + BORDER_2 + ";}",
      ".slide code{background:" + rgba(accent, 0.12) + ";color:" + deep + ";}",
      ".slide table th{background:" + rgba(accent, 0.1) + ";color:" + deep + ";}",
      ".slide table tr:nth-child(even) td{background:" + rgba(p.ink, 0.035) + ";}",
      ".slide .scard,.flowline .node,.slide .demo-frame,.slide.cover .meta span,.slide .ext-svg{background:" + PAPER + ";}",
      ".slide .scard:hover{border-color:" + rgba(accent, 0.4) + ";}",
      ".slide .scard .tag,.slide .lab{color:" + deep + ";background:" + rgba(accent, 0.12) + ";}",
      ".slide .scard .tag.v{color:" + INDIGO_DEEP + ";background:" + rgba(INDIGO, 0.12) + ";}",
      ".slide .scard .tag.g{color:" + p.forest + ";background:" + rgba(p.forest, 0.12) + ";}",
      ".slide .scard .tag.r{color:" + p.danger + ";background:" + rgba(p.danger, 0.1) + ";}",
      ".slide.cover .meta span,.flowline .node{color:" + MUTED + ";}",
      ".flowline .node.hot{border-color:" + accent + ";color:" + deep + ";background:" + rgba(accent, 0.1) + ";}",
      ".flowline .arrow{color:" + p.rock + ";}",
      ".slide .demo-frame .frame-tag{color:" + deep + ";background:" + rgba(PAPER, 0.92) + ";border-color:" + rgba(accent, 0.35) + ";}",
      ".slide pre{background:" + p.ink + ";color:" + p.parchment + ";}", // 代码块：墨底羊皮纸字
      ".slide pre .c{color:" + rgba(p.parchment, 0.55) + ";}",
      ".sl-bar{background:" + rgba(PAPER, 0.94) + ";}",
      ".pq-deck-back{position:absolute;left:16px;bottom:18px;z-index:32;min-height:38px;padding:0 18px;border-radius:999px;" +
        "border:1.5px solid " + p.ink + ";background:" + p.parchment + ";color:" + p.ink + ";" +
        'font:600 14px/1 "Noto Sans SC","PingFang SC","Microsoft YaHei",system-ui,sans-serif;cursor:pointer;box-shadow:0 8px 24px ' + rgba(p.ink, 0.18) + ";}",
      ".pq-deck-back:hover{background:#fff;}",
      ".pq-deck-back:focus-visible{outline:3px solid " + p.gold + ";outline-offset:2px;}",
    ].join("\n");
  }

  /* ---------- 完整课件弹层 ---------- */

  var seq = 0;
  var openEntry = null; // 当前打开的课件弹层（同一时刻只有一个）

  function deckUrl(deck) { return Core.siteRoot + DECK_PATH + deck; }
  function tabLabel(journey, i) { return (journey.deckTabs && journey.deckTabs[i]) || journey.decks[i]; }
  function deckTitle(view, index) {
    var journey = view.journey;
    var base = "完整课件 · " + Campaign.weekLabel(view.level) + " " + view.level.title;
    return journey.decks.length > 1 ? base + " · " + tabLabel(journey, index) : base;
  }

  function sameOriginDoc(frame) {
    try {
      var doc = frame.contentDocument;
      if (!doc || !doc.documentElement) return null;
      if (frame.contentWindow.location.origin !== window.location.origin) return null; // 被导航到别处：不注入
      return doc;
    } catch (error) {
      return null;
    }
  }

  function onDeckLoad(event) {
    var entry = openEntry;
    if (!entry || entry.frame !== event.currentTarget) return;
    var frame = entry.frame;
    var doc = sameOriginDoc(frame);
    if (!doc) return;
    applySkin(doc, frame.contentWindow, entry);
    // 弹层把焦点放在框架上：文档就绪后把键盘焦点真正交给课件（← → 翻页），用户已移走焦点则不打扰
    if (document.activeElement === frame && frame.contentWindow.focus) frame.contentWindow.focus();
  }

  function applySkin(doc, win, entry) {
    var style = doc.querySelector("style[data-pq-skin]");
    if (!style) {
      style = doc.createElement("style");
      style.setAttribute("data-pq-skin", "");
      (doc.head || doc.documentElement).appendChild(style);
    }
    style.textContent = skinCss(accentOf(entry.view), palette());

    var previous = doc.querySelector("[data-pq-deck-back]");
    if (previous) previous.remove();
    var host = doc.querySelector(".pyv2-slides") || doc.body; // 挂在课件容器内：⛶/F 全屏时仍可见
    if (host) {
      var back = doc.createElement("button");
      back.type = "button";
      back.className = "pq-deck-back";
      back.setAttribute("data-pq-deck-back", "");
      back.textContent = BACK_LABEL;
      back.addEventListener("click", function () { close(); });
      back.addEventListener("keydown", function (event) { // Enter/空格激活按钮，不被课件的翻页快捷键吃掉
        if (event.key === "Enter" || event.key === " ") event.stopPropagation();
      });
      host.appendChild(back);
    }

    doc.addEventListener("keydown", function (event) {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      if (doc.fullscreenElement) return; // 浏览器先退出全屏，再按一次才回游戏
      event.preventDefault();
      close();
    });

    doc.addEventListener("click", function (event) {
      var target = event.target;
      var link = target && target.closest ? target.closest("a[href]") : null;
      if (!link) return;
      var linkTarget = link.getAttribute("target");
      if (linkTarget && linkTarget !== "_self") return; // _blank 等交给浏览器
      var url, here = win.location;
      try { url = new URL(link.href, doc.baseURI); } catch (error) { return; }
      if (url.origin === here.origin && url.pathname === here.pathname && url.search === here.search) return; // 课件内 #/n 深链
      event.preventDefault(); // 课件内链接（模块页 / 演示 / 笔记）：新标签页打开，课件留在弹层里
      win.open(url.href, "_blank", "noopener,noreferrer");
    });
  }

  function buildTabs(entry) {
    var journey = entry.view.journey;
    var list = Core.element("div", "pq-deck__tabs");
    list.setAttribute("role", "tablist");
    list.setAttribute("aria-label", "课件切换");
    journey.decks.forEach(function (deck, i) {
      var tab = Core.button(tabLabel(journey, i), "pq-deck__tab");
      tab.setAttribute("role", "tab");
      tab.setAttribute("data-pq-deck-tab", String(i));
      tab.setAttribute("aria-controls", entry.frame.id);
      tab.addEventListener("click", function () { switchTo(i); });
      tab.addEventListener("keydown", function (event) { // 方向键在 tab 间移动并切换（roving tabindex）
        var next = event.key === "ArrowRight" ? i + 1 : event.key === "ArrowLeft" ? i - 1 : -1;
        if (next < 0 || next >= journey.decks.length) return;
        event.preventDefault();
        switchTo(next);
        entry.tabs.children[next].focus();
      });
      list.appendChild(tab);
    });
    return list;
  }

  function renderTabs(entry) {
    if (!entry.tabs) return;
    Array.prototype.forEach.call(entry.tabs.children, function (tab, i) {
      var selected = i === entry.index;
      tab.setAttribute("aria-selected", selected ? "true" : "false");
      tab.tabIndex = selected ? 0 : -1;
    });
  }

  function syncBarTabs(view, index) {
    if (!view || !view.section) return;
    Array.prototype.forEach.call(view.section.querySelectorAll("[data-pq-journey-tab]"), function (tab) {
      tab.setAttribute("aria-selected", Number(tab.getAttribute("data-pq-journey-tab")) === index ? "true" : "false");
    });
  }

  function switchTo(index) {
    var entry = openEntry;
    if (!entry || index === entry.index) return;
    var deck = entry.view.journey.decks[index];
    if (!deck) return;
    entry.index = index;
    entry.box.setAttribute("data-pq-deck", deck);
    entry.frame.title = frameTitle(entry.view, index);
    entry.frame.src = deckUrl(deck);
    entry.api.dialog.querySelector(".pq-modal__title").textContent = deckTitle(entry.view, index);
    renderTabs(entry);
    syncBarTabs(entry.view, index);
  }

  function frameTitle(view, index) {
    var journey = view.journey;
    return "完整课件：" + Campaign.weekLabel(view.level) + " " + view.level.title + (journey.decks.length > 1 ? " · " + tabLabel(journey, index) : "");
  }

  function open(view, index) {
    if (openEntry && openEntry.view === view) { switchTo(index); return openEntry.api; }
    close();
    var journey = view.journey;
    index = Math.max(0, Math.min(journey.decks.length - 1, Number(index) || 0));

    var box = Core.element("div", "pq-deck");
    var frame = document.createElement("iframe");
    frame.className = "pq-deck__frame";
    frame.id = "pq-deck-frame-" + (++seq);
    frame.title = frameTitle(view, index);
    frame.setAttribute("allowfullscreen", ""); // 课件自身 ⛶ / F 全屏依赖它
    frame.setAttribute("allow", "fullscreen");
    frame.tabIndex = 0; // 进入弹窗焦点圈：键盘用户 Tab 一次即到课件
    var entry = { view: view, index: index, box: box, frame: frame, tabs: null, api: null };
    if (journey.decks.length > 1) entry.tabs = buildTabs(entry);
    if (entry.tabs) box.appendChild(entry.tabs);
    box.appendChild(frame);
    box.setAttribute("data-pq-deck", journey.decks[index]);
    frame.addEventListener("load", onDeckLoad);

    entry.api = Core.openModal({
      title: deckTitle(view, index),
      content: box,
      actions: [{ label: BACK_LABEL, className: "pq-btn pq-btn--primary", onClick: function (close) { close(); } }],
      onClose: function () {
        frame.removeEventListener("load", onDeckLoad);
        if (openEntry === entry) {
          syncBarTabs(view, -1);
          openEntry = null;
        }
      },
    });
    entry.api.dialog.classList.add("pq-modal--deck");
    entry.api.dialog.style.setProperty("--pq-accent", accentOf(view)); // 弹层内 tab 沿用地区强调色
    entry.api.dialog.setAttribute("data-pq-deck-modal", view.id);
    var closeButton = entry.api.dialog.querySelector(".pq-modal__actions button");
    if (closeButton) closeButton.setAttribute("data-pq-deck-close", "");
    openEntry = entry;
    renderTabs(entry);
    syncBarTabs(view, index);
    frame.src = deckUrl(journey.decks[index]); // 监听与弹窗就绪后再开始加载
    return entry.api;
  }

  function close() {
    if (openEntry) openEntry.api.close();
  }

  /* ---------- 课程旅程：启用「完整课件」与课件切换 ---------- */

  Core.hooks.after("showJourney", function (view) {
    if (!view || !view.section) return;
    var journey = view.journey;
    var hint = view.section.querySelector("#pq-journey-deck-hint");
    if (hint) hint.textContent = DECK_HINT;
    Array.prototype.forEach.call(view.section.querySelectorAll("[data-pq-journey-deck]"), function (btn) {
      var index = Number(btn.getAttribute("data-pq-journey-deck-index"));
      btn.disabled = false;
      if (journey.decks.length > 1) {
        // 多课件周的两个同名按钮：可见文字用「A 段 / B 段」区分，可访问名称用完整 tab 标签
        var label = tabLabel(journey, index);
        btn.setAttribute("aria-label", "完整课件 · " + label);
        btn.textContent = "完整课件 · " + (label.split(" · ")[0] || label);
      }
      btn.addEventListener("click", function () { open(view, index); });
    });
    Array.prototype.forEach.call(view.section.querySelectorAll("[data-pq-journey-tab]"), function (tab) {
      var index = Number(tab.getAttribute("data-pq-journey-tab"));
      tab.disabled = false;
      tab.setAttribute("aria-haspopup", "dialog"); // 顶栏 tab 的面板在弹层里
      tab.addEventListener("click", function () { open(view, index); });
    });
  });

  // 离开旅程 / 切换屏幕时关掉课件弹层（弹层本身遮住了一切退出路径，这里是兜底）
  Core.SCREEN_NAMES.forEach(function (name) {
    if (name === "showLevelPanel") return;
    Core.hooks.before(name, function () { close(); });
  });

  /* ---------- 迷你运行场：宿主页 iframe + postMessage 握手 ---------- */

  var hosts = []; // 已挂载的运行场 iframe（{ frame, beat }）

  function pruneHosts() {
    hosts = hosts.filter(function (h) { return h.frame.isConnected; });
  }

  function sendCode(entry) {
    var beat = entry.beat;
    try {
      entry.frame.contentWindow.postMessage(
        { type: SEND, id: beat.id, code: beat.code || "", expect: beat.expect || "", title: beat.title || "" },
        window.location.origin // 宿主页同源
      );
    } catch (error) { /* 宿主页尚未就绪：load 时再补发 */ }
  }

  function mountPlayground(ctx) {
    var article = ctx.article, beat = ctx.beat;
    var host = Core.element("div", "pq-beat__playground");
    host.setAttribute("data-pq-playground", beat.id);
    var frame = document.createElement("iframe");
    frame.className = "pq-beat__frame pq-playground__frame";
    frame.setAttribute("data-pq-playground-host", beat.id);
    frame.title = "迷你运行场：" + (beat.title || "运行场");
    host.appendChild(frame);

    var placeholder = article.querySelector("[data-pq-playground-placeholder]");
    var code = article.querySelector("pre.pq-beat__code");
    if (code) article.insertBefore(host, code); // 先运行、再看只读代码（复制源）
    else if (placeholder) article.replaceChild(host, placeholder);
    else article.appendChild(host);
    if (placeholder && placeholder.parentNode) placeholder.remove();

    var entry = { frame: frame, beat: beat };
    hosts.push(entry);
    frame.addEventListener("load", function () { sendCode(entry); }); // ready 早于监听的兜底
    frame.src = Core.siteRoot + HOST_PATH + "?id=" + encodeURIComponent(beat.id);
  }

  Core.hooks.after("showJourneyBeat", function (ctx) {
    if (!ctx || !ctx.beat || ctx.beat.kind !== "playground" || !ctx.article) return;
    pruneHosts();
    mountPlayground(ctx);
  });

  window.addEventListener("message", function (event) {
    var data = event.data;
    if (!data || typeof data !== "object" || data.type !== READY) return;
    pruneHosts();
    for (var i = 0; i < hosts.length; i++) {
      if (hosts[i].frame.contentWindow === event.source) { sendCode(hosts[i]); return; }
    }
  });

  window.PyQuestDeck = {
    open: open,
    close: close,
    skinCss: skinCss,
    HOST_PATH: HOST_PATH,
  };
})();
