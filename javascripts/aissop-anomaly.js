/* 《智域守望》异常信号：试炼或裂隙结算后以公开概率在已解锁区域生成唯一地图事件；奖励经统一掉落接缝入账。 */
(function () {
  "use strict";

  var SPAWN_CHANCE = 0.30;
  var COIN_SHARE = 0.70;
  var COIN_MIN = 15;
  var COIN_SPAN = 16;
  var KINDS = ["cache", "log", "process"];
  var KIND_NAMES = { cache: "数据缓存", log: "短日志谜题", process: "流氓进程事件" };
  var SOURCES = ["trial", "rift"];
  var ID_PATTERN = /^anm-[1-9][0-9]*-[0-9a-z]+$/;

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

  /* 与主入口、裂隙和掉落共用的可保存伪随机状态（xorshift32）。 */
  function nextRandom(state) {
    var value = (state.rngState >>> 0) || 1831565813;
    value ^= value << 13;
    value ^= value >>> 17;
    value ^= value << 5;
    state.rngState = value >>> 0;
    return state.rngState / 4294967296;
  }

  function freshSection() {
    return { active: null, completed: [], counter: 0 };
  }

  function validActive(active) {
    if (!active || typeof active !== "object" || Array.isArray(active)) return false;
    if (typeof active.id !== "string" || !ID_PATTERN.test(active.id)) return false;
    if (KINDS.indexOf(active.kind) < 0) return false;
    if (!window.ZhiyuCampaign.has(active.levelId)) return false;
    if (SOURCES.indexOf(active.source) < 0) return false;
    if (!Number.isInteger(active.seed) || active.seed < 0 || active.seed > 4294967295) return false;
    var reward = active.reward;
    if (!reward || typeof reward !== "object") return false;
    if (reward.type === "coins") return Number.isInteger(reward.amount) && reward.amount >= COIN_MIN && reward.amount < COIN_MIN + COIN_SPAN;
    return reward.type === "item";
  }

  function ensureState(state) {
    if (!state) return state;
    if (!state.anomaly || typeof state.anomaly !== "object" || Array.isArray(state.anomaly)) state.anomaly = freshSection();
    if (!Number.isInteger(state.anomaly.counter) || state.anomaly.counter < 0) state.anomaly.counter = 0;
    if (!Array.isArray(state.anomaly.completed)) state.anomaly.completed = [];
    var validIds = state.anomaly.completed.filter(function (id) {
      return typeof id === "string" && ID_PATTERN.test(id);
    });
    if (validIds.length !== state.anomaly.completed.length) state.anomaly.completed = validIds;
    if (state.anomaly.active !== null && state.anomaly.active !== undefined && !validActive(state.anomaly.active)) state.anomaly.active = null;
    return state;
  }

  function validateArchive(value) {
    function require(condition, message) {
      if (!condition) throw new Error(message || "异常信号档案无效，未修改当前进度。");
    }
    if (!value || value.anomaly === undefined) return value;
    var section = value.anomaly;
    require(section && typeof section === "object" && !Array.isArray(section));
    require(Number.isInteger(section.counter) && section.counter >= 0);
    require(Array.isArray(section.completed));
    require(section.completed.every(function (id) { return typeof id === "string" && ID_PATTERN.test(id); }));
    require(new Set(section.completed).size === section.completed.length);
    if (section.active === null || section.active === undefined) return value;
    require(validActive(section.active), "活动异常信号记录无效，未修改当前进度。");
    require(section.completed.indexOf(section.active.id) < 0, "已平复的异常信号不能再次激活，未修改当前进度。");
    return value;
  }

  /* 与主入口的节点解锁规则同形：顺序解锁、支线按 unlockAfter、旧世界档案需全部主线完成。 */
  function isUnlocked(state, levelId) {
    var level = window.ZhiyuCampaign.get(levelId);
    if (level.unlockAfterAllMainline) {
      return window.ZhiyuCampaign.order.every(function (mainlineId) {
        var best = window.ZhiyuEconomy.getLevel(state, mainlineId).best;
        return !!(best && best.attempts > 0);
      });
    }
    var previousId = level.unlockAfter || window.ZhiyuCampaign.previous(levelId);
    if (!previousId) return true;
    var previous = window.ZhiyuEconomy.getLevel(state, previousId).best;
    return !!(previous && previous.attempts > 0);
  }

  function unlockedLevels(state) {
    return window.ZhiyuCampaign.nodeOrder.filter(function (levelId) { return isUnlocked(state, levelId); });
  }

  /* 结算后的唯一生成入口：已有活动信号时不消耗随机数、不堆叠；否则以 30% 判定。 */
  function maybeSpawn(state, source) {
    ensureState(state);
    if (state.anomaly.active) return null;
    if (nextRandom(state) >= SPAWN_CHANCE) return null;
    var unlocked = unlockedLevels(state);
    var kind = KINDS[Math.floor(nextRandom(state) * KINDS.length)];
    var levelId = unlocked[Math.floor(nextRandom(state) * unlocked.length)];
    var reward;
    if (nextRandom(state) < COIN_SHARE) reward = { type: "coins", amount: COIN_MIN + Math.floor(nextRandom(state) * COIN_SPAN) };
    else reward = { type: "item" };
    var seed = Math.floor(nextRandom(state) * 4294967296);
    state.anomaly.counter += 1;
    var active = {
      id: "anm-" + state.anomaly.counter + "-" + seed.toString(36),
      kind: kind,
      levelId: levelId,
      source: source,
      seed: seed,
      reward: reward
    };
    state.anomaly.active = active;
    return active;
  }

  function label(active) {
    return "异常信号 · " + KIND_NAMES[active.kind] + " · " + window.ZhiyuCampaign.get(active.levelId).name;
  }

  function entryButton(game, active) {
    var node = button("", "zg-anomaly-entry zg-world", function () { game.showAnomaly(); });
    node.setAttribute("data-anomaly-id", active.id);
    node.setAttribute("data-anomaly-kind", active.kind);
    node.setAttribute("data-anomaly-level", active.levelId);
    node.setAttribute("aria-label", label(active));
    node.appendChild(element("span", "zg-anomaly-entry-icon", "!"));
    node.appendChild(element("span", "zg-anomaly-entry-text", "异常信号"));
    node.appendChild(element("span", "zg-anomaly-entry-kind", KIND_NAMES[active.kind]));
    return node;
  }

  /* 地图入口挂在异常所属节点上：三维模式下由投影层贴到浮岛之下（data-project-*），等距插画降级贴在剪影底部的落脚锚点，
     窄屏沿用节点下方的网格位置。 */
  function appendMapEntry(game) {
    var active = game.state && game.state.anomaly && game.state.anomaly.active;
    var field = game.stage.querySelector(".zg-map-field");
    if (!active || !field || field.querySelector(".zg-anomaly-entry")) return;
    var node = entryButton(game, active);
    node.setAttribute("data-project-level", active.levelId);
    node.setAttribute("data-project-anchor", "island-bottom");
    node.setAttribute("data-project-place", "below");
    var anchor = field.querySelector("[data-level-id='" + active.levelId + "']");
    if (anchor) {
      anchor.parentNode.insertBefore(node, anchor.nextSibling);
      var art = field.classList.contains("is-illustrated") ? window.ZhiyuMapIllustration : null;
      var foot = art && art.anchors[active.levelId] ? art.anchors[active.levelId].foot : null;
      if (foot) {
        node.style.left = (foot[0] / art.viewBox.width * 100) + "%";
        node.style.top = (foot[1] / art.viewBox.height * 100) + "%";
      } else {
        node.style.left = window.ZhiyuCampaign.get(active.levelId).position.left + "%";
        node.style.top = "calc(" + window.ZhiyuCampaign.get(active.levelId).position.top + "% + 124px)";
      }
    } else {
      field.appendChild(node);
    }
    /* 异常信号首次落到地图时给一次镜头冲击；同一异常在后续重绘中保持安静，减少动态效果时由地图句柄忽略。
       此时 Three.js 地图尚在异步挂载，冲击先登记为待播放特效，地图就绪后再兑现。 */
    if (game.anomalyImpactId !== active.id) {
      game.anomalyImpactId = active.id;
      if (game.mapFx) game.mapFx.shake();
      else game.pendingMapFx = (game.pendingMapFx || []).concat("shake");
    }
  }

  function appendResultNotice(screen, state) {
    var active = state && state.anomaly && state.anomaly.active;
    if (!active) return;
    var notice = element("p", "zg-anomaly-notice", "地图出现异常信号：" + KIND_NAMES[active.kind] + "（" + window.ZhiyuCampaign.get(active.levelId).name + "）。可随时前往，不会消失。");
    notice.setAttribute("role", "status");
    screen.appendChild(notice);
  }

  function appendArchive(panel, state) {
    if (!state) return;
    ensureState(state);
    var active = state.anomaly.active;
    panel.appendChild(element("p", "zg-anomaly-archive", "异常信号：" + (active ? "活动中 · " + KIND_NAMES[active.kind] : "无活动信号") + " · 已平复 " + state.anomaly.completed.length + " 个"));
  }

  /* 场景由事件种子确定性地生成：刷新、导入导出后题目一致，且不读取任何真实系统数据。 */
  function scenarioRandom(seed) {
    var local = { rngState: (seed >>> 0) || 1831565813 };
    return function () { return nextRandom(local); };
  }

  function pick(rand, list) {
    return list[Math.floor(rand() * list.length)];
  }

  function shuffledWith(rand, items) {
    var result = items.slice();
    for (var index = result.length - 1; index > 0; index -= 1) {
      var target = Math.floor(rand() * (index + 1));
      var temporary = result[index];
      result[index] = result[target];
      result[target] = temporary;
    }
    return result;
  }

  var CACHE_NOW = 960;
  var CACHE_KEYS = [
    "user:12:profile", "user:12:settings", "user:12:avatar",
    "user:34:profile", "user:34:settings",
    "session:9f3a", "session:c21e", "config:feature-flags"
  ];

  function buildCache(seed) {
    var rand = scenarioRandom(seed);
    var keys = shuffledWith(rand, CACHE_KEYS).slice(0, 6);
    var others = keys.filter(function (key) { return key.indexOf("user:12:") !== 0; });
    var expired = shuffledWith(rand, others).slice(0, 2);
    return {
      now: CACHE_NOW,
      incident: "账号 user:12 的资料刚刚更新，其派生缓存必须失效；同时逻辑时钟已到 tick " + CACHE_NOW + "，到期条目也必须一并清除。有效条目误删会导致回源压力，遗漏则继续读到陈旧数据。",
      entries: keys.map(function (key) {
        var isExpired = expired.indexOf(key) >= 0;
        return {
          key: key,
          expiresAt: isExpired ? CACHE_NOW - Math.floor(rand() * 60) : CACHE_NOW + 40 + Math.floor(rand() * 180)
        };
      }).map(function (entry) {
        entry.stale = entry.key.indexOf("user:12:") === 0 || entry.expiresAt <= CACHE_NOW;
        return entry;
      })
    };
  }

  var LOG_ACCOUNTS = ["wchen", "lwei", "zshen", "ops-runner"];
  var LOG_ATTACKER_PREFIX = "203.0.113.";
  var LOG_OFFICE_PREFIX = "10.20.16.";

  function buildLog(seed) {
    var rand = scenarioRandom(seed);
    var target = pick(rand, LOG_ACCOUNTS);
    var attacker = LOG_ATTACKER_PREFIX + (40 + Math.floor(rand() * 80));
    var office = LOG_OFFICE_PREFIX + (10 + Math.floor(rand() * 60));
    var start = 1 + Math.floor(rand() * 3);
    var minute = 14 + Math.floor(rand() * 20);
    var lines = [];
    for (var index = 0; index < 8; index += 1) {
      var inBurst = index >= start && index < start + 4;
      var line = {
        n: index + 1,
        time: "22:" + String(minute + index).padStart(2, "0"),
        account: inBurst ? target : pick(rand, LOG_ACCOUNTS),
        host: inBurst ? attacker : office,
        event: inBurst && index < start + 3 ? "登录失败" : "登录成功"
      };
      lines.push(line);
    }
    return {
      incident: "网关返回一段 8 行的认证日志。攻击者对某个账号连续尝试失败后，终于从同一地址成功登录；请标出标志该账号被攻破的那一行，并指出被攻击的账号。",
      breachLine: start + 4,
      target: target,
      lines: lines
    };
  }

  var PROCESS_BASE = [
    { pid: 4, name: "smss.exe", parent: "—", user: "SYSTEM", sig: "已验证", path: "C:\\Windows\\System32" },
    { pid: 300, name: "wininit.exe", parent: 4, user: "SYSTEM", sig: "已验证", path: "C:\\Windows\\System32" },
    { pid: 480, name: "services.exe", parent: 300, user: "SYSTEM", sig: "已验证", path: "C:\\Windows\\System32" },
    { pid: 1024, name: "svchost.exe", parent: 480, user: "SYSTEM", sig: "已验证", path: "C:\\Windows\\System32" },
    { pid: 1356, name: "spoolsv.exe", parent: 480, user: "SYSTEM", sig: "已验证", path: "C:\\Windows\\System32" },
    { pid: 2100, name: "explorer.exe", parent: 480, user: "PLAYER\\warden", sig: "已验证", path: "C:\\Windows" },
    { pid: 3388, name: "chrome.exe", parent: 2100, user: "PLAYER\\warden", sig: "已验证", path: "C:\\Program Files\\Google\\Chrome" }
  ];
  var ROGUE_NAMES = ["svch0st.exe", "exp1orer.exe", "chr0me.exe", "spoolsv0.exe"];
  var ROGUE_PIDS = [2864, 4096, 5172, 6388];
  var SAFE_ACTION = "隔离该进程并保留日志，不运行其文件";
  var UNSAFE_ACTIONS = ["双击运行该文件以确认行为", "结束所有同名进程并删除系统目录文件"];

  function buildProcess(seed) {
    var rand = scenarioRandom(seed);
    var rogue = {
      pid: pick(rand, ROGUE_PIDS),
      name: pick(rand, ROGUE_NAMES),
      parent: 2100,
      user: "PLAYER\\warden",
      sig: "未验证",
      path: "C:\\Users\\warden\\AppData\\Local\\Temp"
    };
    var rows = PROCESS_BASE.concat([rogue]).sort(function (a, b) { return a.pid - b.pid; });
    return {
      incident: "进程高塔捕获一份模拟进程表：其中一个是伪装成系统组件的流氓进程，签名未验证且位于用户临时目录。请标出它，并选择安全的处置动作。本事件不会读取真实系统进程，也不会执行任何命令。",
      roguePid: rogue.pid,
      actions: shuffledWith(rand, [SAFE_ACTION].concat(UNSAFE_ACTIONS)),
      rows: rows
    };
  }

  function buildScenario(active) {
    if (active.kind === "cache") return buildCache(active.seed);
    if (active.kind === "log") return buildLog(active.seed);
    return buildProcess(active.seed);
  }

  function radio(name, value, label, className, text) {
    var wrapper = element("label", className);
    var input = document.createElement("input");
    input.type = "radio";
    input.name = name;
    input.value = value;
    input.setAttribute("aria-label", label);
    wrapper.appendChild(input);
    if (text) wrapper.appendChild(text);
    return wrapper;
  }

  function fieldset(labelText) {
    var box = document.createElement("fieldset");
    box.className = "zg-anomaly-panel";
    box.setAttribute("aria-label", labelText);
    box.appendChild(element("legend", "", labelText));
    return box;
  }

  function renderCache(screen, scenario) {
    screen.appendChild(element("p", "zg-anomaly-meta", "当前逻辑时钟 tick " + scenario.now));
    var box = fieldset("选择需要清除的缓存条目");
    var list = element("div", "zg-anomaly-cache-list");
    scenario.entries.forEach(function (entry) {
      var row = element("label", "zg-anomaly-cache-item");
      var input = document.createElement("input");
      input.type = "checkbox";
      input.setAttribute("aria-label", "清除缓存 " + entry.key);
      input.value = entry.key;
      row.appendChild(input);
      row.appendChild(element("code", "", entry.key));
      row.appendChild(element("span", "", "到期 tick " + entry.expiresAt));
      list.appendChild(row);
    });
    box.appendChild(list);
    screen.appendChild(box);
    return "清除所选缓存";
  }

  function renderLog(screen, scenario) {
    var box = fieldset("标出账号被攻破的那一行");
    var list = element("div", "zg-anomaly-log");
    scenario.lines.forEach(function (line) {
      var row = radio("anomaly-line", String(line.n), "第 " + line.n + " 行 " + line.time + " " + line.account + " @ " + line.host + " " + line.event, "zg-anomaly-log-line");
      row.appendChild(element("span", "zg-anomaly-log-number", String(line.n)));
      row.appendChild(element("span", "zg-anomaly-log-time", line.time));
      var text = element("span", "zg-anomaly-log-text");
      text.appendChild(element("b", "zg-anomaly-log-account", line.account));
      text.appendChild(document.createTextNode(" @ " + line.host + " · "));
      text.appendChild(element("em", "zg-anomaly-log-event", line.event));
      row.appendChild(text);
      list.appendChild(row);
    });
    box.appendChild(list);
    screen.appendChild(box);
    var accounts = fieldset("被攻击的账号");
    LOG_ACCOUNTS.forEach(function (account) {
      accounts.appendChild(radio("anomaly-account", account, account, "zg-option", element("span", "zg-option-text", account)));
    });
    screen.appendChild(accounts);
    return "提交判定";
  }

  function renderProcess(screen, scenario) {
    var box = fieldset("标出流氓进程");
    var table = element("table", "zg-anomaly-process-table");
    var head = element("thead");
    var headRow = element("tr");
    ["选择", "PID", "进程", "父进程", "用户", "签名", "路径"].forEach(function (title) { headRow.appendChild(element("th", "", title)); });
    head.appendChild(headRow);
    table.appendChild(head);
    var body = element("tbody");
    scenario.rows.forEach(function (row) {
      var tr = element("tr");
      var selectCell = element("td");
      selectCell.appendChild(radio("anomaly-process", String(row.pid), "进程 " + row.name + " PID " + row.pid, "").firstChild);
      tr.appendChild(selectCell);
      tr.appendChild(element("td", "", String(row.pid)));
      tr.appendChild(element("td", "", row.name));
      tr.appendChild(element("td", "", String(row.parent)));
      tr.appendChild(element("td", "", row.user));
      tr.appendChild(element("td", "", row.sig));
      tr.appendChild(element("td", "", row.path));
      body.appendChild(tr);
    });
    table.appendChild(body);
    box.appendChild(table);
    screen.appendChild(box);
    var actions = fieldset("选择处置动作");
    scenario.actions.forEach(function (action) {
      actions.appendChild(radio("anomaly-action", action, action, "zg-option", element("span", "zg-option-text", action)));
    });
    screen.appendChild(actions);
    return "执行处置";
  }

  function readAnswer(screen, kind) {
    if (kind === "cache") {
      return Array.prototype.map.call(screen.querySelectorAll(".zg-anomaly-cache-item input"), function (input) {
        return { key: input.value, flush: input.checked };
      });
    }
    if (kind === "log") {
      var line = screen.querySelector("input[name='anomaly-line']:checked");
      var account = screen.querySelector("input[name='anomaly-account']:checked");
      return { line: line ? Number(line.value) : null, account: account ? account.value : null };
    }
    var process = screen.querySelector("input[name='anomaly-process']:checked");
    var action = screen.querySelector("input[name='anomaly-action']:checked");
    return { pid: process ? Number(process.value) : null, action: action ? action.value : null };
  }

  function judge(kind, scenario, answer) {
    if (kind === "cache") {
      var staleByKey = {};
      scenario.entries.forEach(function (entry) { staleByKey[entry.key] = entry.stale; });
      var marked = answer.filter(function (entry) { return entry.flush; });
      if (!marked.length) return { correct: false, message: "尚未选择任何缓存条目。" };
      var wronglyFlushed = marked.filter(function (entry) { return !staleByKey[entry.key]; }).length;
      var missedStale = answer.filter(function (entry) { return staleByKey[entry.key] && !entry.flush; }).length;
      if (wronglyFlushed || missedStale) return { correct: false, message: "缓存判定未通过：" + (missedStale ? "有 " + missedStale + " 条需要清除的条目被遗漏；" : "") + (wronglyFlushed ? "有 " + wronglyFlushed + " 条仍然有效的条目被误选。" : "") + "请重新核对账号前缀与到期 tick。" };
      return { correct: true, message: "陈旧缓存已全部清除，有效条目保持命中。" };
    }
    if (kind === "log") {
      if (answer.line === null || answer.account === null) return { correct: false, message: "请先标出一行日志并选择被攻击的账号。" };
      if (answer.line !== scenario.breachLine || answer.account !== scenario.target) return { correct: false, message: "判定未通过：请核对连续失败之后的首次成功来自哪个地址、属于哪个账号。" };
      return { correct: true, message: "已定位攻破点：第 " + scenario.breachLine + " 行，账号 " + scenario.target + "。" };
    }
    if (answer.pid === null || answer.action === null) return { correct: false, message: "请先标出一个进程并选择处置动作。" };
    if (answer.pid !== scenario.roguePid || answer.action !== SAFE_ACTION) return { correct: false, message: "处置未通过：流氓进程的签名与路径是关键线索；任何运行样本或批量删除的做法都不安全。" };
    return { correct: true, message: "流氓进程 " + scenario.roguePid + " 已隔离，日志已保留，未运行任何文件。" };
  }

  /* 平复入账：按事件 ID 一次性结算；金币直接入账，道具经统一掉落接缝执行未满品类重抽与待领取，绝不转换金币。 */
  function settle(game, answer) {
    ensureState(game.state);
    var active = game.state.anomaly.active;
    if (!active) return { ok: false, reason: "not-active", message: "该异常信号已平复，未重复入账。" };
    var verdict = judge(active.kind, buildScenario(active), answer);
    if (!verdict.correct) return { ok: false, reason: "incorrect", message: verdict.message };
    game.state.anomaly.active = null;
    game.state.anomaly.completed.push(active.id);
    var reward;
    if (active.reward.type === "coins") {
      game.state.coins = (game.state.coins || 0) + active.reward.amount;
      reward = { type: "coins", amount: active.reward.amount, text: "金币 +" + active.reward.amount, note: "异常奖励独立于试炼掉落，不受双倍核心影响。" };
    } else {
      /* 待领取 id 由掉落模块按 attemptId 派生；异常使用独立命名空间，绝不与试炼 attemptId 撞号。 */
      var settlement = window.ZhiyuDrop.grantItem(game.state, null, { attemptId: "anomaly-" + active.id });
      reward = {
        type: "item",
        item: settlement.drop,
        status: settlement.dropStatus,
        text: "获得道具：" + (settlement.drop && settlement.drop.name),
        note: settlement.dropStatus === "inventory" ? (settlement.drop && settlement.drop.redrawn ? "原品类已满，已重抽其他未满品类并放入库存。" : "已放入库存。") : "对应品类已满，已进入待领取列表；腾出空间后领取，不转换金币。"
      };
    }
    /* 平复异常信号是明确的状态变更点（异常猎手成就）：落盘前派生。 */
    if (window.ZhiyuAchievements) window.ZhiyuAchievements.evaluate(game.state);
    game.save();
    if (reward.type === "coins") {
      if (typeof game.showCoinFeedback === "function") game.showCoinFeedback(reward.amount);
      if (window.ZhiyuAudio) window.ZhiyuAudio.play("coin");
    }
    return { ok: true, active: active, reward: reward, message: verdict.message };
  }

  /* Esc 等同于「返回地图」，焦点交还给地图上的异常入口。 */
  function escapeToMap(game, active) {
    if (typeof game.setEscape !== "function") return;
    game.setEscape(function () {
      game.showMap();
      game.queueFocus(function () {
        return this.stage.querySelector(".zg-anomaly-entry") || this.stage.querySelector("[data-level-id='" + active.levelId + "']");
      });
    });
  }

  function showAnomaly(game) {
    game.closeModal(false);
    game.clearScreen();
    ensureState(game.state);
    var active = game.state && game.state.anomaly && game.state.anomaly.active;
    if (!active) {
      game.showMap();
      return;
    }
    escapeToMap(game, active);
    var level = window.ZhiyuCampaign.get(active.levelId);
    var screen = element("section", "zg-screen zg-anomaly");
    screen.setAttribute("role", "region");
    screen.setAttribute("aria-label", "异常信号");
    var topbar = element("header", "zg-topbar");
    topbar.appendChild(element("div", "zg-brand-small", "智域守望 // 异常信号"));
    topbar.appendChild(button("返回地图", "", function () { game.showMap(); }));
    screen.appendChild(topbar);
    screen.appendChild(element("div", "zg-eyebrow", level.name + " // 可选事件 // 不随时间消失"));
    screen.appendChild(element("h2", "", KIND_NAMES[active.kind]));
    screen.appendChild(element("p", "zg-anomaly-safety", "安全模拟：以下缓存、日志与进程表均为虚构数据；本事件不会读取真实文件、进程或日志，也不会执行任何命令。"));
    var scenario = buildScenario(active);
    var brief = element("div", "zg-anomaly-brief");
    brief.setAttribute("role", "group");
    brief.setAttribute("aria-label", "事件简报");
    brief.appendChild(element("p", "", scenario.incident));
    brief.appendChild(element("p", "", "完成条件：判定全部正确即平复；可反复尝试，没有时间限制，也没有错过惩罚。"));
    screen.appendChild(brief);
    var submitLabel = active.kind === "cache" ? renderCache(screen, scenario) : active.kind === "log" ? renderLog(screen, scenario) : renderProcess(screen, scenario);
    var actions = element("div", "zg-anomaly-actions");
    var status = element("p", "zg-anomaly-status", "");
    status.setAttribute("role", "status");
    status.setAttribute("aria-label", "异常判定结果");
    actions.appendChild(button(submitLabel, "zg-primary", function () {
      var outcome = settle(game, readAnswer(screen, active.kind));
      if (!outcome.ok && outcome.reason === "not-active") return;
      if (!outcome.ok) {
        status.textContent = outcome.message;
        status.setAttribute("role", "alert");
        return;
      }
      renderSettled(game, outcome);
    }));
    actions.appendChild(status);
    screen.appendChild(actions);
    game.screen.appendChild(screen);
  }

  function renderSettled(game, outcome) {
    game.clearScreen();
    var screen = element("section", "zg-screen zg-anomaly zg-anomaly-settled");
    screen.setAttribute("role", "region");
    screen.setAttribute("aria-label", "异常信号");
    screen.setAttribute("aria-live", "polite");
    var level = window.ZhiyuCampaign.get(outcome.active.levelId);
    var topbar = element("header", "zg-topbar");
    topbar.appendChild(element("div", "zg-brand-small", "智域守望 // 异常信号"));
    screen.appendChild(topbar);
    screen.appendChild(element("div", "zg-eyebrow", level.name + " // 信号已恢复"));
    screen.appendChild(element("h2", "", KIND_NAMES[outcome.active.kind] + " · 已平复"));
    var status = element("p", "zg-anomaly-status", "异常已平复。" + outcome.message);
    status.setAttribute("role", "status");
    screen.appendChild(status);
    var reward = element("div", "zg-anomaly-reward");
    reward.setAttribute("role", "group");
    reward.setAttribute("aria-label", "异常奖励");
    reward.appendChild(element("span", "", outcome.reward.text));
    reward.appendChild(element("p", "", outcome.reward.note));
    screen.appendChild(reward);
    var actions = element("div", "zg-anomaly-actions");
    actions.appendChild(button("返回地图", "zg-primary", function () { game.showMap(); }));
    screen.appendChild(actions);
    game.screen.appendChild(screen);
    /* 道具奖励的揭示层（光柱、悬浮、品质描边）由反馈模块负责：直接传入结算得到的道具对象与去向；
       它缺席时奖励文字照常呈现。 */
    if (outcome.reward.type !== "coins" && window.ZhiyuFeedback && window.ZhiyuFeedback.revealDrop) {
      window.ZhiyuFeedback.revealDrop(game, reward, outcome.reward.item, outcome.reward.status);
    }
    escapeToMap(game, outcome.active);
  }

  function install(Game) {
    Game.prototype.showAnomaly = function () { showAnomaly(this); };
    window.ZhiyuHooks.after(window.ZhiyuEconomy, "settleTrial", function (result, args) {
      if (result && !result.duplicate) maybeSpawn(args[0], "trial");
    });
    /* 口径裁决：只有真正完成的裂隙才掷异常判定。放弃或信号中断的裂隙没有结算成果，若也掷 30%，
       玩家可以「开局→放弃」零成本反复刷异常金币；这里复用裂隙自身的 completed 标记，不另立判定。 */
    if (window.ZhiyuRift) {
      window.ZhiyuHooks.after(window.ZhiyuRift, "resolveDrop", function (result, args) {
        var context = args[0];
        if (context && context.completed && context.state) maybeSpawn(context.state, "rift");
      });
    }
    Game.after("showMap", function () { appendMapEntry(this); });
    Game.after("renderResult", function () {
      var screen = this.screen.querySelector(".zg-result");
      if (screen) appendResultNotice(screen, this.state);
    });
    Game.after("showArchive", function () {
      var panel = this.screen.querySelector(".zg-archive-panel");
      if (panel) appendArchive(panel, this.state);
    });
  }

  window.ZhiyuAnomaly = {
    install: install,
    ensureState: ensureState,
    validateArchive: validateArchive,
    maybeSpawn: maybeSpawn,
    spawnChance: SPAWN_CHANCE,
    coinShare: COIN_SHARE,
    kinds: KINDS,
    kindNames: KIND_NAMES
  };
}());
