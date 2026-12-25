# Keyboard Hub · GK600FS

基于 Tauri 2 的 Windows 桌面应用，面向安装包中标识为 `05AC:024F` 的 GK600FS 键盘。界面使用原驱动提供的 99 键布局。项目原名 Keystudio，现已更名为 Keyboard Hub。

为避免发布原厂程序、设备数据或本机信息，本仓库不包含原厂驱动、完整抓包和数据库；只保留测试所需的一份不含设备标识的宏报文样本。协议文档中引用的其他原始证据文件保存在原分析环境中，不随仓库分发。

## 安装与卸载

本分支版本为 **0.1.3**。Windows x64 用户请下载[最新安装程序](https://github.com/whoarei/keyboard-hub/releases/latest/download/Keyboard-Hub-windows-x64-setup.exe)。[GitHub Releases](https://github.com/whoarei/keyboard-hub/releases) 还提供 HTML 协议文档和 `SHA256SUMS.txt`。

1. 等待键盘同步结束，退出旧版 Keyboard Hub。从旧便携版迁移时，建议先导出重要方案。安装程序不会删除旧版 EXE。
2. 运行安装程序，按简体中文向导为当前 Windows 用户安装。默认目录为 `%LOCALAPPDATA%\Keyboard Hub`。如果系统缺少 Microsoft Edge WebView2 Runtime，安装时需要联网下载。
3. 在开始菜单打开 **Keyboard Hub**。安装版沿用同一用户的本地草稿目录。确认方案正常后，可自行删除旧版 EXE。
4. 卸载时先退出程序，再从 Windows 设置的“已安装的应用”中卸载 Keyboard Hub。勾选“删除应用程序数据”会同时清除本机草稿和恢复副本。

### 应用更新

从 0.1.3 起可在“设备设置 → 应用更新”或标题栏版本号处检查更新。旧版用户需要先手动安装一次。此功能只更新 Keyboard Hub，不修改键盘固件或设备配置。

- 启动时默认向本项目的 GitHub Releases 检查正式版，24 小时内最多自动检查一次。可关闭自动检查。自动检查失败时不会弹窗。跳过的版本仍可手动查到。
- 点击版本号旁的红点查看说明和大小。选择“立即下载”后可取消或切到后台。选择“稍后安装”会保留已校验的安装包，重启时会再次验证本地缓存。
- 选择“立即重启并更新”才会启动安装程序。请先结束宏录制、等待同步和导出完成，并处理草稿保存或恢复提示。安装完成后应用会重新打开。
- 下载或验签失败时可重新下载，安装失败时也可以从发布页手动安装。只有实际运行的版本与目标版本相符时才显示更新成功。

## 使用前先确认

本文中的 0.1.4、0.1.7、0.2.0、0.2.2 等版本号来自旧项目的历史试验记录，不能据此判断当前发布顺序。

1. 键盘切到 USB 有线模式，退出原厂驱动和旧版配置工具，只连接一把待配置的键盘。重复启动新版会唤起已有窗口。
2. 设备设置页应显示“已连接”。界面显示的配置来自**本机草稿**，程序无法读取或备份键盘里已有的灯效、键位和宏表。导出的 JSON 也只包含当前本地方案。
3. 同步前检查方案、来源键、目标和覆盖范围。写入中请勿拔线或强制退出。普通关闭请求会被拦截，前端等待超时后仍会保护正在运行的后台任务。

| 操作 | 实际写入 | 需要特别注意 |
| --- | --- | --- |
| 同步灯效 | 整组模式、亮度、速度、RGB、颜色方式和方向 | 支持 20 种原厂菜单灯效。亮度和速度转换为 0–15 级。万众一心、流光溢彩、逐键自定义仅保存草稿。 |
| 替换基础层 | 整个 Top 层的普通按键映射 | 未列出的键恢复默认。不会写入 Fn 层和宏表。空映射会清除基础层自定义绑定。 |
| 同步宏 | 先替换完整宏表，再替换整个基础层 | 两步无法自动回滚。Fn 层未直接写入，但旧的 Fn 宏引用可能随槽位变化。非空宏表需要至少一个有效的基础层绑定。 |
| 写入空宏表 | 发送空宏表并替换基础层 | 只有宏列表确实为空且检查通过时才可确认。保留草稿中列出的有效普通映射，未列出的键恢复默认。该操作不能证明旧数据已物理擦除。 |

按键确认页区分主键区与小键盘、左右修饰键。普通映射同时列出来源键索引和目标 HID 码，宏绑定按本地列表从槽 0 开始编号。每个宏的播放模式由所有引用它的按键共享。当前编码器支持至多 100 个宏、每个宏至多 1000 项本地事件，整表还受 3584 字节限制。插入的延时和块填充也占容量。

### 设备状态和失败处理

- Windows 后端要求 `05AC:024F`、`MI_02`、顶层 Usage Page/Usage `FF13:0001`、Feature 长度 65 字节、设备版本 `0117`、厂商 `SOAI` 和产品 `Gaming Keyboard`。其他版本可能无法识别。
- 窗口可见且空闲时约每 5 秒检查一次 HID 描述符。发现断连、接口变化或多把匹配键盘时会使旧确认失效。重新连接后请再次检查范围。写入前再次核对连接标识，并使用检测时保留的句柄。
- 灯效、独立基础层和宏同步的事务预算分别为 4、8 和 15 秒。Windows 调用可能超出该时间。提示“未发送”时可先排除原因再检查。若设备状态未知，或提示宏表已获确认但基础层未完成，先检查键盘，避免盲目重复整表写入。
- 设备应答与校验通过只说明命令得到确认。原厂软件与本程序的行为和历史实测范围见[协议记录](GK600FS_USB通信协议.md)。恢复出厂设置和固件升级均未实现。

### 草稿、兼容与恢复

- 导入时使用 `keystudio-profile` 格式版本 1。旧方案可缺省颜色方式、方向和宏播放设置。数字文本键码按十进制规范化，例如 `004` 与 `4` 都表示 A。目标为空的未完成编辑可以保留，但须先完成或移除才能同步。只导入来源可信的方案。
- Fn 键本身及原厂限制的 Fn 组合不可新建绑定。要移除旧方案中的无效绑定，请在“按键映射”中切换到对应层，选中灰显按键，再点“清除旧绑定”。这只改本地草稿。普通 Fn 草稿不参与宏写入，非法或失效的宏引用仍会阻止确认。
- 录制只在当前窗口聚焦时生效。使用按键事件的时间戳计算间隔，保留显式零延时。录制中的动作暂存于内存，停止、切换页面或失焦时补齐释放动作后才保存。录制时改变播放模式不会提前保存未配对动作。强制退出可能丢失本次尚未结束的录制。
- 保存失败或发现其他窗口已修改本地存储时，三类同步都会暂停。先分别导出需要保留的方案，再重试保存或重新加载。导出状态只对所导出的那一份方案内容有效。
- 存储键为 `keystudio.gk600fs.v1`。必需的宏列表、映射对象或分层字段缺失、类型错误，都会触发异常方案隔离。仍然可用的方案会被保留。没有可用方案时会提供默认草稿。覆盖原始存储前，程序先将原始内容另存为 `keystudio.gk600fs.v1.recovery.*`。备份失败则不覆盖。请核实恢复后的方案，点击“确认恢复的方案”后才可同步。普通保存和重启均不会代替确认。
- 恢复副本仍在本机 WebView 存储中。清除应用数据也会删除它，重要方案请另行导出 JSON。

## 开发与运行

Windows 构建需要 Rust 稳定版 MSVC 工具链、Visual Studio C++ Build Tools、Windows SDK、Node.js 22 或更新版本以及 Microsoft Edge WebView2 Runtime。完整检查还需 Python 3.11 或更新版本、rustfmt、Clippy、LLVM 覆盖率工具和 Playwright Chromium。以下命令在仓库根目录的 PowerShell 中运行。应用前端没有运行时 npm 依赖。

```powershell
npm ci
npx playwright install chromium
rustup component add rustfmt clippy llvm-tools-preview
python -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install --only-binary=:all: -r requirements-test.txt
```

- `npm run desktop` 启动本地开发服务并运行 Tauri 调试版。请先退出已经运行的桌面版。
- `npm run dev` 在 [本地预览地址](http://127.0.0.1:1420) 提供纯浏览器界面。浏览器无法直接配置键盘。
- `npm run build` 使用项目锁定的 Tauri CLI 构建 Windows 安装程序。首次打包需要联网获取 NSIS 工具。x64 安装包位于 `src-tauri/target/release/bundle/nsis/Keyboard Hub_<版本>_x64-setup.exe`。

### 本地检查

在仓库根目录执行以下命令。首次准备依赖需要联网。Cargo 依赖缓存齐全后可以再加 `--offline`。

```powershell
python -B tools/check_release.py
npm run format:check
npm run docs:check
npm test
python -B -m unittest discover -s tools -p "test_*.py"
cargo fmt --manifest-path src-tauri/Cargo.toml -- --check
cargo clippy --locked --all-targets --manifest-path src-tauri/Cargo.toml -- -D warnings
cargo test --locked --manifest-path src-tauri/Cargo.toml
```

`npm test` 先验证预览服务器与桌面启动器，再自动运行 `tools/ui-*.cjs` 中以 `-test.cjs` 或 `-smoke.cjs` 结尾的脚本，使用临时浏览器上下文和模拟设备，默认不生成截图。可单独运行 `node tools/ui-draft-test.cjs` 检查草稿与确认，或运行 `node tools/ui-reliability-test.cjs` 检查关窗、断连与存储故障。

修改协议 Markdown 后先执行 `npm run docs:build` 并检查 HTML 差异。只读命令 `npm run docs:check` 比较生成结果，`node tools/ui-protocol-test.cjs` 还会检查实际渲染的 99 行键位、20 种灯效和目录链接。灯效样本 `tests/lighting-modes.json` 按编号排列，由界面、文档和 Rust 测试共同使用。

若需要验证已连接键盘的只读描述符，且系统允许访问目标设备，可单独运行下面这一项。请保留测试名称过滤条件，其他忽略的硬件测试会实际写入灯效。

```powershell
cargo test --locked --offline --manifest-path src-tauri/Cargo.toml connected_gk600fs_has_matching_configuration_interface -- --ignored --nocapture
```

### 模拟设备与前后端契约

正式程序通过 Windows HID 访问键盘。模拟设备只在 Rust 测试中编译，不能从程序界面、环境变量或命令行切换到模拟模式。它与正式程序共用命令注册、连接标识、写入锁、参数校验、报文构造和应答处理。模拟层可控制枚举结果、设备替换、驱动冲突、短应答、超时、错误命令和错误校验和。它不会打开实体设备，也不能验证 Windows 驱动调用、USB 时序、固件执行或断电保持。

`tests/device-contract.json` 是前端和 Rust 共用的接口样本。浏览器测试通过页面操作捕获命令和参数，只有随机生成的宏 ID 按当次值替换。Rust 测试通过 Tauri 的 MockRuntime 把同一份 JSON 交给实际命令，核对成功结果、错误阶段和模拟设备收到的最终字节。两侧独立运行。接口发生有意变更时，应同时审阅样本、前端调用、Rust 类型和报文断言。

```powershell
node tools/ui-contract-test.cjs
cargo test --locked --manifest-path src-tauri/Cargo.toml contract_tests
node tools/ui-editor-test.cjs
node tools/ui-recovery-test.cjs
```

### 覆盖率与 CI

在激活上述 Python 环境后执行 `npm run coverage`。它会运行门槛自检、Python 工具测试、Rust 测试、Node 工具测试和界面测试，输出 `coverage/summary.md` 和带逐文件遗漏行号的 `coverage/coverage.json`。临时插桩只作用于测试构建和隔离副本。默认使用当前 Rust 工具链配套的 LLVM，已有同版本工具时也可以用 `LLVM_TOOLS_DIR` 指定包含 `llvm-cov` 和 `llvm-profdata` 的目录。

| 范围 | 行覆盖率下限 | 分支覆盖率下限 | 函数覆盖率下限 |
| --- | ---: | ---: | ---: |
| 前端 JavaScript | 95% | 86% | 93% |
| Rust 应用 | 73% | — | — |
| Python 工具 | 92% | 80% | — |
| Node 工具 | 75% | 60% | — |

门槛配置在 [limits.json](tools/coverage/limits.json)。设备后端、命令入口、会话保护、宏计划、宏写入、前端设备服务和同步状态还分别设有 90%–95% 的行覆盖率下限。检查使用未四舍五入的比例，缺少必需数据或任一门槛未通过都会使任务失败。CI 在打包前执行检查，在运行摘要中列出结果并单独保存 `keyboard-hub-coverage`，不会把报告混入 Release。

- 前端和 Node 使用 Istanbul。前端统计 `src` 下的 JavaScript 模块。Node 统计预览服务、桌面启动器和协议生成器。测试、夹具和运行器不计入应用代码。
- Rust 统计 LLVM 导出的唯一可执行源码行，剔除仅供测试的模块和函数，保留 Windows 实现。当前没有 Rust 分支覆盖率数据。
- Python 使用 coverage.py 的分支模式，统计版本检查、离线日志分析和图标生成。图标测试只写入临时目录。

### 已有日志的离线核对

`python -B tools/inspect_macro_trace.py --help` 列出参数。输入应为已有的 MI_02 Feature-only JSONL，每行使用 `payload` 包装事件。工具按句柄每次打开的生命周期分析，关闭或重新打开后不会沿用先前的接口、数据块计数或待确认请求。只有确定日志开头已打开的句柄属于目标接口时才使用 `--handle`。若原日志漏记句柄切换，单靠数值无法判别。日志可能含用户宏和键位信息，请勿直接提交。

## 代码布局

| 位置 | 职责 |
| --- | --- |
| `src/app.js`、`src/views/`、`src/components/`、`src/styles/` | 应用入口、页面、公共组件和样式 |
| `src/stores/` | 方案持久化、损坏恢复、同步预览与确认状态 |
| `src/domain/`、`src/services/` | 灯效、按键、宏与录制规则，以及 Tauri 设备调用 |
| `src-tauri/src/commands.rs`、`model.rs`、`backend.rs`、`session.rs` | 命令入口、数据结构、写入与关闭互斥、连接标识 |
| `src-tauri/src/device.rs`、`device/` | Windows 枚举、进程间锁、系统接口和 HID 通信 |
| `src-tauri/src/transport.rs`、`protocol.rs`、`lighting.rs`、`keymap_recovery.rs`、`macro_*.rs` | 通信抽象、报文构造、验证和分阶段写入 |

测试实现位于 `src-tauri/src/simulated.rs`、`src-tauri/src/contract_tests.rs` 和 `tools/ui-*.cjs`。覆盖率脚本位于 `tools/coverage/`。

## 版本发布

保持 `package.json`、`package-lock.json` 的根版本及根包版本、`src-tauri/Cargo.toml`、`src-tauri/Cargo.lock` 的本项目条目和 `src-tauri/tauri.conf.json` 一致。可用 `python -B tools/check_release.py --tag v0.1.3` 核对候选标签。建议在 `releases/<版本>.md` 编写简短的中文更新说明，缺省时从 Git 提交标题生成。

Windows CI 检查版本、格式、协议文档、界面、日志分析和 Rust 代码，再运行 `npm run build`。上传前在临时目录静默安装和卸载，核对安装包与已安装程序的产品名称、版本和 Windows 卸载记录。推送对应的版本标签后，发布 `Keyboard-Hub-windows-x64-setup.exe`、`GK600FS-USB-Protocol.html` 和 `SHA256SUMS.txt`。普通分支构建不发布 Release。硬件测试不会在 CI 中运行。

正式标签额外执行 `tools/package-update.ps1`。只有签名步骤读取 GitHub Actions 中的 `TAURI_SIGNING_PRIVATE_KEY` 和可选的 `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`。Tauri CLI 把版本写入安装包签名，CI 用客户端公钥验签后才会发布 `.exe.sig` 和 `latest.json`。客户端只读取本仓库 Latest 发布的清单，只接受更高的正式版本和对应标签下的 Windows x64 安装包。预发布不替换 Latest。本地普通构建不需要私钥。请妥善备份签名密钥，勿提交私钥或密码。

正式版上线后可以运行以下命令，从旧版测试客户端检查线上更新、下载并验签。该命令不会启动安装程序。

```powershell
cargo test --locked --manifest-path src-tauri/Cargo.toml --lib updates::tests::verify_published_update -- --ignored --exact --nocapture
```

## 历史验证范围

样机的 20 种灯效均有响应记录，但未逐项与原厂程序对照。多彩纵横的上下方向未观察到明显差异。F12 → A、恢复默认、F12 宏播放一次和三次有现场反馈。用户还报告部分按键和灯效设置断电后保留。没有据此验证全部键位、宏动作、固件版本或断电保持条件。详见协议第 6、9、11–15 节。

本地草稿通过 WebView 的本地存储保存。用户在 0.1.4 中新建“重启测试”方案，完全关闭并重新打开同一程序后，该方案仍在列表中。用户还新建测试宏并录制 A 的按下与释放；完全关闭并重新打开程序后，宏及两个事件仍存在。用户随后在 0.1.5 中导出该方案，文件本次保存在下载目录；导入该文件后，测试宏及 A 的按下和释放事件仍保留。0.1.5 没有提示导出文件位置；用户在 0.1.7 中实测保存对话框正常，保存后应用显示完整路径；再次导出并取消时，用户报告取消提示正常，没有提示导出成功。这些观察仅涉及应用的本地草稿，不代表从键盘读回设备配置，也不能单独证明宏已同步或设备能够执行该宏。清除应用的 WebView 数据会删除草稿，建议使用界面导出配置备份；这只能备份本地草稿，不能备份设备现有配置。导入前请确认文件来自可信来源。
