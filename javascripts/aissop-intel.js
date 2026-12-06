/* 曙光港区与系统中枢情报适配器：按稳定 levelId 读取权威正文与原题，不保存其可编辑副本。 */
(function () {
  "use strict";

  var currentScript = document.currentScript;
  var jsRoot = currentScript ? new URL("./", currentScript.src).href : "/courses-wiki/javascripts/";
  var siteRoot = new URL("../", jsRoot).href;
  var activeChapterRoot = new URL("aissop/cli-to-agent/", siteRoot).href;
  /* 行动须知中不得接入的真实样本附件（按关卡配置的正则匹配 href）；命中时只保留文字说明，不生成链接、不探测。 */
  var blockedAttachmentPattern = null;

  function levelConfig(levelId) {
    return window.ZhiyuCampaign.get(levelId || "terminal-rift");
  }

  function chapterRoot(levelId) {
    return new URL(levelConfig(levelId).chapterPath, siteRoot).href;
  }

  function isBlockedAttachment(href) {
    /* 规则按关卡配置，专用于真实样本压缩包：无论本地路径还是校内外链，都只保留文字说明。 */
    if (!blockedAttachmentPattern || !href) return false;
    return blockedAttachmentPattern.test(href);
  }

  function blockedSampleStatus() {
    var status = document.createElement("span");
    status.className = "zg-signal-blocked zg-resource-status";
    status.setAttribute("role", "status");
    status.textContent = "样本附件未接入 · 游戏不提供真实恶意样本";
    return status;
  }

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
      return new URL(path, activeChapterRoot).href;
    } catch (error) {
      return null;
    }
  }

  function missingSignal() {
    var missing = document.createElement("span");
    missing.className = "zg-signal-missing zg-resource-status";
    missing.setAttribute("role", "status");
    missing.textContent = "信号缺失 · 当前资源不可用";
    return missing;
  }

  function probeLocalResource(url, status, onUnavailable) {
    status.setAttribute("role", "status");
    status.textContent = "正在校验资源信号…";
    function unavailable() {
      var replacement = missingSignal();
      status.replaceWith(replacement);
      if (onUnavailable) onUnavailable();
    }
    fetch(url, { method: "HEAD", cache: "no-cache" }).then(function (response) {
      if (!response.ok) throw new Error("资源不存在");
      var length = Number(response.headers.get("content-length") || 0);
      if (length > 1024) return null;
      return fetch(url, { cache: "no-cache" }).then(function (bodyResponse) {
        if (!bodyResponse.ok) throw new Error("资源不存在");
        return bodyResponse.text();
      }).then(function (text) {
        if (/^version https:\/\/git-lfs\.github\.com\/spec\/v1/.test(text.trim())) throw new Error("LFS 指针而非资源");
      });
    }).then(function () {
      status.className = "zg-resource-ready";
      status.textContent = "资源信号可用";
    }).catch(unavailable);
  }

  function appendLink(container, label, href, probeAttachment) {
    if (probeAttachment && isBlockedAttachment(href)) {
      container.appendChild(document.createTextNode(label + " "));
      container.appendChild(blockedSampleStatus());
      return null;
    }
    var link = document.createElement("a");
    link.textContent = label;
    link.href = href;
    if (/^https?:\/\//i.test(href)) {
      link.target = "_blank";
      link.rel = "noopener noreferrer";
    }
    container.appendChild(link);
    var local = href.indexOf(siteRoot) === 0;
    if (probeAttachment && local && /\.(?:pdf|zip|rar|exe|whl|mp4)(?:[?#]|$)/i.test(href)) {
      var status = document.createElement("span");
      status.className = "zg-resource-probe";
      container.appendChild(status);
      probeLocalResource(href, status);
    }
    return link;
  }

  var RED_STYLE = /\bstyle\s*=\s*["']?[^"'>]*\bcolor\s*:\s*(?:red\b|#f00\b|#ff0000\b)/i;
  var RED_ATTRIBUTE = /\bcolor\s*=\s*["']?(?:red|#f00|#ff0000)["']?/i;
  var WARN_OPEN = "\uE000";
  var WARN_CLOSE = "\uE001";

  function isRedElement(node) {
    /* 原稿唯一的内联颜色是红色（16 处）；只有红色被映射为警示色，其它颜色属性一律丢弃。 */
    return RED_STYLE.test(node.getAttribute("style") || "") || RED_ATTRIBUTE.test("color=" + (node.getAttribute("color") || ""));
  }

  function inlineNodes(text) {
    /* 情报正文是原章节资料的唯一事实源（规格 §4 / US14）：只还原 reveal 讲稿里 \$ 的转义，绝不做任何词汇改写；
       §1 的措辞禁令只约束游戏界面与操作文案，不约束原始正文。 */
    text = text.replace(/\\\$/g, "$");
    /* 原稿唯一的内联颜色是红色：映射为警示橙红的 mark.zg-intel-warn（哨兵用私用区字符，正文里不会出现），
       文字逐字不变；无颜色的 <b> 仍是加粗；其它颜色属性不放行。 */
    text = text.replace(/<(b|strong|span|font)\b([^>]*)>([\s\S]*?)<\/\1\s*>/gi, function (whole, tag, attributes, inner) {
      var bold = /^(?:b|strong)$/i.test(tag);
      if (RED_STYLE.test(attributes) || RED_ATTRIBUTE.test("color=" + attributes)) {
        return WARN_OPEN + (bold ? "**" + inner + "**" : inner) + WARN_CLOSE;
      }
      return bold ? "**" + inner + "**" : inner;
    });
    /* reveal 讲稿里的 <p>/<span>/<div>/<font> 只是排版容器：去掉标签只留文字，样式属性不进入界面。 */
    text = text.replace(/<\/?(?:p|span|div|font)\b[^>]*>/gi, "").replace(/&nbsp;/gi, " ");
    var container = document.createDocumentFragment();
    var pattern = /(\uE000[\s\S]*?\uE001|\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\([^)]+\)|<br\s*\/?>|<sup\b[^>]*>[^<]*<\/sup>|<https?:\/\/[^>\s]+>)/gi;
    var cursor = 0;
    var match;
    while ((match = pattern.exec(text))) {
      if (match.index > cursor) container.appendChild(document.createTextNode(text.slice(cursor, match.index)));
      var token = match[0];
      if (token.charAt(0) === WARN_OPEN) {
        var mark = document.createElement("mark");
        mark.className = "zg-intel-warn";
        mark.appendChild(inlineNodes(token.slice(1, -1)));
        container.appendChild(mark);
      } else if (/^<br/i.test(token)) {
        container.appendChild(document.createElement("br"));
      } else if (/^<sup/i.test(token)) {
        var sup = document.createElement("sup");
        sup.textContent = token.replace(/<[^>]+>/g, "");
        container.appendChild(sup);
      } else if (/^<https?:\/\//i.test(token)) {
        var automaticUrl = token.slice(1, -1);
        var automaticHref = resourceUrl(automaticUrl, true);
        if (automaticHref) appendLink(container, automaticUrl, automaticHref, false);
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
          appendLink(container, parts[1], href, true);
        } else if (parts) {
          container.appendChild(document.createTextNode(parts[1]));
        }
      }
      cursor = match.index + token.length;
    }
    if (cursor < text.length) container.appendChild(document.createTextNode(text.slice(cursor)));
    return container;
  }

  function decodeEntities(text) {
    var named = { amp: "&", lt: "<", gt: ">", quot: "\"", apos: "'" };
    return text.replace(/&(?:#(\d+)|#x([0-9a-f]+)|(amp|lt|gt|quot|apos));/gi, function (entity, decimal, hexadecimal, name) {
      if (name) return named[name.toLowerCase()];
      var value = parseInt(decimal || hexadecimal, decimal ? 10 : 16);
      return value >= 0 && value <= 0x10ffff ? String.fromCodePoint(value) : entity;
    });
  }

  function appendInline(node, text) {
    node.appendChild(inlineNodes(decodeEntities(text)));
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

  function highlightCode(code) {
    /* 语法高亮只发生在渲染层：带语言标注的代码块交给本地 Prism 精简版（aissop-highlight.js）着色，
       token 只包裹原有文字，代码文本逐字不变；组件缺席时保持纯文本。 */
    if (window.ZhiyuHighlight) window.ZhiyuHighlight.highlight(code);
  }

  /* 深底截图判定（ADR-0003 §12）：图片加载后缩到 24×24 做稀疏面积采样，透明像素按纸面（白）合成；
     “大部分面积是暗的，且外侧两格边带也是暗的”才算深底截图，结果写在 figure 的公开 data-tone 上。
     不用四角法：带浅色任务栏 / 标题栏的 CMD 截图四角不一，浅灰底、顶部深蓝条的 BIOS 界面又会四角全暗；
     面积法单独用会把白边距的深色照片拼图判成深底，边带条件把它排除。两步缩放近似面积平均。
     canvas 被跨域图片污染等异常时按浅底处理，只失去显示器边框，图片照常显示。 */
  var TONE_GRID = 24;
  var TONE_DARK_LUMINANCE = 0.35;
  var TONE_DARK_FRACTION = 0.6;
  var TONE_BAND = 2;

  function relativeLuminance(red, green, blue) {
    function channel(value) {
      var ratio = value / 255;
      return ratio <= 0.03928 ? ratio / 12.92 : Math.pow((ratio + 0.055) / 1.055, 2.4);
    }
    return 0.2126 * channel(red) + 0.7152 * channel(green) + 0.0722 * channel(blue);
  }

  function imageTone(image) {
    try {
      var width = image.naturalWidth;
      var height = image.naturalHeight;
      if (!width || !height) return "light";
      var middle = document.createElement("canvas");
      middle.width = Math.min(192, width);
      middle.height = Math.max(1, Math.round(middle.width * height / width));
      var middleContext = middle.getContext("2d");
      middleContext.imageSmoothingEnabled = true;
      middleContext.imageSmoothingQuality = "high";
      middleContext.drawImage(image, 0, 0, middle.width, middle.height);
      var canvas = document.createElement("canvas");
      canvas.width = TONE_GRID;
      canvas.height = TONE_GRID;
      var context = canvas.getContext("2d", { willReadFrequently: true });
      context.fillStyle = "#ffffff";
      context.fillRect(0, 0, TONE_GRID, TONE_GRID);
      context.imageSmoothingEnabled = true;
      context.imageSmoothingQuality = "high";
      context.drawImage(middle, 0, 0, TONE_GRID, TONE_GRID);
      var data = context.getImageData(0, 0, TONE_GRID, TONE_GRID).data;
      var dark = 0;
      var bandDark = 0;
      var band = 0;
      for (var y = 0; y < TONE_GRID; y += 1) {
        for (var x = 0; x < TONE_GRID; x += 1) {
          var offset = (y * TONE_GRID + x) * 4;
          var isDark = relativeLuminance(data[offset], data[offset + 1], data[offset + 2]) < TONE_DARK_LUMINANCE;
          if (isDark) dark += 1;
          if (x < TONE_BAND || x >= TONE_GRID - TONE_BAND || y < TONE_BAND || y >= TONE_GRID - TONE_BAND) {
            band += 1;
            if (isDark) bandDark += 1;
          }
        }
      }
      return dark >= TONE_GRID * TONE_GRID * TONE_DARK_FRACTION && bandDark >= band * TONE_DARK_FRACTION ? "dark" : "light";
    } catch (error) {
      return "light";
    }
  }

  function toneFigure(figure, image) {
    function classify() {
      figure.setAttribute("data-tone", imageTone(image));
    }
    if (image.complete && image.naturalWidth) classify();
    else image.addEventListener("load", classify, { once: true });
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
        highlightCode(code);
        blocks.push(pre);
        continue;
      }
      if (/^<video\b/i.test(line)) {
        var videoLines = [line];
        while (index < lines.length && !/<\/video>/i.test(lines[index])) {
          index += 1;
          if (index < lines.length) videoLines.push(lines[index]);
        }
        if (index < lines.length) index += 1;
        var videoMarkup = videoLines.join("\n");
        var sourceMatch = /\bsrc\s*=\s*["']([^"']+)["']/i.exec(videoMarkup);
        var videoFigure = document.createElement("figure");
        videoFigure.className = "zg-intel-figure zg-video-figure";
        var videoSrc = sourceMatch && resourceUrl(sourceMatch[1], false);
        if (videoSrc) {
          var video = document.createElement("video");
          video.controls = true;
          video.preload = "none";
          video.src = videoSrc;
          video.textContent = "你的浏览器不支持 video 标签。";
          videoFigure.appendChild(video);
          appendLink(videoFigure, "视频资源地址", videoSrc, false);
          var videoStatus = document.createElement("span");
          videoStatus.className = "zg-resource-probe";
          videoFigure.appendChild(videoStatus);
          var videoUnavailable = function () {
            if (video.isConnected) video.remove();
          };
          probeLocalResource(videoSrc, videoStatus, videoUnavailable);
          video.addEventListener("error", function () {
            if (!videoStatus.isConnected) return;
            videoStatus.replaceWith(missingSignal());
            videoUnavailable();
          }, { once: true });
        } else {
          videoFigure.appendChild(missingSignal());
        }
        blocks.push(videoFigure);
        continue;
      }
      var image = /^!\[([^\]]*)\]\(([^)]+)\)\s*$/.exec(line);
      if (image) {
        var figure = document.createElement("figure");
        figure.className = "zg-intel-figure";
        var src = resourceUrl(image[2].trim(), false);
        if (src) {
          var img = document.createElement("img");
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
          toneFigure(figure, img);
          img.src = src;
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

  function appendSafeHtmlInline(target, sourceNode, probeAttachment) {
    Array.prototype.forEach.call(sourceNode.childNodes, function (child) {
      if (child.nodeType === Node.TEXT_NODE) {
        target.appendChild(document.createTextNode(child.nodeValue));
        return;
      }
      if (child.nodeType !== Node.ELEMENT_NODE) return;
      var tag = child.tagName.toLowerCase();
      if (/^(?:script|style|iframe|object|embed|form|input|button)$/.test(tag)) return;
      if (tag === "a") {
        var href = resourceUrl(child.getAttribute("href") || "", true);
        if (href) appendLink(target, child.textContent, href, probeAttachment);
        else target.appendChild(document.createTextNode(child.textContent));
        return;
      }
      if (tag === "br") {
        target.appendChild(document.createElement("br"));
        return;
      }
      if (tag === "img") return;
      if (isRedElement(child)) {
        /* 行动须知来自章节 HTML：同样的规则——只有红色映射为警示色，其余样式属性不进入界面。 */
        var mark = document.createElement("mark");
        mark.className = "zg-intel-warn";
        var inner = /^(?:b|strong)$/i.test(tag) ? document.createElement("strong") : mark;
        appendSafeHtmlInline(inner, child, probeAttachment);
        if (inner !== mark) mark.appendChild(inner);
        target.appendChild(mark);
        return;
      }
      var allowed = { strong: "strong", b: "strong", em: "em", i: "em", code: "code", small: "small", sup: "sup", sub: "sub" };
      var inline = document.createElement(allowed[tag] || "span");
      appendSafeHtmlInline(inline, child, probeAttachment);
      target.appendChild(inline);
    });
    return target;
  }

  function safeHtmlList(source, probeAttachment) {
    var list = document.createElement(source.tagName.toLowerCase() === "ol" ? "ol" : "ul");
    Array.prototype.forEach.call(source.children, function (sourceItem) {
      if (sourceItem.tagName.toLowerCase() !== "li") return;
      var item = document.createElement("li");
      Array.prototype.forEach.call(sourceItem.childNodes, function (child) {
        if (child.nodeType === Node.ELEMENT_NODE && /^(?:ul|ol)$/i.test(child.tagName)) {
          item.appendChild(safeHtmlList(child, probeAttachment));
        } else if (child.nodeType === Node.ELEMENT_NODE && child.tagName.toLowerCase() === "p") {
          appendSafeHtmlInline(item, child, probeAttachment);
        } else {
          var wrapper = document.createElement("span");
          if (child.nodeType === Node.TEXT_NODE) wrapper.textContent = child.nodeValue;
          else if (child.nodeType === Node.ELEMENT_NODE) appendSafeHtmlInline(wrapper, child, probeAttachment);
          item.appendChild(wrapper);
        }
      });
      list.appendChild(item);
    });
    return list;
  }

  function safeHtmlTable(source, probeAttachment) {
    var table = document.createElement("table");
    Array.prototype.forEach.call(source.querySelectorAll("tr"), function (sourceRow) {
      var row = document.createElement("tr");
      Array.prototype.forEach.call(sourceRow.children, function (sourceCell) {
        var tag = sourceCell.tagName.toLowerCase() === "th" ? "th" : "td";
        var cell = document.createElement(tag);
        appendSafeHtmlInline(cell, sourceCell, probeAttachment);
        row.appendChild(cell);
      });
      table.appendChild(row);
    });
    return table;
  }

  function htmlHeadingText(sourceHeading) {
    var copy = sourceHeading.cloneNode(true);
    Array.prototype.forEach.call(copy.querySelectorAll(".headerlink"), function (link) { link.remove(); });
    return copy.textContent.replace(/\s+/g, " ").trim();
  }

  function safeHtmlBlocks(container, probeAttachment) {
    var blocks = [];
    Array.prototype.forEach.call(container.childNodes, function (child) {
      if (child.nodeType === Node.TEXT_NODE) {
        if (child.nodeValue.trim()) blocks.push(elementWithText("p", child.nodeValue.trim()));
        return;
      }
      if (child.nodeType !== Node.ELEMENT_NODE) return;
      var tag = child.tagName.toLowerCase();
      if (/^(?:script|style|iframe|object|embed|form)$/.test(tag)) return;
      if (/^h[1-6]$/.test(tag)) {
        var heading = document.createElement("h3");
        heading.className = "zg-intel-source-heading zg-level-3";
        heading.textContent = htmlHeadingText(child);
        blocks.push(heading);
      } else if (tag === "pre") {
        var pre = document.createElement("pre");
        var code = document.createElement("code");
        var sourceCode = child.querySelector("code");
        var language = sourceCode && /language-([a-z0-9_-]+)/i.exec(sourceCode.className);
        if (language) code.className = "language-" + language[1];
        code.textContent = (sourceCode || child).textContent.replace(/^\n|\n$/g, "");
        pre.appendChild(code);
        highlightCode(code);
        blocks.push(pre);
      } else if (/^(?:ul|ol)$/.test(tag)) {
        blocks.push(safeHtmlList(child, probeAttachment));
      } else if (tag === "table") {
        blocks.push(safeHtmlTable(child, probeAttachment));
      } else if (/^(?:div|section|article)$/.test(tag)) {
        blocks = blocks.concat(safeHtmlBlocks(child, probeAttachment));
      } else {
        var paragraph = document.createElement("p");
        appendSafeHtmlInline(paragraph, child, probeAttachment);
        blocks.push(paragraph);
      }
    });
    return blocks;
  }

  function elementWithText(tag, text) {
    var node = document.createElement(tag);
    node.textContent = text;
    return node;
  }

  function appendActionPages(model, chapterDocument) {
    var config = levelConfig(model.levelId);
    var headings = config.actionHeadings || [];
    if (!headings.length) return model;
    var section = { id: config.intelPrefix + "-actions", title: "行动须知", pages: [] };
    headings.forEach(function (wanted) {
      var sourceHeading = Array.prototype.find.call(chapterDocument.querySelectorAll("h2"), function (heading) {
        return htmlHeadingText(heading) === wanted;
      });
      var container = sourceHeading && sourceHeading.closest(".pyv2");
      if (!container) throw new Error("行动须知源章节缺失");
      var title = "行动须知 · " + wanted;
      var page = {
        id: config.intelPrefix + "-action-" + hashText(title + "\n" + container.textContent),
        title: title,
        sectionTitle: "行动须知",
        verticalIndex: section.pages.length + 1,
        verticalCount: headings.length,
        blocks: []
      };
      var heading = elementWithText("h3", title);
      heading.className = "zg-intel-source-heading";
      page.blocks.push(heading);
      var safety = elementWithText("aside", config.actionSafety);
      safety.className = "zg-intel-safety";
      safety.setAttribute("role", "note");
      safety.setAttribute("aria-label", "行动安全边界");
      page.blocks.push(safety);
      /* 行动须知中的本地附件（如作业程序）同样校验信号，缺失时显示“信号缺失”而非伪造可用。 */
      page.blocks = page.blocks.concat(safeHtmlBlocks(container, true).slice(1));
      section.pages.push(page);
      model.pages.push(page);
    });
    model.sections.push(section);
    return model;
  }

  function adapt(source, levelId) {
    var config = levelConfig(levelId);
    activeChapterRoot = chapterRoot(config.id);
    var cleaned = source.replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, "").replace(/<!--[\s\S]*?-->/g, "");
    var pages = [];
    var sections = splitOutsideCode(cleaned, "---").filter(function (section) { return section.trim(); }).map(function (sectionSource) {
      var sectionTitle = firstHeading(sectionSource);
      var section = {
        id: config.intelPrefix + "-section-" + hashText(sectionTitle),
        title: sectionTitle,
        pages: []
      };
      var verticalPages = splitOutsideCode(sectionSource, "--").filter(function (page) { return page.trim(); });
      verticalPages.forEach(function (pageSource, pageIndex) {
        var page = {
          id: config.intelPrefix + "-intel-" + hashText(pageSource.trim()),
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
    return { levelId: config.id, sections: sections, pages: pages };
  }

  function load(levelId) {
    var config = levelConfig(levelId);
    activeChapterRoot = chapterRoot(config.id);
    blockedAttachmentPattern = config.actionBlockedAttachments ? new RegExp(config.actionBlockedAttachments, "i") : null;
    /* 旧慕课资料的讲稿是 slide.xml，其余章节为 slide.txt；两者都是各章唯一的正文事实源。 */
    var requests = [fetch(activeChapterRoot + (config.slideSource || "slide.txt"), { cache: "no-cache" })];
    if ((config.actionHeadings || []).length) requests.push(fetch(activeChapterRoot, { cache: "no-cache" }));
    return Promise.all(requests).then(function (responses) {
      if (responses.some(function (response) { return !response.ok; })) throw new Error("情报源响应异常");
      return Promise.all(responses.map(function (response) { return response.text(); }));
    }).then(function (sources) {
      var model = adapt(sources[0], config.id);
      if (sources[1]) {
        var chapterDocument = new DOMParser().parseFromString(sources[1], "text/html");
        appendActionPages(model, chapterDocument);
      }
      return model;
    });
  }

  function findReference(model, reference) {
    var titles = levelConfig(model.levelId).references || {};
    var wanted = titles[reference] || [];
    for (var pageIndex = 0; pageIndex < model.pages.length; pageIndex += 1) {
      var page = model.pages[pageIndex];
      if (wanted.indexOf(page.title) >= 0 || wanted.indexOf(page.sectionTitle) >= 0) return pageIndex;
    }
    return 0;
  }

  function originalReference(config, text) {
    if (config.id === "terminal-rift") {
      if (text.indexOf("PATH") >= 0) return "environment-path";
      if (text.indexOf("Agent") >= 0) return "agent";
    }
    if (config.id === "zero-gate" && text.indexOf("CTF") >= 0) return "security-path";
    if (config.id === "core-district" && /操作系统|CPU|内存|硬件/.test(text)) return "hardware-os";
    if (config.id === "data-repair") {
      if (/删除|恢复/.test(text)) return "recovery";
      if (/格式化/.test(text)) return "disks";
    }
    if (config.id === "pipeline-foundry") {
      if (/帮助/.test(text)) return "cmdlets";
      if (/管理员/.test(text)) return "powershell-basics";
    }
    if (config.id === "automation-workshop") {
      if (/帮助/.test(text)) return "command-help";
      if (/内部命令|外部命令/.test(text)) return "command-commands";
    }
    if (config.id === "mirror-isle") {
      if (/快照|病毒|恶意/.test(text)) return "vm-isolation";
      if (/增强件/.test(text)) return "guest-additions";
    }
    if (config.id === "boot-gate") {
      if (/Legacy BIOS/.test(text)) return "boot-partition";
      if (/UEFI 还是 Legacy/.test(text)) return "boot-type";
      if (/GPT|MBR/.test(text)) return "partition-types";
    }
    if (config.id === "process-tower") {
      if (/新建一个用户/.test(text)) return "user-commands";
      if (/进程列表/.test(text)) return "tasklist";
      if (/Process Explorer/.test(text)) return "process-explorer";
    }
    if (config.id === "plague-zone") {
      if (/APT/.test(text)) return "malware-stages";
      if (/宏病毒/.test(text)) return "malware-types";
      if (/寄生方式/.test(text)) return "malware-classification";
    }
    if (config.id === "hunter-core") {
      if (/五个根节点|当前用户.*配置/.test(text)) return "registry-intro";
      if (/自启动|Run/.test(text)) return "autorun-hkcu";
      if (/虚拟机/.test(text)) return "analysis-action";
    }
    return config.originalReference;
  }

  function validateQuestions(original, supplement, levelId) {
    var config = levelConfig(levelId);
    if (!Array.isArray(original) || original.length !== 3) throw new Error("原题数量异常");
    if (!supplement || supplement.levelId !== config.id || !Array.isArray(supplement.questions) || supplement.questions.length !== 7) {
      throw new Error("补充题数量异常");
    }
    var sourceQuestions = original.map(function (question) {
      return {
        id: config.originalIdPrefix + hashText(question.q),
        q: question.q,
        opts: question.opts,
        a: question.a,
        explain: question.explain,
        intelRef: originalReference(config, question.q)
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

  function loadQuestions(levelId) {
    var config = levelConfig(levelId);
    var supplementUrl = new URL("aissop/game/" + config.supplement, siteRoot).href;
    return Promise.all([
      fetch(chapterRoot(config.id), { cache: "no-cache" }),
      fetch(supplementUrl, { cache: "no-cache" })
    ]).then(function (responses) {
      if (!responses[0].ok || !responses[1].ok) throw new Error("题库响应异常");
      return Promise.all([responses[0].text(), responses[1].json()]);
    }).then(function (payload) {
      var documentNode = new DOMParser().parseFromString(payload[0], "text/html");
      var dataNode = documentNode.querySelector(".quiz-data");
      if (!dataNode) throw new Error("原题数据源缺失");
      var original = JSON.parse(dataNode.textContent).questions;
      return validateQuestions(original, payload[1], config.id);
    });
  }

  window.ZhiyuIntel = { load: load, findReference: findReference, loadQuestions: loadQuestions };
}());
