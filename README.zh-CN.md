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
| `suitup diagnose [--fix] [--runs <N>]` | 实测 Zsh 启动与 `reload-zsh` 耗时、体检 Suitup 优化项，并可选执行安全维护（重入菜单里也有入口） |
| `suitup help` | 显示命令帮助 |

用 `↑`/`↓` 移动焦点，`space` 勾选，`enter` 继续。前置项会自动勾选；执行前可在 Review 核对改动。导航、预览、扩展、备份和恢复见 [Setup 指南](docs/setup.md)（英文）。

## 可以安装什么？

以下分组与选择页一致。首次运行会预选部分选项，可在安装前调整；实际可用项取决于平台。

- **Foundations：**Homebrew。
- **Shell：**Zsh 配置、[Protect Zsh startup files](docs/setup.md#managed-files-and-personal-settings)（Linux 和 macOS，默认不勾选）、shell 别名、Zinit、Powerlevel10k、zsh-autosuggestions 和 zsh-syntax-highlighting。Zsh 直接加载已安装的自动建议和语法高亮插件，并在补全目录发生变化时刷新补全映射。勾选 Powerlevel10k 后，受管提示符会将 OpenCode worktree 的项目哈希显示为 `01234567...`。
- **Fonts：**可单独勾选的五款 Monaspace 字体（Argon、Neon、Krypton、Radon、Xenon），以及 Maple Mono NF CN 和 Space Mono。
- **Ghostty：**勾选 Ghostty 配置会自动选中应用、主字体 Monaspace Argon 和回退字体 Maple Mono NF CN（补充中文和图标）。主题可单独选配。
  新窗口和新标签页默认打开主目录。要更改启动目录，可在 `~/.config/ghostty/conf.d/local.conf` 中设置 `working-directory`。Suitup 会保留这个文件。
- **Apps：**OpenChamber Desktop、VS Code、Google Chrome、Obsidian、Alfred、Raycast、IINA、Keka、AltTab、Itsycal、Postman、Pap.er、Snipaste 和 Bitwarden。
- **Developer tools：**fnm 和 Node.js、Bun、pnpm、bat、eza、fzf、fd、atuin、zoxide、ripgrep、Mole、GitHub CLI、htop、tree、jq、Vim 配置、Commitizen 和 git-cz。
- **Agents：**OpenCode TUI 和 Codex CLI。
- **Integrations：**VS Code 命令。
- **System：**Dock、指针大小、触控板轻点和三指拖移设置。

详见[选项、默认值、依赖与应用详情](docs/apps.md)，或[完整 catalog 源文件](setup/catalog.yaml)。Itsycal、Postman、Space Mono、eza、htop、tree 和 jq 需要 Homebrew，选择时会自动勾上。已有应用和个人文件的保留规则见 [Setup 指南](docs/setup.md#managed-files-and-personal-settings)。

**Protect Zsh startup files** 依赖 **Zsh configuration**，只保护 Suitup 管理的 `~/.zshrc`、`~/.zprofile` 和 `~/.zshenv`。macOS 优先使用 `uchg`；在 Linux 上或 `uchg` 不可用时，Suitup 会移除写权限，但这无法阻止文件被替换。两种方式都不可用时，Setup 会提示并继续安装。

更新后会恢复已有保护，取消勾选不会解除保护。手动解锁时请指定文件路径：用 `chflags nouchg ~/.zshrc` 解除 `uchg`，或用 `chmod u+w ~/.zshrc` 恢复写权限。

选择 **Powerlevel10k** 后，Suitup 会一并为新的交互式 Zsh 配好 Instant Prompt。加载逻辑位于 `~/.config/zsh/shared/p10k-instant-prompt.zsh`，有可用缓存时会使用它，并尊重 **Off** 设置。如果 `p10k configure` 询问是否修改 `~/.zshrc`，选 **No**。参见[如何更新独立的提示符配置](docs/setup.md#managed-files-and-personal-settings)。

受管 `~/.zshrc` 顶部的 ASCII 警告会提示你使用 `~/.config/zsh/local/`。个人设置和工具初始化放在 `machine.zsh`，别名放在 `aliases.zsh`，`_tool` 这类补全文件放在 `completions/`。Suitup 会自动将补全目录加入 `fpath`，不会重定向安装器的写入，也不会自动加载任意脚本。按 Tab 补全时，如果有多个候选，Zsh 会高亮当前项；再按 Tab 或方向键可以切换。

在 **Zsh configuration** 下勾选 **Zsh Agent Context**（首次运行默认勾选），即可安装 `~/.config/zsh/AGENTS.md`。已有的个人同名文件会保留。普通安装时取消勾选会停止更新并保留文件。将个人工具模块放在 `~/.config/zsh/local/tools/<name>.zsh`，升级时不会被覆盖；在 `local/machine.zsh` 中显式加载，例如：`_load_tool_config yazi "$ZSH_CONFIG/local/tools"`。

Zsh 启动或 `reload-zsh` 耗时达到 100 毫秒时，只用一行显示总耗时、最慢阶段和补全缓存状态，例如 `zsh 920ms (total) · bootstrap 832ms (slowest) · cache hit`。可用 `SUITUP_STARTUP_REPORT_THRESHOLD_MS` 调整阈值。
Powerlevel10k 使用已安装的 `gitstatusd` 异步更新 Git 状态，未安装时回退到 `vcs_info`。默认关闭自动下载。首次执行提示符钩子的耗时单列为 `p10k`，不计入 `ready`。

## 要求

- Setup、`ghostty-theme` 和 `diagnose` 需要可用的交互式终端及控制 TTY。
- 主要测试平台为 Apple Silicon macOS；Intel macOS 使用同一代码路径，但未声称经过测试。Linux 的可选项较少，且并非所有安装器都受支持或经过测试。
- curl 引导脚本支持 arm64 和 x64 的 macOS、Linux。本地仓库运行需要 Node.js 22+ 和 npm；生成的 shell 配置需要 zsh。引导脚本不会安装 zsh。

更多内容见[安装与平台说明](docs/setup.md#installation)、[清理与恢复](docs/setup.md#cleanup-before-reinstalling)和[扩展格式](docs/setup-contract.md#setup-extension-package)。详细指南均为英文。

## 许可证

[Apache-2.0](LICENSE)
