/* 《智域守望》首次引导：约 30 秒三步（选中首节点 → 识别情报站与试炼 → 完成一次模拟选择并看到金币反馈），可跳过，可从设置重播。 */
(function () {
  "use strict";

  var STEP_COUNT = 3;
  var FIRST_NODE = "terminal-rift";
  /* 模拟选择只是体验金币反馈的预览：不入账、不改任何关卡或经济状态。 */
  var MOCK = {
    question: "信号判定（模拟）：命令行界面的英文缩写是？",
    choices: [
      { id: "cli", label: "CLI", correct: true },
      { id: "gui", label: "GUI", correct: false }
    ],
    wrong: "回答错误。模拟选择不扣分、不发金币，再试一次。",
    right: "回答正确。真实试炼结算时，金币会像这样在右上角反馈。"
  };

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

  function isActive(game) {
    return !!(game && game.state && game.state.onboarding && !game.state.onboarding.done);
  }

  function stepOf(game) {
    return isActive(game) ? game.state.onboarding.step : 0;
  }

  function finish(game) {
    if (!game.state) return;
    game.state.onboarding = { done: true, step: STEP_COUNT };
    game.save();
    clearHighlights(game);
    game.stage.querySelectorAll(".zg-tutorial").forEach(function (node) { node.remove(); });
  }

  function clearHighlights(game) {
    game.stage.querySelectorAll(".is-tutorial-target, .zg-tutorial-target").forEach(function (node) {
      node.classList.remove("is-tutorial-target");
      node.classList.remove("zg-tutorial-target");
    });
  }

  function skipButton(game) {
    return button("跳过引导", "zg-tutorial-skip", function () {
      finish(game);
      game.showMap("引导已跳过，可随时在设置中重播。");
    });
  }

  function highlightNode(game) {
    var node = game.stage.querySelector("[data-level-id='" + FIRST_NODE + "']");
    if (node) node.classList.add("is-tutorial-target");
  }

  function highlightDetails(game) {
    var details = game.stage.querySelector(".zg-node-detail");
    if (!details) return false;
    var found = 0;
    details.querySelectorAll("button").forEach(function (node) {
      if (node.textContent === "进入情报站" || node.textContent === "开始试炼" || node.textContent === "继续试炼") {
        node.classList.add("zg-tutorial-target");
        found += 1;
      }
    });
    return found > 0;
  }

  /* 引导条横贯地图标题区（顶栏之下、节点区域之上），不遮挡任何节点；文案在左，操作在右。 */
  function callout(game, step, mainNodes, actionNodes) {
    var screen = game.screen.querySelector(".zg-map");
    if (!screen) return;
    var box = element("aside", "zg-tutorial");
    box.setAttribute("role", "note");
    box.setAttribute("aria-label", "首次引导");
    box.setAttribute("data-tutorial-step", String(step));
    var main = element("div", "zg-tutorial-main");
    var heading = element("div", "zg-tutorial-heading");
    heading.appendChild(element("strong", "zg-tutorial-title", "首次引导 " + step + " / " + STEP_COUNT));
    heading.appendChild(element("span", "zg-tutorial-dots", "●".repeat(step) + "○".repeat(STEP_COUNT - step)));
    main.appendChild(heading);
    mainNodes.forEach(function (node) { main.appendChild(node); });
    box.appendChild(main);
    var actions = element("div", "zg-tutorial-actions");
    actionNodes.forEach(function (node) { actions.appendChild(node); });
    box.appendChild(actions);
    var field = screen.querySelector(".zg-map-field");
    screen.insertBefore(box, field);
  }

  function renderStep(game) {
    var step = stepOf(game);
    if (!step) return;
    clearHighlights(game);
    game.stage.querySelectorAll(".zg-tutorial").forEach(function (node) { node.remove(); });
    if (step === 1) {
      highlightNode(game);
      callout(game, 1, [
        element("p", "zg-tutorial-text", "点击高亮的「终端裂谷」节点，查看它的详情。每个节点都有自己的情报站与试炼。")
      ], [skipButton(game)]);
      return;
    }
    var detailsOpen = !!game.stage.querySelector(".zg-node-detail");
    if (step === 2) {
      if (detailsOpen && highlightDetails(game)) {
        var next = button("下一步", "zg-primary zg-tutorial-next", function () {
          game.state.onboarding.step = 3;
          game.save();
          renderStep(game);
        });
        callout(game, 2, [
          element("p", "zg-tutorial-text", "节点详情里有两个入口：「情报站」阅读原始资料，首次完成破译可领 20 金币；「试炼」用 10 道题评定关卡星级。两处都已高亮，看清后继续。")
        ], [next, skipButton(game)]);
        return;
      }
      highlightNode(game);
      callout(game, 2, [
        element("p", "zg-tutorial-text", "点击「终端裂谷」节点重新打开详情，继续认识情报站与试炼。")
      ], [skipButton(game)]);
      return;
    }
    var choices = element("div", "zg-tutorial-choices");
    choices.setAttribute("role", "group");
    choices.setAttribute("aria-label", "模拟选择");
    var feedback = element("p", "zg-tutorial-feedback", "");
    feedback.setAttribute("role", "note");
    var done = button("完成引导", "zg-primary zg-tutorial-done", function () { finish(game); game.showMap("引导完成。补给站、实验室与荣耀殿堂都在顶栏等你。"); });
    done.hidden = true;
    MOCK.choices.forEach(function (choice) {
      var option = button(choice.label, "zg-tutorial-choice", function () {
        if (!choice.correct) {
          feedback.className = "zg-tutorial-feedback is-wrong";
          feedback.textContent = MOCK.wrong;
          if (window.ZhiyuAudio) window.ZhiyuAudio.play("fail");
          return;
        }
        choices.querySelectorAll("button").forEach(function (node) { node.disabled = true; });
        option.setAttribute("aria-pressed", "true");
        feedback.className = "zg-tutorial-feedback is-correct";
        feedback.textContent = MOCK.right;
        done.hidden = false;
        /* 金币反馈预览复用真实的入账提示组件，但只显示预览字样，不写入金币。 */
        if (typeof game.showCoinFeedback === "function") game.showCoinFeedback(20, "金币反馈预览");
        if (window.ZhiyuAudio) window.ZhiyuAudio.play("coin");
        done.focus();
      });
      option.setAttribute("aria-pressed", "false");
      option.setAttribute("data-tutorial-choice", choice.id);
      choices.appendChild(option);
    });
    callout(game, 3, [
      element("p", "zg-tutorial-text", "试炼中的每一题都是一次信号判定。先做一次模拟选择，看看金币反馈（预览不入账）："),
      element("p", "zg-tutorial-question", MOCK.question),
      feedback
    ], [choices, done, skipButton(game)]);
  }

  function ensureState(state) {
    if (!state || state.onboarding === undefined) return state;
    if (!isPlainObject(state.onboarding)) state.onboarding = { done: true, step: STEP_COUNT };
    if (typeof state.onboarding.done !== "boolean") state.onboarding.done = true;
    if (!Number.isInteger(state.onboarding.step) || state.onboarding.step < 1 || state.onboarding.step > STEP_COUNT) {
      state.onboarding.step = state.onboarding.done ? STEP_COUNT : 1;
    }
    return state;
  }

  function validateArchive(value) {
    if (value.onboarding === undefined) return;
    if (!isPlainObject(value.onboarding)) throw new Error("首次引导记录无效，未修改当前进度。");
    if (typeof value.onboarding.done !== "boolean") throw new Error("首次引导记录无效，未修改当前进度。");
    if (!Number.isInteger(value.onboarding.step) || value.onboarding.step < 1 || value.onboarding.step > STEP_COUNT) {
      throw new Error("首次引导记录无效，未修改当前进度。");
    }
  }

  function install(Game) {
    var showMap = Game.prototype.showMap;
    Game.prototype.showMap = function () {
      var result = showMap.apply(this, arguments);
      if (isActive(this)) renderStep(this);
      return result;
    };
    var showNodeDetails = Game.prototype.showNodeDetails;
    Game.prototype.showNodeDetails = function (levelId) {
      var result = showNodeDetails.apply(this, arguments);
      if (levelId === FIRST_NODE && stepOf(this) === 1) {
        this.state.onboarding.step = 2;
        this.save();
      }
      if (isActive(this)) renderStep(this);
      return result;
    };
    var showMenu = Game.prototype.showMenu;
    Game.prototype.showMenu = function () {
      clearHighlights(this);
      return showMenu.apply(this, arguments);
    };
  }

  window.ZhiyuTutorial = {
    install: install,
    ensureState: ensureState,
    validateArchive: validateArchive
  };
}());
