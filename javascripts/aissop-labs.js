/* 《智域守望》实验室枢纽：稳定场景身份、持久种子顺序与幂等奖励；各实验模块在此注册并复用同一接缝。 */
(function () {
  "use strict";

  var LABS = [];
  var LAB_BY_ID = {};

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

  /* 与主入口相同的可保存伪随机；只在新建实验室记录时推进一次持久 rngState，并随同一次保存落盘。 */
  function nextRandom(state) {
    var value = (state.rngState >>> 0) || 1831565813;
    value ^= value << 13;
    value ^= value >>> 17;
    value ^= value << 5;
    state.rngState = value >>> 0;
    return state.rngState / 4294967296;
  }

  function shuffled(items, state) {
    var result = items.slice();
    for (var index = result.length - 1; index > 0; index -= 1) {
      var target = Math.floor(nextRandom(state) * (index + 1));
      var temporary = result[index];
      result[index] = result[target];
      result[target] = temporary;
    }
    return result;
  }

  /* 实验内部的派生顺序（如卡片池）只读该实验室的持久种子，不再推进冒险档案的随机状态。 */
  function seededShuffle(items, seed) {
    return shuffled(items, { rngState: (seed >>> 0) || 1831565813 });
  }

  function register(lab) {
    if (!lab || typeof lab.id !== "string" || !lab.id) throw new Error("实验室缺少稳定 ID。");
    if (LAB_BY_ID[lab.id]) throw new Error("实验室重复注册：" + lab.id);
    if (!Array.isArray(lab.scenes) || !lab.scenes.length) throw new Error("实验室缺少有限场景：" + lab.id);
    LABS.push(lab);
    LAB_BY_ID[lab.id] = lab;
    return lab;
  }

  function labById(labId) {
    return LAB_BY_ID[labId] || null;
  }

  function sceneById(lab, sceneId) {
    if (!lab) return null;
    return lab.scenes.filter(function (scene) { return scene.id === sceneId; })[0] || null;
  }

  function sceneIds(lab) {
    return lab.scenes.map(function (scene) { return scene.id; });
  }

  function isPermutation(order, ids) {
    if (!Array.isArray(order) || order.length !== ids.length) return false;
    var remaining = ids.slice();
    return order.every(function (id) {
      var index = remaining.indexOf(id);
      if (index < 0) return false;
      remaining.splice(index, 1);
      return true;
    });
  }

  function freshLab(lab, state) {
    var record = { completedScenes: [], bestResults: {}, attempts: {}, rewardClaimed: false, drafts: {} };
    nextRandom(state);
    record.seed = state.rngState >>> 0;
    record.sceneOrder = shuffled(sceneIds(lab), state);
    return record;
  }

  function getLab(state, labId) {
    var lab = labById(labId);
    if (!lab) return null;
    if (!isPlainObject(state.labs)) state.labs = {};
    var record = state.labs[labId];
    if (!isPlainObject(record)) record = state.labs[labId] = freshLab(lab, state);
    if (!Array.isArray(record.completedScenes)) record.completedScenes = [];
    if (!isPlainObject(record.bestResults)) record.bestResults = {};
    if (!isPlainObject(record.attempts)) record.attempts = {};
    if (!isPlainObject(record.drafts)) record.drafts = {};
    if (typeof record.rewardClaimed !== "boolean") record.rewardClaimed = record.completedScenes.length > 0;
    if (!isPermutation(record.sceneOrder, sceneIds(lab))) record.sceneOrder = shuffled(sceneIds(lab), state);
    if (!Number.isInteger(record.seed) || record.seed < 0 || record.seed > 4294967295) {
      record.seed = Math.floor(nextRandom(state) * 4294967296) >>> 0;
    }
    return record;
  }

  function ensureState(state) {
    if (!state) return state;
    LABS.forEach(function (lab) { getLab(state, lab.id); });
    return state;
  }

  function validateArchive(value) {
    function require(condition, message) {
      if (!condition) throw new Error(message || "实验档案结构无效，未修改当前进度。");
    }
    if (value.labs === undefined) return;
    require(isPlainObject(value.labs));
    LABS.forEach(function (lab) {
      var record = value.labs[lab.id];
      if (record === undefined) return;
      require(isPlainObject(record));
      require(Array.isArray(record.completedScenes));
      record.completedScenes.forEach(function (sceneId) {
        require(typeof sceneId === "string" && !!sceneById(lab, sceneId), "实验场景 ID 无效，未修改当前进度。");
      });
      require(new Set(record.completedScenes).size === record.completedScenes.length, "实验场景进度重复，未修改当前进度。");
      require(isPlainObject(record.bestResults));
      Object.keys(record.bestResults).forEach(function (sceneId) {
        require(!!sceneById(lab, sceneId), "实验场景 ID 无效，未修改当前进度。");
        require(record.completedScenes.indexOf(sceneId) >= 0, "实验最佳结果与完成进度不一致，未修改当前进度。");
        require(Number.isInteger(record.bestResults[sceneId]) && record.bestResults[sceneId] >= 1, "实验最佳结果无效，未修改当前进度。");
      });
      require(isPlainObject(record.attempts));
      Object.keys(record.attempts).forEach(function (sceneId) {
        require(!!sceneById(lab, sceneId), "实验场景 ID 无效，未修改当前进度。");
        require(Number.isInteger(record.attempts[sceneId]) && record.attempts[sceneId] >= 0, "实验尝试计数无效，未修改当前进度。");
      });
      require(typeof record.rewardClaimed === "boolean", "实验奖励状态无效，未修改当前进度。");
      require(record.rewardClaimed === (record.completedScenes.length > 0), "实验奖励状态与场景进度不一致，未修改当前进度。");
      if (record.sceneOrder !== undefined) require(isPermutation(record.sceneOrder, sceneIds(lab)), "实验场景顺序无效，未修改当前进度。");
      if (record.seed !== undefined) {
        require(Number.isInteger(record.seed) && record.seed >= 0 && record.seed <= 4294967295, "实验随机种子无效，未修改当前进度。");
      }
      if (record.drafts !== undefined) {
        require(isPlainObject(record.drafts), "实验草稿结构无效，未修改当前进度。");
        Object.keys(record.drafts).forEach(function (sceneId) {
          var scene = sceneById(lab, sceneId);
          require(!!scene, "实验场景 ID 无效，未修改当前进度。");
          if (typeof lab.validateDraft === "function") lab.validateDraft(scene, record.drafts[sceneId], record);
          else require(record.drafts[sceneId] === null, "实验草稿结构无效，未修改当前进度。");
        });
      }
    });
  }

  function recordAttempt(game, labId, sceneId) {
    var lab = getLab(game.state, labId);
    lab.attempts[sceneId] = (lab.attempts[sceneId] || 0) + 1;
    game.save();
    return lab.attempts[sceneId];
  }

  /* 奖励逻辑对所有实验一致：首通 50 已含首个场景，之后每个新场景 15，重复 0；金币与进度同次保存。 */
  function completeScene(game, labId, sceneId, attempts) {
    var lab = getLab(game.state, labId);
    var alreadyCompleted = lab.completedScenes.indexOf(sceneId) >= 0;
    var earned = 0;
    if (!alreadyCompleted) {
      earned = lab.rewardClaimed ? 15 : 50;
      lab.rewardClaimed = true;
      lab.completedScenes.push(sceneId);
    }
    lab.bestResults[sceneId] = lab.bestResults[sceneId] ? Math.min(lab.bestResults[sceneId], attempts) : attempts;
    lab.attempts[sceneId] = 0;
    delete lab.drafts[sceneId];
    game.state.coins = (game.state.coins || 0) + earned;
    /* 实验场景完成是明确的状态变更点（各实验成就）：落盘前派生，解锁提示在当前实验界面承接。 */
    if (!alreadyCompleted && window.ZhiyuAchievements) window.ZhiyuAchievements.evaluate(game.state);
    game.save();
    /* 金币反馈与音效只在实际入账时触发；重复完成保持安静。 */
    if (earned > 0) {
      if (typeof game.showCoinFeedback === "function") game.showCoinFeedback(earned);
      if (window.ZhiyuAudio) window.ZhiyuAudio.play("coin");
    }
    return { earned: earned, alreadyCompleted: alreadyCompleted };
  }

  function rewardText(result) {
    if (result.alreadyCompleted) return "重复完成 +0 金币";
    return result.earned === 50 ? "实验首通 +50 金币（已包含首个场景）" : "新场景首通 +15 金币";
  }

  function saveDraft(game, labId, sceneId, draft) {
    var lab = getLab(game.state, labId);
    if (draft === undefined || draft === null) delete lab.drafts[sceneId];
    else lab.drafts[sceneId] = draft;
    game.save();
  }

  function topbar(game, subtitle, backLabel, backHandler) {
    var bar = element("header", "zg-topbar");
    bar.appendChild(element("div", "zg-brand-small", "智域守望 // " + subtitle));
    bar.appendChild(button(backLabel, "", backHandler));
    return bar;
  }

  function showHub(game) {
    game.closeModal(false);
    game.clearScreen();
    ensureState(game.state);
    game.save();
    var screen = element("section", "zg-screen zg-labs zg-lab-hub");
    screen.setAttribute("role", "region");
    screen.setAttribute("aria-label", "实验室枢纽");
    screen.appendChild(topbar(game, "实验室", "返回地图", function () { game.showMap(); }));
    var heading = element("div", "zg-lab-heading");
    heading.appendChild(element("h2", "", "实验室枢纽"));
    heading.appendChild(element("p", "", "选择实验与场景，完成判定并查看解释。进度仅保存在本机冒险档案。"));
    heading.appendChild(element("strong", "zg-lab-balance", "金币：" + game.state.coins));
    screen.appendChild(heading);
    LABS.forEach(function (lab) {
      var record = getLab(game.state, lab.id);
      var card = element("article", "zg-lab-card");
      card.setAttribute("data-lab-id", lab.id);
      var cardHeading = element("div", "zg-lab-card-heading");
      cardHeading.appendChild(element("h3", "", lab.title));
      cardHeading.appendChild(element("strong", "zg-lab-progress", record.completedScenes.length + " / " + lab.scenes.length));
      card.appendChild(cardHeading);
      card.appendChild(element("p", "", lab.summary));
      var sceneList = element("div", "zg-lab-scene-list");
      record.sceneOrder.forEach(function (sceneId, index) {
        var scene = sceneById(lab, sceneId);
        var completed = record.completedScenes.indexOf(scene.id) >= 0;
        var inProgress = !completed && record.drafts[scene.id] !== undefined;
        var sceneButton = button("", "zg-lab-scene", function () { showScene(game, lab.id, scene.id); });
        sceneButton.setAttribute("data-scene-id", scene.id);
        sceneButton.appendChild(element("span", "zg-lab-scene-number", "场景 " + (index + 1)));
        sceneButton.appendChild(element("strong", "", scene.title));
        sceneButton.appendChild(element("span", completed ? "zg-lab-complete" : "zg-lab-incomplete", completed ? "已完成" : (inProgress ? "进行中" : "未完成")));
        sceneList.appendChild(sceneButton);
      });
      card.appendChild(sceneList);
      screen.appendChild(card);
    });
    game.screen.appendChild(screen);
    /* Esc 回到地图并把焦点交还给顶栏「实验室」；从场景 Esc 返回时焦点落回该场景按钮。 */
    if (typeof game.setEscape === "function") {
      game.setEscape(function () {
        game.showMap();
        game.queueFocus(function () {
          var entry = this.screen.querySelectorAll(".zg-topbar-actions button");
          for (var index = 0; index < entry.length; index += 1) {
            if (entry[index].textContent === "实验室") return entry[index];
          }
          return null;
        });
      });
    }
  }

  /* 「继续远征」的第三顺位：按注册顺序与枢纽展示顺序遍历全部实验草稿，恢复第一个未完成场景的草稿。 */
  function resume(game) {
    if (!game || !game.state) return false;
    ensureState(game.state);
    var found = null;
    LABS.some(function (lab) {
      var record = getLab(game.state, lab.id);
      record.sceneOrder.some(function (sceneId) {
        if (record.completedScenes.indexOf(sceneId) < 0 && record.drafts[sceneId] !== undefined) {
          found = { labId: lab.id, sceneId: sceneId };
          return true;
        }
        return false;
      });
      return !!found;
    });
    if (!found) return false;
    showScene(game, found.labId, found.sceneId);
    return true;
  }

  function showScene(game, labId, sceneId) {
    var lab = labById(labId);
    var scene = sceneById(lab, sceneId);
    if (!lab || !scene) {
      showHub(game);
      return;
    }
    lab.showScene(game, scene);
  }

  /* 场景公共框架：顶栏、标题、金币与挑战容器；完成与未通过的结果在此统一呈现并刷新金币。 */
  function sceneFrame(game, lab, scene) {
    game.closeModal(false);
    game.clearScreen();
    var screen = element("section", "zg-screen zg-labs zg-lab-scene-screen");
    screen.setAttribute("role", "region");
    screen.setAttribute("aria-label", lab.title);
    screen.setAttribute("data-lab-id", lab.id);
    screen.setAttribute("data-active-scene", scene.id);
    screen.appendChild(topbar(game, lab.title, "返回实验室", function () { showHub(game); }));
    var heading = element("div", "zg-lab-heading");
    heading.appendChild(element("h2", "", scene.title));
    var balance = element("strong", "zg-lab-balance", "金币：" + game.state.coins);
    heading.appendChild(balance);
    screen.appendChild(heading);
    var challenge = element("article", "zg-lab-challenge");
    challenge.appendChild(element("span", "zg-eyebrow", lab.eyebrow));
    var feedback = element("p", "zg-lab-feedback", "");
    var explanation = element("p", "zg-lab-explanation", "");
    /* Esc 返回枢纽并把焦点交还给本场景按钮，键盘用户不必重新定位。 */
    if (typeof game.setEscape === "function") {
      game.setEscape(function () {
        showHub(game);
        game.queueFocus(function () {
          return this.screen.querySelector("[data-lab-id='" + lab.id + "'] [data-scene-id='" + scene.id + "']");
        });
      });
    }
    return {
      screen: screen,
      challenge: challenge,
      feedback: feedback,
      explanation: explanation,
      finish: function (results) {
        var host = results || challenge;
        host.appendChild(feedback);
        host.appendChild(explanation);
        screen.appendChild(challenge);
        game.screen.appendChild(screen);
      },
      pass: function (result, message) {
        feedback.className = "zg-lab-feedback is-correct";
        feedback.setAttribute("role", "status");
        feedback.textContent = message + " · " + rewardText(result);
        balance.textContent = "金币：" + game.state.coins;
        if (window.ZhiyuAudio && !result.alreadyCompleted) window.ZhiyuAudio.play("success");
      },
      fail: function (message, hint) {
        feedback.className = "zg-lab-feedback is-wrong";
        feedback.setAttribute("role", "alert");
        feedback.textContent = message;
        explanation.textContent = hint;
        if (window.ZhiyuAudio) window.ZhiyuAudio.play("fail");
      }
    };
  }

  window.ZhiyuLabs = {
    register: register,
    ensureState: ensureState,
    validateArchive: validateArchive,
    showHub: showHub,
    showScene: showScene,
    resume: resume,
    getLab: getLab,
    recordAttempt: recordAttempt,
    completeScene: completeScene,
    rewardText: rewardText,
    saveDraft: saveDraft,
    sceneFrame: sceneFrame,
    seededShuffle: seededShuffle,
    element: element,
    button: button
  };
}());
