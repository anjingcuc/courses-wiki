---
title: Python 程序设计
hide:
  - navigation
  - toc
---

<div class="pyv2-hero" data-pyv2-page>
  <div class="inner">
    <div class="cols">
      <div>
        <div class="badge-row">
          <span class="badge">V2 · 2026 修订版</span>
          <span class="badge v">48 课时 · 5 模块</span>
          <span class="badge">2026 秋季</span>
        </div>
        <h1>Python 程序设计<br><span class="grad">面向 AI 时代的修订版</span></h1>
        <p class="sub">AI 已经能写出可运行的代码，编程课还教什么？本课程的回答：<b style="color:#0f172a">提出需求、发现问题、设计品味</b>。
        从第一行代码走到独立交付一个可交互、可持久化、可测试的完整应用——全程与 AI 结对开发，
        并在期末项目中说明每个需求、判断与设计取舍的理由。</p>
        <div class="cta-row">
          <a class="pyv2-btn primary" href="v2/m0/">从 M0 开始学习 →</a>
          <a class="pyv2-btn ghost" href="/courses-wiki/pyquest/">进入闯关 · 蟒蛇远征 →</a>
          <a class="pyv2-btn ghost" href="#_2">查看课程地图</a>
          <a class="pyv2-btn ghost" href="#final-project">期末项目要求 →</a>
          <a class="pyv2-btn ghost" href="/courses-wiki/teaching-innovation/">教学创新汇报 →</a>
        </div>
      </div>
      <div>
        <div class="pyv2-terminal" data-terminal>
          <script type="application/json" class="term-data">
          {
            "loop": true,
            "lines": [
              {"t": "dim",  "x": "# 第一节课：10 分钟做出一个 AI 聊天网页"},
              {"t": "in",   "x": "$ kimi \"做一个 AI 聊天页面，流式输出\""},
              {"t": "dim",  "x": "⠿ 生成 index.html + chat.js ..."},
              {"t": "out",  "x": "✓ 完成（37 行，含流式渲染）"},
              {"t": "in",   "x": "$ python -m http.server 8000"},
              {"t": "dim",  "x": "Serving HTTP on http://localhost:8000"},
              {"t": "ai",   "x": "你：用一句话解释什么是列表推导式"},
              {"t": "ai",   "x": "AI：边遍历边加工、直接产出列表的紧凑写法："},
              {"t": "ai",   "x": "    [x*2 for x in range(5)] → [0, 2, 4, 6, 8]"},
              {"t": "dim",  "x": "# 学期末，你将独立完成同级别的应用"}
            ]
          }
          </script>
          <div class="bar">
            <span class="dot r"></span><span class="dot y"></span><span class="dot g"></span>
            <span class="title">第 1 节课现场 · AI 结对编程演示</span>
          </div>
          <div class="body"></div>
        </div>
      </div>
    </div>
  </div>
</div>

