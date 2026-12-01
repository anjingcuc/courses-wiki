/* 《智域守望》曙光港区与系统中枢战役配置：稳定 levelId 是存档与结算的唯一关卡身份。 */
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
      position: { left: 4, top: 12 },
      svg: { x: 139, y: 170 },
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
      position: { left: 26.8, top: 12 },
      svg: { x: 413, y: 170 },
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
      position: { left: 49.5, top: 12 },
      svg: { x: 686, y: 170 },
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
      position: { left: 53.3, top: 40 },
      svg: { x: 730, y: 312 },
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
      position: { left: 30.5, top: 40 },
      svg: { x: 457, y: 312 },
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
      position: { left: 7.7, top: 40 },
      svg: { x: 184, y: 312 },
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
      position: { left: 4, top: 68 },
      svg: { x: 139, y: 454 },
      scene: { x: 21.5, z: 2.2, color: 0xc3e84a },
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
      position: { left: 26.8, top: 68 },
      svg: { x: 413, y: 454 },
      scene: { x: 26, z: -2.2, color: 0xff5c8a },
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
      position: { left: 49.5, top: 68 },
      svg: { x: 686, y: 454 },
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

  var mainlineOrder = [
    "terminal-rift",
    "zero-gate",
    "core-district",
    "data-repair",
    "pipeline-foundry",
    "mirror-isle",
    "boot-gate",
    "process-tower"
  ];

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
