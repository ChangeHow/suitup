# 应用与工具

<p align="center">
    简体中文 | <a href="apps.md">English</a> · <a href="../README.zh-CN.md">返回 README</a>
</p>

本页列出 Suitup 可以设置的每个选项及其默认状态、平台与手动安装限制，以及各应用的细节。Setup 选择界面会把每个选项做什么，以及可选的官方页面链接放在右侧详情中；这些链接只供查阅，不参与计划依赖。安装入口和 setup 流程见 [README](../README.zh-CN.md)。

## 选项与默认状态

当前目录分组（按列表顺序）。Setup 会隐藏当前平台不可用的选项，以及依赖它们的选项。

| 分组 | 首次运行预选 | 可选（不勾选） | 仅手动安装 |
|------|-------------|---------------|-----------|
| Foundations | — | Homebrew | — |
| Shell | Zsh 配置、aliases、Zinit 及其主题 Powerlevel10k 和插件 zsh-autosuggestions、zsh-syntax-highlighting | — | — |
| Ghostty | Ghostty 应用 | Ghostty 配置、Ghostty 主题 | — |
| Apps | OpenChamber Desktop、VS Code、Google Chrome | Obsidian、Alfred、Raycast、IINA、Keka、AltTab、Itsycal、Postman、Pap.er、Snipaste、Bitwarden | — |
| Fonts | — | Maple Mono NF CN、Monaspace Neon / Argon、Space Mono | — |
| Developer tools | fnm + Node.js、Bun、pnpm、Commitizen、git-cz | bat、eza、fzf、fd、atuin、zoxide、ripgrep、Mole、Shuttle、GitHub CLI、htop、tree、jq | — |
| Agents | — | OpenCode TUI、Codex CLI | — |
| Integrations | VS Code 命令 | — | — |
| System（macOS） | — | [Dock 配置、指针大小、轻点来点按、三指拖移](../README.zh-CN.md#macos-系统设置) | — |

新安装的 GUI 应用会放在当前用户的 `~/Applications`。用户或共享 Applications 目录中的应用包，只要 `Info.plist` 可读且指向 `Contents/MacOS` 下非空的可执行文件，就会被复用。共享 `/Applications` 始终只读：如果共享副本损坏且用户目标路径空闲，Suitup 会安装一份用户副本。Shuttle 保持 `~/Applications/Loomhand` 位置；除 Homebrew formula 外，Suitup 管理的 CLI 工具使用 `~/.local/bin`。`SUITUP_APPLICATIONS_DIR` 是显式的沙箱或覆盖路径，不是共享目录的自动回退。

如果没有可用副本，Review 会列出用户目标路径中损坏应用包的重装计划。Suitup 在同一磁盘的暂存目录里验证直接下载的应用，并在用户目标目录验证 Homebrew Cask 装出的应用。只有可识别的应用包或空的 `.app` 目录可以替换。如果备份旧包之后安装失败，Suitup 会恢复旧包，或报告旧包的保留路径。无关文件、损坏的软链接等无法确认的项目会保留原样。检查不会验证签名或启动应用。

Ghostty、Apps、Fonts 和 System 选项、VS Code 命令，以及 bat、fzf、fd、atuin、zoxide、ripgrep、Mole、Shuttle、GitHub CLI 等开发工具，不会在 macOS 以外的平台显示。选项在 Linux 的列表中显示，不代表对应安装器已支持 Linux 或已在 Linux 测试。

Raycast 在 macOS 13 至 15 和 Intel 上使用官方 Raycast 1 universal 版本，在 macOS Tahoe 或更高版本的 Apple Silicon 上使用 Raycast 2。Raycast 要求 macOS 13 或更高，更旧的系统会跳过。IINA 在 Apple Silicon 上要求 macOS 12，在 Intel 上要求 macOS 11。AltTab 要求 macOS 12 或更高，支持 Apple Silicon 与 Intel。Shuttle 要求 macOS 13.5 或更高；如果系统更旧，Review 详情会说明跳过的原因。Keka 通过其免费官方网页下载，不使用付费 App Store 版本。Mole 通过官方脚本安装，Suitup 不会运行其清理功能。

Powerlevel10k 和两个 Zsh 插件都需要 Zinit。Zinit 和 aliases 需要 Zsh 配置。pnpm、OpenCode TUI、Codex CLI 和 Commitizen 需要 fnm + Node.js；git-cz 会设置 Commitizen，并需要 Commitizen 及其 Node.js 运行环境。VS Code 命令需要 VS Code，AltTab 会一并安装或复用 AltTab 应用。

全新设置时，Zinit 加载勾选的这两个插件。在普通 Setup 中取消勾选插件不会删除它的加载文件；要重建受管的 shell 文件并去掉某个插件，在 Clean & Install 中取消勾选它。

- **fzf：** 勾选后，会自动勾上还没选的 `fd`、`bat`、`eza`，以及 `eza` 需要的 Homebrew。在 Suitup 的 Zsh 配置中，按 `Ctrl-T` 可用 `fd` 查找路径；预览区用 `bat` 显示文件内容，用 `eza` 显示目录树。你也可以单独选择这些工具，不勾选 `fzf`。
- **Commitizen：** 如果 `PATH` 或 Suitup 受管 npm 前缀（`~/.local`）中已有兼容安装，Review 会显示 **Reuse**。Setup 会逐个在 `PATH` 上查找命令；找不到就直接检查 `~/.local/bin`，即使当前 `PATH` 没有这个目录。Setup 检查 npm 包声明的入口，确认 `cz` 和 `git-cz` 都指向 Commitizen 的可执行文件，且能找到 `cz-conventional-changelog` 适配器；检查时不运行这两个命令。只有独立版 `git-cz` 不满足条件。**git-cz** 配置选项会保留已有的 `~/.czrc`。

对于标为仅手动安装的选项，Review 会在详情中说明需要手动安装。这些选项不会阻止计划中的其余部分。

## Homebrew 选项

在 macOS 上，勾选 Itsycal、Postman、Space Mono 或四个 formula（[`eza`](https://formulae.brew.sh/formula/eza)、[`htop`](https://formulae.brew.sh/formula/htop)、[`tree`](https://formulae.brew.sh/formula/tree) 和 [`jq`](https://formulae.brew.sh/formula/jq)）时，如果还没选 **Foundations → Homebrew**，列表会自动勾上。Review 会显示 Homebrew 将被安装还是复用，确认后才会执行计划。Homebrew 失败时，依赖它的安装会跳过。已在 `PATH` 或 Homebrew `bin` 中可用的命令会被复用，包括 macOS 15 及更新版本自带的 `/usr/bin/jq`。新装的 formula 命令留在 Homebrew 的 `bin` 中（通常是 Apple Silicon 的 `/opt/homebrew/bin`，或 Intel 的 `/usr/local/bin`）；Setup 不为它们额外添加链接或 PATH 条目。

在 macOS 上新装 Homebrew 时，确认 Review 后可能需要通过系统提示进行管理员授权。Homebrew 安装器本身以非交互方式运行，输出留在安装日志中。如果安装器无法使用该授权，请在普通终端按 [Homebrew 官方说明](https://brew.sh/)安装，再重跑 Setup。

没有可用副本时，[Postman Cask](https://formulae.brew.sh/cask/postman) 会安装到 `~/Applications/Postman.app`。[Space Mono Cask](https://formulae.brew.sh/cask/font-space-mono) 把四个字重安装到 `~/Library/Fonts`。已有完整的一套会复用；如果用户字体目录已有同名文件，但整套还不齐，就跳过安装并保留原文件。安装成功或复用后，Setup 会打印 `font-family = "Space Mono"`；要在 Ghostty 中启用，需手动添加。

## Itsycal

[Itsycal](https://www.mowglii.com/itsycal/) 是可选的菜单栏日历。在 Homebrew 支持的系统上，[官方 Cask](https://formulae.brew.sh/cask/itsycal) 会选择并校验兼容版本。Suitup 只让此次 Cask 安装写入用户应用目录（默认 `~/Applications/Itsycal.app`），复用可用副本时不升级，也不启动应用或配置日历访问权限。

## Snipaste 和 Bitwarden

- [Snipaste](https://dl.snipaste.com/mac) 使用官方稳定版 Snipaste 2.x 的 macOS 下载。个人使用免费，商业使用需要许可证。
- [Bitwarden](https://vault.bitwarden.com/download/?app=desktop&platform=macos&variant=dmg) 使用官方桌面版 DMG，登录需手动完成。

## Shuttle

Shuttle 是可选的、默认不勾选的 Developer tools 选项：面向 OpenChamber CUA 的免费本地 computer-use 运行时。Suitup 从官方 GitHub release 归档（已校验 SHA-256）安装 Shuttle v0.1.62 到 `~/Applications/Loomhand/Shuttle.app`，并在 `~/.local/bin/shuttle` 写入 `shuttle` 命令 shim。Shuttle 要求 macOS 13.5 或更高。

- 可用的 `Shuttle.app` 只缺命令链接，或 Suitup 管理的链接已失效时，只修链接。损坏的应用无法提供可用命令，按上述流程重装。目标路径上的无关命令会保留原样。
- Suitup 不会启动 Shuttle 或它的守护进程，也不会向 OpenChamber 注册。macOS 权限和 MCP 注册保持手动；[`Accounts & access`](../README.zh-CN.md#accounts--access) 阶段只显示提醒。

## GitHub CLI

GitHub CLI（`gh`）是可选的、默认不勾选的 Developer tools 选项。Suitup 把官方 `gh` 2.106.0（Apple Silicon 或 Intel，已校验 SHA-256 的 ZIP）安装为 `~/.local/bin/gh`，或者复用已有的 `gh`。安装本身从不登录；登录是 [`Accounts & access`](../README.zh-CN.md#accounts--access) 中的明确操作。

## AltTab

AltTab 是可选的、默认不勾选的 Apps 选项：免费的 Windows 风格 `Option-Tab` 窗口切换器，支持 Apple Silicon 和 Intel 上的 macOS 12 或更高版本。Suitup 从官方项目的 GitHub release ZIP 安装 AltTab 11.10.2；参见 [AltTab 官方网站](https://alt-tab-macos.netlify.app/)。

- 选择 AltTab 会同时规划 `~/Applications/AltTab.app` 和 Suitup 提供的偏好设置 `~/Library/Preferences/com.lwouis.alt-tab-macos.plist`。AltTab 的 Review 详情会说明如何处理随附应用和偏好文件。
- 偏好文件不存在时，Suitup 写入内置 plist；如果文件已存在，则逐字节保留，报告为 reuse，不合并也不覆盖用户键值。
- AltTab 与其他 GUI 应用使用相同的应用包检查和重装流程。重装应用会保留已有 AltTab 偏好设置。
- Suitup 不启动应用，也不授予 macOS 权限。
- 上游免费应用可能提供可选的 14 天 Pro 试用；Suitup 不购买、也不配置任何付费计划。
- 如果应用安装失败，依赖的偏好写入会被跳过。

## Pap.er

Pap.er 是可选的、默认不勾选的 Apps 选项：来自官方 [paperapp.net](https://www.paperapp.net/) 直接下载的 macOS 壁纸应用。Suitup 从官方 DMG 安装 Pap.er 5.6.5 到 `~/Applications/pap.er.app`，或复用已存在的应用；不会启动 Pap.er，也不会更改壁纸。

- 官方站点称 pap.er 自 2017 年起提供免费的高质量壁纸体验，并计划推出功能更丰富的付费版本。Suitup 不使用 Homebrew 或 Mac App Store，也不管理任何付费计划。
- Pap.er 5.x 要求 macOS 11 或更高。已存在的应用保持原样。
- 官方站点没有宣传开源发布；Suitup 不会声称 Pap.er 是开源软件。

## 字体预设

Maple Mono NF CN 和 Monaspace 是 **Fonts** 下的可选项。Suitup 把字体文件安装到 `~/Library/Fonts`，复用已有文件，并打印 Ghostty 配置要用的 `font-family` 行。同时选择 `Ghostty configuration` 时，Suitup 会把该字体加入全新的受管外观。字体预设不会修改已有配置或 `font-size`，也不会启动 Ghostty。

| 预设 | 字体 family | 官方包 | 说明 |
|------|-------------|--------|------|
| Maple Mono NF CN | `Maple Mono NF CN` | [Maple Mono 7.9](https://github.com/subframe7536/maple-font/releases/tag/v7.9) `MapleMono-NF-CN-unhinted.zip`，SHA-256 校验 | NF-CN 包含 Nerd Font 图标和 CJK。安装 Regular、Bold、Italic、BoldItalic 四个终端字重。压缩包约 152 MB。 |
| Monaspace | `Monaspace Neon`、`Monaspace Argon` | [Monaspace 1.400](https://github.com/githubnext/monaspace/releases/tag/v1.400) `monaspace-static-v1.400.zip`，SHA-256 校验 | 纯 Monaspace 静态字体，未打 Nerd Font 补丁；不是 Nerd Font。安装 Neon 和 Argon 的 Regular、Bold、Italic、BoldItalic 字重。Krypton、Radon、Xenon 是上游备选，不由该预设安装。压缩包约 53 MB。 |

两个包均以 SIL Open Font License 1.1 免费发布。Suitup 只写入当前用户的 `~/Library/Fonts`，不使用 sudo，也从不覆盖已有字体文件。`~/Library/Fonts` 或 `/Library/Fonts` 中已有完整文件时会直接复用，不下载。

安装预设后，请自行把 Suitup 打印的行加入设置字体的 Ghostty 配置层，例如 `~/.config/ghostty/config` 或被它引入的 `conf.d` 文件。如果该层已有 `font-family` 行：已经是刚安装的 family 就保留；要切换其他 family 时替换它，而不是新增重复行：

```text
font-family = "Maple Mono NF CN"
```

或：

```text
font-family = "Monaspace Neon"
```

或：

```text
font-family = "Monaspace Argon"
```

字体预设不写入、也不修改 `font-size`，请保留你当前的值。对于已有配置，它不会添加、替换或重排 `font-family` 行。如果 Ghostty 已经打开，安装字体后请重新打开，让它识别新的 family。

`font-space-mono` 仍是手动项。

## Ghostty

Ghostty 配置和主题可以分别选择。在 setup 中，两项都需要 Ghostty 应用；用户或共享 Applications 目录里已有应用时会直接复用。独立的 `suitup ghostty-theme` 命令不需要也不安装应用。

- 全新的受管配置设置 `font-size = 16`、`window-padding-x = 4`、`window-padding-y = 4`、`background-blur-radius = 20`、`background-opacity = 0.85`、`unfocused-split-opacity = 0.35`、`window-inherit-working-directory = false`，并保留原有的分屏、分屏导航和关闭快捷键。
- `Cmd+Shift+K` 向当前程序发送 `Ctrl+L`，包括嵌套终端（`keybind = "super+shift+k=text:\x0c"`）。
- `copy-on-select = false` 让选中文本时不再自动覆盖剪贴板。需要复制选区时，使用 Ghostty 的复制命令。
- 对于全新的受管配置，只选择 `Ghostty configuration` 时不会写入 `theme` 或 `font-family`；它会应用 16 pt/内边距基线，字体 family 和配色选择仍由你决定。
- 同时选择 `Ghostty configuration` 和 `Ghostty theme` 时，会在配色安装或复用成功后，在受管外观写入 `theme = suitup`。只选择 `Ghostty theme` 不会启用主题，也不改变内边距；Review 和完成摘要会说明这两种结果。
- Suitup 主题将 ANSI 亮黑色设为 `palette = 8=#808090`；使用亮黑色的 Zsh 行内建议会显示为这个颜色。
- 同时选择 `Ghostty configuration` 和 `Maple Mono NF CN` 时，会加入 `font-family = "Maple Mono NF CN"`。只选 `Monaspace` 而不选 Maple 时加入 `Monaspace Neon`；Argon 仍是文档中的备选。两者都选时 Maple 优先。
- 配置行在所选主题/字体行之后运行。若其中之一失败，配置行会被跳过，不会写入虚假的激活行；修复后重新运行即可。
- 选择 `Ghostty configuration` 时，setup 会替换已过期的 Suitup 受管片段，内容相同的文件保持原样。非受管配置会保留，包括 macOS Application Support 目录或 `~/.config/ghostty/config.ghostty` 中的实际设置。如果 `XDG_CONFIG_HOME` 指向其他目录，setup 不改配置。需要时，可以把打印出的 `theme = suitup` 或 `font-family` 行加入自己的配置。
- `suitup ghostty-theme` 只写入 `~/.config/ghostty/themes/suitup`。写入前会展示预设名称、准确路径和文件内容并要求确认。
- 如果 `~/.config/ghostty/config` 已存在且不属于 Suitup，`suitup ghostty-theme` 仍只会把预设放到 `~/.config/ghostty/themes/suitup`，绝不会编辑该配置文件。
- 如果同名主题文件不属于 Suitup，命令会拒绝覆盖。
- `suitup ghostty-theme` 只写配色文件，本身从不写入 `theme = suitup`。只有在同时选择 `Ghostty configuration` 和 `Ghostty theme` 时，setup 的配置行才会加入这一行。
- Suitup 不会启动 Ghostty。

要在已有或非受管配置中启用主题，请自行加入：

```text
theme = suitup
```
