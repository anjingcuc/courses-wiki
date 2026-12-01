/* 《智域守望》虚拟网络配置室：为客机选择 NAT、仅主机或桥接接入方式，按原课件连通矩阵判定，不控制真实虚拟机。 */
(function () {
  "use strict";

  var Labs = window.ZhiyuLabs;
  var element = Labs.element;
  var button = Labs.button;
  var LAB_ID = "virtual-network";

  var DIRECTIONS = [
    { id: "guest-to-host", label: "客机 → 主机" },
    { id: "host-to-guest", label: "主机 → 客机" },
    { id: "guest-to-lan", label: "客机 → 其他主机" },
    { id: "lan-to-guest", label: "其他主机 → 客机" },
    { id: "guest-to-guest", label: "客机之间" }
  ];

  /* 原课件《虚拟网络》矩阵的 NAT / Host-Only / 桥接 三列，按 DIRECTIONS 顺序；是=通。 */
  var MODES = [
    { id: "nat", label: "NAT", socket: "虚拟 NAT 路由", reach: [true, false, true, false, false] },
    { id: "hostonly", label: "仅主机（Host-Only）", socket: "仅主机虚拟交换机", reach: [true, true, true, false, true] },
    { id: "bridged", label: "桥接（Bridged）", socket: "物理网卡网桥", reach: [true, true, true, true, true] }
  ];

  var SCENES = [
    {
      id: "net-nat-outbound",
      title: "隐身上网的单台客机",
      brief: "一台客机只需主动访问主机与外网下载更新；外部主机不能主动连入它，也不需要与其他客机互通。",
      requirements: [
        { direction: "guest-to-lan", want: true, text: "客机能主动访问其他主机与外网" },
        { direction: "lan-to-guest", want: false, text: "其他主机不能主动连入客机" },
        { direction: "guest-to-guest", want: false, text: "客机之间保持隔离" }
      ],
      explanation: "NAT 下客机经虚拟 NAT 路由主动出站（客机→主机、客机→其他主机均通），但主机与其他主机都不能主动连入，客机之间也不互通，正符合单台客机隐身上网的需求。"
    },
    {
      id: "net-host-only-lab",
      title: "主客互访的封闭实验室",
      brief: "主机要直接登录客机，多台实验客机之间要互通组成小实验室，同时局域网里其他机器不能连入。",
      requirements: [
        { direction: "host-to-guest", want: true, text: "主机能主动连接客机" },
        { direction: "guest-to-guest", want: true, text: "实验客机之间互通" },
        { direction: "lan-to-guest", want: false, text: "局域网其他主机不能连入" }
      ],
      explanation: "仅主机（Host-Only）把客机接到虚拟交换机：主机→客机与客机之间都通，而其他主机→客机不通，适合封闭实验环境。"
    },
    {
      id: "net-bridged-lan-peer",
      title: "局域网里的对等主机",
      brief: "客机要作为局域网中一台独立主机，被同网段其他机器直接访问；主机与客机之间、客机之间也都要互通。",
      requirements: [
        { direction: "lan-to-guest", want: true, text: "其他主机能直接访问客机" },
        { direction: "host-to-guest", want: true, text: "主机能连接客机" },
        { direction: "guest-to-guest", want: true, text: "客机之间互通" }
      ],
      explanation: "桥接把客机网卡接到物理网络，客机与局域网其他主机同级：五个方向全部互通，因此必须考虑客机自身的暴露面。"
    }
  ];

  function modeById(modeId) {
    return MODES.filter(function (mode) { return mode.id === modeId; })[0] || null;
  }

  function directionById(directionId) {
    return DIRECTIONS.filter(function (direction) { return direction.id === directionId; })[0];
  }

  function validateDraft(scene, draft) {
    if (!draft || typeof draft !== "object" || Array.isArray(draft) || Object.keys(draft).some(function (key) { return key !== "mode"; })) {
      throw new Error("网络配置草稿无效，未修改当前进度。");
    }
    if (!modeById(draft.mode)) throw new Error("网络接入方式无效，未修改当前进度。");
  }

  function reachLabel(reachable) {
    return reachable ? "通" : "不通";
  }

  function requirementText(requirement) {
    return directionById(requirement.direction).label + "：" + (requirement.want ? "需要通" : "需要不通") + " · " + requirement.text;
  }

  /* 连通矩阵：应用配置后按课件矩阵逐方向展示实际连通与需求符合情况。 */
  function renderMatrix(scene, mode) {
    var matrix = element("table", "zg-lab-matrix");
    matrix.setAttribute("data-lab-matrix", "");
    matrix.setAttribute("aria-label", "连通矩阵");
    var head = element("thead");
    var headRow = element("tr");
    ["方向", mode.label + " 实际", "需求", "判定"].forEach(function (label) { headRow.appendChild(element("th", "", label)); });
    head.appendChild(headRow);
    matrix.appendChild(head);
    var body = element("tbody");
    DIRECTIONS.forEach(function (direction, index) {
      var requirement = scene.requirements.filter(function (item) { return item.direction === direction.id; })[0];
      var reachable = mode.reach[index];
      var row = element("tr");
      row.setAttribute("data-direction", direction.id);
      row.appendChild(element("th", "", direction.label));
      row.appendChild(element("td", reachable ? "is-reach" : "is-blocked", reachLabel(reachable)));
      var demand = element("td", "", requirement ? (requirement.want ? "通" : "不通") : "未要求");
      row.appendChild(demand);
      var verdict = requirement ? (reachable === requirement.want ? "符合" : "不符") : "—";
      var verdictCell = element("td", "zg-lab-matrix-verdict " + (requirement ? (reachable === requirement.want ? "is-ok" : "is-bad") : ""), verdict);
      row.appendChild(verdictCell);
      body.appendChild(row);
    });
    matrix.appendChild(body);
    return matrix;
  }

  function topology(mode) {
    var box = element("div", "zg-lab-topology");
    box.setAttribute("data-lab-topology", "");
    box.setAttribute("aria-label", "模拟接线");
    var svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 420 150");
    svg.setAttribute("aria-hidden", "true");
    svg.innerHTML =
      '<rect x="12" y="52" width="120" height="46" rx="8" class="zg-lab-node" />' +
      '<text x="72" y="80" class="zg-lab-node-text">客机网卡</text>' +
      '<rect x="288" y="52" width="120" height="46" rx="8" class="zg-lab-node" />' +
      '<text x="348" y="80" class="zg-lab-node-text">接入点</text>' +
      '<line x1="132" y1="75" x2="288" y2="75" class="zg-lab-wire' + (mode ? " is-connected" : "") + '" />';
    box.appendChild(svg);
    var caption = element("p", "zg-lab-topology-caption", mode ? "接线：" + mode.label + " → " + mode.socket : "尚未接线：从下方选择一种接入方式。");
    box.appendChild(caption);
    return box;
  }

  function showScene(game, scene) {
    var lab = this;
    var frame = Labs.sceneFrame(game, lab, scene);
    var record = Labs.getLab(game.state, LAB_ID);
    var selected = record.drafts[scene.id] ? modeById(record.drafts[scene.id].mode) : null;
    var locked = false;
    var applied = null;

    var workbench = element("div", "zg-lab-workbench");
    var left = element("div", "zg-lab-workbench-left");
    var right = element("div", "zg-lab-workbench-right");
    var results = element("div", "zg-lab-results");
    left.appendChild(results);
    left.appendChild(element("p", "zg-lab-brief", scene.brief));
    var list = element("ul", "zg-lab-requirements");
    list.setAttribute("aria-label", "接入需求");
    list.setAttribute("data-lab-requirements", "");
    scene.requirements.forEach(function (requirement) {
      var item = element("li", "", requirementText(requirement));
      item.setAttribute("data-requirement", requirement.direction);
      list.appendChild(item);
    });
    left.appendChild(list);
    var matrixHost = element("div", "zg-lab-matrix-host");
    left.appendChild(matrixHost);

    var diagram = topology(selected);
    right.appendChild(diagram);
    var group = element("fieldset", "zg-lab-modes");
    group.appendChild(element("legend", "", "选择接入方式"));
    var radios = [];
    MODES.forEach(function (mode) {
      var label = element("label", "zg-lab-mode");
      var input = document.createElement("input");
      input.type = "radio";
      input.name = "net-mode-" + scene.id;
      input.value = mode.id;
      input.setAttribute("aria-label", mode.label);
      input.checked = !!selected && selected.id === mode.id;
      input.addEventListener("change", function () {
        if (!input.checked || locked) return;
        selected = mode;
        Labs.saveDraft(game, LAB_ID, scene.id, { mode: mode.id });
        var fresh = topology(selected);
        diagram.replaceWith(fresh);
        diagram = fresh;
      });
      label.appendChild(input);
      label.appendChild(element("span", "zg-lab-mode-label", mode.label));
      label.appendChild(element("small", "zg-lab-mode-detail", "接入点：" + mode.socket));
      radios.push(input);
      group.appendChild(label);
    });
    right.appendChild(group);
    var applyButton = button("应用配置", "zg-primary");
    right.appendChild(applyButton);
    right.appendChild(element("p", "zg-lab-hint", "本实验只切换模拟接线并查表判定，不会启动、配置或连接任何真实虚拟机。"));
    workbench.appendChild(left);
    workbench.appendChild(right);
    frame.challenge.appendChild(workbench);
    frame.finish(results);

    function verdictFor(mode) {
      var failures = scene.requirements.filter(function (requirement) {
        return mode.reach[DIRECTIONS.indexOf(directionById(requirement.direction))] !== requirement.want;
      });
      return failures;
    }

    applyButton.addEventListener("click", function () {
      if (locked) return;
      if (!selected) {
        frame.fail("尚未接线：先选择一种接入方式，再应用配置。", "三种接入方式的差别体现在主机与其他主机能否主动连入客机，以及客机之间是否互通。");
        return;
      }
      var attempts = Labs.recordAttempt(game, LAB_ID, scene.id);
      applied = selected;
      matrixHost.textContent = "";
      matrixHost.appendChild(renderMatrix(scene, selected));
      var failures = verdictFor(selected);
      if (failures.length) {
        var detail = failures.map(function (requirement) {
          var index = DIRECTIONS.indexOf(directionById(requirement.direction));
          return "「" + directionById(requirement.direction).label + "」为 " + reachLabel(selected.reach[index]) + "（需求：" + reachLabel(requirement.want) + "）";
        }).join("；");
        frame.fail("配置未通过：" + selected.label + " 下 " + detail + "。", "对照连通矩阵：NAT 隔离外部连入与客机互访；仅主机只在主机与客机之间互通；桥接让客机与局域网其他主机同级。");
        return;
      }
      locked = true;
      var result = Labs.completeScene(game, LAB_ID, scene.id, attempts);
      frame.pass(result, "拓扑满足全部需求 · 场景完成");
      frame.explanation.textContent = scene.explanation;
      applyButton.disabled = true;
      radios.forEach(function (input) { input.disabled = true; });
    });
  }

  Labs.register({
    id: LAB_ID,
    title: "虚拟网络配置室",
    eyebrow: "安全模拟拓扑 · 不控制真实虚拟机",
    summary: "为客机选择 NAT、仅主机或桥接接入方式，按连通矩阵判定是否满足需求。不控制真实虚拟机。",
    scenes: SCENES,
    validateDraft: validateDraft,
    showScene: showScene
  });
}());
