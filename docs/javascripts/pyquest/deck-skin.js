/* ============================================================
 * deck-skin.js — PyQuestDeck：完整课件全窗口模式 + 迷你运行场宿主（GDD §7，#54 → #72）
 *
 * ------------------------------------------------------------
 * 接缝（只依赖 journey.js / game.js / core.js / skin.js 公开的东西）
 * ------------------------------------------------------------
 * 完整课件（全窗口模式，不是弹窗）
 *   hooks.after("showJourney", view) —— 启用 button[data-pq-journey-deck]（每份课件一个）
 *     与 button[role=tab][data-pq-journey-tab]（多课件周，W07），提示 #pq-journey-deck-hint 改写；
 *     点击任一都经 game.showDeck 进入全窗口模式，不发金币、不改旅程完成状态。
 *   section.pq-screen.pq-deck-mode[role=region][aria-label=完整课件][data-pq-deck-mode=wXX][data-pq-deck=wXX.html]
 *     [--pq-accent=地区色][data-pq-deck-slide=n]
 *     div.pq-deck__tabs[role=tablist] > button[role=tab][data-pq-deck-tab=i][aria-selected][aria-controls=框架 id]
 *       （多课件周才有；切换 iframe 的 src，方向键在 tab 间移动）
 *     div.pq-deck__viewport > iframe.pq-deck__frame#pq-deck-frame-n[src=站点根 + python/v2/slides/<deck>]
 *       [allowfullscreen][allow=fullscreen][tabindex=0][title]
 *   标题栏（game.setTitlebarContext 挂进 header.pq-titlebar，加类 pq-titlebar--context，地区色写在标题栏上）：
 *     div.pq-titlebar__context[data-pq-titlebar-context]
 *       button.pq-titlebar__back[data-pq-deck-return]「返回旅程」
 *       span.pq-titlebar__context-title.pq-display（周标题，多课件周加 tab 标签）
 *       div.pq-deck__progress[role=progressbar][aria-label=课内进度][aria-valuemin=1][aria-valuemax=N][aria-valuenow=n]
 *         [data-pq-deck-progress="n,N"] > div.pq-deck__progress-fill + span.pq-deck__progress-text「n / N」
 *   课内进度：课件翻页时 slides.js 用 history.replaceState 把 location.hash 改成 #/n（不触发 hashchange），
 *     所以每 200ms 轮询同源 iframe 的 location.hash；N = 课件文档里 section.slide 的数量。
 *   皮肤：iframe 同源 load 后由 PyQuestSkin（kind: deck，frame: false——模式自己铺满舞台，不要再套容器）注入
 *     style[data-pq-skin]（20 个 --pyv2-* token → 游戏调色，header.sl-top 隐藏，body/全屏底色羊皮纸）；
 *     onLoad 回调里再挂课件专属行为：浮动 button[data-pq-deck-back]「返回旅程」（挂在 .pyv2-slides 内，
 *     ⛶/F 全屏时仍可见）、Esc 转发、课件内链接不在 iframe 内导航。跨源（课件被导航到别处）时不注入。
 *   返回：「返回旅程」（标题栏 / 课件内浮动按钮）或模式层面的 Esc（焦点不在课件文档里时；任何全屏中先退全屏）
 *     → PyQuestJourney.open(game, id, { startIndex: 原节拍 }) 回到课程旅程的同一节拍，标题栏由 Game#show 复位，
 *     焦点交还给同一份课件的「完整课件」按钮。
 *   离开模式去任何别的屏幕：hooks.before(每个 SCREEN_NAMES) 拆掉轮询与皮肤监听（兜底）。
 *   PyQuestDeck.open(view, index) → section；PyQuestDeck.close()；PyQuestDeck.skinCss(accent, palette) → 皮肤样式文本
 *     （纯函数；即 PyQuestSkin.css("deck", …)——皮肤 CSS 与调色读取都在通用皮肤模块 skin.js）
 *
 * 迷你运行场
 *   hooks.after("showJourneyBeat", { game, id, journey, index, beat, article })：
 *     playground 节拍的 div[data-pq-playground-placeholder] 换成
 *     div.pq-beat__playground[data-pq-playground=beat.id] > div.pq-skin[data-pq-skin-host=playground]
 *       > iframe.pq-playground__frame[data-pq-playground-host=beat.id][src=站点根 + pyquest/lab/playground.html?id=beat.id]
 *     放在 pre.pq-beat__code 之前（只读代码保留为复制源）；宿主页同源加载后由 PyQuestSkin 注入
 *     无框皮肤（kind: playground，不建工具条——组件自带标题条）。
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
  var BACK_LABEL = "返回旅程";
  var DECK_HINT = "全窗口打开本周课件原件：← → 翻页，F / ⛶ 全屏，Esc 或「返回旅程」回到课程旅程";
  var PROGRESS_LABEL = "课内进度";
  var LOADING_TEXT = "加载中…";
  var POLL_MS = 200;
  var READY = "pq-playground-ready";
  var SEND = "pq-playground";

  /* ---------- 调色（#71：皮肤 CSS 与调色读取都在 skin.js，这里只做转发；加载顺序上 skin.js 在本文件之后，所以调用时才取） ---------- */

  var CAMP = "#e07a2f"; // 关卡缺地区信息时的强调色兜底（GDD §2 启程营地）

  function palette() {
    var skin = window.PyQuestSkin;
    return skin ? skin.palette() : null;
  }
  function accentOf(view) {
    return (view && view.region && /^#[0-9a-f]{6}$/i.test(view.region.accent || "") && view.region.accent.toLowerCase()) || CAMP;
  }
  // 课件 CSS（pyv2.css）:root 的 20 个 token 全部覆盖；pyv2.css 里写死的白/蓝也一并落到羊皮纸与墨
  function skinCss(accent, p) {
    var skin = window.PyQuestSkin;
    if (!skin) { console.error("[pyquest] skin.js 未加载：课件皮肤不可用"); return ""; }
    return skin.css("deck", { accent: accent, palette: p || palette() });
  }

  /* ---------- 完整课件：全窗口模式 ---------- */

  var seq = 0;
  var active = null; // 当前打开的课件模式（同一时刻只有一个）

  function deckUrl(deck) { return Core.siteRoot + DECK_PATH + deck; }
  function tabLabel(journey, i) { return (journey.deckTabs && journey.deckTabs[i]) || journey.decks[i]; }
  function weekTitle(view) { return Campaign.weekLabel(view.level) + " · " + view.level.title; }
  function deckTitle(view, index) { // 标题栏标题：周标题，多课件周再加 tab 标签
    var journey = view.journey;
    return weekTitle(view) + (journey.decks.length > 1 ? " · " + tabLabel(journey, index) : "");
  }
  function frameTitle(view, index) { return "完整课件：" + deckTitle(view, index); }

  function buildTitlebar(entry) {
    var context = Core.element("div", "pq-titlebar__context");
    var back = Core.button(BACK_LABEL, "pq-btn pq-btn--ghost pq-btn--sm pq-titlebar__back", function () { close(); });
    back.setAttribute("data-pq-deck-return", "");
    if (window.PyQuestArt && window.PyQuestArt.icon("back")) back.prepend(window.PyQuestArt.icon("back"));
    entry.back = back;
    context.appendChild(back);
    entry.title = Core.element("span", "pq-titlebar__context-title pq-display", deckTitle(entry.view, entry.index));
    context.appendChild(entry.title);
    entry.progress = Core.element("div", "pq-deck__progress");
    entry.progress.setAttribute("role", "progressbar");
    entry.progress.setAttribute("aria-label", PROGRESS_LABEL);
    entry.progress.setAttribute("aria-valuemin", "1");
    entry.progress.setAttribute("data-pq-deck-progress", "");
    entry.progressFill = Core.element("div", "pq-deck__progress-fill");
    entry.progressText = Core.element("span", "pq-deck__progress-text", LOADING_TEXT);
    entry.progress.appendChild(entry.progressFill);
    entry.progress.appendChild(entry.progressText);
    context.appendChild(entry.progress);
    return context;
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

  function switchTo(index) {
    var entry = active;
    if (!entry || index === entry.index) return;
    var deck = entry.view.journey.decks[index];
    if (!deck) return;
    entry.index = index;
    entry.section.setAttribute("data-pq-deck", deck);
    entry.frame.title = frameTitle(entry.view, index);
    entry.title.textContent = deckTitle(entry.view, index);
    resetProgress(entry); // 新课件加载完再按它自己的页数重读
    renderTabs(entry);
    entry.frame.src = deckUrl(deck); // 同一 iframe 换源 → load → 皮肤重新注入 → onLoad 重读进度
  }

  /* 课内进度：课件翻页时 slides.js 用 history.replaceState 改写 location.hash（#/n，不触发 hashchange），所以轮询读取 */
  function renderProgress(entry, n, total) {
    if (entry.n === n && entry.total === total) return;
    entry.n = n;
    entry.total = total;
    entry.section.setAttribute("data-pq-deck-slide", String(n));
    entry.progress.setAttribute("aria-valuemax", String(total));
    entry.progress.setAttribute("aria-valuenow", String(n));
    entry.progress.setAttribute("data-pq-deck-progress", n + "," + total);
    entry.progressFill.style.width = (n / total * 100) + "%";
    entry.progressText.textContent = n + " / " + total;
  }

  function resetProgress(entry) {
    entry.n = 0;
    entry.total = 0;
    entry.section.removeAttribute("data-pq-deck-slide");
    entry.progress.removeAttribute("aria-valuemax");
    entry.progress.removeAttribute("aria-valuenow");
    entry.progress.setAttribute("data-pq-deck-progress", "");
    entry.progressFill.style.width = "0%";
    entry.progressText.textContent = LOADING_TEXT;
  }

  function readProgress(entry) {
    if (!entry.section.isConnected) { teardown(); return; } // 页面已离开（destroy 不走屏幕钩子）
    var win, doc;
    try {
      win = entry.frame.contentWindow;
      doc = entry.frame.contentDocument;
    } catch (error) {
      return;
    }
    if (!win || !doc || win.location.origin !== window.location.origin) return; // 跨源：读不到也不该读
    var match = /^#\/(\d+)$/.exec(win.location.hash);
    if (!match) return;
    var total = doc.querySelectorAll("section.slide").length;
    if (!total) return;
    renderProgress(entry, Math.max(1, Math.min(total, parseInt(match[1], 10))), total);
  }

  function onDeckLoad(entry, doc, win) {
    if (active !== entry) return; // 已离开模式 / 已切到别的课件
    var previous = doc.querySelector("[data-pq-deck-back]");
    if (previous) previous.remove();
    var host = doc.querySelector(".pyv2-slides") || doc.body; // 挂在课件容器内：⛶/F 全屏（标题栏不可见）时仍可见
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
      if (doc.fullscreenElement) return; // 浏览器先退出课件全屏，再按一次才回旅程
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
      event.preventDefault(); // 课件内链接（模块页 / 演示 / 笔记）：新标签页打开，课件留在模式里
      win.open(url.href, "_blank", "noopener,noreferrer");
    });

    readProgress(entry);
    // 课件就绪后把键盘焦点交给课件文档（← → 立刻可翻页）：只在我们当初落在「返回旅程」上、用户没动过焦点时；
    // 聚焦框架后 PyQuestSkin 的 load 处理（在 onLoad 之后）会把焦点真正交给 contentWindow
    if (document.activeElement === entry.back) entry.frame.focus();
  }

  function open(view, index) {
    teardown();
    var journey = view.journey;
    index = Math.max(0, Math.min(journey.decks.length - 1, Number(index) || 0));
    var game = view.game;
    var accent = accentOf(view);
    var entry = { view: view, index: index, n: 0, total: 0, timer: 0, tabs: null, skin: null };

    entry.section = game.showDeck({ accent: accent, titlebar: buildTitlebar(entry) });
    entry.section.setAttribute("data-pq-deck-mode", view.id);
    entry.section.setAttribute("data-pq-deck", journey.decks[index]);

    var frame = document.createElement("iframe");
    frame.className = "pq-deck__frame";
    frame.id = "pq-deck-frame-" + (++seq);
    frame.title = frameTitle(view, index);
    frame.setAttribute("allowfullscreen", ""); // 课件自身 ⛶ / F 全屏依赖它
    frame.setAttribute("allow", "fullscreen");
    frame.tabIndex = 0; // Tab 序：标题栏 → 课件切换 tab → 课件
    entry.frame = frame;
    if (journey.decks.length > 1) {
      entry.tabs = buildTabs(entry);
      entry.section.appendChild(entry.tabs);
    }
    var viewport = Core.element("div", "pq-deck__viewport");
    viewport.appendChild(frame);
    entry.section.appendChild(viewport);

    var skin = window.PyQuestSkin;
    if (!skin) { console.error("[pyquest] skin.js 未加载：课件皮肤不可用"); return entry.section; }
    entry.skin = skin.apply(frame, {
      kind: "deck", page: DECK_PATH + journey.decks[index], title: frame.title, accent: accent,
      frame: false, // 模式自己铺满舞台：只注入皮肤，不套容器
      onLoad: function (doc, win) { onDeckLoad(entry, doc, win); },
    });
    active = entry;
    renderTabs(entry);
    resetProgress(entry);
    entry.timer = window.setInterval(function () { if (!document.hidden) readProgress(entry); }, POLL_MS);
    frame.src = deckUrl(journey.decks[index]); // 监听就绪后再开始加载
    if (entry.back) entry.back.focus(); // 焦点先落在「返回旅程」：加载期间 Esc 就能回旅程；课件就绪后再交给课件文档
    Core.hooks.runAfter("showDeck", entry);
    return entry.section;
  }

  function teardown() {
    var entry = active;
    if (!entry) return;
    active = null;
    if (entry.timer) { window.clearInterval(entry.timer); entry.timer = 0; }
    if (entry.skin) entry.skin.detach(); // 标题栏片段与 section 由 Game#show / destroy 复位时移除
  }

  function close() {
    var entry = active;
    if (!entry) return;
    var view = entry.view;
    var index = entry.index;
    teardown();
    // 回到课程旅程的同一节拍（GDD §7：返回旅程回到原节拍，不是续看位置）；旅程重绘后把焦点交还给同一份课件的按钮
    var off = Core.hooks.after("showJourney", function (next) {
      off();
      if (!next || next.id !== view.id) return;
      var btn = next.section.querySelector('[data-pq-journey-deck-index="' + index + '"]');
      if (btn) btn.focus();
    });
    if (!window.PyQuestJourney || !window.PyQuestJourney.open(view.game, view.id, { startIndex: view.index })) off();
  }

  // 模式层面的 Esc（焦点在标题栏 / 模式控件上；焦点在课件文档里时由 onDeckLoad 挂的转发处理）
  document.addEventListener("keydown", function (event) {
    if (!active || event.key !== "Escape" || event.defaultPrevented) return;
    if (document.fullscreenElement) return; // 游戏根或课件在全屏：浏览器先退出全屏，再按一次才回旅程
    event.preventDefault();
    close();
  });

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
      tab.addEventListener("click", function () { open(view, index); }); // 进入全窗口模式并停在对应课件
    });
  });

  // 离开模式去任何别的屏幕：拆掉轮询与皮肤监听（标题栏片段与 section 由 Game#show 复位时移除，这里是兜底）
  Core.SCREEN_NAMES.forEach(function (name) {
    if (name === "showLevelPanel") return;
    Core.hooks.before(name, function () { teardown(); });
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
    // 换肤（#71）：无框代码面板——皮肤容器不建工具条（组件自带标题条），宿主页同源加载后注入；
    // 地区色由皮肤模块从 section 的 --pq-accent 读取。皮肤模块缺失时退回裸 iframe。
    var skin = window.PyQuestSkin && typeof PyQuestSkin.apply === "function"
      ? PyQuestSkin.apply(frame, { kind: "playground", page: HOST_PATH, title: frame.title, toolbar: false })
      : null;
    host.appendChild(skin ? skin.el : frame);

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
