# Keyboard Hub · GK600FS

基于 Tauri 2 的 Windows 桌面应用，面向安装包中标识为 `05AC:024F` 的 GK600FS 键盘。界面使用原驱动提供的 99 键布局。项目原名 Keystudio，现已更名为 Keyboard Hub。

为避免发布原厂程序、设备数据或本机信息，本仓库不包含原厂驱动、完整抓包和数据库；只保留测试所需的一份不含设备标识的宏报文样本。协议文档中引用的其他原始证据文件保存在原分析环境中，不随仓库分发。

## 本地开发版的同步与草稿保护

- Windows 版重复启动会唤起已有窗口。旧版程序和原厂配置程序仍需在同步前完全退出。
- 灯效、基础层和宏共用后台写入保护。写入完成前，程序会拦截普通关闭请求。系统强制结束进程、断电、拔线仍可能中断操作。
- 程序会保留检测时打开的设备句柄。断连、接口变化、同时检测到多把匹配的键盘都会阻止旧确认继续写入。请只连接要配置的那一把，重新检测并检查内容。连接标识只用于本次程序运行。
- 草稿仍使用原有的本地存储和 JSON 格式。遇到保存失败或其他窗口改动，界面会暂停同步。先导出本窗口需要保留的方案，再按提示重试或重新加载。损坏的方案会被隔离，第一次保存前会把原始数据备份到本地存储的 `keystudio.gk600fs.v1.recovery.*` 键。空间不足时保留原数据。
- 录制使用键盘事件的时间戳。停止录制、切换页面、窗口失焦时会补全已按下键的释放事件并尝试保存。录制过程中强制退出可能丢失尚未保存的内容。

## 当前能力与限制

- Windows 后端通过 HID 元数据检测设备标识、厂商/产品字符串和配置接口能力，向识别出的目标键盘发送灯效、基础层及宏配置 Feature Report。应用打开时约每 5 秒自动检查设备；写入中不进行检测。
- 新版程序的同一 Windows 登录会话内写入通过互斥锁串行化。旧版 Keystudio 和原厂程序不遵守该锁，操作键盘时仍需先完全关闭它们。
- 配置方案保存在本机，可导入/导出。支持将原驱动菜单中 20 种灯效模式及亮度、速度、RGB、颜色方式、方向同步到目标键盘，每次同步写入整组灯效参数。20 种模式均已现场观察到灯光响应并报告应用确认，未逐一对照其与原程序的具体表现。多彩纵横的上下方向来自原厂程序静态分析；用户分别选择向上和向下并同步后，报告两次均成功、灯效无明显变化，尚不能确认方向实际效果。其他参数组合也未逐一验证。界面显示本地草稿，不代表从键盘读取的当前配置。浏览器预览无法直接访问设备。
- 支持用普通键盘按键替换整个 Top 层映射：未列出的键恢复默认，设备上已有的 Top 层自定义内容会被覆盖。Fn 层和宏不会在该操作中写入。设备不提供已验证的键位读回；F12→A 及恢复默认已通过实体按键测试，其他组合尚未逐一验证。
- 当前版本支持宏表与基础层整表同步：在宏管理器中检查本地宏、事件和基础层绑定，再确认写入。此操作替换设备整个宏表与整个基础层映射，未列出的基础层按键恢复默认；两张表分步写入，并非原子操作，中途失败可能只更新其中一部分。应用无法读回或备份设备现有宏及键位。Fn 层不会直接写入，但宏槽位变化可能改变设备已有 Fn 宏绑定的含义。同步前应仔细检查界面显示的内容和覆盖范围。
- 原厂程序实测中，F12 绑定的测试宏使实体 F12 在记事本输入一个小写 `a`；该样本在 A 动作后还含一组 Shift 按下和释放，文本输出不能单独验证 Shift 和延时。用户报告在 0.2.0 中将“测试宏”同步并绑定到基础层 F12 后，实体 F12 也输入一个小写 `a`；随后在新版提交空基础层映射，F12 不再输入 `a`。这是用户对单次现场操作的反馈，新版该次写入和解除绑定未独立抓包或读回；解除绑定不证明设备宏表已清空。宏的断电保持、其他宏动作、播放模式及参数组合尚未逐一实测，设备应答不代表主动读回或实际执行均已确认。
- 用户报告在 0.2.2 中将测试宏设为播放 3 次并同步到 F12 后，完全关闭应用再按实体 F12，记事本输入 `aaa`。随后用户使用空方案写入空宏表和基础层，报告应用已确认且 F12 不再输入 `a`。本次操作未独立抓包或读回，不能证明宏数据物理擦除；也未验证键盘断电后保持、其他次数或播放模式。
- Fn 层直接配置、逐键灯光和没有原驱动模式编号的灯效目前仅为本地草稿，尚不能写入设备。
- 用户报告曾通过键盘电源开关断电验证，本次测试的按键与灯效设置重新通电后仍保留；尚不能推广到全部配置或替代设备主动读回。
- 原驱动的部分命令和应答已抓包验证，包括上述一次宏写入及绑定。恢复出厂设置及固件升级均未实现。
- `GK600FS_USB通信协议.html` 记录现有证据、设备查询结果和未知项。

