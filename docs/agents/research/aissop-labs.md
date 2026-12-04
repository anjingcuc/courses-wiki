# AISSOP 实验室 #34/#35/#36 只读事实笔记

日期：2026-12-01。本文只记录仓库事实、规格边界与建议的稳定场景 ID；不是实现设计，也未修改仓库、运行样本、构建站点或执行测试。

## 1. 范围与权威来源

- 父规格：[#23《智域守望》](https://github.com/anjingcuc/courses-wiki/issues/23)，尤其“实验室”“测试接缝”“安全”部分。
- 子工单：[#34 文件签名](https://github.com/anjingcuc/courses-wiki/issues/34)、[#35 PowerShell + 虚拟网络](https://github.com/anjingcuc/courses-wiki/issues/35)、[#36 进程 + 恶意代码静态分析](https://github.com/anjingcuc/courses-wiki/issues/36)。四个 issue 当时均无评论。
- 依赖：#34 blocked by #25；#35/#36 blocked by #34。实验奖励应接入届时已有的经济与存档，不应另造一套账本。
- T01 集成分支：`feature/aissop-game`，提交 `2485d84b94fae4d7fd097772265c17efaef31d51`（`feat: land 智域守望 T01 playable expedition`）。其 `tests/conftest.py`、`tests/game/test_t01_expedition.py` 与 `aissop-t01` worktree 中同名文件比较无差异。
- 下文仓库相对路径均以 `D:\workspace\courses-wiki` 为根。当前 T01 只有终端裂谷最小远征，**没有实验室枢纽、实验场景或实验奖励实现**。

## 2. 现有可复用资产

### 2.1 文件签名演示（#34）

来源：`docs/aissop/demos/file-signatures.html`。

| 资产 | 事实与位置 |
| --- | --- |
| `FORMATS` | 10 类：PNG、JPEG、GIF、ZIP、RAR、PE、7-Zip、PDF、BMP、OLE；含示例扩展名、签名数组、示例字节和解释（121–152 行）。 |
| 原有三个挑战 `CASES` | `holiday_photo.jpg` 实为 MZ/PE；`course_notes.7z` 实为 PK/ZIP；`driver.sys` 的 MZ/PE 属正常同格式（154–167 行）。正好满足 #34“至少原有三类挑战”。 |
| 字节工具 | `hx()` 格式化字节，`renderHex()` 每行 8 字节并高亮签名（169–181 行）。 |
| 匹配与本地读取 | `matchFormat()` 顺序前缀匹配（202–209 行）；`FileReader.readAsArrayBuffer(file.slice(0, 32))` 只读前 32 字节，展示前 8 字节（210–237 行）。文件不上传。 |
| 安全提示 | 扩展名与内容不符时显示“不要直接双击运行”（233 行）；PE 的 `.exe/.dll/.sys/.scr` 同格式说明在 112 行。 |

不能直接忽略的缺口：

- 空文件与未知签名都走“未识别出已知签名”，且使用绿色 `verdict ok`；没有空文件、读取失败等独立反馈（219–223 行）。#34 要求无效、空文件、不支持格式明确反馈，需补齐这些外部行为。
- OLE 匹配条件检查 `expectExt.indexOf("ole")`，但 OLE 的 `f.ext` 是 `.doc/.xls/.msi`，所以正确扩展名也会判不匹配（149–151、224–233 行）。页脚提到 `.scr`，PE 的 `f.ext` 却只有 `.exe/.dll/.sys`（137、112 行）。这些是回归测试点，不应原样复制缺陷。
- 文件结果通过 `innerHTML` 拼接，包含 `file.name`（230–233 行）。游戏内应沿用 T01 的 `textContent` 安全渲染方式，不能把本地文件名当 HTML。
- 签名只能支持“格式线索”，不是恶意/安全 verdict，也不验证完整文件结构。ZIP 容器不能仅靠 `PK 03 04` 区分 docx/xlsx/jar；PE 的 MZ 也不能区分 exe/dll/sys 的用途。RAR 当前仅以前四字节 `Rar!` 匹配，并未用完整签名区分 RAR4/RAR5。
- 上述变量和函数都在演示 IIFE 内，没有导出接口；“复用”指复用知识与逻辑，不是现有模块可直接 import。

### 2.2 PowerShell / 批处理（#35）

来源：`docs/aissop/shell/slide.txt`、`docs/aissop/shell.md`、`docs/aissop/cmd-scripts/slide.txt`、`docs/aissop/cmd-scripts.md`。

- 可复用知识：`stdin/stdout/stderr`（shell/slide.txt 100–114 行）；`>` 覆盖、`>>` 追加、`2>&1` 合并错误流（200–210 行）；管道把前一命令输出交给后一命令（214–222 行）。
- 原课件唯一完整管道例是 `dir -Name | grep <keyword> | Select-Object -ExpandProperty Line | rm`，并附 GNU 工具链差异说明（218–222 行）。它含删除语义；游戏只能对固定数据模拟，不应调用 Shell，也不必要求玩家完成删除才算成功。模拟卡片宜用显式 `Select-String`，不要依赖玩家环境是否有某个别名。
- 批处理可复用作解释数据：`.bat/.cmd`（cmd-scripts/slide.txt 170–177 行），`%`、`@`、`&`、`&&`、`||`（181–189 行），`|`、`>`、`>>`、`<`、`^`、`::`、`rem`（193–203 行）。#35 本身是 PowerShell 管线实验，不必把批处理扩成额外实验。
- 不宜复用为游戏操作：截屏、发邮件、每秒循环脚本（shell.md 43–128 行）涉及隐私、凭据与真实外部行为；`while ($true)` 示例还调用了与前面定义名不一致的 `sendmail`。只保留“参数传账号信息、不要把密码写进脚本”的安全教学（cmd-scripts.md 43–50 行），不要把示例密码或真实邮件流程搬进实验。
- 执行策略事实：课件称 Windows 默认 `Restricted`、阻止脚本运行（shell/slide.txt 317–332 行）。游戏不应引导玩家改成 `Bypass`，也不应需要实际运行 `.ps1`。

### 2.3 VirtualBox 网络（#35）

来源：`docs/aissop/virtualbox/slide.txt` 129–140 行。以下是原课件矩阵中本工单需要的三列，未把“内部网络”扩入场景：

| 连接关系 | NAT | Host-Only | 桥接 |
| --- | --- | --- | --- |
| 客机 → 主机 | 是 | 是 | 是 |
| 主机 → 客机 | 不 | 是 | 是 |
| 客机 → 其他主机 | 是 | 是 | 是 |
| 其他主机 → 客机 | 不 | 不 | 是 |
| 客机之间 | 不 | 是 | 是 |

- 可直接复用为选择后的结果解释；场景成功条件应按这张课程矩阵，不另造“Host-Only 一定不能访问互联网”等课件外规则。
- 背景知识：虚拟机隔离危险工具/样本（54–61 行），客机增强件提供拖放、共享粘贴板等（93–96 行），共享文件夹可选择“只读分配”（149–168 行），快照可恢复系统/文件/运行状态（183–195 行）。
- #35 只模拟拓扑选择或连线，不控制 VirtualBox、虚拟机、共享文件夹或快照。

### 2.4 进程与恶意代码分析（#36）

来源：`docs/aissop/windows-components/slide.txt`、`windows-components.md`、`malware-analysis/slide.txt`、`malware-analysis.md`。

- 进程原始数据：一份 `tasklist` 快照，含 PID、会话、内存及 System、csrss、lsass、services、svchost、explorer、Procmon 等名称（windows-components/slide.txt 141–187 行）。可作模拟基线，但原文没有标注异常项；多个 svchost 或 Procmon 本身不是恶意 verdict。
- 可复用分析模型：Process Explorer 看父子树、文件/注册表对象和 DLL（233–243 行；windows-components.md 88–91 行）；Process Monitor 监视文件、注册表、进程、线程和 DLL 活动（247–252 行）。原作业要求观察 `homework.exe` 的文件操作并找到写出的 JPG（windows-components.md 43–65 行），适合转成**固定模拟事件**，不是运行该 exe。
- 权限与行为链：原恶意代码作业比较非管理员/管理员执行后的进程、注册表、文件行为（malware-analysis.md 73–89 行），可转成虚构日志对比。
- 自启动事实：HKCU Run（malware-analysis/slide.txt 37–49 行）、HKLM Run（52–64 行）；另有 ExplorerHook、AppInit_DLLs、IFEO、BHO、系统路径伪装等（67–143 行）。课程小测明确 HKCU/HKLM Run 两者都要检查，HKCU 不需管理员权限，HKLM 涉及提权（malware-analysis.md 122–131 行）。
- **现成缺口**：仓库没有可直接用于游戏的“异常进程标准答案”“虚构样本字符串集”或“行为链题库”。这些数据需要明确标为虚构并配结果解释，不能宣称来自真实样本分析。
- 仓库存在真实警告样本 `docs/aissop/malware-analysis/警告！！！病毒.rar`，原章节还有真实 `1.exe` 执行和清理步骤。#36 不得打开、下载、解压、执行或把这些资源接入游戏；本笔记也未读取该压缩包。

### 2.5 T01 浏览器夹具与游戏内通用能力

来源：`tests/conftest.py`、`tests/game/test_t01_expedition.py`、`pyproject.toml`、`docs/javascripts/aissop-game.js`。

| 可复用项 | 事实 |
| --- | --- |
| 依赖与标记 | dev 组已有 `playwright`、`pytest`、`pytest-playwright`；`game` marker 已注册（pyproject.toml 15–26 行）。 |
| `game_server` | session fixture；要求先有 `site/aissop/index.html`，在 `127.0.0.1` 随机端口把 `site/` 映射到真实 `/courses-wiki/` 前缀，结束时关闭服务（conftest.py 25–61 行）。不会自动先跑 MkDocs。 |
| `game_url` / `game_page` | 课程主页为 `<server>aissop/`；默认 1366×768、10 秒超时，收集 console/pageerror，失败时写 `test-results/<test>.png/.log`（64–96 行）。 |
| 控制台门槛 | `pageerror` 和非资源加载类 `console.error` 会让原本通过的测试失败；**`Failed to load resource` 被排除**（90–96 行），所以它不是“所有控制台错误绝对为零”的完整证明。 |
| UI 导航模式 | `open_game()`、按 role/name 定位、`advance_until_heading()`、`start_trial_from_fresh_game()` 等通过真实可见 UI 操作（test_t01_expedition.py 13–16、95–109、325–330 行）。 |
| 文件与存档模式 | 存档导入用 `locator.set_input_files({name, mimeType, buffer})`，损坏/未来版本不改变原 localStorage，有效档案需确认（272–322 行）；导出用 `expect_download()`（289–297 行）。#34 的文件选择器应另从可见按钮点击并用 `expect_file_chooser`，headed 至少跑一次。 |
| 安全渲染与随机 | T01 `element()` 用 `textContent`（aissop-game.js 31–35 行）；`nextRandom()`/`shuffled()` 由持久 `rngState` 驱动（118–136 行），可支持可复现场景顺序。 |
| 存档基线 | 当前 v1 只含终端裂谷的 `best/draft/settings/coins/rngState/...`（45–56 行），`validateArchive()` 严格只收 v1（71–116 行）。它不是五个实验的既有 schema；后续以 #25/#34 时的公开导入导出行为为准，不新增隐藏测试 API。 |

## 3. 必须保留的安全警告与边界

1. 原真实样本实验的醒目警告：**“警告：在虚拟机中进行本次实验。”**（malware-analysis.md 43–49 行，连续三次；页首也有“必须在虚拟机中进行”）。游戏应保留其含义，并同时说明当前游戏仅呈现虚构静态数据、不执行真实样本，避免误解为浏览器实验需要运行病毒。
2. 文件类型不符时：**“不要直接双击运行”**（file-signatures.html 233 行）。同时避免把“签名不匹配”等同于“必然恶意”。
3. 文件检查：**只在浏览器本地只读处理、不上传**（file-signatures.html 102 行；#34）。真实文件内容、文件名和字节不进入 console、测试日志或冒险档案；只保存场景 ID、结果和奖励。
4. 凭据：**“注意用参数传递账号信息，不要把密码写进脚本”**（cmd-scripts.md 49 行）。不要增加真实截屏、邮件、密码输入或网络发送。
5. 全部实验遵守父规格：无真实 Shell、无真实 VM 控制、无真实系统进程读取、无真实恶意代码运行；本地存档只是个人游戏反馈，不是安全边界或成绩凭据。

## 4. 建议的有限稳定场景 ID（均尚不存在）

ID 使用小写稳定字符串；场景可乱序，完成与奖励只按 ID。每个实验至少两个场景，才能实际验证“首场景含在 50 内、第二个新场景 +15”。

| 工单 / 实验 | 建议 ID | 对应原始内容与可验证成功条件 |
| --- | --- | --- |
| #34 文件签名 | `sig-pe-as-jpg` | 原 `holiday_photo.jpg`：读取 MZ，判 PE 而非 JPEG，并解释不要运行。 |
|  | `sig-zip-as-7z` | 原 `course_notes.7z`：读取 `50 4B 03 04`，判 ZIP 容器与扩展名不符。 |
|  | `sig-pe-driver-sys` | 原 `driver.sys`：MZ 与 sys 属正常 PE 同源，避免把扩展名不同直接判恶意。 |
| #35 PowerShell | `ps-filter-names` | 固定文件名数据；按 `Get-ChildItem/dir -Name → Select-String → Select-Object -ExpandProperty Line` 得到过滤文本，不包含真实 `rm`。 |
|  | `ps-redirect-append` | 固定两次输出；区分 `>` 覆盖与 `>>` 追加，验证最终虚拟文本。 |
|  | `ps-merge-stderr` | 固定 stdout/stderr 记录；用 `2>&1` 选择并验证合并后的模拟输出。 |
| #35 虚拟网络 | `net-nat-outbound` | 需求对应 NAT 行：客机主动向外，但主机/其他主机不主动连入、客机之间不互通。 |
|  | `net-host-only-lab` | 需求对应 Host-Only 行：主客机互访、客机互访，其他主机不主动连入。 |
|  | `net-bridged-lan-peer` | 需求对应桥接行：各方向及客机之间均互通；解释其局域网同级可见性。 |
| #36 进程 | `proc-parent-child` | 固定进程树 + 事件；同时选中异常进程和父子/启动证据，不能只凭名称猜。 |
|  | `proc-file-write` | 固定 ProcMon 风格事件；从模拟 `homework.exe` 行为定位写出的 JPG 及对应事件。 |
|  | `proc-privilege-diff` | 两组虚构非管理员/管理员日志；指出权限变化带来的进程、注册表或文件行为差异。 |
| #36 恶意代码 | `mal-static-strings` | 虚构样本字符串与头部；识别格式和可疑静态线索，不提供可运行文件。 |
|  | `mal-autorun-run-keys` | 虚构自启动项；同时核对 HKCU/HKLM Run，并解释权限差异。 |
|  | `mal-behavior-chain` | 虚构进程→文件→自启动事件；排列或选择完整行为链及依据，比较权限上下文。 |

## 5. 真实 UI 验证点（后续浏览器测试）

### 五个实验共同

- 从地图或 HUD 的实际按钮进入/退出实验室枢纽；在 `[data-aissop-game]` 内完成场景、查看解释和完成反馈，不跳旧播放器或第三方页面。枢纽显示已完成数/总数，而非静态卡片。
- 每个场景都至少走一次错误操作：出现可理解反馈，不给完成标记或金币；随后用真实控件完成。不能用私有结算函数代替操作。
- 奖励按 UI 可见金币和公开冒险档案共同核对：首次完成实验 `+50`（已含首场景），第二个不同场景 `+15`，重复同场景 `+0`；重复点击、刷新、退出再入、导出再导入均不重复入账。
- 通过公开档案导入固定随机状态，验证场景顺序可变但完成集合按 ID 幂等；刷新恢复当前实验与已完成状态。坏档案/未来版本仍不得改动现有进度。
- 完成全部场景后出现对应成就（#34 文件鉴伪师；#35 管线调律师、镜像守护者；#36 进程猎手、样本剖析师），奖励只发一次。
- 键盘完成所有必需操作；焦点可见，结果有文字而非只靠颜色，弹层关闭后焦点返回。拖放必须有等价键盘路径。至少补一次 390×844 的枢纽与实验可操作性检查。
- 测试日志只使用合成数据；不打印真实玩家文件内容。除现有 fixture 的 pageerror/console 检查外，若要求“新增控制台错误为 0”，需另行注意其资源错误排除规则。

### 各实验特有

- **#34**：headed Chromium 中点击可见选择按钮，以内存合成 buffer 驱动文件选择器；核对头部十六进制、格式判断、解释和完成状态。另测 0 字节、短字节、未知文本、不支持格式和取消选择；加入正确 `.doc` OLE、`.scr` PE 的回归。选择文件前后不应产生上传请求，档案不得包含文件内容。
- **#35 PowerShell**：至少一个场景用鼠标拖放、一个用键盘；错误顺序/多余卡片有反馈，正确管线只产生预定义文本。任意输入不能变成真实 `powershell/cmd/pwsh` 调用，原例中的 `rm` 不是完成条件。
- **#35 网络**：用选择或连线控件完成三种拓扑；错误拓扑显示矩阵依据。无 VirtualBox 页面、进程、脚本或网络配置调用。
- **#36 进程**：同时操作模拟树节点和事件/依据选项；只选“名字可疑”不能完成，重复 svchost/Procmon 不能单独作为恶意依据。全部数据明确标为模拟，不读取宿主机进程。
- **#36 恶意代码**：警告在进入分析前可见；字符串、自启动项、行为链均可通过实际选择/排序完成。无真实 RAR/exe 下载链接、无解压/运行/清理按钮、无注册表操作；控制台和页面请求不得触及真实样本资源。

## 6. 最关键风险（给实施代理优先读）

1. **真实恶意样本越界**：原第 08 章含真实样本与执行步骤。#36 最大风险是把“复用课程”误解为复用可执行资源；只允许新虚构的静态字符串、注册表项和日志。
2. **本地文件隐私与 DOM 注入**：#34 虽只读前 32 字节，但旧演示将文件名拼进 `innerHTML`，且失败截图会保存 console。必须安全渲染并确保文件内容/名称不记录、不上传、不入档。
3. **把格式线索误当安全结论**：MZ、PK 等只说明格式容器；`driver.sys` 场景专门防止“扩展名不同即恶意”的误判。成功解释要保留这个细微边界。
4. **模拟变成真实操作**：PowerShell 原例含删除，脚本例含截屏/邮件，VirtualBox/ProcMon 原本都控制真实工具。游戏只能执行固定模拟语义，不能借助本机命令、后端或第三方页面“增强真实感”。
5. **奖励/场景身份漂移**：原演示的挑战没有 ID，其他实验也没有现成题库。必须先固定有限 ID，再让随机顺序、完成、成就和金币都引用同一 ID；否则刷新/导入易重复发币。
6. **测试假绿**：T01 fixture 不过滤所有资源错误，且直接 `set_input_files` 不等于验证可见文件选择入口；#34 需 headed 的真实 UI 文件选择器路径，#36 的“控制台零新增错误”需理解该过滤基线。