<div class="pyv2" data-pyv2-page>
  <span id="_2"></span>
  <h2 id="weeks" class="pyv2-weeks-h2" style="font-size:22px;">5 幕 × 8 周 · 课程时间线</h2>
  <p>模块是「幕」，周课件是「场」：5 个模块把前 8 周分为 5 幕，幕标题直达模块页（要点串讲、运行场、随堂小测）。
  每张周卡片直达当周周课件，并按主/次顺序列出经典课件的对照章节，课堂上可即时对照切换新旧讲法。
  在经典课件中没有对照章节的周标注「全新内容」。剩余课时用于期末项目，要求见下方<a href="#final-project" style="color:#0284c7;font-weight:600;">期末项目</a>板块。</p>

  <div class="pyv2-timeline">
  <section class="pyv2-act" id="act-m0">
    <div class="act-head">
      <span class="act-mid">M0</span>
      <h3>导论</h3>
      <span class="act-range">L1–L2 · W01</span>
      <a class="act-link" href="v2/m0/">模块页 →</a>
    </div>
    <div class="act-weeks">
      <!-- WEEKMAP:BEGIN cards:m0 -->
      <div class="pyv2-week-card" data-anim>
        <div class="wk-head">
          <span class="wk-no">W01</span>
          <span class="wk-lessons">L1–L2</span>
        </div>
        <b class="wk-title">导论 · AI 时代为什么学编程</b>
        <p class="wk-summary">三种能力 · 现场 AI 结对演示 · 提问的艺术 · 环境安装</p>
        <div class="wk-links">
          <a class="wk-go" href="v2/slides/w01.html">周课件 →</a>
          <span class="wk-ref">对照章节 <a class="pri" href="introduction/slideshow.html">第 00 章 课程概述</a></span>
        </div>
      </div>
      <!-- WEEKMAP:END cards:m0 -->
    </div>
  </section>

  <section class="pyv2-act" id="act-m1">
    <div class="act-head">
      <span class="act-mid">M1</span>
      <h3>环境与工具链</h3>
      <span class="act-range">L3–L5 · W02</span>
      <a class="act-link" href="v2/m1/">模块页 →</a>
    </div>
    <div class="act-weeks">
      <!-- WEEKMAP:BEGIN cards:m1 -->
      <div class="pyv2-week-card" data-anim>
        <div class="wk-head">
          <span class="wk-no">W02</span>
          <span class="wk-lessons">L3–L5</span>
        </div>
        <b class="wk-title">环境与工具链</b>
        <p class="wk-summary">命令行运行 · AI 编程工具 · 亲手调通大模型 API · Git 提交流程</p>
        <div class="wk-links">
          <a class="wk-go" href="v2/slides/w02.html">周课件 →</a>
          <span class="wk-ref">对照章节 <a class="pri" href="basic/slideshow.html">第 01 章 基本概念</a></span>
        </div>
      </div>
      <!-- WEEKMAP:END cards:m1 -->
    </div>
  </section>

  <section class="pyv2-act" id="act-m2">
    <div class="act-head">
      <span class="act-mid">M2</span>
      <h3>语言核心</h3>
      <span class="act-range">L6–L11 · W03–W05</span>
      <a class="act-link" href="v2/m2/">模块页 →</a>
    </div>
    <div class="act-weeks">
      <!-- WEEKMAP:BEGIN cards:m2 -->
      <div class="pyv2-week-card" data-anim>
        <div class="wk-head">
          <span class="wk-no">W03</span>
          <span class="wk-lessons">L6–L7</span>
        </div>
        <b class="wk-title">类型与数据结构</b>
        <p class="wk-summary">看数据先看类型 · 四种结构一句话选型 · 推导式入门</p>
        <div class="wk-links">
          <a class="wk-go" href="v2/slides/w03.html">周课件 →</a>
          <span class="wk-ref">对照章节 <a class="pri" href="data-types-basic/slideshow.html">第 02 章 数据类型基础</a><a href="data-types-advanced/slideshow.html">第 04 章 数据类型进阶</a></span>
        </div>
      </div>
      <div class="pyv2-week-card" data-anim>
        <div class="wk-head">
          <span class="wk-no">W04</span>
          <span class="wk-lessons">L8–L9</span>
        </div>
        <b class="wk-title">控制流与函数</b>
        <p class="wk-summary">分支循环 · 循环两大杀手 · 函数契约四要素</p>
        <div class="wk-links">
          <a class="wk-go" href="v2/slides/w04.html">周课件 →</a>
          <span class="wk-ref">对照章节 <a class="pri" href="control-flow/slideshow.html">第 03 章 程序结构</a><a href="class/slideshow.html">第 09 章 函数进阶与类</a></span>
        </div>
      </div>
      <div class="pyv2-week-card" data-anim>
        <div class="wk-head">
          <span class="wk-no">W05</span>
          <span class="wk-lessons">L10–L11</span>
        </div>
        <b class="wk-title">IO、异常与类</b>
        <p class="wk-summary">文件持久化 · 异常处理 · 类封装状态 · 模块与包</p>
        <div class="wk-links">
          <a class="wk-go" href="v2/slides/w05.html">周课件 →</a>
          <span class="wk-ref">对照章节 <a class="pri" href="io-file/slideshow.html">第 05 章 输入输出</a><a href="file-and-path/slideshow.html">第 06 章 文件与目录</a><a href="class/slideshow.html">第 09 章 函数进阶与类</a></span>
        </div>
      </div>
      <!-- WEEKMAP:END cards:m2 -->
    </div>
  </section>

  <section class="pyv2-act" id="act-m3">
    <div class="act-head">
      <span class="act-mid">M3</span>
      <h3>数据获取与处理</h3>
      <span class="act-range">L12–L15 · W06–W07</span>
      <a class="act-link" href="v2/m3/">模块页 →</a>
    </div>
    <div class="act-weeks">
      <!-- WEEKMAP:BEGIN cards:m3 -->
      <div class="pyv2-week-card" data-anim>
        <div class="wk-head">
          <span class="wk-no">W06</span>
          <span class="wk-lessons">L12–L14</span>
        </div>
        <b class="wk-title">HTTP 与数据获取</b>
        <p class="wk-summary">请求-响应模型 · F12 实测 · requests 调 API · 爬虫精要与伦理</p>
        <div class="wk-links">
          <a class="wk-go" href="v2/slides/w06.html">周课件 →</a>
          <span class="wk-ref">对照章节 <a class="pri" href="web-and-crawler/slideshow.html">第 11 章 Web 分析与爬虫</a><a href="crawler/slideshow.html">第 12 章 爬虫</a></span>
        </div>
      </div>
      <div class="pyv2-week-card" data-anim>
        <div class="wk-head">
          <span class="wk-no">W07</span>
          <span class="wk-lessons">L15–L16</span>
        </div>
        <b class="wk-title">数据可视化与虚拟环境</b>
        <p class="wk-summary">Pandas 筛选统计 · Matplotlib 画图 · 依赖隔离与复现</p>
        <div class="wk-links">
          <a class="wk-go" href="v2/slides/w07.html">周课件 →</a>
          <span class="wk-ref">对照章节 <a class="pri" href="data-process-and-visualization/slideshow.html">第 13 章 数据处理与可视化</a><a href="virtualenvs/slideshow.html">第 08 章 第三方库与虚拟环境</a><a href="data-process-and-visualization-example/slideshow.html">第 14 章 数据处理与可视化实例</a></span>
        </div>
      </div>
      <!-- WEEKMAP:END cards:m3 -->
    </div>
  </section>

  <section class="pyv2-act" id="act-m4">
    <div class="act-head">
      <span class="act-mid">M4</span>
      <h3>工程化</h3>
      <span class="act-range">L16–L18 · W07–W08</span>
      <a class="act-link" href="v2/m4/">模块页 →</a>
    </div>
    <div class="act-weeks">
      <!-- WEEKMAP:BEGIN cards:m4 -->
      <div class="pyv2-week-card" data-anim>
        <div class="wk-head">
          <span class="wk-no">W08</span>
          <span class="wk-lessons">L17–L18</span>
        </div>
        <b class="wk-title">代码质量与模块化</b>
        <p class="wk-summary">AI 代码五类问题 · 审查三步法 · assert 测试 · 项目结构</p>
        <div class="wk-links">
          <a class="wk-go" href="v2/slides/w08.html">周课件 →</a>
          <span class="wk-ref">对照章节 <a class="pri" href="lib-and-packages/slideshow.html">第 07 章 模块与包</a></span>
        </div>
      </div>
      <!-- WEEKMAP:END cards:m4 -->
    </div>
    <p class="act-cross">W07「数据可视化与虚拟环境」跨 M3 / M4 两幕，周卡片见 <a href="#act-m3">M3 幕</a>；也可直接进入 <a href="v2/slides/w07-venv.html">W07-B 虚拟环境交互课件</a>。</p>
  </section>
  </div>
