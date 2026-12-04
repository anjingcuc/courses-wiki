/* ============================================================
 * shop.js — PyQuestShop：集市（GDD §10）+ 关卡面板里的加星卡 + 标题栏 ×2 标记
 *
 * 道具目录、价格、持有上限、买卖与效果规则全在 PyQuestEconomy（economy.js 头注释）；
 * 本文件只做界面，不改任何档案字段。金币只经 Economy.buy → PyQuestCore.spendCoins 出入。
 *
 * ------------------------------------------------------------
 * 接缝（后续工单只依赖这里公开的东西）
 * ------------------------------------------------------------
 * 入口（不编辑 map.js / core.js 的既有方法）
 *   - hooks.after('showMap')：在 .pq-map__bar 追加 button[data-pq-shop-entry]「集市」→ game.showShop()
 *   - 主菜单「集市」（game.js）→ game.showShop('menu')：返回按钮回主菜单；默认返回地图
 *   - Game.prototype.showShop(returnTo)：从这里装到原型上（与 labs.js 同一接缝），屏幕名已登记 SCREEN_NAMES
 *
 * 集市屏幕 section.pq-screen.pq-shop[role=region][aria-label=集市][data-pq-shop]
 *   [data-pq-shop-balance]                 金币余额（与标题栏 HUD 同步）
 *   article.pq-shop__item[data-pq-item=<id>][role=listitem][data-pq-available]
 *     图标（道具 PyQuestArt.icon / 皮肤 PyQuestArt.skinSvg）、h3 名称、[data-pq-price]、
 *     [data-pq-owned=<n>]「持有 n / 上限」、效果说明 .pq-shop__effect（aria-describedby 目标）
 *   可购买的卡片：
 *     button[data-pq-buy=<id>]   aria-disabled="true" + 旁注 [data-pq-reason=<id>]「金币不足」/「已满」
 *                                （不设 disabled：键盘仍能聚焦读到原因；按下只给提示，不改档）
 *     button[data-pq-wear=skin-<key>]「穿戴」（已拥有且未穿戴）→ archive.activeSkin → PyQuestMap.refresh
 *     button[data-pq-arm=double-coin]「启用」（已拥有且未启用）→ archive.doubleArmed（消耗一张）
 *   货架（available:false）：.pq-shop__soon「即将开放」，没有购买按钮
 *   [data-pq-status] role=status（购买成功）/ [data-pq-alert] role=alert（拒绝原因）
 *
 * 加星卡（hooks.after('showLevelPanel')，不编辑 openLevelPanel）
 *   有试炼记录的关卡面板里，星级状态行下方 div.pq-shop__boost[data-pq-star-boost=<id>]：
 *     原始恰好 2 星且未补星 → button[data-pq-item="star-boost"]「使用加星卡」（没卡时 aria-disabled + 说明）；
 *     已补星 / 1 星 / 3 星 → 只给说明文字，不出按钮。成功后面板星标与地图节点同步为 3 星。
 *
 * 标题栏 ×2 标记：archive.doubleArmed 为真时在金币旁显示 span.pq-hud-double[data-pq-double-badge]；
 *   由 hooks.after('renderHud')（game.js 标题栏刷新）与 PyQuestTrial.onResult（结算消耗后）驱动。
 * ============================================================ */
