/* 《智域守望》曙光港区战役配置：稳定 levelId 是存档与结算的唯一关卡身份。 */
(function () {
  "use strict";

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
      position: { left: 2, top: 52 },
      svg: { x: 180, y: 390 },
      scene: { x: -7, z: 2, color: 0x36d9e8 },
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
      position: { left: 16, top: 16 },
      svg: { x: 400, y: 280 },
      scene: { x: -2.4, z: -2.5, color: 0xffc866 },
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
      position: { left: 30, top: 52 },
      svg: { x: 650, y: 390 },
      scene: { x: 2.8, z: 2.2, color: 0x69a2ff },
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
      position: { left: 42, top: 20 },
      svg: { x: 920, y: 270 },
      scene: { x: 7.4, z: -2, color: 0xc185ff },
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
      position: { left: 58, top: 52 },
      svg: { x: 840, y: 390 },
      scene: { x: 11.2, z: 2.2, color: 0xff8a65 },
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
      position: { left: 74, top: 18 },
      svg: { x: 1020, y: 280 },
      scene: { x: 14.4, z: -2.2, color: 0x6ee7b7 },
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
      marker: "03P",
      unlockAfter: "pipeline-foundry",
      position: { left: 58, top: 2 },
      svg: { x: 1010, y: 490 },
      scene: { x: 11.2, z: 5.2, color: 0xf472b6 },
      references: {
        "batch-basics": ["批处理", "什么是命令行", "命令行与控制台程序的关系"],
        "command-help": ["内部命令的帮助文档", "命令帮助文档不同含义"],
        "command-commands": ["命令行中的命令", "命令的结构"],
        "command-symbols": ["批处理中的符号"],
        "automation-paths": ["命令行中的路径"],
        "automation-action": ["行动须知 · 作业① 自动化脚本"]
      },
      originalReference: "batch-basics"
    }
  };

  var mainlineOrder = ["terminal-rift", "zero-gate", "core-district", "data-repair", "pipeline-foundry", "mirror-isle"];

  window.ZhiyuCampaign = {
    order: mainlineOrder,
    nodeOrder: mainlineOrder.concat(["automation-workshop"]),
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