在 [GitHub Releases](https://github.com/whoarei/keyboard-hub/releases) 下载 Windows x64 便携程序和 HTML 协议文档。程序需要 Microsoft Edge WebView2 Runtime；启动新版前请关闭旧版窗口及原厂配置程序。

空方案可以在确认后发送空宏表并替换基础层。用户报告在 0.2.2 中使用空方案执行此操作后，应用提示宏表和基础层均获设备确认，实体 F12 不再输入 `a`，所试用的常用 Fn 组合正常；该次操作没有独立抓包或经过验证的设备配置读回。空表格式来自原程序静态分析，应用提示和按键观察不能证明设备中所有宏槽的内容已物理擦除或确认其全部行为。

## 开发与运行

需要 Windows、Rust/Cargo、Node.js 22 或更新版本和 Microsoft Edge WebView2 Runtime。应用前端没有运行时 npm 依赖；界面测试和协议文档生成使用 npm 开发依赖。

```powershell
npm ci
npx playwright install chromium
```

```powershell
npm run desktop
```

此命令启动本地静态服务并运行 Tauri 调试版。也可先 `npm run dev`，在浏览器打开 `http://127.0.0.1:1420` 预览界面；浏览器仅演示界面，不能识别 USB 设备。

```powershell
npm run build
```

该命令使用 `custom-protocol` 特性将前端资源嵌入 `src-tauri/target/release/gk-studio.exe`，直接启动该程序无需预览服务器。如是首次构建，Cargo 需要取得 Tauri 依赖。此命令生成可执行程序，不生成安装包。直接通过 Cargo 构建发布版时也必须传入 `--features custom-protocol`；调试开发命令不启用该特性。

在目标设备连接且系统允许访问时，可选运行只读硬件识别测试（仅枚举描述符，不发送报告）：

```powershell
cargo test --offline --manifest-path src-tauri/Cargo.toml connected_gk600fs_has_matching_configuration_interface -- --ignored --nocapture
```

运行离线编码测试：

```powershell
cargo test --manifest-path src-tauri/Cargo.toml --offline
```

在仓库根目录执行以下命令可以检查格式、运行所有隔离界面测试和离线测试。界面测试使用临时浏览器上下文和模拟设备接口，默认不生成截图。CI 使用相同的界面测试入口。

```powershell
npm run format:check
npm test
cargo fmt --manifest-path src-tauri/Cargo.toml -- --check
cargo clippy --locked --all-targets --manifest-path src-tauri/Cargo.toml -- -D warnings
cargo test --locked --manifest-path src-tauri/Cargo.toml
python -B -m unittest discover -s tools -p "test_inspect_macro_trace.py"
```

单独检查关窗、断连和草稿恢复等场景可运行 `node tools/ui-reliability-test.cjs`。通过 `node tools/render_protocol.cjs` 可从 Markdown 重新生成 HTML 协议文档。

## 代码布局

| 位置 | 职责 |
| --- | --- |
| `src/app.js`、`src/views/`、`src/components/`、`src/styles/` | 应用入口、页面、公共组件和样式 |
| `src/stores/` | 方案持久化、损坏恢复、同步预览与确认状态 |
| `src/domain/`、`src/services/` | 灯效、按键、宏与录制规则，以及 Tauri 设备调用 |
| `src-tauri/src/commands.rs`、`model.rs`、`session.rs` | 命令入口、数据结构、写入与关闭互斥、连接标识 |
| `src-tauri/src/device.rs`、`device/` | Windows 枚举、进程间锁、系统接口和 HID 通信 |
| `src-tauri/src/transport.rs`、`protocol.rs`、`lighting.rs`、`keymap_recovery.rs`、`macro_*.rs` | 通信抽象、报文构造、验证和分阶段写入 |

## 版本发布

将 `package.json`、`package-lock.json`、`src-tauri/Cargo.toml`、`src-tauri/Cargo.lock` 和 `src-tauri/tauri.conf.json` 中的版本号保持一致，提交后推送对应的 `v` 标签，例如 `v0.1.0`。GitHub Actions 会在 Windows 上运行测试和构建，并为该标签发布便携 EXE、HTML 协议文档及 SHA-256 校验文件；硬件测试不会在 CI 中运行。

本地草稿通过 WebView 的本地存储保存。用户在 0.1.4 中新建“重启测试”方案，完全关闭并重新打开同一程序后，该方案仍在列表中。用户还新建测试宏并录制 A 的按下与释放；完全关闭并重新打开程序后，宏及两个事件仍存在。用户随后在 0.1.5 中导出该方案，文件本次保存在下载目录；导入该文件后，测试宏及 A 的按下和释放事件仍保留。0.1.5 没有提示导出文件位置；用户在 0.1.7 中实测保存对话框正常，保存后应用显示完整路径；再次导出并取消时，用户报告取消提示正常，没有提示导出成功。这些观察仅涉及应用的本地草稿，不代表从键盘读回设备配置，也不能单独证明宏已同步或设备能够执行该宏。清除应用的 WebView 数据会删除草稿，建议使用界面导出配置备份；这只能备份本地草稿，不能备份设备现有配置。导入前请确认文件来自可信来源。