</div>

<div class="pyv2" data-pyv2-page>
  <h2 style="font-size:22px;">交互实验室</h2>
  <p>课程的核心原理均配有可交互的动画与沙箱，点击卡片进入演示。各模块页还内嵌<b style="color:#0f172a">可直接在浏览器中运行的 Python 环境</b>（Pyodide，无需安装）。</p>
  <div class="pyv2-lab">
    <a class="pyv2-demo-card" href="demos/interpreter.html" data-anim>
      <span class="tag">GSAP · 步进动画</span>
      <b>编译 vs 解释：代码如何变成运行</b>
      <p>C 的编译四部曲与 Python 的字节码 / PVM 逐段对照，粒子流水线演示每一步产物。</p>
      <span class="go">进入演示 →</span>
    </a>
    <a class="pyv2-demo-card" href="demos/objects.html" data-anim>
      <span class="tag v">Three.js · 3D 交互</span>
      <b>一切皆对象：内存空间的直觉</b>
      <p>3D 内存空间中亲手执行 <code>a = "hello"</code>：对象如何诞生、名字如何绑定引用、is 与 == 的区别。</p>
      <span class="go">进入演示 →</span>
    </a>
    <a class="pyv2-demo-card" href="demos/base64.html" data-anim>
      <span class="tag v">Manim 风格 · 位运算</span>
      <b>Base64 编码原理可视化</b>
      <p>3 字节 → 24 比特 → 4 组 6 比特 → 查表输出。经典作业的每一步都可暂停、单步、回放。</p>
      <span class="go">进入演示 →</span>
    </a>
    <a class="pyv2-demo-card" href="demos/rag.html" data-anim>
      <span class="tag">流程模拟</span>
      <b>RAG：让 AI 读你的文档</b>
      <p>文档切分 → 向量化 → 语义检索 → 拼接 Prompt → 生成回答，完整呈现检索增强生成的核心架构。</p>
      <span class="go">进入演示 →</span>
    </a>
  </div>
