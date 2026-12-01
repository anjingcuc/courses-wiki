/* 《智域守望》终端管线组装台：拖放 PowerShell 命令卡组成管线，只对固定合成数据执行预定义模拟语义，绝不调用真实 Shell。 */
(function () {
  "use strict";

  var Labs = window.ZhiyuLabs;
  var element = Labs.element;
  var button = Labs.button;
  var LAB_ID = "powershell-pipeline";

  function stage(id, label, run, note) {
    return { id: id, label: label, kind: "stage", run: run, note: note || "" };
  }

  function source(id, label, note) {
    return { id: id, label: label, kind: "source", note: note || "" };
  }

  function redirect(id, label, op, file, note) {
    return { id: id, label: label, kind: "redirect", op: op, file: file, note: note || "" };
  }

  var EXPAND_LINE = stage("expand-line", "Select-Object -ExpandProperty Line", function (stream) {
    if (stream.some(function (record) { return !record.props || record.props.Line === undefined; })) {
      throw new Error("输入对象没有 Line 属性：纯字符串（如 Get-ChildItem -Name 的输出）不带 Line；Select-String 的匹配对象才有。");
    }
    return stream.map(function (record) { return { text: record.props.Line, props: null }; });
  }, "把匹配对象的 Line 属性展开为纯文本");

  var SORT_OBJECT = stage("sort-object", "Sort-Object", function (stream) {
    return stream.slice().sort(function (left, right) { return left.text.localeCompare(right.text); });
  }, "按名称排序，会改变目录原有顺序");

  var SELECT_STRING_LOG = stage("select-string-log", "Select-String log", function (stream) {
    return stream.filter(function (record) { return record.text.indexOf("log") >= 0; }).map(function (record) {
      return { text: record.text, props: { Line: record.text, Pattern: "log" } };
    });
  }, "保留包含 log 的项，输出带 Line 属性的匹配对象");

  function likePattern(id, pattern) {
    var matcher = new RegExp("^" + pattern.replace(/\./g, "\\.").replace(/\*/g, ".*") + "$", "i");
    return stage(id, "Where-Object { $_ -like '" + pattern + "' }", function (stream) {
      return stream.filter(function (record) { return matcher.test(record.text); });
    }, "只保留匹配 " + pattern + " 的项");
  }

  function plain(text) {
    return { text: text, props: null };
  }

  function texts(records) {
    return records.map(function (record) { return record.text; });
  }

  function same(left, right) {
    return left.length === right.length && left.every(function (value, index) { return value === right[index]; });
  }

  function quoted(lines) {
    return lines.length ? lines.join("\n") : "（空）";
  }

  /* 固定模拟语义：每张卡只对上一段的合成记录求值；没有数据源、重定向后再接段都会中断。 */
  function simulate(scene, cardIds) {
    var stream = null;
    var pendingErrors = [];
    var files = {};
    Object.keys(scene.files).forEach(function (name) { files[name] = scene.files[name].slice(); });
    function halt(code, message) {
      return { ok: false, code: code, message: message, stream: stream, files: files, stderr: texts(pendingErrors) };
    }
    for (var index = 0; index < cardIds.length; index += 1) {
      var card = cardById(scene, cardIds[index]);
      var position = "第 " + (index + 1) + " 段";
      if (!card) return halt("unknown-card", position + "卡片不属于本场景。");
      if (card.kind === "sealed") return halt("sealed", position + " `" + card.label + "` 已封存：组装台只模拟数据处理，不提供删除等破坏性操作。");
      if (card.kind === "source") {
        stream = scene.data.lines.map(plain);
        pendingErrors = (scene.data.errors || []).map(function (text) {
          return { text: text, props: null, isError: true };
        });
        continue;
      }
      if (stream === null) {
        return halt("no-input", position + " `" + card.label + "` 没有收到输入：管道前面没有数据源，或输出已被重定向进文件。");
      }
      if (card.kind === "merge") {
        stream = stream.concat(pendingErrors);
        pendingErrors = [];
        continue;
      }
      if (card.kind === "drop") {
        pendingErrors = [];
        continue;
      }
      if (card.kind === "stage") {
        try {
          stream = card.run(stream);
        } catch (error) {
          return halt("stage-error", position + " `" + card.label + "`：" + error.message);
        }
        continue;
      }
      if (card.kind === "redirect") {
        var out = texts(stream);
        files[card.file] = card.op === ">>" ? files[card.file].concat(out) : out;
        stream = null;
      }
    }
    return { ok: true, code: "", message: "", stream: stream, files: files, stderr: texts(pendingErrors) };
  }


  var SCENES = [
    {
      id: "ps-filter-names",
      title: "日志清单筛选",
      brief: "目录里混着多种文件。组装一条管线：列出文件名包含 log 的文件，保持目录原有顺序，并以纯文本行输出，供后续脚本逐行处理。",
      data: { label: "当前目录（模拟）", lines: ["app.log", "notes.txt", "system.log", "setup.exe", "login.log", "readme.md"] },
      files: {},
      cards: [
        source("gci-name", "Get-ChildItem -Name", "输出文件名，每项是纯字符串"),
        SELECT_STRING_LOG,
        EXPAND_LINE,
        likePattern("where-txt", "*.txt"),
        SORT_OBJECT,
        { id: "remove-item", label: "Remove-Item", kind: "sealed", note: "破坏性命令，组装台不模拟" }
      ],
      expected: ["app.log", "system.log", "login.log"],
      explanation: "Get-ChildItem -Name 输出纯字符串；Select-String log 把命中项包装成带 Line 属性的匹配对象；Select-Object -ExpandProperty Line 再取回纯文本，后续脚本才能逐行当字符串处理。情报站里那条示例末尾的 rm 不在组装台范围内，删除不是完成条件。",
      check: function (result) {
        if (!result.ok) return { ok: false, message: result.message, hint: "每一段的输入都来自上一段的输出：先放数据源，再按数据处理顺序排列。" };
        if (result.stream === null) return { ok: false, message: "管线没有输出：结果没有流出管道。", hint: "本场景需要屏幕上得到纯文本行，不要用重定向把结果写进文件。" };
        var out = texts(result.stream);
        if (same(out, this.expected)) {
          if (result.stream.every(function (record) { return record.props === null; })) return { ok: true };
          return { ok: false, message: "输出仍是匹配对象（带 Line 等属性），不是纯文本行。", hint: "后续脚本逐行读取时拿到的是对象而不是字符串；用 Select-Object -ExpandProperty Line 取回纯文本。" };
        }
        return {
          ok: false,
          message: "输出与需求不符：当前输出 " + (out.length ? out.join("、") : "为空") + "；需求是 " + this.expected.join("、") + "（保持目录顺序）。",
          hint: "检查过滤条件与顺序：多出的段落会改变内容或顺序，放错位置则收不到正确的输入。"
        };
      }
    },
    {
      id: "ps-redirect-append",
      title: "巡检报告续写",
      brief: "report.txt 已有昨天的巡检记录。把今天读到的两行追加进去，保留旧内容：最终文件应包含旧记录与新记录。",
      data: { label: "today.txt（模拟读取）", lines: ["# 2026-12-01 巡检开始", "发现 1 个可疑进程"] },
      files: { "report.txt": ["# 2026-11-30 巡检完成", "无异常"] },
      cards: [
        source("get-content", "Get-Content today.txt", "逐行读取今天的内容"),
        redirect("redirect-append", ">> report.txt", ">>", "report.txt", "追加，保留旧内容"),
        redirect("redirect-overwrite", "> report.txt", ">", "report.txt", "覆盖，旧内容丢失"),
        SORT_OBJECT,
        stage("out-null", "Out-Null", function () { return []; }, "丢弃所有输出"),
        EXPAND_LINE
      ],
      explanation: ">> 把输出追加到文件末尾，昨天的记录得以保留；> 会用新内容覆盖整个文件。本模拟只对固定文本求值，不写入真实磁盘。",
      check: function (result) {
        if (!result.ok) return { ok: false, message: result.message, hint: "读取结果要直接送到重定向：中间插入其它段落会改变写入内容或直接中断。" };
        var before = this.files["report.txt"];
        var after = result.files["report.txt"];
        var fresh = this.data.lines;
        if (same(after, before.concat(fresh))) return { ok: true };
        if (same(after, fresh)) return { ok: false, message: "report.txt 被覆盖：昨天的记录已丢失。", hint: "> 会覆盖整个文件；追加要用 >>。" };
        if (same(after, before)) {
          if (result.stream === null) return { ok: false, message: "report.txt 没有变化：进入重定向的输出为空（0 行）。", hint: "检查读取与重定向之间的段落是否丢弃了数据，例如 Out-Null。" };
          return { ok: false, message: "report.txt 没有变化：没有段落把输出写入文件。", hint: "重定向 > 或 >> 放在管线末尾。" };
        }
        if (after.length === 0) return { ok: false, message: "report.txt 被写成空文件。", hint: "Out-Null 会丢弃输出，不要放在读取与重定向之间。" };
        return { ok: false, message: "report.txt 现有 " + after.length + " 行，与「旧记录 + 新记录」不符。", hint: "只用 Get-Content 读入两行，再用 >> 追加。" };
      }
    },
    {
      id: "ps-merge-stderr",
      title: "合并错误流归档",
      brief: "递归扫描 logs 目录时，locked 子目录拒绝访问并写入错误流。重新生成 scan.txt：正常输出与错误信息都要进入同一个文件，每行一条。",
      data: {
        label: "Get-ChildItem logs -Recurse -Name（模拟）",
        lines: ["logs/app.log", "logs/locked", "logs/readme.md"],
        errors: ["Get-ChildItem : 对 logs\\locked\\vault 的访问被拒绝。"]
      },
      files: { "scan.txt": ["# 旧扫描结果"] },
      cards: [
        source("gci-recurse", "Get-ChildItem logs -Recurse -Name", "同时产生正常输出与错误流"),
        { id: "merge-stderr", label: "2>&1", kind: "merge", note: "把 stderr 并入 stdout" },
        { id: "drop-stderr", label: "2>$null", kind: "drop", note: "丢弃错误流" },
        redirect("redirect-scan", "> scan.txt", ">", "scan.txt", "重新生成扫描文件"),
        redirect("append-scan", ">> scan.txt", ">>", "scan.txt", "会保留旧扫描结果"),
        likePattern("where-log", "*.log"),
        EXPAND_LINE
      ],
      explanation: "2 代表 stderr、1 代表 stdout：2>&1 让拒绝访问的错误记录与正常输出进入同一管道，再由 > 写入新文件。缺少 2>&1 时错误只显示在终端，不会归档；2>$null 则把它丢弃。",
      check: function (result) {
        if (!result.ok) return { ok: false, message: result.message, hint: "2>&1 要紧跟在产生错误的命令之后，再由重定向写入文件。" };
        var after = result.files["scan.txt"];
        var expected = this.data.lines.concat(this.data.errors);
        if (same(after, expected)) return { ok: true };
        if (same(after, this.files["scan.txt"])) return { ok: false, message: "scan.txt 没有变化：没有段落把输出写入文件。", hint: "用 > scan.txt 重新生成扫描文件。" };
        if (after.length && after[0] === this.files["scan.txt"][0]) return { ok: false, message: "scan.txt 保留了旧的扫描结果：需求是重新生成。", hint: ">> 会追加到旧文件之后，重新生成要用 >。" };
        if (same(after, this.data.lines)) return { ok: false, message: "scan.txt 只有正常输出：访问被拒绝的错误没有进入文件。", hint: "用 2>&1 把 stderr 并入 stdout 后再重定向。" };
        return { ok: false, message: "scan.txt 现有 " + after.length + " 行，应为正常输出与错误信息共 " + expected.length + " 行。", hint: "过滤或展开段落会改变写入的行；让合并后的流直接进入文件。" };
      }
    }
  ];

  function cardById(scene, cardId) {
    return scene.cards.filter(function (card) { return card.id === cardId; })[0] || null;
  }

  function validateDraft(scene, draft) {
    if (!Array.isArray(draft)) throw new Error("管线草稿无效，未修改当前进度。");
    var seen = [];
    draft.forEach(function (cardId) {
      if (typeof cardId !== "string" || !cardById(scene, cardId) || seen.indexOf(cardId) >= 0) throw new Error("管线草稿卡片无效，未修改当前进度。");
      seen.push(cardId);
    });
  }

  function hashString(text) {
    var hash = 2166136261;
    for (var index = 0; index < text.length; index += 1) {
      hash ^= text.charCodeAt(index);
      hash = Math.imul(hash, 16777619) >>> 0;
    }
    return hash >>> 0;
  }

  function dataSet(heading, text, attribute, name) {
    var set = element("div", "zg-lab-data-set");
    set.appendChild(element("h4", "", heading));
    var code = element("code", "zg-lab-hex zg-lab-lines", text);
    code.setAttribute(attribute, name || "");
    set.appendChild(code);
    return set;
  }

  function dataBlock(scene) {
    var block = element("div", "zg-lab-data");
    block.appendChild(dataSet(scene.data.label, scene.data.lines.join("\n"), "data-sim-out"));
    if (scene.data.errors) block.appendChild(dataSet("stderr（模拟）", scene.data.errors.join("\n"), "data-sim-err"));
    Object.keys(scene.files).forEach(function (name) {
      block.appendChild(dataSet("虚拟文件 " + name, scene.files[name].join("\n"), "data-sim-file", name));
    });
    return block;
  }

  function outputPanel(scene, result) {
    var panel = element("div", "zg-lab-output");
    panel.setAttribute("aria-label", "模拟终端输出");
    panel.setAttribute("data-lab-output", "");
    if (!result) {
      panel.appendChild(element("p", "zg-lab-output-note", "尚未运行：组装后点击「运行模拟」。仅在页面对固定合成数据求值，不调用 PowerShell。"));
      return panel;
    }
    if (!result.ok) panel.appendChild(element("p", "zg-lab-output-halt", "模拟中断：" + result.message));
    var stream = element("pre", "zg-lab-output-stream");
    stream.setAttribute("data-output-stream", "");
    var lines = result.stream ? result.stream.map(function (record) { return (record.isError ? "[stderr] " : "") + record.text; }) : [];
    stream.textContent = quoted(lines);
    panel.appendChild(stream);
    var errors = element("pre", "zg-lab-output-stream is-stderr");
    errors.setAttribute("data-output-stderr", "");
    errors.textContent = "stderr：\n" + quoted(result.stderr);
    panel.appendChild(errors);
    Object.keys(result.files).forEach(function (name) {
      var file = element("pre", "zg-lab-output-stream is-file");
      file.setAttribute("data-output-file", name);
      file.textContent = name + "：\n" + quoted(result.files[name]);
      panel.appendChild(file);
    });
    return panel;
  }

  function showScene(game, scene) {
    var lab = this;
    var frame = Labs.sceneFrame(game, lab, scene);
    var record = Labs.getLab(game.state, LAB_ID);
    var trackIds = (record.drafts[scene.id] || []).slice();
    var poolOrder = Labs.seededShuffle(scene.cards.map(function (card) { return card.id; }), record.seed ^ hashString(scene.id));
    var locked = false;
    var poolBox = element("div", "zg-lab-pool");
    poolBox.setAttribute("data-lab-pool", "");
    poolBox.setAttribute("aria-label", "卡片池");
    var trackBox = element("div", "zg-lab-track");
    trackBox.setAttribute("data-lab-track", "");
    trackBox.setAttribute("aria-label", "管线轨道");
    var output = outputPanel(scene, null);

    function persist() {
      Labs.saveDraft(game, LAB_ID, scene.id, trackIds.length ? trackIds.slice() : null);
    }

    function cardButton(card, inTrack, position) {
      var node = element("button", "zg-lab-cmd" + (card.kind === "sealed" ? " is-sealed" : "") + (inTrack ? " is-on-track" : ""));
      node.setAttribute("data-card-id", card.id);
      node.setAttribute("draggable", locked ? "false" : "true");
      node.disabled = locked;
      node.appendChild(element("code", "zg-lab-cmd-label", card.label));
      node.appendChild(element("span", "zg-lab-cmd-note", card.note));
      if (card.kind === "sealed") {
        node.setAttribute("aria-label", "已封存：" + card.label + "。选择后查看说明");
        node.insertBefore(element("span", "zg-lab-cmd-seal", "已封存"), node.firstChild);
      } else if (inTrack) {
        node.setAttribute("aria-label", "第 " + (position + 1) + " 段：" + card.label + "。← → 调整顺序，Delete 取下");
        node.appendChild(element("span", "zg-lab-cmd-slot", "第 " + (position + 1) + " 段"));
      } else {
        node.setAttribute("aria-label", "加入：" + card.label);
      }
      return node;
    }

    function focusCard(container, cardId) {
      var target = container.querySelector("[data-card-id='" + cardId + "']");
      if (target) target.focus();
    }

    function render() {
      trackBox.textContent = "";
      poolBox.textContent = "";
      trackIds.forEach(function (cardId, position) {
        trackBox.appendChild(cardButton(cardById(scene, cardId), true, position));
      });
      if (!trackIds.length) trackBox.appendChild(element("p", "zg-lab-track-empty", "空轨道：从卡片池加入命令，按数据流向从左到右排列。"));
      poolOrder.forEach(function (cardId) {
        if (trackIds.indexOf(cardId) < 0) poolBox.appendChild(cardButton(cardById(scene, cardId), false, 0));
      });
      trackBox.classList.toggle("is-drop-target", false);
    }

    function addCard(cardId) {
      if (locked || trackIds.indexOf(cardId) >= 0) return;
      trackIds.push(cardId);
      persist();
      render();
    }

    function removeCard(cardId) {
      var index = trackIds.indexOf(cardId);
      if (locked || index < 0) return;
      trackIds.splice(index, 1);
      persist();
      render();
      focusCard(poolBox, cardId);
    }

    function moveCard(cardId, delta) {
      var index = trackIds.indexOf(cardId);
      var target = index + delta;
      if (locked || index < 0 || target < 0 || target >= trackIds.length) return;
      trackIds[index] = trackIds[target];
      trackIds[target] = cardId;
      persist();
      render();
      focusCard(trackBox, cardId);
    }

    poolBox.addEventListener("click", function (event) {
      var node = event.target.closest("[data-card-id]");
      if (!node || locked) return;
      var card = cardById(scene, node.dataset.cardId);
      if (card.kind === "sealed") {
        frame.fail(card.label + " 已封存：组装台只模拟数据处理，不提供删除等破坏性操作。", "本场景只筛选与转换数据；真实环境中的删除操作也不应在未确认的情况下接在管线末尾。");
        return;
      }
      var next = poolOrder.slice(poolOrder.indexOf(card.id) + 1).filter(function (id) { return trackIds.indexOf(id) < 0; })[0];
      addCard(card.id);
      var nextCard = next || trackIds[0];
      if (nextCard) focusCard(next ? poolBox : trackBox, nextCard);
    });

    trackBox.addEventListener("click", function (event) {
      var node = event.target.closest("[data-card-id]");
      if (node && !locked) removeCard(node.dataset.cardId);
    });

    trackBox.addEventListener("keydown", function (event) {
      var node = event.target.closest("[data-card-id]");
      if (!node || locked) return;
      if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
        event.preventDefault();
        moveCard(node.dataset.cardId, event.key === "ArrowLeft" ? -1 : 1);
      } else if (event.key === "Delete" || event.key === "Backspace") {
        event.preventDefault();
        removeCard(node.dataset.cardId);
      }
    });

    /* HTML5 拖放：卡片池 → 轨道（按落点插入）、轨道内重排、轨道 → 卡片池（取下）。
       dataTransfer 是唯一事实源；dragging 只负责高亮，迟到的 dragend 不会吞掉下一次放置。 */
    var dragging = null;
    function onDragStart(event) {
      var node = event.target.closest("[data-card-id]");
      if (!node || locked) { event.preventDefault(); return; }
      dragging = node.dataset.cardId;
      event.dataTransfer.setData("text/plain", dragging);
      event.dataTransfer.effectAllowed = "move";
    }
    function carriesCard(event) {
      if (locked) return false;
      return Array.prototype.indexOf.call(event.dataTransfer.types, "text/plain") >= 0;
    }
    function onDragOver(event) {
      if (!carriesCard(event)) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = "move";
    }
    function droppedCard(event) {
      if (locked) return null;
      var cardId = event.dataTransfer.getData("text/plain");
      return cardById(scene, cardId) ? cardId : null;
    }
    function insertionIndex(event) {
      var cards = Array.prototype.slice.call(trackBox.querySelectorAll("[data-card-id]"));
      if (!cards.length) return 0;
      for (var index = 0; index < cards.length; index += 1) {
        var box = cards[index].getBoundingClientRect();
        var midpoint = box.left + box.width / 2;
        if (event.clientX < midpoint) return index;
      }
      return cards.length;
    }
    poolBox.addEventListener("dragstart", onDragStart);
    trackBox.addEventListener("dragstart", onDragStart);
    trackBox.addEventListener("dragover", function (event) {
      onDragOver(event);
      trackBox.classList.toggle("is-drop-target", carriesCard(event));
    });
    trackBox.addEventListener("dragleave", function () { trackBox.classList.remove("is-drop-target"); });
    trackBox.addEventListener("drop", function (event) {
      event.preventDefault();
      event.stopPropagation();
      trackBox.classList.remove("is-drop-target");
      var cardId = droppedCard(event);
      if (!cardId) return;
      var index = insertionIndex(event);
      var from = trackIds.indexOf(cardId);
      if (from < 0) {
        trackIds.splice(index, 0, cardId);
      } else {
        trackIds.splice(from, 1);
        trackIds.splice(index > from ? index - 1 : index, 0, cardId);
      }
      persist();
      render();
    });
    poolBox.addEventListener("dragover", onDragOver);
    poolBox.addEventListener("drop", function (event) {
      event.preventDefault();
      event.stopPropagation();
      var cardId = droppedCard(event);
      if (cardId) removeCard(cardId);
    });
    function onDragEnd() {
      dragging = null;
      trackBox.classList.remove("is-drop-target");
    }
    poolBox.addEventListener("dragend", onDragEnd);
    trackBox.addEventListener("dragend", onDragEnd);

    /* 双栏工作台：左侧为简报、合成数据、模拟输出与反馈；右侧为卡片池、轨道与操作，使池与轨道同时可见。 */
    var workbench = element("div", "zg-lab-workbench");
    var left = element("div", "zg-lab-workbench-left");
    var right = element("div", "zg-lab-workbench-right");
    var results = element("div", "zg-lab-results");
    left.appendChild(results);
    left.appendChild(element("p", "zg-lab-brief", scene.brief));
    left.appendChild(dataBlock(scene));
    left.appendChild(output);
    right.appendChild(element("h3", "zg-lab-section", "卡片池"));
    right.appendChild(poolBox);
    right.appendChild(element("h3", "zg-lab-section", "管线轨道"));
    right.appendChild(trackBox);
    right.appendChild(element("p", "zg-lab-hint", "键盘：Tab 聚焦卡片，Enter / 空格 加入或取下；轨道内 ← → 调整顺序，Delete 取下。鼠标可直接点击或拖放。"));
    var actions = element("div", "zg-lab-actions");
    var runButton = button("运行模拟", "zg-primary");
    var clearButton = button("清空轨道");
    actions.appendChild(runButton);
    actions.appendChild(clearButton);
    right.appendChild(actions);
    workbench.appendChild(left);
    workbench.appendChild(right);
    frame.challenge.appendChild(workbench);
    frame.finish(results);

    clearButton.addEventListener("click", function () {
      if (locked) return;
      trackIds = [];
      persist();
      render();
    });
    runButton.addEventListener("click", function () {
      if (locked) return;
      var attempts = Labs.recordAttempt(game, LAB_ID, scene.id);
      var result = simulate(scene, trackIds);
      var verdict = scene.check(result);
      var fresh = outputPanel(scene, result);
      output.replaceWith(fresh);
      output = fresh;
      if (!verdict.ok) {
        frame.fail("管线未通过：" + verdict.message, verdict.hint);
        return;
      }
      locked = true;
      var outcome = Labs.completeScene(game, LAB_ID, scene.id, attempts);
      frame.pass(outcome, "管线通过 · 场景完成");
      frame.explanation.textContent = scene.explanation;
      runButton.disabled = true;
      clearButton.disabled = true;
      render();
    });
    render();
  }

  Labs.register({
    id: LAB_ID,
    title: "终端管线组装台",
    eyebrow: "安全合成数据 · 固定模拟语义",
    summary: "拖放或用键盘把 PowerShell 命令卡连成管线，按顺序对固定数据求值。不调用真实 Shell。",
    scenes: SCENES,
    validateDraft: validateDraft,
    showScene: showScene
  });
}());
