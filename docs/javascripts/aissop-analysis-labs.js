/* 《智域守望》进程异常侦查站与恶意代码静态分析台：全部数据为虚构静态模拟，不读取宿主进程，不运行任何真实样本。 */
(function () {
  "use strict";

  var PROCESS_LAB_ID = "process-anomaly";
  var MALWARE_LAB_ID = "malware-static";
  var LABS = [
    {
      id: PROCESS_LAB_ID,
      name: "进程异常侦查站",
      description: "核对模拟进程树与事件日志，同时指认异常进程和支撑它的证据。不读取真实系统进程。",
      notice: {
        title: "模拟数据声明",
        tone: "info",
        lines: [
          "本站的进程树与事件日志全部是虚构的固定模拟数据；游戏不读取真实系统进程，也不枚举、不连接任何本机进程。",
          "多个 svchost.exe 或 Procmon.exe 同时存在本身不是恶意结论，结论必须由父子关系、路径与操作证据支撑。"
        ]
      },
      submitLabel: "提交侦查结论",
      successLead: "侦查正确 · 场景完成 · ",
      failLead: "侦查未通过",
      scenes: [
        {
          id: "proc-parent-child",
          title: "谁启动了谁？",
          brief: "对照 Process Explorer 风格的父子树与 Process Monitor 风格的事件日志，指认异常进程，并选出真正支撑结论的证据。",
          panels: [
            {
              id: "tree",
              title: "模拟进程树",
              tag: "模拟 · Process Explorer 视图",
              log: [
                "explorer.exe  (PID 1448 · Console 1)",
                "├─ chrome.exe  (PID 3100)",
                "│  └─ updater.exe  (PID 5240 · C:\\Users\\Public\\updater.exe)",
                "├─ notepad.exe  (PID 2804)",
                "services.exe  (PID 480)",
                "├─ svchost.exe  (PID 720)",
                "├─ svchost.exe  (PID 896)",
                "└─ svchost.exe  (PID 1104)",
                "winlogon.exe  (PID 436)"
              ]
            },
            {
              id: "events",
              title: "模拟事件日志",
              tag: "模拟 · Process Monitor 视图",
              log: [
                "09:12:04  chrome.exe    Process Create  C:\\Users\\Public\\updater.exe → PID 5240（父进程 3100）",
                "09:12:05  updater.exe   Process Start   C:\\Users\\Public\\updater.exe",
                "09:12:06  updater.exe   RegSetValue     HKCU\\...\\CurrentVersion\\Run\\UpdateHelper = C:\\Users\\Public\\updater.exe",
                "09:12:07  updater.exe   Process Create  C:\\Users\\Public\\updater.exe -k → PID 5300",
                "09:12:08  svchost.exe   Process Start   C:\\Windows\\System32\\svchost.exe",
                "09:12:09  notepad.exe   Process Start   C:\\Windows\\System32\\notepad.exe"
              ]
            }
          ],
          steps: [
            {
              id: "suspect",
              legend: "哪个进程是异常项？",
              multiple: false,
              wrong: "异常进程判断与进程树不符：同名进程多不等于恶意，先看启动关系与路径。",
              choices: [
                { id: "svchost-896", label: "svchost.exe（PID 896）— 同名进程有三个，很可疑" },
                { id: "notepad-2804", label: "notepad.exe（PID 2804）— 由 explorer.exe 启动" },
                { id: "updater-5240", label: "updater.exe（PID 5240）— 位于 C:\\Users\\Public" },
                { id: "chrome-3100", label: "chrome.exe（PID 3100）— 占用内存大" }
              ],
              answer: ["updater-5240"]
            },
            {
              id: "evidence",
              legend: "哪些证据支撑这个结论？",
              hint: "选择全部成立的依据；只凭名字或数量不构成证据。",
              multiple: true,
              wrong: "证据选择与事件日志不符：只选日志和进程树里真正支撑结论的项，不要把多个 svchost 当成依据。",
              choices: [
                { id: "parent", label: "父进程 chrome.exe 创建了它，而浏览器的正常子进程应来自自身安装目录" },
                { id: "path", label: "可执行文件位于所有用户都可写的 C:\\Users\\Public，而非 C:\\Windows\\System32" },
                { id: "runkey", label: "事件日志显示它写入 HKCU 的 Run 键，为自己注册了开机自启" },
                { id: "many-svchost", label: "系统里同时运行着三个 svchost.exe" }
              ],
              answer: ["parent", "path", "runkey"]
            }
          ],
          explanation: "updater.exe（PID 5240）是异常项：Process Create 事件表明它由 chrome.exe 拉起，但浏览器正常的子进程应来自自身安装目录；它却位于任何用户都可写的 C:\\Users\\Public，并随即写入 HKCU Run 键实现自启动。三个 svchost.exe 是 Windows 的正常现象——Svchost 是标准的动态链接库宿主服务，tasklist 快照里出现多个实例并不构成恶意证据。"
        },
        {
          id: "proc-file-write",
          title: "homework.exe 写了什么？",
          brief: "原作业用 Process Monitor 过滤进程名观察 homework.exe 的文件操作并找到写出的 JPG。下面的日志是固定的模拟数据，不是运行结果。",
          panels: [
            {
              id: "events",
              title: "模拟事件日志",
              tag: "模拟 · 已过滤 进程名 = homework.exe",
              log: [
                "10:01:12  homework.exe  Process Start  C:\\Lab\\homework.exe                      SUCCESS",
                "10:01:13  homework.exe  CreateFile     C:\\Lab\\homework.exe                      SUCCESS  读取",
                "10:01:14  homework.exe  CreateFile     C:\\Lab\\output\\assets\\img0142.jpg    SUCCESS  写入",
                "10:01:15  homework.exe  WriteFile      C:\\Lab\\output\\assets\\img0142.jpg    SUCCESS",
                "10:01:15  homework.exe  CreateFile     C:\\Lab\\output\\notes.txt              SUCCESS  写入",
                "10:01:15  homework.exe  WriteFile      C:\\Lab\\output\\notes.txt              SUCCESS",
                "10:01:16  homework.exe  RegSetValue    HKCU\\...\\Run\\Wallpaper = C:\\Lab\\homework.exe  SUCCESS",
                "10:01:17  homework.exe  CreateFile     C:\\Windows\\System32\\drivers\\etc\\hosts  ACCESS DENIED",
                "10:01:18  homework.exe  Process Exit   C:\\Lab\\homework.exe                      SUCCESS"
              ]
            }
          ],
          steps: [
            {
              id: "jpg",
              legend: "homework.exe 写出的 JPG 文件是？",
              multiple: false,
              wrong: "目标文件判断与日志不符：被拒绝的访问和只读打开都不等于写出。",
              choices: [
                { id: "hosts", label: "C:\\Windows\\System32\\drivers\\etc\\hosts" },
                { id: "img0142", label: "C:\\Lab\\output\\assets\\img0142.jpg" },
                { id: "notes", label: "C:\\Lab\\output\\notes.txt" },
                { id: "self", label: "C:\\Lab\\homework.exe" }
              ],
              answer: ["img0142"]
            },
            {
              id: "events",
              legend: "哪些事件证明该文件确实被写入？",
              multiple: true,
              wrong: "写出证据选择有误：需要同时满足“以写入方式打开成功”和“写入成功”两项。",
              choices: [
                { id: "create-write", label: "CreateFile 对该路径以“写入”方式打开成功" },
                { id: "writefile", label: "WriteFile 对该路径写入成功" },
                { id: "read-self", label: "CreateFile 读取 C:\\Lab\\homework.exe 自身成功" },
                { id: "denied", label: "CreateFile 打开 hosts 时返回 ACCESS DENIED" }
              ],
              answer: ["create-write", "writefile"]
            }
          ],
          explanation: "写出的图片是 C:\\Lab\\output\\assets\\img0142.jpg：CreateFile 以写入方式打开成功，随后 WriteFile 写入成功，两步合起来才证明“写出了文件”；读取自身与被拒绝的 hosts 访问都不是写出证据。日志里还能看到它写入了 HKCU Run 键并试图修改 hosts——这正是原作业用 ProcMon 过滤进程名后观察文件操作的思路。"
        },
        {
          id: "proc-privilege-diff",
          title: "权限一变，行为就变",
          brief: "原作业要求分别以非管理员与管理员权限运行同一程序并对比进程、注册表、文件行为。这里给出两份虚构日志 A/B，请找出只在管理员权限下才成功的行为。",
          panels: [
            {
              id: "log-a",
              title: "虚构日志 A · 非管理员运行",
              tag: "虚构 · 非管理员",
              log: [
                "10:05:01  demo_sample.exe  Process Start   C:\\Users\\student\\Downloads\\demo_sample.exe  SUCCESS",
                "10:05:02  demo_sample.exe  CreateFile      C:\\Users\\student\\AppData\\Local\\Temp\\svc.dll  SUCCESS  写入",
                "10:05:03  demo_sample.exe  RegSetValue     HKCU\\...\\Run\\SvcHelper  SUCCESS",
                "10:05:04  demo_sample.exe  RegSetValue     HKLM\\...\\Run\\SvcHelper  ACCESS DENIED",
                "10:05:05  demo_sample.exe  CreateFile      C:\\Windows\\System32\\svc.dll  ACCESS DENIED",
                "10:05:06  demo_sample.exe  CreateService   SvcHelper  ACCESS DENIED"
              ]
            },
            {
              id: "log-b",
              title: "虚构日志 B · 管理员运行",
              tag: "虚构 · 管理员",
              log: [
                "10:06:01  demo_sample.exe  Process Start   C:\\Users\\student\\Downloads\\demo_sample.exe  SUCCESS",
                "10:06:02  demo_sample.exe  CreateFile      C:\\Users\\student\\AppData\\Local\\Temp\\svc.dll  SUCCESS  写入",
                "10:06:03  demo_sample.exe  RegSetValue     HKCU\\...\\Run\\SvcHelper  SUCCESS",
                "10:06:04  demo_sample.exe  RegSetValue     HKLM\\...\\Run\\SvcHelper  SUCCESS",
                "10:06:05  demo_sample.exe  CreateFile      C:\\Windows\\System32\\svc.dll  SUCCESS  写入",
                "10:06:06  demo_sample.exe  CreateService   SvcHelper  SUCCESS"
              ]
            }
          ],
          steps: [
            {
              id: "differences",
              legend: "哪些行为只在管理员权限下才成功？",
              hint: "逐行对比 A 与 B 的结果列，选择全部符合的行为。",
              multiple: true,
              wrong: "对比结果有误：只选日志 A 中被拒绝、日志 B 中成功的行为；两份日志都成功的行为不算差异。",
              choices: [
                { id: "hklm", label: "写入 HKLM 的 Run 键" },
                { id: "system32", label: "向 C:\\Windows\\System32 写入 svc.dll" },
                { id: "service", label: "创建名为 SvcHelper 的服务" },
                { id: "temp", label: "向用户 Temp 目录写入 svc.dll" }
              ],
              answer: ["hklm", "system32", "service"]
            },
            {
              id: "reason",
              legend: "非管理员运行时写入 HKLM 被拒绝，这说明什么？",
              multiple: false,
              wrong: "权限说明有误：回忆 HKCU 与 HKLM 两个 Run 键各自的权限要求。",
              choices: [
                { id: "hkcu-no-admin", label: "HKCU 的 Run 键不需要管理员权限即可写入，HKLM 的 Run 键需要提权，所以排查自启动时两处都要查" },
                { id: "hklm-harmless", label: "HKLM 的 Run 键与自启动无关，可以忽略" },
                { id: "hkcu-needs-admin", label: "HKCU 与 HKLM 的 Run 键都需要管理员权限才能写入" },
                { id: "admin-safer", label: "以管理员身份运行可疑程序更安全" }
              ],
              answer: ["hkcu-no-admin"]
            }
          ],
          explanation: "两份虚构日志的差别正是原作业要求对比的进程、注册表、文件三类行为：非管理员时写 Temp 目录和 HKCU Run 都成功，但写 HKLM Run、写 System32、创建服务全部被拒绝；管理员权限下这三项全部成功，持久化范围也从当前用户扩大到整台机器。HKCU Run 不需要管理员权限即可写入，是恶意代码最常用的落点；HKLM 则需要提权——所以排查时两处都要检查。真实样本的这类对比只能在虚拟机中进行，本站只做静态阅读。"
        }
      ]
    },
    {
      id: MALWARE_LAB_ID,
      name: "恶意代码静态分析台",
      description: "分析虚构样本的字符串、自启动项与行为链。只做静态阅读，不运行任何真实恶意程序。",
      notice: {
        title: "原课程安全警告",
        tone: "warning",
        lines: [
          "警告：在虚拟机中进行本次实验。",
          "原第 08 章的真实样本实验必须在虚拟机中进行，以隔离真实主机并用快照随时还原环境。",
          "本分析台只呈现虚构样本的静态字符串、注册表项与日志；不运行任何真实样本，也不提供真实恶意程序的下载、解压或运行。"
        ]
      },
      submitLabel: "提交分析结论",
      successLead: "分析正确 · 场景完成 · ",
      failLead: "分析未通过",
      scenes: [
        {
          id: "mal-static-strings",
          title: "静态字符串里的线索",
          brief: "下方是从一个虚构样本中静态提取的字符串。本站没有这个文件，也不会运行它；请只凭文本判断哪些字符串指向具体行为。",
          panels: [
            {
              id: "sample",
              title: "虚构样本 · invoice_scan.exe",
              tag: "虚构 · 仅静态字符串",
              meta: "格式：PE 可执行文件（头部 4D 5A）· 大小：18,432 字节 · 字符串为静态提取，不加载、不执行",
              lines: [
                "Software\\Microsoft\\Windows\\CurrentVersion\\Run",
                "WindowsUpdateHelper",
                "C:\\Users\\Public\\wuhelper.exe",
                "cmd.exe /c netsh firewall set opmode disable",
                "http://update-service.example.invalid/payload",
                "KERNEL32.dll",
                "This program cannot be run in DOS mode.",
                "<script>window.__malSampleRan=1</script>"
              ]
            }
          ],
          steps: [
            {
              id: "indicators",
              legend: "哪些字符串指向自启动、联网或篡改防火墙的行为？",
              hint: "选择全部指向具体行为的字符串；常见库名与 PE 固有文字不算。",
              multiple: true,
              wrong: "线索选择有误：系统库名和每个 PE 都有的存根文字不是行为线索，含脚本标签的字符串在这里也只是文本。",
              choices: [
                { id: "runkey", label: "Software\\Microsoft\\Windows\\CurrentVersion\\Run" },
                { id: "url", label: "http://update-service.example.invalid/payload" },
                { id: "firewall", label: "cmd.exe /c netsh firewall set opmode disable" },
                { id: "kernel32", label: "KERNEL32.dll" },
                { id: "dos", label: "This program cannot be run in DOS mode." }
              ],
              answer: ["runkey", "url", "firewall"]
            },
            {
              id: "limits",
              legend: "关于这些字符串，哪个说法正确？",
              multiple: false,
              wrong: "结论边界有误：静态字符串只说明样本可能包含相应行为，不能证明它在本机执行过。",
              choices: [
                { id: "clues-not-proof", label: "字符串只是静态线索：说明样本可能包含相应行为，但不能证明它在本机执行过，也不能只凭字符串断定恶意" },
                { id: "proof", label: "只要字符串里出现 Run 键路径，就证明样本已经修改了本机注册表" },
                { id: "harmless", label: "静态字符串都是编译器自动生成的，没有分析价值" }
              ],
              answer: ["clues-not-proof"]
            }
          ],
          explanation: "有指向性的字符串是 Run 键路径、下载地址和关闭防火墙的命令：它们分别对应自启动、联网和篡改防护三类行为。KERNEL32.dll 是几乎所有 PE 都会导入的系统库，DOS 存根文字同样出现在每个 PE 文件里，两者都不是恶意线索；含脚本标签的字符串在样本里只是文本，不会在浏览器或本机执行。静态字符串只说明样本“可能”包含这些行为，不能证明它在本机执行过。"
        },
        {
          id: "mal-autorun-run-keys",
          title: "两处 Run 键都要查",
          brief: "下面是两段虚构的注册表导出。原课程明确 HKCU 与 HKLM 的 Run 键都是恶意代码最常用的自启动落点，请把两处都查一遍。",
          panels: [
            {
              id: "hkcu",
              title: "虚构导出 · 当前用户",
              tag: "虚构 · HKCU Run",
              log: [
                "[HKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\CurrentVersion\\Run]",
                "\"OneDrive\"            = \"C:\\Program Files\\Microsoft OneDrive\\OneDrive.exe\"",
                "\"WindowsUpdateHelper\" = \"C:\\Users\\Public\\wuhelper.exe\"",
                "\"ctfmon\"              = \"C:\\Windows\\System32\\ctfmon.exe\""
              ]
            },
            {
              id: "hklm",
              title: "虚构导出 · 所有用户",
              tag: "虚构 · HKLM Run",
              log: [
                "[HKEY_LOCAL_MACHINE\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Run]",
                "\"SecurityHealth\" = \"C:\\Program Files\\Windows Defender\\SecurityHealthSystray.exe\"",
                "\"RunDll32\"       = \"rundll32.exe C:\\Windows\\Temp\\sx.dll\"",
                "\"VmTools\"        = \"C:\\Program Files\\VMware\\VMware Tools\\vmtoolsd.exe\""
              ]
            }
          ],
          steps: [
            {
              id: "entries",
              legend: "哪些自启动项可疑？",
              hint: "看可执行文件所在目录是否为系统或程序目录；两处 Run 键都要检查。",
              multiple: true,
              wrong: "可疑项判断有误：指向系统目录或程序安装目录的常见项不是可疑项，位于 Public 或 Temp 的才是。",
              choices: [
                { id: "hkcu-helper", label: "HKCU：WindowsUpdateHelper → C:\\Users\\Public\\wuhelper.exe" },
                { id: "hklm-rundll", label: "HKLM：RunDll32 → rundll32.exe C:\\Windows\\Temp\\sx.dll" },
                { id: "hkcu-ctfmon", label: "HKCU：ctfmon → C:\\Windows\\System32\\ctfmon.exe" },
                { id: "hklm-security", label: "HKLM：SecurityHealth → C:\\Program Files\\Windows Defender\\SecurityHealthSystray.exe" }
              ],
              answer: ["hkcu-helper", "hklm-rundll"]
            },
            {
              id: "permission",
              legend: "关于这两处 Run 键的写入权限，哪项正确？",
              multiple: false,
              wrong: "权限说明有误：HKCU 的 Run 键当前用户无需管理员权限即可写入，HKLM 的 Run 键需要提权。",
              choices: [
                { id: "hkcu-user-hklm-admin", label: "HKCU 的 Run 键当前用户无需管理员权限即可写入；HKLM 的 Run 键需要管理员权限，提权后才能写入" },
                { id: "both-admin", label: "两处 Run 键都需要管理员权限才能写入" },
                { id: "hklm-only", label: "只有 HKLM 的 Run 键需要检查，HKCU 与恶意代码无关" }
              ],
              answer: ["hkcu-user-hklm-admin"]
            }
          ],
          explanation: "可疑项是 HKCU 中指向 C:\\Users\\Public 的 WindowsUpdateHelper 和 HKLM 中从 Temp 加载 DLL 的 RunDll32：前者所在目录任何用户都可写，后者把动态链接库藏在了临时目录。ctfmon、SecurityHealth 与 VmTools 都位于系统目录或程序安装目录，属于常见正常项。权限上，HKCU 的 Run 键不需要管理员权限即可写入，是恶意代码最常用的落点；病毒同样会借提权写入 HKLM 的全局位置——排查时两处都要看。"
        },
        {
          id: "mal-behavior-chain",
          title: "拼出行为链",
          brief: "下方是一段虚构的 Process Monitor 捕获，事件顺序已打乱。请按发生先后排列，并指出哪一步让样本实现了开机自启动。",
          panels: [
            {
              id: "capture",
              title: "虚构捕获 · demo_sample.exe",
              tag: "虚构 · 顺序已打乱",
              log: [
                "e2  demo_sample.exe  CreateFile    C:\\Users\\Public\\wuhelper.exe  （写入）",
                "e4  wuhelper.exe     Process Start  （PID 4416，父进程 demo_sample.exe 4020）",
                "e1  demo_sample.exe  Process Start  （PID 4020，父进程 explorer.exe 1448）",
                "e5  wuhelper.exe     WriteFile     C:\\Users\\Public\\wallpaper_01.jpg",
                "e3  demo_sample.exe  RegSetValue   HKCU\\...\\Run\\WindowsUpdateHelper = C:\\Users\\Public\\wuhelper.exe"
              ]
            }
          ],
          steps: [
            {
              id: "chain",
              legend: "按发生先后排列行为链（从上到下）",
              hint: "使用每条事件旁的上移 / 下移按钮调整顺序。",
              chain: {
                order: ["e2", "e4", "e1", "e5", "e3"],
                answer: ["e1", "e2", "e3", "e4", "e5"],
                events: {
                  e1: { title: "demo_sample.exe · Process Start", detail: "PID 4020，父进程 explorer.exe 1448" },
                  e2: { title: "demo_sample.exe · CreateFile", detail: "C:\\Users\\Public\\wuhelper.exe（写入）" },
                  e3: { title: "demo_sample.exe · RegSetValue", detail: "HKCU\\...\\Run\\WindowsUpdateHelper = C:\\Users\\Public\\wuhelper.exe" },
                  e4: { title: "wuhelper.exe · Process Start", detail: "PID 4416，父进程 demo_sample.exe 4020" },
                  e5: { title: "wuhelper.exe · WriteFile", detail: "C:\\Users\\Public\\wallpaper_01.jpg" }
                }
              },
              wrong: "行为链顺序与事件因果不符：先有主进程启动，再释放文件、写自启动、拉起子进程，最后才是子进程的动作。"
            },
            {
              id: "persistence",
              legend: "哪一步说明样本实现了开机自启动？",
              multiple: false,
              wrong: "持久化依据判断有误：开机自启动的依据是写入 Run 键的注册表事件，而不是拉起子进程或写出图片。",
              choices: [
                { id: "e3", label: "e3 · 写入 HKCU Run 键的 RegSetValue 事件" },
                { id: "e4", label: "e4 · 拉起子进程 wuhelper.exe" },
                { id: "e5", label: "e5 · 写出 wallpaper_01.jpg" }
              ],
              answer: ["e3"]
            }
          ],
          explanation: "完整行为链：demo_sample.exe 启动（e1）→ 释放 wuhelper.exe 到 Public 目录（e2）→ 把自己注册进 HKCU Run 键（e3）→ 拉起 wuhelper.exe（e4）→ 子进程写出图片（e5）。其中 e3 的 RegSetValue 才是持久化依据：它让 wuhelper.exe 在下次登录时自动运行。拉起子进程与写出文件只是链路中的动作，不等于自启动。这类“进程→文件→自启动”的链条正是原作业要求用 Process Monitor 过滤进程名后整理的内容。"
        }
      ]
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
    var found = null;
    LABS.some(function (lab) {
      lab.scenes.some(function (scene) {
        if (scene.id === sceneId) {
          found = { lab: lab, scene: scene };
          return true;
        }
        return false;
      });
      return !!found;
    });
    return found;
  }

  function freshLab() {
    return { completedScenes: [], bestResults: {}, attempts: {}, rewardClaimed: false, draft: null };
  }

  function getLab(state, labId) {
    if (!state.labs || typeof state.labs !== "object" || Array.isArray(state.labs)) state.labs = {};
    if (!state.labs[labId] || typeof state.labs[labId] !== "object" || Array.isArray(state.labs[labId])) {
      state.labs[labId] = freshLab();
    }
    var lab = state.labs[labId];
    if (!Array.isArray(lab.completedScenes)) lab.completedScenes = [];
    if (!lab.bestResults || typeof lab.bestResults !== "object" || Array.isArray(lab.bestResults)) lab.bestResults = {};
    if (!lab.attempts || typeof lab.attempts !== "object" || Array.isArray(lab.attempts)) lab.attempts = {};
    if (typeof lab.rewardClaimed !== "boolean") lab.rewardClaimed = lab.completedScenes.length > 0;
    if (lab.draft !== null && lab.draft !== undefined && (typeof lab.draft !== "object" || Array.isArray(lab.draft))) lab.draft = null;
    if (lab.draft === undefined) lab.draft = null;
    return lab;
  }

  function ensureState(state) {
    if (!state) return state;
    LABS.forEach(function (lab) { getLab(state, lab.id); });
    return state;
  }

  function validateArchive(value) {
    function require(condition, message) {
      if (!condition) throw new Error(message || "实验档案结构无效，未修改当前进度。");
    }
    if (!value || value.labs === undefined) return;
    require(value.labs && typeof value.labs === "object" && !Array.isArray(value.labs));
    LABS.forEach(function (labDefinition) {
      var lab = value.labs[labDefinition.id];
      if (lab === undefined) return;
      require(lab && typeof lab === "object" && !Array.isArray(lab));
      var ownsScene = function (sceneId) {
        return labDefinition.scenes.some(function (scene) { return scene.id === sceneId; });
      };
      require(Array.isArray(lab.completedScenes));
      lab.completedScenes.forEach(function (sceneId) {
        require(typeof sceneId === "string" && ownsScene(sceneId), "实验场景 ID 无效，未修改当前进度。");
      });
      require(new Set(lab.completedScenes).size === lab.completedScenes.length, "实验场景进度重复，未修改当前进度。");
      require(lab.bestResults && typeof lab.bestResults === "object" && !Array.isArray(lab.bestResults));
      Object.keys(lab.bestResults).forEach(function (sceneId) {
        require(ownsScene(sceneId), "实验场景 ID 无效，未修改当前进度。");
        require(lab.completedScenes.indexOf(sceneId) >= 0, "实验最佳结果与完成进度不一致，未修改当前进度。");
        require(Number.isInteger(lab.bestResults[sceneId]) && lab.bestResults[sceneId] >= 1, "实验最佳结果无效，未修改当前进度。");
      });
      require(lab.attempts && typeof lab.attempts === "object" && !Array.isArray(lab.attempts));
      Object.keys(lab.attempts).forEach(function (sceneId) {
        require(ownsScene(sceneId), "实验场景 ID 无效，未修改当前进度。");
        require(Number.isInteger(lab.attempts[sceneId]) && lab.attempts[sceneId] >= 0, "实验尝试计数无效，未修改当前进度。");
      });
      require(typeof lab.rewardClaimed === "boolean", "实验奖励状态无效，未修改当前进度。");
      require(lab.rewardClaimed === (lab.completedScenes.length > 0), "实验奖励状态与场景进度不一致，未修改当前进度。");
      require(lab.draft === null || (lab.draft && typeof lab.draft === "object" && !Array.isArray(lab.draft)), "实验草稿结构无效，未修改当前进度。");
      if (lab.draft !== null) validateDraft(lab.draft, labDefinition.scenes, lab.completedScenes);
    });
  }

  function validateDraft(draft, scenes, completedScenes) {
    function require(condition, message) {
      if (!condition) throw new Error(message || "实验草稿无效，未修改当前进度。");
    }
    var scene = scenes.filter(function (item) { return item.id === draft.sceneId; })[0];
    require(scene, "实验草稿指向的场景无效，未修改当前进度。");
    require(completedScenes.indexOf(draft.sceneId) < 0, "实验草稿指向已完成场景，未修改当前进度。");
    require(draft.selection && typeof draft.selection === "object" && !Array.isArray(draft.selection), "实验草稿选择结构无效，未修改当前进度。");
    Object.keys(draft.selection).forEach(function (stepId) {
      var step = scene.steps.filter(function (item) { return item.id === stepId; })[0];
      require(step, "实验草稿步骤无效，未修改当前进度。");
      var ids = draft.selection[stepId];
      require(Array.isArray(ids) && ids.every(function (id) { return typeof id === "string"; }), "实验草稿选择无效，未修改当前进度。");
      require(new Set(ids).size === ids.length, "实验草稿选择重复，未修改当前进度。");
      ids.forEach(function (id) {
        require(step.chain ? !!step.chain.events[id] : step.choices.some(function (choice) { return choice.id === id; }), "实验草稿选择无效，未修改当前进度。");
      });
      if (step.chain) require(ids.length === step.chain.order.length, "实验草稿行为链不完整，未修改当前进度。");
    });
  }

  function saveDraft(game, labId, sceneId, selection) {
    var lab = getLab(game.state, labId);
    var copy = {};
    Object.keys(selection).forEach(function (stepId) {
      if (selection[stepId] && selection[stepId].length) copy[stepId] = selection[stepId].slice();
    });
    lab.draft = { sceneId: sceneId, selection: copy };
    game.save();
  }

  function recordAttempt(game, labId, sceneId) {
    var lab = getLab(game.state, labId);
    lab.attempts[sceneId] = (lab.attempts[sceneId] || 0) + 1;
    game.save();
    return lab.attempts[sceneId];
  }

  function completeScene(game, labId, sceneId, attempts) {
    var lab = getLab(game.state, labId);
    var alreadyCompleted = lab.completedScenes.indexOf(sceneId) >= 0;
    var earned = 0;
    if (!alreadyCompleted) {
      earned = lab.rewardClaimed ? 15 : 50;
      lab.rewardClaimed = true;
      lab.completedScenes.push(sceneId);
    }
    lab.bestResults[sceneId] = lab.bestResults[sceneId] ? Math.min(lab.bestResults[sceneId], attempts) : attempts;
    lab.attempts[sceneId] = 0;
    lab.draft = null;
    game.state.coins = (game.state.coins || 0) + earned;
    /* 金币、完成集合、最佳结果与草稿清空在同一个现有冒险档案保存事务中落盘。 */
    game.save();
    return { earned: earned, alreadyCompleted: alreadyCompleted };
  }

  function rewardText(result) {
    if (result.alreadyCompleted) return "重复完成 +0 金币";
    return result.earned === 50 ? "实验首通 +50 金币（已包含首个场景）" : "新场景首通 +15 金币";
  }

  function topbar(game, subtitle, backHandler) {
    var bar = element("header", "zg-topbar");
    bar.appendChild(element("div", "zg-brand-small", "智域守望 // " + subtitle));
    bar.appendChild(button("返回实验室", "", backHandler));
    return bar;
  }

  function sceneCard(game, labDefinition) {
    var lab = getLab(game.state, labDefinition.id);
    var card = element("article", "zg-lab-card zg-analysis-card");
    card.setAttribute("data-lab-id", labDefinition.id);
    var cardHeading = element("div", "zg-lab-card-heading");
    cardHeading.appendChild(element("h3", "", labDefinition.name));
    cardHeading.appendChild(element("strong", "zg-lab-progress", lab.completedScenes.length + " / " + labDefinition.scenes.length));
    card.appendChild(cardHeading);
    card.appendChild(element("p", "", labDefinition.description));
    var sceneList = element("div", "zg-lab-scene-list");
    labDefinition.scenes.forEach(function (scene, index) {
      var completed = lab.completedScenes.indexOf(scene.id) >= 0;
      var active = !completed && !!lab.draft && lab.draft.sceneId === scene.id;
      var sceneButton = button("", "zg-lab-scene", function () { showScene(game, scene.id); });
      sceneButton.setAttribute("data-scene-id", scene.id);
      sceneButton.appendChild(element("span", "zg-lab-scene-number", "场景 " + (index + 1)));
      sceneButton.appendChild(element("strong", "", scene.title));
      var status = element("span", completed ? "zg-lab-complete" : (active ? "zg-lab-active" : "zg-lab-incomplete"), completed ? "已完成" : (active ? "进行中" : "未完成"));
      sceneButton.appendChild(status);
      sceneList.appendChild(sceneButton);
    });
    card.appendChild(sceneList);
    return card;
  }

  function appendHubCards(game) {
    var hub = game.screen.querySelector(".zg-lab-hub");
    if (!hub) return;
    ensureState(game.state);
    LABS.forEach(function (labDefinition) {
      if (!hub.querySelector("[data-lab-id='" + labDefinition.id + "']")) hub.appendChild(sceneCard(game, labDefinition));
    });
  }

  function buildNotice(notice) {
    var box = element("aside", "zg-lab-notice" + (notice.tone === "warning" ? " is-warning" : ""));
    box.setAttribute("role", "note");
    box.setAttribute("aria-label", notice.title);
    box.appendChild(element("strong", "zg-lab-notice-title", notice.title));
    var list = element("ul");
    notice.lines.forEach(function (line) { list.appendChild(element("li", "", line)); });
    box.appendChild(list);
    return box;
  }

  function buildPanels(scene) {
    var panels = element("div", "zg-lab-panels");
    scene.panels.forEach(function (panel) {
      var section = element("section", "zg-lab-panel");
      section.setAttribute("data-panel-id", panel.id);
      var heading = element("h3", "", panel.title);
      if (panel.tag) heading.appendChild(element("span", "zg-lab-panel-tag", panel.tag));
      section.appendChild(heading);
      if (panel.meta) section.appendChild(element("p", "zg-lab-meta", panel.meta));
      if (panel.lines) {
        var list = element("ul", "zg-lab-strings");
        panel.lines.forEach(function (line) { list.appendChild(element("li", "", line)); });
        section.appendChild(list);
      }
      if (panel.log) section.appendChild(element("pre", "zg-lab-log", panel.log.join("\n")));
      panels.appendChild(section);
    });
    return panels;
  }

  function stepCorrect(step, selected) {
    var chosen = selected || [];
    if (step.chain) {
      return chosen.length === step.chain.answer.length && chosen.every(function (value, index) { return value === step.chain.answer[index]; });
    }
    var expected = step.answer.slice().sort();
    var actual = chosen.slice().sort();
    return actual.length === expected.length && actual.every(function (value, index) { return value === expected[index]; });
  }

  function buildChainStep(step, selection, controls, initial, onChange) {
    var fieldset = element("fieldset", "zg-lab-step");
    fieldset.setAttribute("data-step-id", step.id);
    fieldset.appendChild(element("legend", "", step.legend));
    if (step.hint) fieldset.appendChild(element("p", "zg-lab-step-hint", step.hint));
    var list = element("ol", "zg-lab-chain");
    list.setAttribute("data-chain", "");
    selection[step.id] = initial && initial.length === step.chain.order.length ? initial.slice() : step.chain.order.slice();
    var moveButtons = {};

    function move(eventId, offset) {
      var order = selection[step.id];
      var from = order.indexOf(eventId);
      var to = from + offset;
      if (from < 0 || to < 0 || to >= order.length) return;
      order.splice(from, 1);
      order.splice(to, 0, eventId);
      render();
      onChange();
      /* 焦点跟随被移动的事件；到达边界时落到同一事件的反向按钮，键盘操作不丢焦点。 */
      var wanted = offset < 0 ? "up" : "down";
      var target = moveButtons[eventId + wanted];
      if (!target || target.disabled) target = moveButtons[eventId + (offset < 0 ? "down" : "up")];
      if (target) target.focus();
    }

    function render() {
      list.textContent = "";
      selection[step.id].forEach(function (eventId, index) {
        var event = step.chain.events[eventId];
        var item = element("li", "zg-lab-chain-item");
        item.setAttribute("data-event-id", eventId);
        var text = element("div");
        text.appendChild(element("strong", "", event.title));
        text.appendChild(element("small", "", event.detail));
        var moves = element("div", "zg-lab-chain-moves");
        var up = button("上移：" + eventId, "", function () { move(eventId, -1); });
        var down = button("下移：" + eventId, "", function () { move(eventId, 1); });
        up.setAttribute("aria-label", "上移：" + eventId);
        down.setAttribute("aria-label", "下移：" + eventId);
        up.disabled = index === 0;
        down.disabled = index === selection[step.id].length - 1;
        moveButtons[eventId + "up"] = up;
        moveButtons[eventId + "down"] = down;
        moves.appendChild(up);
        moves.appendChild(down);
        item.appendChild(text);
        item.appendChild(moves);
        list.appendChild(item);
      });
    }
    render();
    controls.push(function () { list.querySelectorAll("button").forEach(function (node) { node.disabled = true; }); });
    fieldset.appendChild(list);
    return fieldset;
  }

  function buildStep(step, selection, controls, initial, onChange) {
    if (step.chain) return buildChainStep(step, selection, controls, initial, onChange);
    var fieldset = element("fieldset", "zg-lab-step");
    fieldset.setAttribute("data-step-id", step.id);
    fieldset.setAttribute("data-multiple", step.multiple ? "true" : "false");
    fieldset.appendChild(element("legend", "", step.legend));
    if (step.hint) fieldset.appendChild(element("p", "zg-lab-step-hint", step.hint));
    var choices = element("div", "zg-lab-choices");
    var buttons = [];
    step.choices.forEach(function (choice) {
      var marker = element("span", "zg-lab-choice-marker", "○");
      marker.setAttribute("aria-hidden", "true");
      function apply() {
        var selected = selection[step.id] || [];
        if (step.multiple) {
          selected = selected.indexOf(choice.id) >= 0
            ? selected.filter(function (id) { return id !== choice.id; })
            : selected.concat([choice.id]);
        } else {
          selected = [choice.id];
        }
        selection[step.id] = selected;
        buttons.forEach(function (item) {
          var pressed = selected.indexOf(item.choiceId) >= 0;
          item.node.setAttribute("aria-pressed", pressed ? "true" : "false");
          item.node.querySelector(".zg-lab-choice-marker").textContent = pressed ? "●" : "○";
        });
      }
      var toggleButton = button("", "zg-lab-choice", function () { apply(); onChange(); });
      toggleButton.choiceId = choice.id;
      toggleButton.setAttribute("data-choice-id", choice.id);
      toggleButton.setAttribute("aria-pressed", "false");
      toggleButton.appendChild(marker);
      toggleButton.appendChild(element("span", "zg-lab-choice-text", choice.label));
      toggleButton.apply = apply;
      buttons.push({ node: toggleButton, choiceId: choice.id });
      choices.appendChild(toggleButton);
    });
    /* 草稿恢复：按原顺序重放选择，不触发保存。 */
    (initial || []).forEach(function (choiceId) {
      var match = buttons.filter(function (item) { return item.choiceId === choiceId; })[0];
      if (match) match.node.apply();
    });
    fieldset.appendChild(choices);
    controls.push(function () { buttons.forEach(function (item) { item.node.disabled = true; }); });
    return fieldset;
  }

  function showScene(game, sceneId) {
    var found = sceneById(sceneId);
    if (!found) {
      game.showLabs();
      return;
    }
    var labDefinition = found.lab;
    var scene = found.scene;
    game.closeModal(false);
    game.clearScreen();
    var lab = getLab(game.state, labDefinition.id);
    var alreadyCompleted = lab.completedScenes.indexOf(scene.id) >= 0;
    var draft = !alreadyCompleted && lab.draft && lab.draft.sceneId === scene.id ? lab.draft : null;
    var screen = element("section", "zg-screen zg-labs zg-lab-scene-screen zg-analysis-scene");
    screen.setAttribute("role", "region");
    screen.setAttribute("aria-label", labDefinition.name);
    screen.setAttribute("data-active-scene", scene.id);
    screen.appendChild(topbar(game, labDefinition.name, function () { game.showLabs(); }));
    var heading = element("div", "zg-lab-heading");
    heading.appendChild(element("h2", "", scene.title));
    var balance = element("strong", "zg-lab-balance", "金币：" + game.state.coins);
    heading.appendChild(balance);
    screen.appendChild(heading);
    screen.appendChild(buildNotice(labDefinition.notice));
    var challenge = element("article", "zg-lab-challenge");
    challenge.appendChild(element("span", "zg-eyebrow", alreadyCompleted ? "已完成场景 · 可重复演练" : (draft ? "继续上次分析 · 已恢复本机草稿" : "模拟事件待侦查")));
    challenge.appendChild(element("p", "zg-analysis-brief", scene.brief));
    challenge.appendChild(buildPanels(scene));
    var selection = {};
    var controls = [];
    var settled = false;
    var onChange = function () { saveDraft(game, labDefinition.id, scene.id, selection); };
    scene.steps.forEach(function (step) {
      var initial = draft && draft.selection[step.id] ? draft.selection[step.id] : [];
      challenge.appendChild(buildStep(step, selection, controls, initial, onChange));
    });
    var feedback = element("p", "zg-lab-feedback", "");
    var explanation = element("p", "zg-lab-explanation", "");
    var submit = button(labDefinition.submitLabel, "zg-primary", function () {
      if (settled) return;
      var anySelection = scene.steps.some(function (step) { return selection[step.id] && selection[step.id].length; });
      if (!anySelection) {
        feedback.className = "zg-lab-feedback is-wrong";
        feedback.setAttribute("role", "alert");
        feedback.textContent = "尚未选择任何结论：请先在依据选项中做出判断，再提交。";
        return;
      }
      var attempts = recordAttempt(game, labDefinition.id, scene.id);
      var wrongSteps = scene.steps.filter(function (step) { return !stepCorrect(step, selection[step.id]); });
      if (wrongSteps.length) {
        feedback.className = "zg-lab-feedback is-wrong";
        feedback.setAttribute("role", "alert");
        feedback.textContent = labDefinition.failLead + "：" + wrongSteps.map(function (step) { return step.wrong; }).join(" ");
        explanation.textContent = "结论未成立，本次不发放金币；核对模拟数据后可重新选择再提交。";
        return;
      }
      settled = true;
      var result = completeScene(game, labDefinition.id, scene.id, attempts);
      controls.forEach(function (disable) { disable(); });
      submit.disabled = true;
      feedback.className = "zg-lab-feedback is-correct";
      feedback.setAttribute("role", "status");
      feedback.textContent = labDefinition.successLead + rewardText(result);
      explanation.textContent = scene.explanation;
      balance.textContent = "金币：" + game.state.coins;
    });
    var actions = element("div", "zg-lab-actions");
    actions.appendChild(submit);
    challenge.appendChild(actions);
    challenge.appendChild(feedback);
    challenge.appendChild(explanation);
    screen.appendChild(challenge);
    game.screen.appendChild(screen);
  }

  function resume(game) {
    if (!game.state) return false;
    ensureState(game.state);
    var found = null;
    LABS.some(function (labDefinition) {
      var lab = getLab(game.state, labDefinition.id);
      if (lab.draft && lab.completedScenes.indexOf(lab.draft.sceneId) < 0) {
        found = lab.draft.sceneId;
        return true;
      }
      return false;
    });
    if (!found) return false;
    showScene(game, found);
    return true;
  }

  function install() {
    var labs = window.ZhiyuLabs;
    var ensure = labs.ensureState;
    labs.ensureState = function (state) {
      ensure.apply(this, arguments);
      return ensureState(state);
    };
    var validate = labs.validateArchive;
    labs.validateArchive = function (value) {
      validate.apply(this, arguments);
      return validateArchive(value);
    };
    var showHub = labs.showHub;
    labs.showHub = function (game) {
      var result = showHub.apply(this, arguments);
      appendHubCards(game);
      return result;
    };
    if (window.ZhiyuRift && window.ZhiyuRift.resume) {
      var riftResume = window.ZhiyuRift.resume;
      window.ZhiyuRift.resume = function (game) {
        if (riftResume.apply(this, arguments)) return true;
        /* 与主菜单「继续远征」的普通试炼草稿扫描保持同一范围（nodeOrder 含支线），否则支线试炼草稿会被实验草稿抢先。 */
        var trialDraft = [game.state.levelId].concat(window.ZhiyuCampaign.nodeOrder).some(function (levelId) {
          /* 旧世界档案没有试炼：跳过它，避免为它生成关卡记录。 */
          return levelId && window.ZhiyuCampaign.has(levelId) &&
            window.ZhiyuCampaign.get(levelId).kind !== "archive" && !!game.getProgress(levelId).draft;
        });
        if (trialDraft) return false;
        return resume(game);
      };
    }
  }

  window.ZhiyuAnalysisLabs = {
    labIds: LABS.map(function (lab) { return lab.id; }),
    ensureState: ensureState,
    validateArchive: validateArchive,
    showScene: showScene,
    resume: resume,
    install: install
  };
  if (window.ZhiyuLabs) install();
}());
