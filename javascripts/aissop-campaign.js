/* 《智域守望》曙光港区、系统中枢与暗潮深渊战役配置：稳定 levelId 是存档与结算的唯一关卡身份。 */
(function () {
  "use strict";

  /* 地图采用 3 行 × 4 列交错网格：第 2 行右移形成错位，右侧约三分之一留给节点详情面板。 */
  var GRID = {
    columns: [1, 17.5, 34, 50.5],
    stagger: 2.2,
    rows: [12, 40, 68],
    /* SVG 降级地图（viewBox 1200×640）与 DOM 百分比坐标的线性映射。 */
    svgX: function (left) { return Math.round(left * 12 + 91); },
    svgY: function (top) { return Math.round(top * 5.07 + 109); }
  };

  function positionAt(column, row, staggered) {
    return { left: GRID.columns[column] + (staggered ? GRID.stagger : 0), top: GRID.rows[row] };
  }

  function svgAt(column, row, staggered) {
    var left = GRID.columns[column] + (staggered ? GRID.stagger : 0);
    return { x: GRID.svgX(left), y: GRID.svgY(GRID.rows[row]) };
  }

  /* Three.js 浮岛按 4×3 网格落位并与 DOM 行列对应；正交相机带等轴倾斜，因此每右移一列把 z 略微前移以抵消下沉。
     行距按「投影标签」标定（T02）：标签贴在建筑上方，行与行在屏幕上的错位必须容得下一枚带补星记录的标签，
     否则前排标签会盖住后排；这只影响三维坐标，SVG 降级与窄屏仍用各自的网格位置。 */
  var SCENE = {
    columns: [-13, -5.5, 2, 9.5],
    stagger: 2,
    rows: [-3, 5, 15],
    shear: -0.9
  };

  function sceneAt(column, row, staggered, color) {
    return { x: SCENE.columns[column] + (staggered ? SCENE.stagger : 0), z: SCENE.rows[row] + SCENE.shear * column, color: color };
  }

  var levels = {
    "terminal-rift": {
      id: "terminal-rift",
      kind: "mainline",
      name: "终端裂谷",
      chapter: "专题讲座",
      title: "从 CLI 到 Agent",
      formalTitle: "专题讲座 · 从 CLI 到 Agent",
      chapterPath: "aissop/cli-to-agent/",
      supplement: "terminal-rift.supplement.json",
      originalIdPrefix: "cli-original-",
      intelPrefix: "terminal",
      trialTitle: "恢复终端信号",
      visual: "rift",
      region: "dawn",
      position: positionAt(0, 0, false),
      svg: svgAt(0, 0, false),
      scene: sceneAt(0, 0, false, 0x36d9e8),
      references: {
        "gui-cli": ["图形用户界面", "命令行界面"],
        "terminal-shell": ["Shell", "常见终端模拟器"],
        "environment-path": ["环境变量的作用", "CLI 下操作环境变量"],
        "powershell-shortcuts": ["快捷键"],
        "agent": ["实践：claude code 接入智谱", "从 CLI 到 Agent"]
      },
      originalReference: "terminal-shell"
    },
    "zero-gate": {
      id: "zero-gate",
      kind: "mainline",
      name: "零号城门",
      chapter: "第 00 章",
      title: "课程概述",
      formalTitle: "第 00 章 · 课程概述",
      chapterPath: "aissop/introduction/",
      supplement: "zero-gate.supplement.json",
      originalIdPrefix: "intro-original-",
      intelPrefix: "zero-gate",
      trialTitle: "重启城门防线",
      visual: "gate",
      region: "dawn",
      position: positionAt(1, 0, false),
      svg: svgAt(1, 0, false),
      scene: sceneAt(1, 0, false, 0xffc866),
      references: {
        "course-arrangement": ["课程安排", "安排与考核", "线上平台", "课程定位"],
        "security-mindset": ["什么是信息安全", "黑客是什么", "黑客干什么", "黑客与程序员的区别"],
        "security-path": ["为什么学习信息安全？", "信息收集", "好玩的 CTF", "PWN Everything", "守护网络空间"]
      },
      originalReference: "course-arrangement"
    },
    "core-district": {
      id: "core-district",
      kind: "mainline",
      name: "核心街区",
      chapter: "第 01 章",
      title: "Windows 基础",
      formalTitle: "第 01 章 · Windows 基础",
      chapterPath: "aissop/windows-intro/",
      supplement: "core-district.supplement.json",
      originalIdPrefix: "windows-original-",
      intelPrefix: "core-district",
      trialTitle: "恢复街区控制枢纽",
      visual: "district",
      region: "dawn",
      position: positionAt(2, 0, false),
      svg: svgAt(2, 0, false),
      scene: sceneAt(2, 0, false, 0x69a2ff),
      references: {
        "hardware-os": ["计算机组成与操作系统", "台式机硬件", "笔记本硬件", "硬件与操作系统", "操作系统查看硬件信息", "专业相关硬件参数"],
        "windows-history": ["Windows 操作系统历史", "Windows 年表", "市场占有情况", "现状总结", "Windows 10 版本号", "Windows 10 版本划分"],
        "windows-components": ["Windows 10 常见组件", "总体布局", "任务栏", "任务管理器", "文件资源管理器", "开始菜单"],
        "software": ["日常及专业软件"]
      },
      originalReference: "windows-components"
    },
    "data-repair": {
      id: "data-repair",
      kind: "mainline",
      name: "数据维修带",
      chapter: "第 02 章",
      title: "系统维护",
      formalTitle: "第 02 章 · 系统维护",
      chapterPath: "aissop/maintain/",
      supplement: "data-repair.supplement.json",
      originalIdPrefix: "maintain-original-",
      intelPrefix: "data-repair",
      trialTitle: "重建数据修复链路",
      visual: "repair",
      region: "dawn",
      position: positionAt(3, 0, false),
      svg: svgAt(3, 0, false),
      scene: sceneAt(3, 0, false, 0xc185ff),
      references: {
        "paths": ["路径与文件", "概述", "绝对路径", "相对路径", "路径切换"],
        "disks": ["磁盘管理", "驱动器", "分区大小调整", "格式化"],
        "filesystem": ["文件系统", "二进制与文件", "NTFS 文件系统", "NTFS 元文件", "文件记录", "文件记录结构"],
        "recovery": ["文件恢复"],
        "network": ["网络维护", "IP 地址", "NAT - 网络地址转换", "子网", "网关", "DNS", "DHCP 与手动配置", "网络连接诊断与修复"]
      },
      originalReference: "filesystem"
    },
    "pipeline-foundry": {
      id: "pipeline-foundry",
      kind: "mainline",
      name: "管线铸厂",
      chapter: "第 03 章",
      title: "Shell 与脚本",
      formalTitle: "第 03 章 · Shell 与脚本",
      chapterPath: "aissop/shell/",
      supplement: "pipeline-foundry.supplement.json",
      originalIdPrefix: "shell-original-",
      intelPrefix: "pipeline",
      actionHeadings: ["脚本实例：定时截屏并发送邮件"],
      actionSafety: "仅展示原始代码与作业说明；不会执行 Shell、截屏或邮件发送。账号信息不得写入源码或公开档案。",
      trialTitle: "重铸标准流管线",
      visual: "foundry",
      region: "system",
      position: positionAt(3, 1, true),
      svg: svgAt(3, 1, true),
      scene: sceneAt(3, 1, true, 0xff8a65),
      references: {
        "streams": ["标准流", "重定向", "管道"],
        "cmdlets": ["指令", "查看命令的帮助"],
        "powershell-basics": ["运行", "管理员与非管理员", "Powershell 默认终端的布局"],
        "environment": ["环境变量的作用", "常用环境变量", "CLI 下操作环境变量"],
        "execution-policy": ["什么是脚本", "脚本执行策略"],
        "scripting": ["脚本实例", "行动须知 · 脚本实例：定时截屏并发送邮件"]
      },
      originalReference: "streams"
    },
    "mirror-isle": {
      id: "mirror-isle",
      kind: "mainline",
      name: "镜像浮岛",
      chapter: "第 04 章",
      title: "虚拟机",
      formalTitle: "第 04 章 · 虚拟机",
      chapterPath: "aissop/virtualbox/",
      supplement: "mirror-isle.supplement.json",
      originalIdPrefix: "virtualbox-original-",
      intelPrefix: "mirror",
      trialTitle: "稳定镜像隔离边界",
      visual: "mirror",
      region: "system",
      position: positionAt(2, 1, true),
      svg: svgAt(2, 1, true),
      scene: sceneAt(2, 1, true, 0x6ee7b7),
      references: {
        "vm-concepts": ["什么是虚拟机？", "主要用途", "主机操作系统", "客机操作系统"],
        "vm-isolation": ["信息安全角度", "快照"],
        "guest-additions": ["客机增强件", "其他传输方法"],
        "virtual-disk": ["内存与 CPU", "虚拟硬盘"],
        "virtual-network": ["虚拟网络"],
        "file-transfer": ["共享文件夹"],
        "migration": ["迁移"]
      },
      originalReference: "vm-concepts"
    },
    "boot-gate": {
      id: "boot-gate",
      kind: "mainline",
      name: "引导之门",
      chapter: "第 05 章",
      title: "系统安装",
      formalTitle: "第 05 章 · 系统安装",
      chapterPath: "aissop/windows-install/",
      supplement: "boot-gate.supplement.json",
      originalIdPrefix: "install-original-",
      intelPrefix: "boot-gate",
      trialTitle: "重启引导之门",
      visual: "boot",
      region: "system",
      position: positionAt(1, 1, true),
      svg: svgAt(1, 1, true),
      scene: sceneAt(1, 1, true, 0xc3e84a),
      references: {
        "boot-process": ["引导程序", "BIOS (Legacy) 启动程序"],
        "uefi-process": ["UEFI 启动程序"],
        "uefi-benefits": ["UEFI 的好处"],
        "boot-type": ["启动类型", "BIOS 与 UEFI", "判断引导方式"],
        "partition-types": ["磁盘分区类型"],
        "boot-partition": ["启动程序与磁盘分区类型"],
        "check-partition": ["检查分区类型"],
        "install-media": ["所需材料"],
        "media-steps": ["操作步骤"],
        "usb-boot": ["U 盘启动"],
        "install-demo": ["安装演示"]
      },
      originalReference: "partition-types"
    },
    "process-tower": {
      id: "process-tower",
      kind: "mainline",
      name: "进程高塔",
      chapter: "第 06 章",
      title: "Windows 组件",
      formalTitle: "第 06 章 · Windows 组件",
      chapterPath: "aissop/windows-components/",
      supplement: "process-tower.supplement.json",
      originalIdPrefix: "components-original-",
      intelPrefix: "tower",
      actionHeadings: ["作业② 进程行为观察"],
      actionSafety: "仅呈现原始作业说明与下载地址；不会运行 homework.exe、Process Monitor 或任何可执行文件。观察未知程序请在隔离虚拟机中按课程要求进行，不要在宿主机直接运行。",
      trialTitle: "接管进程高塔调度",
      visual: "tower",
      region: "system",
      position: positionAt(0, 1, true),
      svg: svgAt(0, 1, true),
      scene: sceneAt(0, 1, true, 0xff5c8a),
      references: {
        "builtin-accounts": ["Windows 内置用户帐号"],
        "user-groups": ["用户组"],
        "user-commands": ["命令行添加用户账户", "操作用户命令"],
        "group-commands": ["用户组操作", "操作用户组命令"],
        "task-manager": ["任务栏管理器", "查看当前计算机状态"],
        "tasklist": ["使用命令行 tasklist"],
        "process": ["进程"],
        "thread": ["线程"],
        "system-processes": ["常见进程简介"],
        "process-explorer": ["Process Explorer"],
        "procmon": ["Process Monitor"],
        "registry": ["简介", "打开方式", "五个根节点"],
        "procmon-action": ["行动须知 · 作业② 进程行为观察"]
      },
      originalReference: "user-groups"
    },
    "plague-zone": {
      id: "plague-zone",
      kind: "mainline",
      name: "暗潮疫区",
      chapter: "第 07 章",
      title: "恶意代码介绍",
      formalTitle: "第 07 章 · 恶意代码介绍",
      chapterPath: "aissop/malware-introduction/",
      supplement: "plague-zone.supplement.json",
      originalIdPrefix: "malware-original-",
      intelPrefix: "plague",
      actionSafety: "本章情报只呈现恶意代码的概念、分类与原理，不附带任何可运行样本。不要在真实主机上尝试获取或运行任何恶意代码。",
      trialTitle: "净化疫区信号",
      visual: "plague",
      region: "abyss",
      position: positionAt(0, 2, false),
      svg: svgAt(0, 2, false),
      scene: sceneAt(0, 2, false, 0x7dff6a),
      references: {
        "malware-concept": ["概念", "基本概念"],
        "malware-stages": ["原始病毒", "混合病毒", "多态病毒", "网络病毒", "攻击病毒", "高级持续性威胁（APT）", "小结", "发展阶段"],
        "malware-classification": ["动机分类", "植入方式分类", "寄生方式分类", "恶意代码分类"],
        "malware-types": ["宏病毒（Macro Virus）", "恶意脚本", "蠕虫病毒（Worm）", "木马（Trojan Horse）", "命名规则", "常见类型"],
        "malware-principle": ["主要功能", "传染机制", "恶意代码原理"],
        "malware-trigger": ["触发规则"],
        "malware-tech": ["概览", "自我复制", "隐藏", "传播", "控制", "关键技术"],
        "malware-detection": ["恶意代码分析方法", "特征代码检测法", "校验和检测法", "行为监测法", "恶意代码分析与检测"]
      },
      originalReference: "malware-concept"
    },
    "hunter-core": {
      id: "hunter-core",
      kind: "mainline",
      name: "猎手核心",
      chapter: "第 08 章",
      title: "恶意代码分析",
      formalTitle: "第 08 章 · 恶意代码分析",
      chapterPath: "aissop/malware-analysis/",
      supplement: "hunter-core.supplement.json",
      originalIdPrefix: "analysis-original-",
      intelPrefix: "hunter",
      actionHeadings: ["综合实验 恶意代码分析"],
      actionSafety: "原实验必须在虚拟机中进行：本章情报站只呈现完整的实验说明、安全警告与工具地址，不会下载、解压或运行任何病毒样本，也不会读取真实系统进程或注册表。缺失的本地可执行文件显示为信号缺失，不伪造资源。",
      /* 真实样本压缩包不得接入游戏：无论本地路径还是校内外链，行动须知只保留其文字说明，不生成下载链接。 */
      actionBlockedAttachments: "\\.rar(?:[?#]|$)",
      trialTitle: "锁定猎手核心",
      visual: "hunter",
      region: "abyss",
      position: positionAt(1, 2, false),
      svg: svgAt(1, 2, false),
      scene: sceneAt(1, 2, false, 0xff3d7f),
      references: {
        "registry-intro": ["注册表", "简介", "打开方式", "五个根节点"],
        "autorun-hkcu": ["注册表-当前用户启动"],
        "autorun-hklm": ["注册表-所有用户启动"],
        "autorun-explorer": ["注册表-ExplorerHook"],
        "autorun-appinit": ["注册表-AppInit_DLLs"],
        "autorun-ifeo": ["注册表-IFEO"],
        "autorun-bho": ["注册表-BHO"],
        "autorun-path": ["系统路径", "恶意软件常见自启动方式"],
        "autorun-other": ["其他"],
        "pchunter": ["PC Hunter", "分析工具和检测", "主界面", "窗口标题随机", "禁止创建新进程", "强制结束进程", "卸载模块", "分析卸载驱动", "查看隐藏端口", "管理注册表", "管理文件"],
        "manual-tools": ["安全卫士时代手动分析工具"],
        "analysis-action": ["行动须知 · 综合实验 恶意代码分析"]
      },
      originalReference: "registry-intro"
    },
    "automation-workshop": {
      id: "automation-workshop",
      kind: "side",
      name: "自动化工坊",
      chapter: "第 03 章实践",
      title: "自动化与脚本",
      formalTitle: "第 03 章实践 · 自动化与脚本",
      chapterPath: "aissop/cmd-scripts/",
      supplement: "automation-workshop.supplement.json",
      originalIdPrefix: "cmd-original-",
      intelPrefix: "workshop",
      actionHeadings: ["作业① 自动化脚本"],
      actionSafety: "仅展示原始代码与作业说明；不会执行 Shell、截屏或邮件发送。账号信息不得写入源码或公开档案。",
      trialTitle: "接通自动化作业回路",
      visual: "workshop",
      region: "abyss",
      marker: "03P",
      unlockAfter: "pipeline-foundry",
      position: positionAt(3, 2, false),
      svg: svgAt(3, 2, false),
      scene: sceneAt(3, 2, false, 0xf472b6),
      references: {
        "batch-basics": ["批处理", "什么是命令行", "命令行与控制台程序的关系"],
        "command-help": ["内部命令的帮助文档", "命令帮助文档不同含义"],
        "command-commands": ["命令行中的命令", "命令的结构"],
        "command-symbols": ["批处理中的符号"],
        "automation-paths": ["命令行中的路径"],
        "automation-action": ["行动须知 · 作业① 自动化脚本"]
      },
      originalReference: "batch-basics"
    },
    "old-world-archive": {
      id: "old-world-archive",
      kind: "archive",
      name: "旧世界档案",
      chapter: "旧慕课分享",
      title: "《计算机安全与维护》慕课建设",
      formalTitle: "旧慕课分享 · 《计算机安全与维护》慕课建设",
      chapterPath: "aissop/ppt/",
      /* 原慕课资料只有 slide.xml（reveal 讲稿），没有小测与作业：档案不评星、不硬凑试炼。 */
      slideSource: "slide.xml",
      intelPrefix: "archive",
      archiveNote: "全部主线完成后开放的旧世界档案：保留原慕课分享资料，仅供查阅，不设试炼、不评星、不发金币。",
      marker: "档案",
      visual: "archive",
      region: "abyss",
      unlockAfterAllMainline: true,
      position: positionAt(2, 2, false),
      svg: svgAt(2, 2, false),
      scene: sceneAt(2, 2, false, 0xd9a85c),
      references: {}
    }
  };

  var mainlineOrder = [
    "terminal-rift",
    "zero-gate",
    "core-district",
    "data-repair",
    "pipeline-foundry",
    "mirror-isle",
    "boot-gate",
    "process-tower",
    "plague-zone",
    "hunter-core"
  ];

  var archiveOrder = ["old-world-archive"];

  /* 三大区域（领域词汇：区域）：地图按区域取景与运镜；地标通过 region 字段归属区域。 */
  var regions = [
    { id: "dawn", name: "曙光港区" },
    { id: "system", name: "系统中枢" },
    { id: "abyss", name: "暗潮深渊" }
  ];

  window.ZhiyuCampaign = {
    regions: regions,
    order: mainlineOrder,
    nodeOrder: mainlineOrder.concat(["automation-workshop"], archiveOrder),
    archiveOrder: archiveOrder,
    levels: levels,
    get: function (levelId) {
      return levels[levelId] || levels["terminal-rift"];
    },
    has: function (levelId) {
      return Object.prototype.hasOwnProperty.call(levels, levelId);
    },
    previous: function (levelId) {
      var index = this.order.indexOf(levelId);
      return index > 0 ? this.order[index - 1] : null;
    }
  };
}());
