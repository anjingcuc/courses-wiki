/* 《智域守望》视觉 T06：顶栏 HUD 与五级反馈动效（成就解锁 / 升星 / 道具掉落 / 金币入账 / 按钮微动效）。
   视效样式在 aissop-ui.css，音效由 aissop-audio.js 即时合成；本模块只经 ZhiyuHooks 登记接缝，不新增猴补丁，
   不改动任何玩法状态、角色、可访问名称与文案。减少动态效果下庆祝层不创建，既有的文字状态反馈（成就提示行、
   结算文案、金币提示）原样保留。庆祝层挂在 1600×900 的舞台上（不随换屏清空），计时器登记在案，换实例时一并清理。 */
(function () {
  "use strict";

  /* 五级反馈的约定时长（毫秒）：成就 2.5s、升星 1.8s、掉落 1.5s、金币 0.6s、按钮 150ms。 */
  var DURATIONS = { achievement: 2500, star: 1800, drop: 1500, coin: 600, button: 150 };
  var SVG_NS = "http://www.w3.org/2000/svg";
  var currentGame = null;

  function element(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  /* 12px 的线性图标：金币、星级与道具，描边取当前文字色。 */
  function icon(name) {
    var svg = document.createElementNS(SVG_NS, "svg");
    svg.setAttribute("viewBox", "0 0 12 12");
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("focusable", "false");
    var shape;
    if (name === "coin") {
      shape = document.createElementNS(SVG_NS, "circle");
      shape.setAttribute("cx", "6");
      shape.setAttribute("cy", "6");
      shape.setAttribute("r", "5");
      shape.setAttribute("fill", "none");
      shape.setAttribute("stroke", "currentColor");
      var inner = document.createElementNS(SVG_NS, "circle");
      inner.setAttribute("cx", "6");
      inner.setAttribute("cy", "6");
      inner.setAttribute("r", "2.2");
      inner.setAttribute("fill", "currentColor");
      svg.appendChild(shape);
      svg.appendChild(inner);
      return svg;
    }
    shape = document.createElementNS(SVG_NS, "polygon");
    shape.setAttribute("points", name === "star"
      ? "6,0.6 7.5,4.2 11.4,4.5 8.4,7.1 9.3,10.9 6,9 2.7,10.9 3.6,7.1 0.6,4.5 4.5,4.2"
      : "6,0.6 11.4,6 6,11.4 0.6,6");
    shape.setAttribute("fill", "none");
    shape.setAttribute("stroke", "currentColor");
    shape.setAttribute("stroke-linejoin", "round");
    svg.appendChild(shape);
    return svg;
  }

  /* ---------- 顶栏 HUD：金币 / 星级 / 道具，图标加小字号数字 ---------- */
  function displayStars(state) {
    var total = 0;
    window.ZhiyuCampaign.nodeOrder.forEach(function (levelId) {
      if (window.ZhiyuCampaign.get(levelId).kind === "archive") return;
      var record = state.levels && state.levels[levelId];
      var best = record && record.best;
      if (!best) return;
      total += window.ZhiyuStarboost ? window.ZhiyuStarboost.displayStars(best) : (best.stars || 0);
    });
    return total;
  }

  function itemCount(state) {
    var total = 0;
    if (window.ZhiyuDrop) {
      Object.keys(window.ZhiyuDrop.families).forEach(function (family) { total += window.ZhiyuDrop.familyCount(state, family); });
    }
    return total;
  }

  function hudItem(key, label, value) {
    var item = element("span", "zg-hud-item");
    item.setAttribute("data-hud-" + key, "");
    item.appendChild(icon(key === "coins" ? "coin" : key === "stars" ? "star" : "item"));
    item.appendChild(element("span", "zg-hud-label", label));
    item.appendChild(element("b", "", String(value)));
    return item;
  }

  function appendHud(game, bar) {
    if (!bar || bar.querySelector(".zg-hud") || !game.state) return null;
    var hud = element("span", "zg-hud");
    hud.setAttribute("role", "group");
    hud.setAttribute("aria-label", "资源");
    hud.appendChild(hudItem("coins", "金币", game.state.coins || 0));
    hud.appendChild(hudItem("stars", "星级", displayStars(game.state)));
    hud.appendChild(hudItem("items", "道具", itemCount(game.state)));
    var actions = bar.querySelector(".zg-topbar-actions");
    bar.insertBefore(hud, actions || null);
    return hud;
  }

  /* ---------- 舞台上的庆祝层 ----------
     挂在 [data-game-stage]（1600×900 逻辑舞台）而非当前屏幕：换屏不清空，计时器登记在案，换实例时一并清理。 */
  var timers = [];
  function later(game, task, ms) {
    var id = window.setTimeout(function () {
      var index = timers.indexOf(id);
      if (index >= 0) timers.splice(index, 1);
      if (game !== currentGame) return;
      task();
    }, ms);
    timers.push(id);
    return id;
  }
  function clearTimers() {
    timers.forEach(function (id) { window.clearTimeout(id); });
    timers = [];
  }
  function layer(game) {
    var host = game.stage.querySelector(".zg-feedback-layer");
    if (!host) {
      host = element("div", "zg-feedback-layer");
      host.setAttribute("aria-hidden", "true");
      game.stage.appendChild(host);
    }
    return host;
  }
  function clearLayer(game) {
    var host = game && game.stage.querySelector(".zg-feedback-layer");
    if (host) host.textContent = "";
  }

  /* ---------- 三级：道具掉落（约 1.5s）----------
     结算页的掉落面板多出一层揭示：光柱从天而降、道具悬浮旋转、按品级描边（I 蓝 / II 紫 / III 金 / 固定道具青）。
     道具名与品级来自掉落结果本身（面板上已有的公开文字），这里只做视觉层；减少动态效果下不创建。 */
  function revealDrop(game, panel) {
    if (!panel || panel.querySelector(".zg-drop-item") || reduced(game)) return null;
    /* 试炼结算的面板：「掉落：<名称> · 已入库存 / 已进入待领取」；异常奖励的面板：「获得道具：<名称>」。 */
    var text = panel.textContent || "";
    var itemName = (text.match(/(?:掉落|获得道具)：([^·\s][^·]*?)(?:\s*$|\s*·)/) || [])[1];
    if (!itemName) return null;
    itemName = itemName.trim();
    var grade = (itemName.match(/I{1,3}/) || [])[0] || "";
    /* 试炼结算面板自带掉落模块的 .zg-drop-outcome；异常奖励面板没有，这里补一个同结构的公开结果行，
       读屏与测试都能在同一位置拿到道具名与去向。 */
    if (!panel.querySelector(".zg-drop-outcome")) {
      var outcomeLine = element("span", "zg-drop-outcome is-inventory", itemName + "已放入库存。");
      panel.insertBefore(outcomeLine, panel.firstChild);
    }
    var item = element("div", "zg-drop-item");
    item.setAttribute("data-grade", grade);
    item.setAttribute("data-feedback", "drop");
    item.appendChild(element("span", "zg-drop-beam"));
    item.appendChild(element("span", "zg-drop-glyph", itemName.indexOf("解题卡") >= 0 ? "✦" : itemName.indexOf("芯片") >= 0 ? "◉" : itemName.indexOf("核心") >= 0 ? "◈" : itemName.indexOf("加星") >= 0 ? "★" : "✧"));
    item.appendChild(element("span", "zg-drop-item-name", itemName));
    panel.appendChild(item);
    panel.classList.add("zg-drop-reveal");
    panel.setAttribute("data-duration", String(DURATIONS.drop));
    sound("drop");
    return item;
  }
  /* 与 applySettings 同一份判定：设置里的减少动态效果或系统偏好任一成立，庆祝动效全部关闭。 */
  function reduced(game) {
    return !!(game.state && game.state.settings && game.state.settings.reducedMotion) || window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  }
  function sound(name, arg) {
    if (window.ZhiyuAudio) window.ZhiyuAudio.play(name, arg);
  }

  /* ---------- 一级：成就解锁（约 2.5s）----------
     全屏暗化 + 徽章从中心 3D 翻出 + 金色粒子爆发 + 光环扩散；文字提示行仍由成就模块给出，这里只是庆祝层。 */
  function celebrate(game, ids) {
    if (reduced(game) || !window.ZhiyuAchievements) return null;
    var list = window.ZhiyuAchievements.achievements.filter(function (achievement) { return ids.indexOf(achievement.id) >= 0; });
    if (!list.length) return null;
    var first = list[0];
    var tier = window.ZhiyuAchievements.tiers[first.tier];
    var overlay = element("div", "zg-celebration is-" + first.tier);
    overlay.setAttribute("data-feedback", "achievement");
    overlay.setAttribute("data-duration", String(DURATIONS.achievement));
    overlay.setAttribute("data-achievements", ids.join(" "));
    overlay.setAttribute("aria-hidden", "true");
    overlay.appendChild(element("span", "zg-celebration-halo"));
    var badge = element("span", "zg-celebration-badge", first.glyph);
    badge.setAttribute("data-tier", first.tier);
    overlay.appendChild(badge);
    var burst = element("span", "zg-celebration-burst");
    var count = 28;
    for (var index = 0; index < count; index += 1) {
      var particle = document.createElement("i");
      particle.className = "zg-celebration-particle";
      particle.style.setProperty("--angle", (360 / count) * index + (index % 2) * 6 + "deg");
      particle.style.setProperty("--distance", 140 + (index % 5) * 44 + "px");
      particle.style.setProperty("--delay", (index % 4) * 45 + "ms");
      burst.appendChild(particle);
    }
    overlay.appendChild(burst);
    var title = element("div", "zg-celebration-title");
    title.appendChild(element("span", "zg-celebration-kicker", "成就解锁"));
    title.appendChild(element("span", "zg-celebration-name", first.name));
    title.appendChild(element("span", "zg-celebration-sub", "称号「" + first.title + "」 · " + tier.reward + " 金币" + (list.length > 1 ? " · 等共 " + list.length + " 项" : "")));
    overlay.appendChild(title);
    layer(game).appendChild(overlay);
    sound("achievement");
    later(game, function () { overlay.remove(); }, DURATIONS.achievement);
    return overlay;
  }

  /* ---------- 二级：升星（结算页，约 1.8s）----------
     三颗星依次从灰到亮：首颗 300ms 后点亮，之后每 500ms 一颗，每颗带一圈冲击波；文案「原始星级：N 星（★★★）」逐字保留。
     减少动态效果下直接呈现终态（全部已点亮、无冲击波）。 */
  var STAR_STEP_MS = 500;
  function revealStars(game) {
    var host = game.screen.querySelector(".zg-result-stars");
    if (!host || host.querySelector(".zg-star")) return null;
    var count = game.lastResult ? game.lastResult.stars : 0;
    host.textContent = "";
    host.appendChild(document.createTextNode("原始星级：" + count + " 星（"));
    var stars = [];
    for (var index = 0; index < 3; index += 1) {
      var earned = index < count;
      var star = element("span", "zg-star " + (earned ? "is-off" : "is-unearned"), earned ? "★" : "☆");
      host.appendChild(star);
      stars.push(star);
    }
    host.appendChild(document.createTextNode("）"));
    host.classList.add("zg-star-reveal");
    host.setAttribute("data-duration", String(DURATIONS.star));
    host.setAttribute("data-stars", String(count));
    if (reduced(game)) {
      stars.forEach(function (star) { if (star.classList.contains("is-off")) star.classList.replace("is-off", "is-lit"); });
      return host;
    }
    stars.filter(function (star) { return star.classList.contains("is-off"); }).forEach(function (star, index) {
      later(game, function () {
        star.classList.remove("is-off");
        star.classList.add("is-lit");
        sound("star", index);
      }, 300 + index * STAR_STEP_MS);
    });
    return host;
  }

  /* ---------- 接入：与其他模块相同的接缝 ---------- */
  function install(Game) {
    Game.before("mount", function () { currentGame = this; clearTimers(); });
    Game.before("destroy", function () {
      clearTimers();
      clearLayer(this);
      if (currentGame === this) currentGame = null;
    });
    /* 主菜单不承接庆祝（与成就提示行同一规则）；其余换屏只清掉未演完的金币飞行层，不打断正在进行的成就庆祝。 */
    Game.before("showMenu", function () { clearTimers(); clearLayer(this); });
    ["showMap", "showShop", "showArchive"].forEach(function (method) {
      Game.after(method, function () { appendHud(this, this.screen.querySelector(".zg-topbar")); });
    });
    Game.after("renderResult", function () {
      revealStars(this);
      revealDrop(this, this.screen.querySelector(".zg-drop-result"));
    });
    if (window.ZhiyuAchievements) {
      window.ZhiyuHooks.after(window.ZhiyuAchievements, "showHall", function () {
        if (currentGame) appendHud(currentGame, currentGame.screen.querySelector(".zg-topbar"));
      });
      /* 解锁判定返回新解锁的成就 id；成就模块在同一轮微任务里把提示行泵进当前屏幕，
         这里排在其后：有提示行的屏幕才承接庆祝，主菜单（提示行已被清空）自然不会出现庆祝层。 */
      window.ZhiyuHooks.after(window.ZhiyuAchievements, "evaluate", function (fresh) {
        var game = currentGame;
        if (!fresh || !fresh.length || !game || !game.root.isConnected) return;
        Promise.resolve().then(function () {
          if (game !== currentGame || !game.screen.querySelector(".zg-achievement-notice")) return;
          celebrate(game, fresh);
        });
      });
    }
    if (window.ZhiyuLabs) {
      window.ZhiyuHooks.after(window.ZhiyuLabs, "showHub", function () {
        if (currentGame) appendHud(currentGame, currentGame.screen.querySelector(".zg-topbar"));
      });
    }
  }

  window.ZhiyuFeedback = {
    install: install,
    durations: DURATIONS,
    appendHud: appendHud,
    celebrate: celebrate,
    revealStars: revealStars,
    revealDrop: revealDrop
  };
}());