</div>

<div class="pyv2 pyv2-final" data-pyv2-page>
  <h2 style="font-size:22px;" id="final-project">期末项目</h2>
  <p>个人完成，两个命题<b>任选其一</b>，满分均为 100 分。在课程仓库新建分支 <code>0x04</code> 提交；不安排课堂演示。截止时间以课堂通知为准。</p>

  <div class="fgrid">
    <div class="fc accent">
      <span class="ftag">命题一 · 基础路径</span>
      <b class="ftitle">既有数据分析增强</b>
      <p>在 <code>0x02</code> 爬虫与 <code>0x03</code> 可视化作业基础上继续完善，不能原样重交。</p>
      <ol>
        <li>增加数据去重，处理至少两类异常或边界情况（空数据、缺失字段、非法数值、请求超时、解析失败等）</li>
        <li>回答 <b>2 个分析问题</b>，完成 <b>2 幅</b>规范图表（含标题、轴名、单位）</li>
        <li>导出清洗后的数据与统计结果（CSV 或 JSON）</li>
        <li>核心逻辑整理为职责清楚的函数</li>
        <li><b>独立测试文件</b>，至少 3 个用例，覆盖正常输入与边界输入</li>
        <li>报告中标注本次新增或重构的内容，解释清洗规则、图表结论和程序局限</li>
      </ol>
      <p class="small">参考增量工作量 4–6 小时，适合希望巩固已有作业、以较低投入完成的同学。</p>
    </div>

    <div class="fc accent-v">
      <span class="ftag v">命题二 · 综合路径</span>
      <b class="ftitle">完整 Python 应用</b>
      <p>用 Python（可结合 HTML/JS 等其他语言）独立完成一个<b>可交互、可持久化、可测试</b>的完整应用。命令行界面即可，GUI/Web 为可选加分项。</p>
      <p class="fgroup" style="margin-top:10px;">选题方向（任选其一，也可自拟）</p>
      <table>
        <tr><th>方向</th><th>示例</th><th>核心流程</th></tr>
        <tr><td><b>游戏</b></td><td>回合制 / 文字冒险 / 棋类</td><td>读取配置 → 回合交互 → 显示状态 → 存档/读档</td></tr>
        <tr><td><b>备份工具</b></td><td>目录增量备份与同步</td><td>扫描 → 对比快照 → 同步计划 → 预演/执行 → 日志</td></tr>
        <tr><td><b>照片整理工具</b></td><td>按日期/地点/重复照片归类</td><td>读取 EXIF → 去重分组 → 整理计划 → 执行记录</td></tr>
        <tr><td>文件/文本工具</td><td>批量重命名、笔记管理</td><td>扫描/输入 → 处理 → 输出 → 保存状态</td></tr>
        <tr><td>学习管理</td><td>题库错题训练</td><td>导入 → 练习 → 判分查询 → 保存历史</td></tr>
        <tr><td>数据研究</td><td>多源数据对比分析</td><td>获取 → 清洗统计 → 图表结论 → 报告</td></tr>
      </table>
      <p class="small">自拟题目须在 README 说明用户、解决的问题和核心流程；核心工作量必须来自自己的需求处理、状态变化和程序逻辑。参考增量工作量 10–16 小时。</p>
    </div>
  </div>

  <div class="fc" style="margin-top:18px;">
    <b class="fsub">命题二必做要求</b>
    <div class="fgrid">
      <div>
        <p class="fgroup">A. 完整闭环</p>
        <ol>
          <li>一句话说清「谁使用、解决什么问题」</li>
          <li>跑通「输入/读取 → 核心处理 → 输出/展示 → 保存」</li>
          <li>至少 <b>3 项相互关联</b>的功能</li>
        </ol>
        <p class="fgroup">B. 工程化</p>
        <ol start="4">
          <li>用 JSON/CSV 保存跨运行的状态或结果</li>
          <li>合理处理空输入、文件不存在、非法格式</li>
          <li><b>配置分离</b>：路径、规则、参数不硬编码</li>
          <li><b>运行日志</b>：记录关键运行信息与错误</li>
          <li>按职责拆分模块，用函数组织核心逻辑</li>
        </ol>
      </div>
      <div>
        <p class="fgroup">C. 测试与复现</p>
        <ol start="9">
          <li>随附可离线运行的样例数据，教师无需联网、无需个人文件即可复跑</li>
          <li>不硬编码个人绝对路径，按 README 可从干净副本重跑</li>
        </ol>
        <p class="fgroup">D. 文档</p>
        <ol start="11">
          <li><code>README.md</code>：选题、功能、环境、运行命令、目录说明</li>
          <li><code>REPORT.md</code>：需求、设计、<b>至少 2 个核心函数讲解</b>、一项设计取舍、测试结果与局限</li>
          <li><code>DESIGN.md</code>：模块职责、核心数据流</li>
        </ol>
      </div>
    </div>
    <p class="small">可选拓展（不计入必做）：图形界面、Web 前端、AI 功能、增量构建、回放/撤销、多源数据融合等，只按完成质量评价。</p>
  </div>

  <div class="fc accent-g" style="margin-top:18px;">
    <b class="fsub">AI 协作要求（两命题共同必做）</b>
    <ol>
      <li>使用 AI 时，提交 <code>AI_LOG.md</code>，记录关键提示词、AI 输出中的问题、你的修改及原因</li>
      <li><b>保留原始对话</b>（导出文件、截图或链接均可）</li>
    </ol>
  </div>

  <div class="fgrid3">
    <div class="fc">
      <b class="fsub">提交清单</b>
      <pre><code>仓库分支 0x04/