(function () {
  "use strict";

  var Core = window.PyQuestCore;
  var Economy = window.PyQuestEconomy;
  var Art = window.PyQuestArt;
  if (!Core || !Economy) { console.error("[pyquest] core.js / economy.js 未加载"); return; }
  if (!Art) { console.error("[pyquest] art.js 未加载：集市需要图标与皮肤"); return; }

  function artIcon(name, className) {
    var svg = Art.icon(name, className);
    return svg || null;
  }
  function play(name) {
    var audio = window.PyQuestAudio;
    if (audio && typeof audio.play === "function") audio.play(name);
  }
  function tag(className, text) {
    return Core.element("span", "pq-shop__tag " + className, text);
  }

  /* ============================================================
   * 标题栏 ×2 标记（双倍金币卡已启用）
   * ============================================================ */

  function renderDoubleBadge(game) {
    var root = game && game.root;
    if (!root) return;
    var badge = root.querySelector("[data-pq-double-badge]");
    var armed = !!(game.state && game.state.doubleArmed);
    if (!armed) { if (badge) badge.remove(); return; }
    if (badge) return;
    var coins = root.querySelector("[data-pq-coins]");
    if (!coins || !coins.parentNode) return;
    badge = Core.element("span", "pq-hud-double", "×2");
    badge.setAttribute("data-pq-double-badge", "");
    badge.title = "双倍金币卡已启用：下一次试炼结算金币 ×2";
    badge.setAttribute("aria-label", badge.title);
    coins.parentNode.insertBefore(badge, coins.nextSibling);
  }
  Core.hooks.after("renderHud", renderDoubleBadge);
  // 结算把 earn 算成 0 时不会刷新标题栏，但双倍标记已被消耗：结算页建好后同步一次
  if (window.PyQuestTrial && typeof window.PyQuestTrial.onResult === "function") {
    window.PyQuestTrial.onResult(function (ctx) { if (ctx && ctx.game) renderDoubleBadge(ctx.game); });
  }

  /* ============================================================
   * 集市屏幕
   * ============================================================ */

  function setBalance(section, state) {
    var amount = section.querySelector("[data-pq-shop-balance]");
    if (amount) amount.textContent = String(state.coins);
  }

  // 卡片的可变部分：持有数 / 购买按钮可用性 / 旁注 / 穿戴 · 启用动作
  function renderCardState(game, item, card) {
    var state = game.state;
    var owned = Economy.countOf(state, item.id);
    var ownedEl = card.querySelector("[data-pq-owned]");
    if (ownedEl) {
      ownedEl.textContent = "持有 " + owned + " / " + item.cap;
      ownedEl.setAttribute("data-pq-owned", String(owned));
    }
    var buy = card.querySelector("[data-pq-buy]");
    var reason = card.querySelector("[data-pq-reason]");
    if (buy && reason) {
      var verdict = Economy.canBuy(state, item.id);
      buy.setAttribute("aria-disabled", verdict.ok ? "false" : "true");
      reason.textContent = verdict.ok ? ""
        : verdict.reason === "full" ? "已满"
        : verdict.reason === "coins" ? "金币不足"
        : verdict.message;
    }
    var extra = card.querySelector("[data-pq-extra]");
    if (!extra) return;
    Core.clear(extra);
    if (item.skin && owned > 0) {
      if (state.activeSkin === item.skin) extra.appendChild(tag("is-worn", "已穿戴"));
      else {
        var wear = Core.button("穿戴", "pq-btn pq-btn--sm");
        wear.setAttribute("data-pq-wear", item.id);
        wear.setAttribute("aria-describedby", "pq-shop-effect-" + item.id);
        wear.addEventListener("click", function () { wearSkin(game, item, card); });
        extra.appendChild(wear);
      }
    }
    if (item.id === "double-coin" && (owned > 0 || state.doubleArmed)) {
      if (state.doubleArmed) extra.appendChild(tag("is-armed", "已启用 · 下次试炼 ×2"));
      else {
        var arm = Core.button("启用", "pq-btn pq-btn--sm");
        arm.setAttribute("data-pq-arm", item.id);
        arm.setAttribute("aria-describedby", "pq-shop-effect-" + item.id);
        arm.addEventListener("click", function () { armDouble(game, item, card); });
        extra.appendChild(arm);
      }
    }
  }

  function purchase(game, item, card) {
    var result = Economy.buy(game.state, item.id);
    if (result.ok) {
      play("coin");
      game.setStatus("已购买 " + item.name + "（−" + result.coins + " 金币）");
      renderCardState(game, item, card);
      setBalance(game.screen.querySelector("[data-pq-shop]"), game.state);
    } else {
      play("error");
      game.setAlert(result.message);
    }
  }

  function wearSkin(game, item, card) {
    if (Economy.wearSkin(game.state, item.skin)) {
      play("unlock");
      game.setStatus("已穿戴 " + item.name + "，地图上的化身已换装");
      renderCardState(game, item, card);
      if (window.PyQuestMap && typeof window.PyQuestMap.refresh === "function") window.PyQuestMap.refresh(game);
    } else {
      play("error");
      game.setAlert("还没有这款皮肤，先购买再穿戴");
    }
  }

  function armDouble(game, item, card) {
    var result = Economy.armDouble(game.state);
    if (result.ok) {
      play("coin");
      game.setStatus(result.message);
      renderCardState(game, item, card);
      game.renderHud(); // 标题栏 ×2 标记（renderHud 钩子）
    } else {
      play("error");
      game.setAlert(result.message);
    }
  }

  function buildCard(game, item) {
    var card = Core.element("article", "pq-shop__item" + (item.available ? "" : " is-shelf") + (item.skin ? " is-skin" : ""));
    card.setAttribute("role", "listitem");
    card.setAttribute("data-pq-item", item.id);
    card.setAttribute("data-pq-available", item.available ? "true" : "false");
    var icon = item.skin ? Art.skinSvg(item.skin, "pq-shop__skin") : artIcon(item.id, "pq-shop__icon");
    if (icon) card.appendChild(icon);

    var row = Core.element("div", "pq-shop__row");
    row.appendChild(Core.element("h3", "pq-shop__name", item.name));
    var price = Core.element("span", "pq-shop__price");
    price.setAttribute("data-pq-price", String(item.price));
    var coin = artIcon("coin", "pq-shop__coin");
    if (coin) price.appendChild(coin);
    price.appendChild(document.createTextNode(String(item.price)));
    row.appendChild(price);
    card.appendChild(row);

    var owned = Core.element("span", "pq-shop__owned");
    owned.setAttribute("data-pq-owned", "0");
    card.appendChild(owned);
    card.appendChild(Core.element("p", "pq-shop__summary", item.summary));
    var effect = Core.element("p", "pq-shop__effect", item.effectNote);
    effect.id = "pq-shop-effect-" + item.id;
    card.appendChild(effect);
    if (item.assisted) card.appendChild(tag("is-assisted", "使用后记协助通关"));

    var foot = Core.element("div", "pq-shop__foot");
    if (!item.available) {
      foot.appendChild(Core.element("span", "pq-shop__soon", "即将开放"));
    } else {
      var buy = Core.button("购买", "pq-btn pq-btn--sm pq-btn--primary pq-shop__buy");
      buy.setAttribute("data-pq-buy", item.id);
      buy.setAttribute("aria-label", "购买 " + item.name + "（" + item.price + " 金币）");
      buy.addEventListener("click", function () { purchase(game, item, card); });
      foot.appendChild(buy);
      var reason = Core.element("span", "pq-shop__reason");
      reason.id = "pq-shop-reason-" + item.id;
      reason.setAttribute("data-pq-reason", item.id);
      foot.appendChild(reason);
      buy.setAttribute("aria-describedby", effect.id + " " + reason.id);
      foot.appendChild(Core.element("span", "pq-shop__extra")).setAttribute("data-pq-extra", "");
    }
    card.appendChild(foot);
    renderCardState(game, item, card);
    return card;
  }

  function buildGroup(game, title, note, items) {
    var group = Core.element("section", "pq-shop__group");
    var heading = Core.element("h3", "pq-shop__group-title pq-display", title);
    if (note) heading.appendChild(Core.element("span", "pq-shop__group-note", note));
    group.appendChild(heading);
    var grid = Core.element("div", "pq-shop__grid");
    grid.setAttribute("role", "list");
    grid.setAttribute("aria-label", title);
    items.forEach(function (item) { grid.appendChild(buildCard(game, item)); });
    group.appendChild(grid);
    return group;
  }

  function showShop(game, returnTo) {
    var state = game.state;
    var section = game.show("showShop", "集市", "shop");
    section.setAttribute("data-pq-shop", "");
    var head = Core.element("header", "pq-shop__head");
    head.appendChild(Core.element("h2", "pq-screen__title pq-display", "集市"));
    head.appendChild(Core.element("p", "pq-shop__lead", "价格固定、持有有上限；金币只能通过闯关获得，没有抽卡与折扣。"));
    head.appendChild(Core.button(returnTo === "menu" ? "返回主菜单" : "返回地图", "pq-btn pq-btn--ghost pq-btn--sm", function () {
      if (returnTo === "menu") game.showMenu(); else game.showMap();
    }));
    section.appendChild(head);
    if (!state) {
      section.appendChild(Core.element("p", "pq-screen__lead", "尚无冒险档案。开始游戏后即可用金币在集市购买道具。"));
      Core.hooks.runAfter("showShop", game);
      return section;
    }

    var balance = Core.element("div", "pq-shop__balance");
    balance.setAttribute("aria-label", "金币余额");
    var coin = artIcon("coin", "pq-shop__coin");
    if (coin) balance.appendChild(coin);
    var amount = Core.element("span", "pq-shop__amount", String(state.coins));
    amount.setAttribute("data-pq-shop-balance", "");
    balance.appendChild(amount);
    balance.appendChild(document.createTextNode("金币"));
    section.appendChild(balance);

    var items = Economy.CATALOG.filter(function (item) { return !item.skin; });
    var skins = Economy.CATALOG.filter(function (item) { return !!item.skin; });
    var body = Core.element("div", "pq-shop__body");
    body.appendChild(buildGroup(game, "道具", "辅助道具 · 一次性消耗", items));
    if (skins.length) body.appendChild(buildGroup(game, "皮肤", "化身外观 · 永久拥有 · 纯装饰", skins));
    section.appendChild(body);

    var status = Core.element("div", "pq-status");
    status.setAttribute("role", "status");
    status.setAttribute("aria-live", "polite");
    status.setAttribute("data-pq-status", "");
    var alert = Core.element("div", "pq-alert");
    alert.setAttribute("role", "alert");
    alert.setAttribute("data-pq-alert", "");
    section.appendChild(status);
    section.appendChild(alert);
    Core.hooks.runAfter("showShop", game);
    return section;
  }

  /* ============================================================
   * 加星卡（关卡面板；不编辑 openLevelPanel，只在 after 钩子里追加一块）
   * ============================================================ */

  var BOOST_HINT_ID = "pq-star-boost-hint";

  function explain(hint, text, tone) {
    hint.textContent = text;
    hint.classList.toggle("is-done", tone === "done");
    if (tone === "alert") hint.setAttribute("role", "alert"); else hint.removeAttribute("role");
  }

  // 补星成功后就地更新面板顶部的星标与状态文字（map.js 生成，这里只改值）
  function syncPanelStars(dialog, stars) {
    var marks = dialog.querySelectorAll(".pq-level__stars [data-pq-star]");
    for (var i = 0; i < marks.length; i++) marks[i].setAttribute("data-pq-star", i < stars ? "on" : "off");
    var status = dialog.querySelector(".pq-level__status");
    if (!status) return;
    for (var j = status.childNodes.length - 1; j >= 0; j--) {
      if (status.childNodes[j].nodeType === 3) status.removeChild(status.childNodes[j]); // 星标行是首个子节点，文字在后
    }
    status.appendChild(document.createTextNode((stars >= 3 ? "已精通" : "已通关") + " · " + stars + " 星" + (stars >= 3 ? "（地图三星）" : "")));
  }

  Core.hooks.after("showLevelPanel", function (ctx) {
    if (!ctx || !ctx.dialog || !ctx.game || !ctx.game.state) return;
    var game = ctx.game, id = ctx.id;
    var best = game.state.levels && game.state.levels[id] && game.state.levels[id].trial && game.state.levels[id].trial.best;
    if (!best || !(best.attempts > 0)) return; // 还没打过试炼：不提加星卡
    var box = Core.element("div", "pq-shop__boost");
    box.setAttribute("data-pq-star-boost", id);
    var hint = Core.element("p", "pq-shop__boost-hint");
    hint.id = BOOST_HINT_ID;
    box.appendChild(hint);
    if (best.stars === 2 && !best.starBoosted) {
      var cards = Economy.countOf(game.state, "star-boost");
      var btn = Core.button("使用加星卡", "pq-btn pq-btn--sm pq-btn--primary");
      btn.setAttribute("data-pq-item", "star-boost");
      btn.setAttribute("aria-describedby", hint.id);
      btn.setAttribute("aria-disabled", cards > 0 ? "false" : "true"); // 不设 disabled：键盘仍能聚焦读到原因
      explain(hint, cards > 0
        ? "原始 2 星 · 持有 " + cards + " 张加星卡：补到地图 3 星（每关一次，不改原始成绩）"
        : "没有加星卡（可在集市购买）");
      btn.addEventListener("click", function () {
        var result = Economy.applyStarBoost(game.state, id);
        if (!result.ok) { play("error"); explain(hint, result.message, "alert"); return; }
        play("star");
        box.removeChild(btn);
        explain(hint, result.message + " · 地图显示 3 星，原始成绩仍记 2 星", "done");
        syncPanelStars(ctx.dialog, 3);
        hint.tabIndex = -1;
        hint.focus(); // 按钮已移除：焦点留在说明上，键盘位置不丢
        if (window.PyQuestMap && typeof window.PyQuestMap.refresh === "function") window.PyQuestMap.refresh(game);
      });
      box.insertBefore(btn, hint);
    } else {
      explain(hint, best.starBoosted
        ? "已用加星卡补到 3 星（原始 " + best.stars + " 星）"
        : best.stars >= 3 ? "本关已是 3 星，无需加星卡" : "加星卡只对原始 2 星的关卡生效（本关原始 " + best.stars + " 星）",
        best.starBoosted ? "done" : "");
    }
    // 紧跟面板顶部的星级状态行：加星卡就作用在这三颗星上（也避免被弹窗底部的溢出遮住）
    var statusRow = ctx.dialog.querySelector(".pq-level__status");
    if (statusRow && statusRow.parentNode) statusRow.parentNode.insertBefore(box, statusRow.nextSibling);
  });

  var Game = window.PyQuestGame && window.PyQuestGame.Game;
  if (Game && typeof Game.prototype.showShop !== "function") {
    Game.prototype.showShop = function (returnTo) { return showShop(this, returnTo); };
  }

  // 地图工具条：「集市」（不加图标：.pq-map__bar 的图标数量由 #52 的测试约束）
  Core.hooks.after("showMap", function (game) {
    var bar = game.screen.querySelector(".pq-map__bar");
    if (!bar) return;
    var btn = Core.button("集市", "pq-btn pq-btn--ghost pq-btn--sm", function () { game.showShop(); });
    btn.setAttribute("data-pq-shop-entry", "");
    bar.appendChild(btn);
  });

  window.PyQuestShop = {
    show: showShop,
    renderDoubleBadge: renderDoubleBadge,
  };
})();
