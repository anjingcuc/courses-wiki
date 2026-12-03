/* 《智域守望》情报站语法高亮接入（视觉 T07）：只对带语言标注且属于 PowerShell / Python / Bash / 批处理的
   代码块着色；无标注的代码块保持纯文本。Prism 精简捆绑见 vendor/prism/prism-aissop.min.js（手动模式），
   它不会自行扫描页面，着色只在这里对情报站渲染层创建的 code 元素显式触发。 */
(function () {
  "use strict";

  /* 原稿围栏标注 → Prism 语法名。Prism 自带 py/sh/shell 别名；原稿的 ```bat 不是 Prism 别名，映射到 batch。 */
  var grammarOf = {
    powershell: "powershell",
    python: "python",
    py: "python",
    bash: "bash",
    sh: "bash",
    shell: "bash",
    batch: "batch",
    bat: "batch",
    cmd: "batch",
  };
  var languages = ["powershell", "python", "bash", "bat"];

  function highlight(code) {
    if (!code || code.nodeType !== 1 || !window.Prism) return code;
    var match = /(?:^|\s)language-([a-z0-9_-]+)(?:\s|$)/i.exec(code.className || "");
    var grammar = match && grammarOf[match[1].toLowerCase()];
    if (!grammar || !Prism.languages[grammar]) return code;
    /* 用底层 highlight 而不是 highlightElement：后者按元素类名查语法，遇到 ```bat 会找不到 batch。 */
    code.innerHTML = Prism.highlight(code.textContent, Prism.languages[grammar], grammar);
    return code;
  }

  window.ZhiyuHighlight = { highlight: highlight, languages: languages.slice() };
}());
