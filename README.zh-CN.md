# Suit up!

用交互式终端设置开发环境：选择组件、审阅计划，再确认安装。[English](README.md)

## 快速开始

在交互式终端中运行：

```bash
curl -fsSL https://raw.githubusercontent.com/ChangeHow/suitup/main/install.sh | bash
```

选择需要的组件，审阅解析后的计划，确认后开始安装。确认前不会安装组件。引导脚本优先使用已有的 Node.js 22+ 和 npm；没有时会先询问，再下载经过校验的专用 Node.js。引导脚本不使用 sudo，也不修改 shell 启动文件；之后你确认的选项可能会修改这些文件或需要授权。

安装后再次运行 `suitup`，即可复用或调整选择。如果找不到命令，请自行把 `~/.local/bin` 加入 `PATH`。

![Setup 选择页，焦点位于 Ghostty theme，右侧显示详情](docs/images/setup-selection.webp)

*隔离测试 HOME 中运行的真实 CLI，截图来自 Ghostty。*

## 命令

| 命令 | 用途 |
| --- | --- |
| `suitup` 或 `suitup setup` | 选择、审阅并安装 |
| `suitup setup --dry-run` | 只审阅，不保存或安装 |
| `suitup setup --extension <HTTPS URL>` | 添加一个可信扩展，可与 `--dry-run` 一起使用 |
| `suitup ghostty-theme` | 审阅并只写入 Ghostty 配色 |
| `suitup help` | 显示命令帮助 |

用 `↑`/`↓` 移动焦点，`space` 勾选，`enter` 继续。前置项会自动勾选；执行前可在 Review 核对改动。导航、预览、扩展、备份和恢复见 [Setup 指南](docs/setup.md)（英文）。

## 可以安装什么？

以下分组与选择页一致。首次运行会预选部分选项，可在安装前调整；实际可用项取决于平台。

- **Foundations：**Homebrew。
- **Shell：**Zsh 配置、shell 别名、Zinit、Powerlevel10k、zsh-autosuggestions 和 zsh-syntax-highlighting。勾选 Powerlevel10k 后，受管提示符会将 OpenCode worktree 的项目哈希显示为 `01234567...`。
- **Ghostty：**Ghostty 应用、配置和主题。受管外观会保留启用的 Maple Mono NF CN 或 Monaspace Neon 主字体，并用 macOS 系统 PingFang SC 补充中文字形回退；未选择字体预设时，保留 Ghostty 默认字体和系统回退。受管窗口四边内边距均为 16 pt。
- **Apps：**OpenChamber Desktop、VS Code、Google Chrome、Obsidian、Alfred、Raycast、IINA、Keka、AltTab、Itsycal、Postman、Pap.er、Snipaste 和 Bitwarden。
- **Fonts：**Maple Mono NF CN、Monaspace Neon / Argon 和 Space Mono。
- **Developer tools：**fnm 和 Node.js、Bun、pnpm、bat、eza、fzf、fd、atuin、zoxide、ripgrep、Mole、Shuttle、GitHub CLI、htop、tree、jq、Vim 配置、Commitizen 和 git-cz。
- **Agents：**OpenCode TUI 和 Codex CLI。
- **Integrations：**VS Code 命令。
- **System：**Dock、指针大小、触控板轻点和三指拖移设置。

详见[选项、默认值、依赖与应用详情](docs/apps.md)，或[完整 catalog 源文件](setup/catalog.yaml)。Itsycal、Postman、Space Mono、eza、htop、tree 和 jq 需要 Homebrew，选择时会自动勾上。已有应用和个人文件的保留规则见 [Setup 指南](docs/setup.md#managed-files-and-personal-settings)。

## 要求

- Setup 和 `ghostty-theme` 需要可用的交互式终端及控制 TTY。
- 主要测试平台为 Apple Silicon macOS；Intel macOS 使用同一代码路径，但未声称经过测试。Linux 的可选项较少，且并非所有安装器都受支持或经过测试。
- curl 引导脚本支持 arm64 和 x64 的 macOS、Linux。本地仓库运行需要 Node.js 22+ 和 npm；生成的 shell 配置需要 zsh。引导脚本不会安装 zsh。

更多内容见[安装与平台说明](docs/setup.md#installation)、[清理与恢复](docs/setup.md#cleanup-before-reinstalling)和[扩展格式](docs/setup-contract.md#setup-extension-package)。详细指南均为英文。

## 许可证

[Apache-2.0](LICENSE)
