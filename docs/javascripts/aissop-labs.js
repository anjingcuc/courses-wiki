/* 《智域守望》实验室：稳定场景身份、真实界面与本地只读鉴定。 */
(function () {
  "use strict";

  var LAB_ID = "file-signatures";
  var FORMATS = [
    {
      id: "png",
      name: "PNG 图片",
      extensions: ["png"],
      signatures: [[0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]]
    },
    { id: "jpeg", name: "JPEG 图片", extensions: ["jpg", "jpeg"], signatures: [[0xFF, 0xD8, 0xFF]] },
    { id: "gif", name: "GIF 图片", extensions: ["gif"], signatures: [[0x47, 0x49, 0x46, 0x38]] },
    {
      id: "zip",
      name: "ZIP 容器",
      extensions: ["zip", "docx", "xlsx", "jar"],
      signatures: [[0x50, 0x4B, 0x03, 0x04], [0x50, 0x4B, 0x05, 0x06], [0x50, 0x4B, 0x07, 0x08]]
    },
    {
      id: "rar",
      name: "RAR 压缩包",
      extensions: ["rar"],
      signatures: [[0x52, 0x61, 0x72, 0x21, 0x1A, 0x07, 0x00], [0x52, 0x61, 0x72, 0x21, 0x1A, 0x07, 0x01, 0x00]]
    },
    { id: "pe", name: "PE 可执行文件", extensions: ["exe", "dll", "sys", "scr"], signatures: [[0x4D, 0x5A]] },
    { id: "7z", name: "7-Zip 压缩包", extensions: ["7z"], signatures: [[0x37, 0x7A, 0xBC, 0xAF, 0x27, 0x1C]] },
    { id: "pdf", name: "PDF 文档", extensions: ["pdf"], signatures: [[0x25, 0x50, 0x44, 0x46]] },
    { id: "bmp", name: "BMP 位图", extensions: ["bmp"], signatures: [[0x42, 0x4D]] },
    {
      id: "ole",
      name: "OLE 复合文档",
      extensions: ["doc", "xls", "msi"],
      signatures: [[0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1]]
    }
  ];
  var SCENES = [
    {
      id: "sig-pe-as-jpg",
      title: "照片还是程序？",
      filename: "holiday_photo.jpg",
      bytes: [0x4D, 0x5A, 0x90, 0x00, 0x03, 0x00, 0x00, 0x00, 0x04, 0x00, 0x00, 0x00, 0xFF, 0xFF, 0x00, 0x00],
      options: ["正常的 JPEG 图片", "PE 可执行文件伪装成图片", "ZIP 压缩包", "无法判断"],
      answer: 1,
      explanation: "4D 5A（MZ）表明 PE 格式，与 .jpg 扩展名不符。不要直接双击运行；签名提供格式线索，但本身不证明文件恶意。"
    },
    {
      id: "sig-zip-as-7z",
      title: "压缩包的身份",
      filename: "course_notes.7z",
      bytes: [0x50, 0x4B, 0x03, 0x04, 0x14, 0x00, 0x00, 0x00, 0x08, 0x00, 0x63, 0x9A, 0x51, 0x53, 0xB8, 0x33],
      options: ["7-Zip 压缩包", "ZIP 压缩包", "PDF 文档", "GIF 图片"],
      answer: 1,
      explanation: "50 4B 03 04（PK）是 ZIP 容器签名，与 .7z 扩展名不符。ZIP 容器可承载 docx、xlsx 或 jar，具体用途仍需检查内部结构。"
    },
    {
      id: "sig-pe-driver-sys",
      title: "驱动扩展名之谜",
      filename: "driver.sys",
      bytes: [0x4D, 0x5A, 0x90, 0x00, 0x03, 0x00, 0x00, 0x00, 0x04, 0x00, 0x00, 0x00, 0xFF, 0xFF, 0x00, 0x00],
      options: ["伪装的系统驱动，实际是图片", "正常情况：.sys 与 .exe 同为 PE 格式", "损坏的文件", "文本文件"],
      answer: 1,
      explanation: ".sys、.exe、.dll 与 .scr 都可使用 PE 格式，因此 MZ 与 .sys 一致。扩展名描述用途，签名描述格式；两者一致也不等于安全背书。"
    }
  ];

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

  function sceneById(sceneId) {
    return SCENES.filter(function (scene) { return scene.id === sceneId; })[0] || null;
  }

  function freshLab() {
    return { completedScenes: [], bestResults: {}, attempts: {}, rewardClaimed: false };
  }

  function hex(bytes) {
    return Array.prototype.map.call(bytes, function (value) {
      return value.toString(16).toUpperCase().padStart(2, "0");
    }).join(" ");
  }

  function getLab(state) {
    if (!state.labs || typeof state.labs !== "object" || Array.isArray(state.labs)) state.labs = {};
    if (!state.labs[LAB_ID] || typeof state.labs[LAB_ID] !== "object" || Array.isArray(state.labs[LAB_ID])) {
      state.labs[LAB_ID] = freshLab();
    }
    var lab = state.labs[LAB_ID];
    if (!Array.isArray(lab.completedScenes)) lab.completedScenes = [];
    if (!lab.bestResults || typeof lab.bestResults !== "object" || Array.isArray(lab.bestResults)) lab.bestResults = {};
    if (!lab.attempts || typeof lab.attempts !== "object" || Array.isArray(lab.attempts)) lab.attempts = {};
    if (typeof lab.rewardClaimed !== "boolean") lab.rewardClaimed = lab.completedScenes.length > 0;
    return lab;
  }

  function ensureState(state) {
    if (state) getLab(state);
    return state;
  }

  function validateArchive(value) {
    function require(condition, message) {
      if (!condition) throw new Error(message || "实验档案结构无效，未修改当前进度。");
    }
    if (value.labs === undefined) return;
    require(value.labs && typeof value.labs === "object" && !Array.isArray(value.labs));
    var lab = value.labs[LAB_ID];
    if (lab === undefined) return;
    require(lab && typeof lab === "object" && !Array.isArray(lab));
    require(Array.isArray(lab.completedScenes));
    lab.completedScenes.forEach(function (sceneId) {
      require(typeof sceneId === "string" && !!sceneById(sceneId), "实验场景 ID 无效，未修改当前进度。");
    });
    require(new Set(lab.completedScenes).size === lab.completedScenes.length, "实验场景进度重复，未修改当前进度。");
    require(lab.bestResults && typeof lab.bestResults === "object" && !Array.isArray(lab.bestResults));
    Object.keys(lab.bestResults).forEach(function (sceneId) {
      require(!!sceneById(sceneId), "实验场景 ID 无效，未修改当前进度。");
      require(lab.completedScenes.indexOf(sceneId) >= 0, "实验最佳结果与完成进度不一致，未修改当前进度。");
      require(Number.isInteger(lab.bestResults[sceneId]) && lab.bestResults[sceneId] >= 1, "实验最佳结果无效，未修改当前进度。");
    });
    require(lab.attempts && typeof lab.attempts === "object" && !Array.isArray(lab.attempts));
    Object.keys(lab.attempts).forEach(function (sceneId) {
      require(!!sceneById(sceneId), "实验场景 ID 无效，未修改当前进度。");
      require(Number.isInteger(lab.attempts[sceneId]) && lab.attempts[sceneId] >= 0, "实验尝试计数无效，未修改当前进度。");
    });
    require(typeof lab.rewardClaimed === "boolean", "实验奖励状态无效，未修改当前进度。");
    require(lab.rewardClaimed === (lab.completedScenes.length > 0), "实验奖励状态与场景进度不一致，未修改当前进度。");
  }

  function recordAttempt(game, sceneId) {
    var lab = getLab(game.state);
    lab.attempts[sceneId] = (lab.attempts[sceneId] || 0) + 1;
    game.save();
    return lab.attempts[sceneId];
  }

  function completeScene(game, sceneId, attempts) {
    var lab = getLab(game.state);
    var alreadyCompleted = lab.completedScenes.indexOf(sceneId) >= 0;
    var earned = 0;
    if (!alreadyCompleted) {
      earned = lab.rewardClaimed ? 15 : 50;
      lab.rewardClaimed = true;
      lab.completedScenes.push(sceneId);
    }
    lab.bestResults[sceneId] = lab.bestResults[sceneId] ? Math.min(lab.bestResults[sceneId], attempts) : attempts;
    lab.attempts[sceneId] = 0;
    game.state.coins = (game.state.coins || 0) + earned;
    /* 金币、完成集合与最佳结果在同一个现有冒险档案保存事务中落盘。 */
    game.save();
    return { earned: earned, alreadyCompleted: alreadyCompleted };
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
    var lab = getLab(game.state);
    var screen = element("section", "zg-screen zg-labs zg-lab-hub");
    screen.setAttribute("role", "region");
    screen.setAttribute("aria-label", "实验室枢纽");
    screen.appendChild(topbar(game, "实验室", "返回地图", function () { game.showMap(); }));
    var heading = element("div", "zg-lab-heading");
    heading.appendChild(element("h2", "", "实验室枢纽"));
    heading.appendChild(element("p", "", "选择场景，核对证据并完成鉴定。进度仅保存在本机冒险档案。"));
    heading.appendChild(element("strong", "zg-lab-balance", "金币：" + game.state.coins));
    screen.appendChild(heading);

    var card = element("article", "zg-lab-card");
    card.setAttribute("data-lab-id", LAB_ID);
    var cardHeading = element("div", "zg-lab-card-heading");
    cardHeading.appendChild(element("h3", "", "文件签名鉴定所"));
    cardHeading.appendChild(element("strong", "zg-lab-progress", lab.completedScenes.length + " / " + SCENES.length));
    card.appendChild(cardHeading);
    card.appendChild(element("p", "", "检查头部字节与扩展名是否一致。签名只提供格式线索，不直接判定安全或恶意。"));
    var sceneList = element("div", "zg-lab-scene-list");
    SCENES.forEach(function (scene, index) {
      var completed = lab.completedScenes.indexOf(scene.id) >= 0;
      var sceneButton = button("", "zg-lab-scene", function () { showScene(game, scene.id); });
      sceneButton.setAttribute("data-scene-id", scene.id);
      sceneButton.appendChild(element("span", "zg-lab-scene-number", "场景 " + (index + 1)));
      sceneButton.appendChild(element("strong", "", scene.title));
      sceneButton.appendChild(element("span", completed ? "zg-lab-complete" : "zg-lab-incomplete", completed ? "已完成" : "未完成"));
      sceneList.appendChild(sceneButton);
    });
    card.appendChild(sceneList);
    screen.appendChild(card);
    game.screen.appendChild(screen);
  }

  function matchFormat(bytes) {
    for (var formatIndex = 0; formatIndex < FORMATS.length; formatIndex += 1) {
      var format = FORMATS[formatIndex];
      for (var signatureIndex = 0; signatureIndex < format.signatures.length; signatureIndex += 1) {
        var signature = format.signatures[signatureIndex];
        if (bytes.length < signature.length) continue;
        var matched = signature.every(function (value, index) { return bytes[index] === value; });
        if (matched) return format;
      }
    }
    return null;
  }

  function fileExtension(filename) {
    var parts = filename.toLowerCase().split(".");
    return parts.length > 1 ? parts.pop() : "";
  }

  function createInspector() {
    var inspector = element("aside", "zg-lab-inspector");
    inspector.setAttribute("aria-label", "本地文件鉴定");
    inspector.appendChild(element("h3", "", "本地文件鉴定"));
    inspector.appendChild(element("p", "", "只在浏览器本地只读前 32 字节；不上传，文件名与字节不写入冒险档案。"));
    var input = document.createElement("input");
    input.type = "file";
    input.hidden = true;
    input.tabIndex = -1;
    input.setAttribute("aria-hidden", "true");
    var picker = button("选择本地文件", "zg-primary", function () { input.click(); });
    inspector.appendChild(picker);
    inspector.appendChild(input);
    var filename = element("p", "zg-lab-file-name", "尚未选择文件");
    filename.setAttribute("data-file-name", "");
    var hexView = element("code", "zg-lab-hex zg-lab-file-hex", "");
    hexView.setAttribute("data-file-hex", "");
    var verdict = element("p", "zg-lab-file-verdict", "选择文件后在此显示格式线索。");
    verdict.setAttribute("data-file-verdict", "");
    verdict.setAttribute("role", "status");
    inspector.appendChild(filename);
    inspector.appendChild(hexView);
    inspector.appendChild(verdict);
    var readToken = 0;

    function clearResult(message) {
      readToken += 1;
      filename.textContent = "尚未选择文件";
      hexView.textContent = "";
      verdict.className = "zg-lab-file-verdict";
      verdict.textContent = message;
    }

    input.addEventListener("cancel", function () {
      clearResult("已取消选择：未读取文件，既有鉴定结果已清除。");
    });
    input.addEventListener("change", function () {
      var file = input.files && input.files[0];
      if (!file) {
        clearResult("未选择文件：未读取任何内容。");
        return;
      }
      var token = readToken + 1;
      readToken = token;
      filename.textContent = "文件：" + file.name;
      hexView.textContent = "";
      verdict.className = "zg-lab-file-verdict";
      verdict.textContent = "正在本地读取头部字节…";
      if (file.size === 0) {
        verdict.className = "zg-lab-file-verdict is-wrong";
        verdict.textContent = "空文件：没有可检查的头部字节，未计入挑战进度。";
        return;
      }
      var reader = new FileReader();
      reader.onerror = function () {
        if (token !== readToken) return;
        hexView.textContent = "";
        verdict.className = "zg-lab-file-verdict is-wrong";
        verdict.textContent = "文件读取失败：未获得头部字节，请重新选择。";
      };
      reader.onload = function () {
        if (token !== readToken) return;
        var bytes = new Uint8Array(reader.result);
        hexView.textContent = hex(bytes);
        if (bytes.length < 2) {
          verdict.className = "zg-lab-file-verdict is-wrong";
          verdict.textContent = "文件过短：不足 2 字节，无法可靠匹配签名。";
          return;
        }
        var format = matchFormat(bytes);
        if (!format) {
          verdict.className = "zg-lab-file-verdict is-wrong";
          verdict.textContent = "不支持的格式：未识别出已知签名。可能是纯文本或未收录格式；不能据此判定文件安全。";
          return;
        }
        var extension = fileExtension(file.name);
        if (format.extensions.indexOf(extension) >= 0) {
          verdict.className = "zg-lab-file-verdict is-correct";
          verdict.textContent = "匹配：" + format.name + "。头部签名与扩展名一致；这只是格式线索，不是安全背书。";
        } else {
          verdict.className = "zg-lab-file-verdict is-wrong";
          verdict.textContent = "扩展名与头部签名不符：检测到" + format.name + "。不要直接双击运行；签名不匹配不等于必然恶意。";
        }
      };
      reader.readAsArrayBuffer(file.slice(0, 32));
    });
    return inspector;
  }

  function showScene(game, sceneId) {
    var scene = sceneById(sceneId);
    if (!scene) {
      showHub(game);
      return;
    }
    game.closeModal(false);
    game.clearScreen();
    var screen = element("section", "zg-screen zg-labs zg-lab-scene-screen");
    screen.setAttribute("role", "region");
    screen.setAttribute("aria-label", "文件签名鉴定所");
    screen.setAttribute("data-active-scene", scene.id);
    screen.appendChild(topbar(game, "文件签名鉴定所", "返回实验室", function () { showHub(game); }));
    var heading = element("div", "zg-lab-heading");
    heading.appendChild(element("h2", "", scene.title));
    var balance = element("strong", "zg-lab-balance", "金币：" + game.state.coins);
    heading.appendChild(balance);
    screen.appendChild(heading);

    var challenge = element("article", "zg-lab-challenge");
    challenge.appendChild(element("span", "zg-eyebrow", "安全合成挑战样本"));
    challenge.appendChild(element("h3", "", scene.filename));
    challenge.appendChild(element("p", "", "头部字节"));
    challenge.appendChild(element("code", "zg-lab-hex", hex(scene.bytes))).setAttribute("data-sample-hex", "");
    challenge.appendChild(element("p", "", "根据头部签名与扩展名，选择最准确的鉴定结论。"));
    var options = element("div", "zg-lab-options");
    var feedback = element("p", "zg-lab-feedback", "");
    var explanation = element("p", "zg-lab-explanation", "");
    var optionButtons = [];
    scene.options.forEach(function (label, optionIndex) {
      var option = button(label, "", function () {
        var attempts = recordAttempt(game, scene.id);
        if (optionIndex !== scene.answer) {
          feedback.className = "zg-lab-feedback is-wrong";
          feedback.setAttribute("role", "alert");
          feedback.textContent = "鉴定未通过：结论与头部证据不符。本次不发放金币，可重新选择。";
          explanation.textContent = "先核对高亮字节对应的格式，再判断它与扩展名是否属于同一格式体系。";
          return;
        }
        var result = completeScene(game, scene.id, attempts);
        optionButtons.forEach(function (item) { item.disabled = true; });
        feedback.className = "zg-lab-feedback is-correct";
        feedback.setAttribute("role", "status");
        var rewardText = result.alreadyCompleted ? "重复完成 +0 金币" : (result.earned === 50 ? "实验首通 +50 金币（已包含首个场景）" : "新场景首通 +15 金币");
        feedback.textContent = "鉴定正确 · 场景完成 · " + rewardText;
        explanation.textContent = scene.explanation;
        balance.textContent = "金币：" + game.state.coins;
      });
      optionButtons.push(option);
      options.appendChild(option);
    });
    challenge.appendChild(options);
    challenge.appendChild(feedback);
    challenge.appendChild(explanation);
    screen.appendChild(challenge);
    screen.appendChild(createInspector());
    game.screen.appendChild(screen);
  }

  window.ZhiyuLabs = {
    ensureState: ensureState,
    validateArchive: validateArchive,
    showHub: showHub,
    showScene: showScene
  };
}());
