/* 终端裂谷情报适配器：读取权威正文，不保存其可编辑副本。 */
(function () {
  "use strict";

  var currentScript = document.currentScript;
  var jsRoot = currentScript ? new URL("./", currentScript.src).href : "/courses-wiki/javascripts/";
  var siteRoot = new URL("../", jsRoot).href;
  var chapterRoot = new URL("aissop/cli-to-agent/", siteRoot).href;

  function hashText(text) {
    var bytes = new TextEncoder().encode(text);
    var hash = 0x811c9dc5;
    for (var index = 0; index < bytes.length; index += 1) {
      hash ^= bytes[index];
      hash = Math.imul(hash, 0x01000193);
    }
    return (hash >>> 0).toString(16).padStart(8, "0");
  }

  function resourceUrl(path, linkOnly) {
    if (/^\s*javascript:/i.test(path) || /^\s*data:/i.test(path)) return null;
    if (/^https?:\/\//i.test(path)) return path;
    if (linkOnly && /^mailto:/i.test(path)) return path;
    if (/^\/\//.test(path) || !/^(?:\/|[.\w~%-])/i.test(path)) return null;
    try {
      if (path.charAt(0) === "/") return new URL(path.replace(/^\/+/, ""), siteRoot).href;
      return new URL(path, chapterRoot).href;
    } catch (error) {
      return null;
    }
  }

  function inlineNodes(text) {
    text = text.replace(/学习成本/g, "上手成本").replace(/课件/g, "原始资料").replace(/刷题/g, "重复挑战").replace(/学习/g, "探索");
    var container = document.createDocumentFragment();
    var pattern = /(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\([^)]+\)|<br\s*\/?>)/gi;
    var cursor = 0;
    var match;
    while ((match = pattern.exec(text))) {
      if (match.index > cursor) container.appendChild(document.createTextNode(text.slice(cursor, match.index)));
      var token = match[0];
      if (/^<br/i.test(token)) {
        container.appendChild(document.createElement("br"));
      } else if (token.charAt(0) === "`") {
        var code = document.createElement("code");
        code.textContent = token.slice(1, -1);
        container.appendChild(code);
      } else if (token.slice(0, 2) === "**") {
        var strong = document.createElement("strong");
        strong.textContent = token.slice(2, -2);
        container.appendChild(strong);
      } else {
        var parts = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(token);
        var href = parts && resourceUrl(parts[2].trim(), true);
        if (href) {
          var link = document.createElement("a");
          link.textContent = parts[1];
          link.href = href;
          if (/^https?:\/\//i.test(href)) {
            link.target = "_blank";
            link.rel = "noopener noreferrer";
          }
          container.appendChild(link);
        } else if (parts) {
          container.appendChild(document.createTextNode(parts[1]));
        }
      }
      cursor = match.index + token.length;
    }
    if (cursor < text.length) container.appendChild(document.createTextNode(text.slice(cursor)));
    return container;
  }

  function appendInline(node, text) {
    node.appendChild(inlineNodes(text));
    return node;
  }

  function tableRow(line) {
    return line.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map(function (cell) { return cell.trim(); });
  }

  function isTableStart(lines, index) {
    return lines[index].indexOf("|") >= 0 && index + 1 < lines.length && /^\s*\|?[\s:|-]+\|?\s*$/.test(lines[index + 1]) && lines[index + 1].indexOf("-") >= 0;
  }

  function isSpecial(lines, index) {
    var line = lines[index].trim();
    return /^(#{1,6})\s+/.test(line) || /^```/.test(line) || /^!\[[^\]]*\]\([^)]+\)/.test(line) || /^[-*]\s+/.test(line) || /^\d+\.\s+/.test(line) || isTableStart(lines, index);
  }

  function parseBlocks(source) {
    var lines = source.replace(/\r/g, "").split("\n");
    var blocks = [];
    var index = 0;
    while (index < lines.length) {
      var line = lines[index].trim();
      if (!line) {
        index += 1;
        continue;
      }
      var heading = /^(#{1,6})\s+(.+)$/.exec(line);
      if (heading) {
        var headingNode = appendInline(document.createElement("h3"), heading[2]);
        headingNode.className = "zg-intel-source-heading zg-level-" + heading[1].length;
        blocks.push(headingNode);
        index += 1;
        continue;
      }
      if (/^```/.test(line)) {
        var language = line.slice(3).trim();
        var codeLines = [];
        index += 1;
        while (index < lines.length && !/^```/.test(lines[index].trim())) {
          codeLines.push(lines[index]);
          index += 1;
        }
        if (index < lines.length) index += 1;
        var pre = document.createElement("pre");
        var code = document.createElement("code");
        if (language) code.className = "language-" + language.replace(/[^a-z0-9_-]/gi, "");
        code.textContent = codeLines.join("\n");
        pre.appendChild(code);
        blocks.push(pre);
        continue;
      }
      var image = /^!\[([^\]]*)\]\(([^)]+)\)\s*$/.exec(line);
      if (image) {
        var figure = document.createElement("figure");
        figure.className = "zg-intel-figure";
        var src = resourceUrl(image[2].trim(), false);
        if (src) {
          var img = document.createElement("img");
          img.src = src;
          img.alt = image[1];
          img.loading = "lazy";
          img.addEventListener("error", function () {
            var failedFigure = this.parentNode;
            this.remove();
            var missing = document.createElement("div");
            missing.className = "zg-signal-missing";
            missing.setAttribute("role", "status");
            missing.textContent = "信号缺失 · 当前资源不可用";
            if (failedFigure) failedFigure.appendChild(missing);
          });
          figure.appendChild(img);
        } else {
          var unavailable = document.createElement("div");
          unavailable.className = "zg-signal-missing";
          unavailable.textContent = "信号缺失 · 当前资源不可用";
          figure.appendChild(unavailable);
        }
        blocks.push(figure);
        index += 1;
        continue;
      }
      if (isTableStart(lines, index)) {
        var table = document.createElement("table");
        var thead = document.createElement("thead");
        var headerRow = document.createElement("tr");
        tableRow(lines[index]).forEach(function (cell) { headerRow.appendChild(appendInline(document.createElement("th"), cell)); });
        thead.appendChild(headerRow);
        table.appendChild(thead);
        var tbody = document.createElement("tbody");
        index += 2;
        while (index < lines.length && lines[index].indexOf("|") >= 0 && lines[index].trim()) {
          var row = document.createElement("tr");
          tableRow(lines[index]).forEach(function (cell) { row.appendChild(appendInline(document.createElement("td"), cell)); });
          tbody.appendChild(row);
          index += 1;
        }
        table.appendChild(tbody);
        blocks.push(table);
        continue;
      }
      if (/^[-*]\s+/.test(line) || /^\d+\.\s+/.test(line)) {
        var ordered = /^\d+\.\s+/.test(line);
        var list = document.createElement(ordered ? "ol" : "ul");
        var itemPattern = ordered ? /^\d+\.\s+(.+)$/ : /^[-*]\s+(.+)$/;
        while (index < lines.length) {
          var item = itemPattern.exec(lines[index].trim());
          if (!item) break;
          list.appendChild(appendInline(document.createElement("li"), item[1]));
          index += 1;
        }
        blocks.push(list);
        continue;
      }
      var paragraphLines = [line];
      index += 1;
      while (index < lines.length && lines[index].trim() && !isSpecial(lines, index)) {
        paragraphLines.push(lines[index].trim());
        index += 1;
      }
      blocks.push(appendInline(document.createElement("p"), paragraphLines.join(" ")));
    }
    return blocks;
  }

  function splitOutsideCode(source, delimiter) {
    var result = [[]];
    var fenced = false;
    source.replace(/\r/g, "").split("\n").forEach(function (line) {
      if (/^```/.test(line.trim())) fenced = !fenced;
      if (!fenced && line.trim() === delimiter) {
        result.push([]);
      } else {
        result[result.length - 1].push(line);
      }
    });
    return result.map(function (lines) { return lines.join("\n"); });
  }

  function firstHeading(source) {
    var match = /^#{1,6}\s+(.+)$/m.exec(source);
    return match ? match[1].replace(/<br\s*\/?>/gi, " ").replace(/[*`]/g, "").trim() : "未命名情报";
  }

  function adapt(source) {
    var cleaned = source.replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, "").replace(/<!--[\s\S]*?-->/g, "");
    var pages = [];
    var sections = splitOutsideCode(cleaned, "---").filter(function (section) { return section.trim(); }).map(function (sectionSource, sectionIndex) {
      var sectionTitle = firstHeading(sectionSource);
      var section = {
        id: "terminal-section-" + hashText(sectionTitle),
        title: sectionTitle,
        pages: []
      };
      var verticalPages = splitOutsideCode(sectionSource, "--").filter(function (page) { return page.trim(); });
      verticalPages.forEach(function (pageSource, pageIndex) {
        var page = {
          id: "terminal-intel-" + hashText(pageSource.trim()),
          title: firstHeading(pageSource),
          sectionTitle: sectionTitle,
          verticalIndex: pageIndex + 1,
          verticalCount: verticalPages.length,
          blocks: parseBlocks(pageSource)
        };
        section.pages.push(page);
        pages.push(page);
      });
      return section;
    });
    return { levelId: "terminal-rift", sections: sections, pages: pages };
  }

  function load() {
    return fetch(chapterRoot + "slide.txt", { cache: "no-cache" }).then(function (response) {
      if (!response.ok) throw new Error("情报源响应异常");
      return response.text();
    }).then(adapt);
  }

  function findReference(model, reference) {
    var titles = {
      "gui-cli": ["图形用户界面", "命令行界面"],
      "terminal-shell": ["Shell", "常见终端模拟器"],
      "environment-path": ["环境变量的作用", "CLI 下操作环境变量"],
      "powershell-shortcuts": ["快捷键"],
      "agent": ["实践：claude code 接入智谱", "从 CLI 到 Agent"]
    };
    var wanted = titles[reference] || [];
    for (var pageIndex = 0; pageIndex < model.pages.length; pageIndex += 1) {
      var page = model.pages[pageIndex];
      if (wanted.indexOf(page.title) >= 0 || wanted.indexOf(page.sectionTitle) >= 0) return pageIndex;
    }
    return 0;
  }

  function validateQuestions(original, supplement) {
    if (!Array.isArray(original) || original.length !== 3) throw new Error("原题数量异常");
    if (!supplement || supplement.levelId !== "terminal-rift" || !Array.isArray(supplement.questions) || supplement.questions.length !== 7) {
      throw new Error("补充题数量异常");
    }
    var sourceQuestions = original.map(function (question) {
      var reference = "terminal-shell";
      if (question.q.indexOf("PATH") >= 0) reference = "environment-path";
      if (question.q.indexOf("Agent") >= 0) reference = "agent";
      return {
        id: "cli-original-" + hashText(question.q),
        q: question.q,
        opts: question.opts,
        a: question.a,
        explain: question.explain,
        intelRef: reference
      };
    });
    var questions = sourceQuestions.concat(supplement.questions);
    var ids = {};
    questions.forEach(function (question) {
      if (!question || typeof question.id !== "string" || !/^[a-z0-9-]+$/.test(question.id)) throw new Error("题目 ID 无效");
      if (ids[question.id]) throw new Error("题目 ID 重复");
      ids[question.id] = true;
      if (typeof question.q !== "string" || !question.q.trim()) throw new Error("题干缺失");
      if (!Array.isArray(question.opts) || question.opts.length !== 4 || question.opts.some(function (option) { return typeof option !== "string" || !option.trim(); })) {
        throw new Error("选项无效");
      }
      if (!Number.isInteger(question.a) || question.a < 0 || question.a >= question.opts.length) throw new Error("答案索引无效");
      if (typeof question.explain !== "string" || !question.explain.trim()) throw new Error("解析缺失");
      if (typeof question.intelRef !== "string" || !question.intelRef.trim()) throw new Error("情报定位缺失");
    });
    if (questions.length !== 10) throw new Error("试炼题数必须为 10");
    return questions;
  }

  function loadQuestions() {
    var supplementUrl = new URL("aissop/game/terminal-rift.supplement.json", siteRoot).href;
    return Promise.all([
      fetch(chapterRoot, { cache: "no-cache" }),
      fetch(supplementUrl, { cache: "no-cache" })
    ]).then(function (responses) {
      if (!responses[0].ok || !responses[1].ok) throw new Error("题库响应异常");
      return Promise.all([responses[0].text(), responses[1].json()]);
    }).then(function (payload) {
      var documentNode = new DOMParser().parseFromString(payload[0], "text/html");
      var dataNode = documentNode.querySelector(".quiz-data");
      if (!dataNode) throw new Error("原题数据源缺失");
      var original = JSON.parse(dataNode.textContent).questions;
      return validateQuestions(original, payload[1]);
    });
  }

  window.ZhiyuIntel = { load: load, findReference: findReference, loadQuestions: loadQuestions };
}());
