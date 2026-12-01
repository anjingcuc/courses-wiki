/* 《智域守望》荣耀殿堂：16 项成就全部由真实远征状态派生；徽章与称号在解锁时立即生效，金币只在殿堂一次性领取，不提供任何独家道具。 */
(function () {
  "use strict";

  /* 三个奖励层级：入门 30、实验或阶段 50、长期掌握 80（规格 §7 / §12）。 */
  var TIERS = {
    intro: { label: "入门", reward: 30 },
    stage: { label: "阶段", reward: 50 },
    lab: { label: "实验", reward: 50 },
    mastery: { label: "长期掌握", reward: 80 }
  };

  /* 五个实验的有限可枚举场景 ID（与各实验模块的稳定 ID 一致）；成就按集合而非数量判定，避免草稿或重复记录误判。 */
  var LAB_SCENES = {
    "file-signatures": ["sig-pe-as-jpg", "sig-zip-as-7z", "sig-pe-driver-sys"],
    "powershell-pipeline": ["ps-filter-names", "ps-redirect-append", "ps-merge-stderr"],
    "virtual-network": ["net-nat-outbound", "net-host-only-lab", "net-bridged-lan-peer"],
    "process-anomaly": ["proc-parent-child", "proc-file-write", "proc-privilege-diff"],
    "malware-static": ["mal-static-strings", "mal-autorun-run-keys", "mal-behavior-chain"]
  };

  var RIFT_TARGET = 5;
  var ANOMALY_TARGET = 5;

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

  function isPlainObject(value) {
    return !!value && typeof value === "object" && !Array.isArray(value);
  }

  /* 只读访问：没有关卡记录时返回 null，绝不像经济模块那样为档案节点生成关卡。 */
  function levelRecord(state, levelId) {
    var level = state && state.levels && state.levels[levelId];
    return isPlainObject(level) ? level : null;
  }

  function bestOf(state, levelId) {
    var level = levelRecord(state, levelId);
    return level && isPlainObject(level.best) ? level.best : null;
  }

  function isComplete(best) {
    return !!best && best.attempts > 0;
  }

  /* 原始 3 星：只看原始星级，协助通关也算；道具补星不改写原始星级，因此不计入。 */
  function originalThree(best) {
    return !!best && best.stars === 3;
  }

  /* 无协助原始 3 星：T07 之前的档案没有协助记录，既有最佳成绩即无协助记录（与经济模块的口径一致）。 */
  function unassistedStars(best) {
    if (!best) return 0;
    if (typeof best.unassistedStars === "number") return best.unassistedStars;
    return best.assisted ? 0 : (best.stars || 0);
  }

  /* 地图展示星级：原始星级与道具补星取大，允许补星计入群星归位。 */
  function displayStars(best) {
    if (!best) return 0;
    return Math.max(best.stars || 0, best.starBoosted ? 3 : 0);
  }

  function ratedLevels() {
    return window.ZhiyuCampaign.nodeOrder.filter(function (levelId) {
      return window.ZhiyuCampaign.get(levelId).kind !== "archive";
    });
  }

  function intelCompleted(state) {
    return ratedLevels().filter(function (levelId) {
      var level = levelRecord(state, levelId);
      return !!(level && level.intel && level.intel.completed);
    }).length;
  }

  function labCompletedScenes(state, labId) {
    var record = state && state.labs && state.labs[labId];
    var completed = isPlainObject(record) && Array.isArray(record.completedScenes) ? record.completedScenes : [];
    return LAB_SCENES[labId].filter(function (sceneId) { return completed.indexOf(sceneId) >= 0; }).length;
  }

  function mainlineCompleted(state) {
    return window.ZhiyuCampaign.order.filter(function (levelId) { return isComplete(bestOf(state, levelId)); }).length;
  }

  function mainlineDisplayThree(state) {
    return window.ZhiyuCampaign.order.filter(function (levelId) { return displayStars(bestOf(state, levelId)) >= 3; }).length;
  }

  function riftsCompleted(state) {
    return window.ZhiyuCampaign.order.filter(function (levelId) {
      var level = levelRecord(state, levelId);
      return !!(level && level.rift && level.rift.completed);
    }).length;
  }

  function anomaliesCompleted(state) {
    var section = state && state.anomaly;
    return isPlainObject(section) && Array.isArray(section.completed) ? section.completed.length : 0;
  }

  function archiveViewed(state) {
    return !!(state && state.legacyArchive && state.legacyArchive.viewed);
  }

  function stardustFound(state) {
    return !!(state && state.exploration && state.exploration.stardust);
  }

  /* 「任一即可」类成就：命中数超过 0 即解锁；进度文案仍展示命中数与候选总数。 */
  function anyOf(count, total, label) {
    return { current: count > 0 ? 1 : 0, target: 1, detail: label + " " + count + " / " + total + "（任一即可）" };
  }

  function ratedCount(state, predicate) {
    return ratedLevels().filter(function (levelId) { return predicate(bestOf(state, levelId)); }).length;
  }

  function labProgress(labId) {
    return function (state) {
      var done = labCompletedScenes(state, labId);
      return { current: done, target: LAB_SCENES[labId].length, detail: "已完成场景 " + done + " / " + LAB_SCENES[labId].length };
    };
  }

  var ACHIEVEMENTS = [
    {
      id: "first-decipher", name: "初次破译", title: "破译新手", glyph: "✦", tier: "intro", hidden: false,
      desc: "首次完成任一情报站的破译。",
      measure: function (state) { return anyOf(intelCompleted(state), ratedLevels().length, "已破译情报站"); }
    },
    {
      id: "terminal-awakening", name: "终端觉醒", title: "终端守望者", glyph: "◈", tier: "intro", hidden: false,
      desc: "完成终端裂谷试炼，任意星级即可。",
      measure: function (state) {
        var done = isComplete(bestOf(state, "terminal-rift"));
        return { current: done ? 1 : 0, target: 1, detail: "终端裂谷试炼：" + (done ? "已完成" : "未完成") };
      }
    },
    {
      id: "domain-watcher", name: "智域守望者", title: "智域守望者", glyph: "✧", tier: "mastery", hidden: false,
      desc: "完成全部 10 个主线试炼，任意星级即可。",
      measure: function (state) {
        var done = mainlineCompleted(state);
        var total = window.ZhiyuCampaign.order.length;
        return { current: done, target: total, detail: "主线试炼 " + done + " / " + total };
      }
    },
    {
      id: "spark-first", name: "星火初燃", title: "星火信使", glyph: "✶", tier: "intro", hidden: false,
      desc: "任一评星关卡首次取得原始 3 星；协助通关也算，道具补星不计。",
      measure: function (state) { return anyOf(ratedCount(state, originalThree), ratedLevels().length, "原始 3 星关卡"); }
    },
    {
      id: "perfect-sync", name: "完美同步", title: "同步大师", glyph: "◉", tier: "stage", hidden: false,
      desc: "首次取得完美通关：单次 10 / 10 且全程未使用解题卡或线索卡。",
      measure: function (state) { return anyOf(ratedCount(state, function (best) { return !!best && !!best.perfect; }), ratedLevels().length, "完美通关关卡"); }
    },
    {
      id: "pure-protocol", name: "纯净协议", title: "纯净协议者", glyph: "◇", tier: "intro", hidden: false,
      desc: "任一关卡在无解题卡、无线索卡的情况下取得原始 3 星；道具补星不计。",
      measure: function (state) { return anyOf(ratedCount(state, function (best) { return unassistedStars(best) >= 3; }), ratedLevels().length, "无协助原始 3 星关卡"); }
    },
    {
      id: "stars-aligned", name: "群星归位", title: "群星归位者", glyph: "★", tier: "mastery", hidden: false,
      desc: "全部 10 个主线节点地图展示 3 星；允许道具补星，原始成绩不受影响。",
      measure: function (state) {
        var done = mainlineDisplayThree(state);
        var total = window.ZhiyuCampaign.order.length;
        return { current: done, target: total, detail: "地图展示 3 星主线 " + done + " / " + total + "（允许道具补星）" };
      }
    },
    {
      id: "rift-walker", name: "裂隙行者", title: "裂隙行者", glyph: "▲", tier: "stage", hidden: false,
      desc: "完成 5 个不同主线节点的裂隙模式。",
      measure: function (state) {
        var done = riftsCompleted(state);
        return { current: done, target: RIFT_TARGET, detail: "已完成裂隙的主线 " + done + " / " + RIFT_TARGET };
      }
    },
    {
      id: "file-examiner", name: "文件鉴伪师", title: "文件鉴伪师", glyph: "▤", tier: "lab", hidden: false,
      desc: "完成文件签名鉴定所的全部场景。", measure: labProgress("file-signatures")
    },
    {
      id: "pipeline-tuner", name: "管线调律师", title: "管线调律师", glyph: "▦", tier: "lab", hidden: false,
      desc: "完成终端管线组装台的全部场景。", measure: labProgress("powershell-pipeline")
    },
    {
      id: "mirror-guardian", name: "镜像守护者", title: "镜像守护者", glyph: "⬡", tier: "lab", hidden: false,
      desc: "完成虚拟网络配置室的全部场景。", measure: labProgress("virtual-network")
    },
    {
      id: "sample-analyst", name: "样本剖析师", title: "样本剖析师", glyph: "⊗", tier: "lab", hidden: false,
      desc: "完成恶意代码静态分析台的全部场景。", measure: labProgress("malware-static")
    },
    {
      id: "process-hunter", name: "进程猎手", title: "进程猎手", glyph: "◎", tier: "lab", hidden: true,
      desc: "完成进程异常侦查站的全部场景。",
      teaser: "有一双眼睛始终盯着城市里最安静的角落，却从未被人认领。",
      measure: labProgress("process-anomaly")
    },
    {
      id: "anomaly-hunter", name: "异常猎手", title: "异常猎手", glyph: "⚑", tier: "stage", hidden: true,
      desc: "完成 5 个异常信号。",
      teaser: "有人一次次平息同样的骚动，直到它们不再是秘密。",
      measure: function (state) {
        var done = anomaliesCompleted(state);
        return { current: done, target: ANOMALY_TARGET, detail: "已平复异常信号 " + done + " / " + ANOMALY_TARGET };
      }
    },
    {
      id: "old-world-echo", name: "旧世回声", title: "旧世回声", glyph: "◧", tier: "stage", hidden: true,
      desc: "解锁并查看旧世界档案。",
      teaser: "在被遗忘的角落，旧日的声音仍在低声回响。",
      measure: function (state) {
        var viewed = archiveViewed(state);
        return { current: viewed ? 1 : 0, target: 1, detail: "旧世界档案：" + (viewed ? "已查阅" : "尚未查阅") };
      }
    },
    {
      id: "stardust-secret", name: "星尘秘闻", title: "星尘旅人", glyph: "✷", tier: "stage", hidden: true,
      desc: "发现浮空大陆地图中的原创交互彩蛋。",
      teaser: "传闻大陆的某处有光在低语，只有足够好奇的守望者才会驻足。",
      measure: function (state) {
        var found = stardustFound(state);
        return { current: found ? 1 : 0, target: 1, detail: "星尘秘闻：" + (found ? "已发现" : "未发现") };
      }
    }
  ];
  var BY_ID = {};
  ACHIEVEMENTS.forEach(function (achievement) { BY_ID[achievement.id] = achievement; });

  function isKnown(id) {
    return typeof id === "string" && Object.prototype.hasOwnProperty.call(BY_ID, id);
  }

  /* 解锁判定只读状态、不消耗随机数；新解锁的成就进入通知队列，由当前屏幕的接缝渲染。 */
  function evaluate(state) {
    var fresh = [];
    if (!state || !state.achievements) return fresh;
    ACHIEVEMENTS.forEach(function (achievement) {
      if (state.achievements.unlocked.indexOf(achievement.id) >= 0) return;
      var progress = achievement.measure(state);
      if (progress.current >= progress.target) {
        state.achievements.unlocked.push(achievement.id);
        fresh.push(achievement.id);
      }
    });
    if (fresh.length) {
      queue.push.apply(queue, fresh);
      schedulePump();
    }
    return fresh;
  }

  function ensureState(state) {
    if (!state) return state;
    if (!isPlainObject(state.achievements)) state.achievements = { unlocked: [], claimed: [] };
    if (!Array.isArray(state.achievements.unlocked)) state.achievements.unlocked = [];
    if (!Array.isArray(state.achievements.claimed)) state.achievements.claimed = [];
    state.achievements.unlocked = state.achievements.unlocked.filter(function (id, index, list) {
      return isKnown(id) && list.indexOf(id) === index;
    });
    state.achievements.claimed = state.achievements.claimed.filter(function (id, index, list) {
      return isKnown(id) && list.indexOf(id) === index && state.achievements.unlocked.indexOf(id) >= 0;
    });
    if (!isPlainObject(state.exploration)) state.exploration = { stardust: false };
    if (typeof state.exploration.stardust !== "boolean") state.exploration.stardust = false;
    evaluate(state);
    return state;
  }

  function validateExploration(value) {
    function require(condition) {
      if (!condition) throw new Error("探索记录无效，未修改当前进度。");
    }
    if (value.exploration === undefined) return;
    require(isPlainObject(value.exploration));
    require(typeof value.exploration.stardust === "boolean");
  }

  function validateArchive(value) {
    function require(condition, message) {
      if (!condition) throw new Error(message || "成就记录无效，未修改当前进度。");
    }
    validateExploration(value);
    if (!value || value.achievements === undefined) return value;
    var section = value.achievements;
    require(isPlainObject(section), "成就记录无效，未修改当前进度。");
    require(Array.isArray(section.unlocked) && section.unlocked.every(isKnown), "成就 ID 无效，未修改当前进度。");
    require(new Set(section.unlocked).size === section.unlocked.length, "成就解锁记录重复，未修改当前进度。");
    require(Array.isArray(section.claimed) && section.claimed.every(isKnown), "成就领取记录无效，未修改当前进度。");
    require(new Set(section.claimed).size === section.claimed.length, "成就领取记录重复，未修改当前进度。");
    require(section.claimed.every(function (id) { return section.unlocked.indexOf(id) >= 0; }), "领取记录引用了未解锁的成就，未修改当前进度。");
    /* 解锁记录必须与同一档案内的真实进度一致：导入不能凭空注入未由行为触发的成就。 */
    section.unlocked.forEach(function (id) {
      var progress = BY_ID[id].measure(value);
      require(progress.current >= progress.target, "成就解锁记录与远征进度不一致，未修改当前进度。");
    });
    return value;
  }

  /* 领取：每个成就只入账一次；重复点击、刷新或重新导入都已领取的成就都不会再发金币。 */
  function claim(state, id) {
    ensureState(state);
    var achievement = BY_ID[id];
    if (!achievement) return { ok: false, reason: "unknown" };
    if (state.achievements.unlocked.indexOf(id) < 0) return { ok: false, reason: "locked" };
    if (state.achievements.claimed.indexOf(id) >= 0) return { ok: false, reason: "claimed" };
    state.achievements.claimed.push(id);
    var reward = TIERS[achievement.tier].reward;
    state.coins = (state.coins || 0) + reward;
    return { ok: true, achievement: achievement, reward: reward, coins: state.coins };
  }

  function unclaimedCount(state) {
    if (!state || !state.achievements) return 0;
    return state.achievements.unlocked.length - state.achievements.claimed.length;
  }

  function currentTitle(state) {
    if (!state || !state.achievements || !state.achievements.unlocked.length) return "";
    return BY_ID[state.achievements.unlocked[state.achievements.unlocked.length - 1]].title;
  }

  function summaryText(state) {
    var unlocked = state && state.achievements ? state.achievements.unlocked.length : 0;
    var claimed = state && state.achievements ? state.achievements.claimed.length : 0;
    return "已解锁 " + unlocked + " / " + ACHIEVEMENTS.length + " · 待领取 " + (unlocked - claimed) + " 项 · 已领取 " + claimed + " 项";
  }

  /* ---------- 通知：新解锁的成就在当前屏幕顶部给出一条非阻塞提示 ---------- */

  var queue = [];
  var pumpScheduled = false;
  var currentGame = null;

  function schedulePump() {
    if (pumpScheduled) return;
    pumpScheduled = true;
    Promise.resolve().then(function () {
      pumpScheduled = false;
      pump();
    });
  }

  function buildNotice(ids) {
    var names = ids.map(function (id) {
      var achievement = BY_ID[id];
      return achievement.name + "（称号「" + achievement.title + "」· " + TIERS[achievement.tier].reward + " 金币）";
    });
    var notice = element("p", "zg-achievement-notice", "成就解锁：" + names.join("、") + "。徽章与称号已生效，可在荣耀殿堂一次性领取金币。");
    notice.setAttribute("data-achievements", ids.join(" "));
    notice.setAttribute("aria-live", "polite");
    return notice;
  }

  function pump() {
    if (!queue.length) return;
    var pending = queue.slice();
    queue.length = 0;
    var game = currentGame;
    if (!game || !game.root.isConnected || !game.screen) return;
    var screen = game.screen.firstElementChild;
    if (!screen) return;
    /* 同一屏幕接连解锁多项时合并为一条提示，而不是丢掉后到的解锁。 */
    var existing = screen.querySelector(".zg-achievement-notice");
    if (existing) {
      var merged = existing.getAttribute("data-achievements").split(" ").filter(Boolean);
      pending.forEach(function (id) { if (merged.indexOf(id) < 0) merged.push(id); });
      existing.parentNode.replaceChild(buildNotice(merged), existing);
      return;
    }
    var notice = buildNotice(pending);
    var anchor = screen.querySelector(".zg-drop-result") || screen.querySelector(".zg-result-summary") || screen.querySelector(".zg-map-notice") || screen.querySelector(".zg-map-caption") || screen.querySelector(".zg-topbar");
    if (anchor && anchor.parentNode) anchor.parentNode.insertBefore(notice, anchor.nextSibling);
    else screen.insertBefore(notice, screen.firstChild);
  }

  function discardNotices() {
    queue.length = 0;
  }

  /* ---------- 荣耀殿堂 ---------- */

  function badgeFor(achievement, state) {
    var lockedHidden = state === "locked" && achievement.hidden;
    var badge = element("span", "zg-achievement-badge is-" + achievement.tier + (lockedHidden ? " is-veiled" : ""), lockedHidden ? "？" : achievement.glyph);
    badge.setAttribute("aria-hidden", "true");
    return badge;
  }

  function buildCard(game, achievement) {
    var section = game.state.achievements;
    var unlocked = section.unlocked.indexOf(achievement.id) >= 0;
    var claimed = section.claimed.indexOf(achievement.id) >= 0;
    var state = claimed ? "claimed" : (unlocked ? "unlocked" : "locked");
    var reward = TIERS[achievement.tier].reward;
    var card = element("article", "zg-achievement is-" + state + (achievement.hidden ? " is-hidden" : " is-public"));
    card.setAttribute("data-achievement-id", achievement.id);
    card.setAttribute("data-achievement-state", state);
    card.setAttribute("data-achievement-visibility", achievement.hidden ? "hidden" : "public");
    card.setAttribute("data-achievement-tier", achievement.tier);
    card.setAttribute("aria-label", (achievement.hidden && !unlocked ? "隐藏成就" : achievement.name) + "·" + ({ locked: "未解锁", unlocked: "待领取", claimed: "已领取" })[state]);
    card.appendChild(badgeFor(achievement, state));
    var body = element("div", "zg-achievement-body");
    body.appendChild(element("h4", "zg-achievement-name", achievement.hidden && !unlocked ? "？？？" : achievement.name));
    if (achievement.hidden && !unlocked) {
      var teaser = element("p", "zg-achievement-desc zg-achievement-teaser", achievement.teaser);
      teaser.setAttribute("role", "note");
      body.appendChild(teaser);
    } else {
      body.appendChild(element("p", "zg-achievement-desc", achievement.desc));
    }
    if (!achievement.hidden || unlocked) {
      var progress = achievement.measure(game.state);
      var progressBox = element("p", "zg-achievement-progress");
      var ratio = Math.min(1, progress.current / progress.target);
      var bar = element("span", "zg-achievement-bar");
      bar.setAttribute("aria-hidden", "true");
      var fill = element("i", "", "");
      fill.style.width = Math.round(ratio * 100) + "%";
      bar.appendChild(fill);
      progressBox.appendChild(bar);
      progressBox.appendChild(element("span", "zg-achievement-progress-text", progress.detail));
      progressBox.setAttribute("data-progress-current", String(Math.min(progress.current, progress.target)));
      progressBox.setAttribute("data-progress-target", String(progress.target));
      body.appendChild(progressBox);
    }
    body.appendChild(element("p", "zg-achievement-tier", (achievement.hidden ? "隐藏成就 · " : "") + TIERS[achievement.tier].label + " · " + reward + " 金币"));
    if (unlocked) body.appendChild(element("p", "zg-achievement-title", "称号「" + achievement.title + "」"));
    if (unlocked && !claimed) {
      var claimButton = button("领取 " + achievement.name + " · " + reward + " 金币", "zg-primary zg-achievement-claim", function () {
        var outcome = claim(game.state, achievement.id);
        if (!outcome.ok) return;
        game.save();
        showHall(game, "已领取：" + achievement.name + " +" + outcome.reward + " 金币。");
        if (typeof game.showCoinFeedback === "function") game.showCoinFeedback(outcome.reward);
        if (window.ZhiyuAudio) window.ZhiyuAudio.play("coin");
      });
      body.appendChild(claimButton);
    } else if (claimed) {
      body.appendChild(element("p", "zg-achievement-claimed", "已领取 " + reward + " 金币"));
    }
    card.appendChild(body);
    return card;
  }

  function showHall(game, status) {
    game.closeModal(false);
    game.clearScreen();
    ensureState(game.state);
    var screen = element("section", "zg-screen zg-hall");
    screen.setAttribute("role", "region");
    screen.setAttribute("aria-label", "荣耀殿堂");
    var topbar = element("header", "zg-topbar");
    topbar.appendChild(element("div", "zg-brand-small", "智域守望 // 荣耀殿堂"));
    var actions = element("div", "zg-topbar-actions");
    actions.appendChild(button("返回地图", "", function () { game.showMap(); }));
    actions.appendChild(button("返回主菜单", "", function () { game.showMenu(); }));
    topbar.appendChild(actions);
    screen.appendChild(topbar);
    screen.appendChild(element("h2", "", "荣耀殿堂"));
    var title = currentTitle(game.state);
    screen.appendChild(element("p", "zg-hall-summary", summaryText(game.state) + (title ? " · 当前称号「" + title + "」" : "") + " · 金币：" + (game.state.coins || 0)));
    screen.appendChild(element("p", "zg-hall-note", "成就只由真实远征行为触发；徽章与称号在解锁时生效，金币在殿堂一次性领取，不提供独家道具。"));
    var statusBar = element("p", "zg-hall-status", status || "");
    statusBar.setAttribute("role", "status");
    screen.appendChild(statusBar);
    var groups = element("div", "zg-achievement-groups");
    [["公开成就", false], ["隐藏成就", true]].forEach(function (group) {
      var section = element("section", "zg-achievement-group");
      section.setAttribute("aria-label", group[0]);
      section.appendChild(element("h3", "", group[0]));
      var grid = element("div", "zg-achievement-grid" + (group[1] ? " is-hidden-grid" : ""));
      ACHIEVEMENTS.filter(function (achievement) { return achievement.hidden === group[1]; }).forEach(function (achievement) {
        grid.appendChild(buildCard(game, achievement));
      });
      section.appendChild(grid);
      groups.appendChild(section);
    });
    screen.appendChild(groups);
    game.screen.appendChild(screen);
    pump();
    /* Esc 返回地图并把焦点交还给顶栏「荣耀殿堂」入口。 */
    if (typeof game.setEscape === "function") {
      game.setEscape(function () {
        game.showMap();
        game.queueFocus(function () { return this.stage.querySelector(".zg-hall-entry") || this.topbarButton("荣耀殿堂"); });
      });
    }
  }

  function appendHallEntry(game, actions) {
    if (!actions || actions.querySelector(".zg-hall-entry")) return null;
    var count = unclaimedCount(game.state);
    var entry = button(count > 0 ? "荣耀殿堂 · " + count + " 项待领取" : "荣耀殿堂", "zg-hall-entry", function () { showHall(game); });
    /* 顶栏末位是「返回主菜单」：荣耀殿堂排在它之前，与补给站、实验室同一组。 */
    actions.insertBefore(entry, actions.lastChild);
    return entry;
  }

  function appendArchiveSummary(panel, state) {
    if (!state || !panel) return;
    ensureState(state);
    var title = currentTitle(state);
    panel.appendChild(element("p", "zg-achievements-archive", "成就：" + summaryText(state) + (title ? " · 称号「" + title + "」" : "")));
  }

  /* ---------- 星尘秘闻：地图原创交互彩蛋 ---------- */

  var STARDUST_LORE = [
    "浮空大陆最初并不悬浮。初代守望者在最后一次地基校准里，把三枚未能寄出的信号石抛向了天空——它们没有坠落，而是化作了始终停留在原地的星尘。",
    "后来的守望者靠这三点微光辨认回家的航向。城市一再改建，星尘却从未挪动分毫。",
    "收下这段秘闻吧。星尘会继续留在原地，提醒每一位守望者：信号从未消失，只是换了形态。"
  ];

  function markStardustFound(game) {
    ensureState(game.state);
    if (game.state.exploration.stardust) return false;
    game.state.exploration.stardust = true;
    game.save();
    return true;
  }

  function showStardust(game) {
    ensureState(game.state);
    var found = game.state.exploration.stardust;
    var collect = button(found ? "秘闻已收录" : "收下这段秘闻", "zg-primary", function () {
      markStardustFound(game);
      game.closeModal(false);
      game.showMap();
    });
    collect.disabled = found;
    var leave = button("稍后再看", "", function () { game.closeModal(); });
    game.openModal("星尘秘闻", STARDUST_LORE[0], [collect, leave], "星尘秘闻");
    var dialog = game.modal.querySelector(".zg-dialog");
    STARDUST_LORE.slice(1).forEach(function (line) {
      dialog.insertBefore(element("p", "zg-stardust-lore", line), dialog.querySelector(".zg-dialog-actions"));
    });
    if (found) dialog.insertBefore(element("p", "zg-stardust-lore", "这段秘闻已收录在荣耀殿堂。"), dialog.querySelector(".zg-dialog-actions"));
    /* 已收录时首按钮不可用，焦点改为落到「稍后再看」，键盘用户不会被留在遮罩之外。 */
    if (found) leave.focus();
  }

  function appendStardust(field, game) {
    if (!field || field.querySelector(".zg-stardust")) return;
    var egg = button("", "zg-stardust", function () { showStardust(game); });
    egg.setAttribute("aria-label", "微弱的星尘光点");
    egg.title = "似乎有什么在闪烁";
    egg.setAttribute("data-stardust", game.state.exploration && game.state.exploration.stardust ? "found" : "unfound");
    /* 三枚信号石化作的小星团：原创造型，落在数据维修带与详情面板之间的天空空隙，不与任何节点重叠。 */
    var cluster = element("span", "zg-stardust-cluster");
    [[14, 10, 5], [26, 20, 3], [18, 27, 2]].forEach(function (dot) {
      var spark = element("span", "zg-stardust-dot");
      spark.style.left = dot[0] + "px";
      spark.style.top = dot[1] + "px";
      spark.style.width = spark.style.height = dot[2] + "px";
      spark.setAttribute("aria-hidden", "true");
      cluster.appendChild(spark);
    });
    egg.appendChild(cluster);
    field.appendChild(egg);
  }

  /* ---------- 接入：与其他模块相同的接缝 ---------- */

  function install(Game) {
    var mount = Game.prototype.mount;
    Game.prototype.mount = function () {
      currentGame = this;
      return mount.apply(this, arguments);
    };
    var destroy = Game.prototype.destroy;
    Game.prototype.destroy = function () {
      if (currentGame === this) currentGame = null;
      discardNotices();
      return destroy.apply(this, arguments);
    };
    var showMap = Game.prototype.showMap;
    Game.prototype.showMap = function () {
      var result = showMap.apply(this, arguments);
      appendHallEntry(this, this.stage.querySelector(".zg-topbar-actions"));
      appendStardust(this.stage.querySelector(".zg-map-field"), this);
      pump();
      return result;
    };
    var renderResult = Game.prototype.renderResult;
    Game.prototype.renderResult = function () {
      var result = renderResult.apply(this, arguments);
      pump();
      return result;
    };
    var showMenu = Game.prototype.showMenu;
    Game.prototype.showMenu = function () {
      /* 主菜单不承接解锁提示；待领取数量由地图顶栏与冒险档案呈现。 */
      discardNotices();
      var result = showMenu.apply(this, arguments);
      var actions = this.screen.querySelector(".zg-menu-actions");
      if (actions && this.state) {
        var entry = button("荣耀殿堂", "", function () { showHall(this); }.bind(this));
        actions.insertBefore(entry, actions.children[Math.min(2, actions.children.length)]);
      }
      return result;
    };
    var showArchive = Game.prototype.showArchive;
    Game.prototype.showArchive = function () {
      var result = showArchive.apply(this, arguments);
      appendArchiveSummary(this.screen.querySelector(".zg-archive-panel"), this.state);
      return result;
    };
    var showHub = window.ZhiyuLabs.showHub;
    window.ZhiyuLabs.showHub = function (game) {
      var result = showHub.apply(this, arguments);
      pump();
      return result;
    };
  }

  window.ZhiyuAchievements = {
    install: install,
    ensureState: ensureState,
    validateArchive: validateArchive,
    evaluate: evaluate,
    claim: claim,
    unclaimedCount: unclaimedCount,
    showHall: showHall,
    achievements: ACHIEVEMENTS,
    tiers: TIERS,
    labScenes: LAB_SCENES,
    riftTarget: RIFT_TARGET,
    anomalyTarget: ANOMALY_TARGET
  };
}());
