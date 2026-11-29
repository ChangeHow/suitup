# 应用与工具

<p align="center">
    简体中文 | <a href="apps.md">English</a> · <a href="../README.zh-CN.md">返回 README</a>
</p>

本页列出 Suitup 可以设置的每个选项及其默认状态、平台与手动安装限制，以及各应用的细节。安装入口和 setup 流程见 [README](../README.zh-CN.md)。

## 选项与默认状态

当前目录分组（按列表顺序）：

| 分组 | 首次运行预选 | 可选（不勾选） | 仅手动安装 |
|------|-------------|---------------|-----------|
| Foundations | Homebrew（仅安装 Homebrew 本身） | — | — |
| Shell | Zsh 配置、aliases、Powerlevel10k、Zinit | Oh My Zsh、zsh-autosuggestions、zsh-syntax-highlighting | — |
| Ghostty | Ghostty 应用 | Ghostty 配置、Ghostty 主题 | — |
| Apps | OpenChamber Desktop、VS Code、Google Chrome | Obsidian、Alfred、Raycast、IINA、Keka、AltTab、Pap.er | Itsycal、Postman、Monaspace、Space Mono |
| Developer tools | fnm + Node.js、Bun、pnpm | bat、fzf、fd、atuin、zoxide、ripgrep、Mole、Shuttle、GitHub CLI、OpenCode TUI、Codex CLI | eza、htop、tree、jq |
| Integrations | Commitizen、git-cz、VS Code 命令 | — | — |

新安装的 GUI 应用会放在当前用户的 `~/Applications`。Suitup 也会只读检查共享的 `/Applications`，已有应用直接复用，不复制、不升级。Shuttle 保持其明确的 `~/Applications/Loomhand` 位置；CLI 工具仍在 `~/.local/bin`。`SUITUP_APPLICATIONS_DIR` 是显式的 sandbox/覆盖路径，不是自动回退到共享位置。

Ghostty 应用、所有可安装的 Apps 选项，以及 bat、fzf、fd、atuin、zoxide、ripgrep、Mole、Shuttle 和 GitHub CLI 仅支持 macOS；在其他平台上选择它们会阻止计划。Raycast 在 macOS 13 至 15 和 Intel 上使用官方 Raycast 1 universal 版本，在 macOS Tahoe 或更高版本的 Apple Silicon 上使用 Raycast 2。Raycast 要求 macOS 13 或更高，更旧的系统会跳过。IINA 在 Apple Silicon 上要求 macOS 12，在 Intel 上要求 macOS 11。AltTab 要求 macOS 12 或更高，支持 Apple Silicon 与 Intel。Shuttle 要求 macOS 13.5 或更高；更旧的系统上该行会列为 Skipped 并注明原因。Keka 通过其免费官方网页下载，不使用付费 App Store 版本。Mole 通过官方脚本安装，Suitup 不会运行其清理功能。

Zinit 与 Oh My Zsh 互斥。aliases、Powerlevel10k、Zinit、Oh My Zsh 和独立插件隐含 Zsh 配置；pnpm、OpenCode TUI、Codex CLI 和 Commitizen 隐含 fnm + Node.js；git-cz 隐含 Commitizen；VS Code 命令隐含 VS Code；AltTab 隐含 AltTab 应用。

最后一列的选项在本版本中没有已验证的非 Homebrew 安装方式。它们仍然可见，review 中列为 Skipped 并注明原因 `manual install required`，但不会阻止计划中的其余部分。

## Shuttle

Shuttle 是可选的、默认不勾选的 Developer tools 选项：面向 OpenChamber CUA 的免费本地 computer-use 运行时。Suitup 从官方 GitHub release 归档（已校验 SHA-256）安装 Shuttle v0.1.62 到 `~/Applications/Loomhand/Shuttle.app`，并在 `~/.local/bin/shuttle` 写入 `shuttle` 命令 shim。Shuttle 要求 macOS 13.5 或更高。

- 已存在的 `Shuttle.app` 会被复用，Suitup 只确保命令 shim 存在。
- Suitup 不会启动 Shuttle 或它的守护进程，也不会向 OpenChamber 注册。macOS 权限和 MCP 注册保持手动；[`Accounts & access`](../README.zh-CN.md#accounts--access) 阶段只显示提醒。

## GitHub CLI

GitHub CLI（`gh`）是可选的、默认不勾选的 Developer tools 选项。Suitup 把官方 `gh` 2.106.0（Apple Silicon 或 Intel，已校验 SHA-256 的 ZIP）安装为 `~/.local/bin/gh`，或者复用已有的 `gh`。安装本身从不登录；登录是 [`Accounts & access`](../README.zh-CN.md#accounts--access) 中的明确操作。

## AltTab

AltTab 是可选的、默认不勾选的 Apps 选项：免费的 Windows 风格 `Option-Tab` 窗口切换器，支持 Apple Silicon 和 Intel 上的 macOS 12 或更高版本。Suitup 从官方项目的 GitHub release ZIP 安装 AltTab 11.10.2；参见 [AltTab 官方网站](https://alt-tab-macos.netlify.app/)。

- 选择 AltTab 会同时规划 `~/Applications/AltTab.app` 和 Suitup 提供的偏好设置 `~/Library/Preferences/com.lwouis.alt-tab-macos.plist`。Review 中应用显示在 Install，偏好设置目标显示在 Configuration。
- 偏好文件不存在时，Suitup 写入内置 plist；如果文件已存在，则逐字节保留，报告为 reuse，不合并也不覆盖用户键值。
- 已存在于 `~/Applications` 或 `/Applications` 的 AltTab 会被复用，不会更新。Suitup 不启动应用，也不授予 macOS 权限。
- 上游免费应用可能提供可选的 14 天 Pro 试用；Suitup 不购买、也不配置任何付费计划。
- 如果应用安装失败，依赖的偏好写入会被跳过。

## Pap.er

Pap.er 是可选的、默认不勾选的 Apps 选项：来自官方 [paperapp.net](https://www.paperapp.net/) 直接下载的 macOS 壁纸应用。Suitup 从官方 DMG 安装 Pap.er 5.6.5 到 `~/Applications/pap.er.app`，或复用已存在的应用；不会启动 Pap.er，也不会更改壁纸。

- 官方站点称 pap.er 自 2017 年起提供免费的高质量壁纸体验，并计划推出功能更丰富的付费版本。Suitup 不使用 Homebrew 或 Mac App Store，也不管理任何付费计划。
- Pap.er 5.x 要求 macOS 11 或更高。已存在的应用保持原样。
- 官方站点没有宣传开源发布；Suitup 不会声称 Pap.er 是开源软件。

## Ghostty

Ghostty 应用、Ghostty 配置和 Ghostty 主题是彼此独立的选项。

- 只有当 `~/.config/ghostty` 中没有非 Suitup 所有的配置时，才会写入模块化行为配置；已有配置保持原样。
- `suitup ghostty-theme` 只写入 `~/.config/ghostty/themes/suitup`。写入前会展示预设名称、准确路径和文件内容并要求确认。
- 如果 `~/.config/ghostty/config` 已存在且不属于 Suitup，`suitup ghostty-theme` 仍只会把预设放到 `~/.config/ghostty/themes/suitup`，绝不会编辑该配置文件。
- 如果同名主题文件不属于 Suitup，命令会拒绝覆盖。
- Suitup 不会改变 Ghostty 应用选择，也不会启动 Ghostty。

要启用主题，请自行在 Ghostty 配置中加入：

```text
theme = suitup
```