├─ README.md
├─ REPORT.md
├─ DESIGN.md            # 命题二必交
├─ AI_LOG.md            # AI对话记录
├─ pyproject.toml 或 requirements.txt
├─ src/ 或 app/         # 源代码
├─ tests/ 或 test_*.py  # 独立测试文件
├─ data/                # 离线样例数据
└─ output/              # 运行输出、图表或报告</code></pre>
      <p class="small">不提交 <code>.venv/</code>、缓存、密钥、口令、隐私数据或无关大文件；引用他人代码、数据或素材须注明来源与许可。</p>
    </div>
    <div class="fc">
      <b class="fsub">建议节奏</b>
      <table>
        <tr><th>阶段</th><th>完成内容</th></tr>
        <tr><td>第 1 周</td><td>确定命题与选题，写出用户和核心流程，跑通最小闭环</td></tr>
        <tr><td>第 2 周</td><td>完成关联功能、配置、日志与存档</td></tr>
        <tr><td>第 3 周</td><td>补边界处理、独立测试、文档与复现检查</td></tr>
      </table>
      <p class="small">进度落后时，先保住核心闭环，再删减非必要扩展，不以牺牲可运行性换取功能数量。</p>
    </div>
  </div>
</div>

<div class="pyv2" data-pyv2-page>
  <h2 style="font-size:22px;">资料库</h2>
  <div class="pyv2-lab">
    <a class="pyv2-demo-card" href="v2/notes-index/" data-anim>
      <span class="tag">深挖</span><b>经典课程笔记 · 88 篇</b>
      <p>旧版 15 章课程的逐节详解笔记，含时间戳可回查视频，概念深挖的最佳参考。</p><span class="go">进入笔记库 →</span>
    </a>
    <a class="pyv2-demo-card" href="introduction/" data-anim>
      <span class="tag v">存档</span><b>经典版课件</b>
      <p>旧版 15 章幻灯片课件（reveal.js），V2 课程中的语法细节可在此查阅。</p><span class="go">查看课件 →</span>
    </a>
  </div>
</div>

<div data-pyv2-ai hidden></div>

<style>
@media (max-width: 960px) { .pyv2-two { grid-template-columns: 1fr !important; } }
</style>
