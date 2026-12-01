# Suit up!

<p align="center">
    <img src="https://github.com/ChangeHow/suitup/blob/main/suitup.mini.png?raw=true"
        height="120">
</p>

<p align="center">
    简体中文 | <a href="README.md">English</a> · <a href="docs/apps.zh-CN.md">应用指南</a>
</p>

名字取自 [老爸老妈的浪漫史](https://www.themoviedb.org/tv/1100-how-i-met-your-mother) 中 Barney 的口头禅。

## 特性

- 交互式终端界面，可选择 Shell、终端、应用和开发工具组件
- 只有两个公开命令：`suitup setup` 和 `suitup ghostty-theme`
- 先展示完整解析后的计划，确认前不会安装任何内容
- 交互式 dry-run 会预览同一份计划，不保存选择，也不执行
- 可通过一个 HTTPS 扩展添加私有配置和账号操作
- 精确保存用户显式选择（包括空选择），后续运行原样复用
- Clean & Install 会备份并校验 Suitup 自有文件，重建其中已选中的自有文件，并在重建或安装失败、被中断时自动恢复
- 个人 alias、机器覆盖、密钥和无关配置不会进入重建
- Ghostty 配置和主题可以分别选择；选任一项时，setup 会安装或复用 Ghostty 应用。Suitup 不会覆盖已有 Ghostty 配置，也不会启动 GUI
- 可选的 macOS 系统设置：Dock、指针大小和触控板
- Powerlevel10k 以 Zinit 主题安装，新开 Zsh 终端即可加载
- 可选的 `Accounts & access` 阶段：即使无关安装任务失败，也会为已就绪的工具提供后续操作，包括补全 Git 身份、GitHub CLI 登录、只读统计 SSH 公钥和 Shuttle 权限手动说明
- curl 引导使用已有的 Node.js 22+，或校验过 SHA-256 的固定版本私有 Node.js；引导过程不需要 Homebrew、fnm、Nix 或 sudo
- 幂等执行，可安全重复运行

## 安装并运行

### 通过 curl 快速安装

```bash
curl -fsSL https://raw.githubusercontent.com/ChangeHow/suitup/main/install.sh | bash
```

引导脚本会：

- 下载前先确认存在可读写的交互式终端
- 复用 `PATH` 中兼容的 `node`（22+）和 `npm`，否则在 yes/no 确认后于 `~/.local/share/suitup/runtime/` 安装固定版本官方 Node.js LTS（`26.13.1`，已校验 SHA-256）；拒绝则退出码为 `2`，不做任何改动
- 在 `~/.local/share/suitup/app/` 安装带生产依赖的 Suitup 应用
- 在 `~/.local/bin/suitup` 写入使用绝对 node 和应用路径的持久启动器
- 通过暂存目录原子发布；拒绝覆盖非 Suitup 所有的 `~/.local/bin/suitup`，失败时清理暂存目录
- 将 npm 缓存和配置放在 `~/.local/share/suitup/npm/`，不读取个人 npm 凭据
- 不安装 Homebrew、fnm、Nix，不使用 sudo，也不修改 Shell 启动文件或 `PATH`

传入 `help` 可查看引导用法；也可以直接运行 `ghostty-theme`：

```bash
curl -fsSL https://raw.githubusercontent.com/ChangeHow/suitup/main/install.sh | bash -s -- ghostty-theme
```

如果 `~/.local/bin` 不在 `PATH` 中，引导脚本只会打印提示，不会替你修改 Shell 文件。

### 重装前清理

先预览 macOS 上的完整清理范围：Suitup 文件、匹配的应用、字体、工具和设置，以及 Homebrew。

```bash
curl -fsSL https://raw.githubusercontent.com/ChangeHow/suitup/v3/delete.sh | bash -s -- --dry-run
```

预览不写入文件，不访问 Homebrew 的服务器，也不调用卸载器或 `sudo`。在终端中运行完整清理，查看清单后逐步确认：

```bash
curl -fsSL https://raw.githubusercontent.com/ChangeHow/suitup/v3/delete.sh | bash
```

输入 `CLEAN SUITUP` 会把确认归属的 Suitup 文件移到私有恢复目录，并打印恢复清单位置。另输入 `MOVE MATCHING SOFTWARE`，也会移走识别到的应用、字体、工具与设置；这些项目可能早于 Suitup 安装。个人文件、编辑过的文件、应用数据、凭据及已有的设置备份会保留。部分 macOS 设置缺少修改前的记录，无法自动恢复。

要找回已移走的项目，可在恢复清单中查看原路径。

未发现 Homebrew 时会跳过这一步。脚本仅支持验证通过的 Apple Silicon 标准路径（`/opt/homebrew`），无法验证的安装和共享目录中的安装会保留。先输入 `DELETE HOMEBREW`，再回答官方卸载器自己的确认提示。此操作会卸载该路径下全部 Homebrew 软件包，包括原有的包，且无恢复副本。Homebrew 缓存、日志及 Apple Command Line Tools 会保留。

### 本地 clone 运行

```bash
git clone https://github.com/ChangeHow/suitup.git
cd suitup
npm ci
node src/cli.js setup
```

## 命令

| 命令 | 说明 |
|------|------|
| `suitup` | 等同于 `suitup setup` |
| `suitup setup` | 选择组件、审阅解析后的计划，然后安装 |
| `suitup setup --dry-run` | 选择组件并审阅计划，不保存选择，也不执行 |
| `suitup setup --extension <HTTPS URL>` | 加载一个可信的扩展，可与 `--dry-run` 一起使用 |
| `suitup ghostty-theme` | 只写入 Suitup Ghostty 主题预设 |
| `suitup help` / `suitup --help` | 显示用法，不安装任何内容 |

公开命令只有 `setup` 和 `ghostty-theme`。已移除的 `init`、`append`、`verify`、`clean`、`migrate-paths` 等命令会以退出码 `2` 拒绝。

两个公开命令都需要可读写的控制终端。没有终端时，Suitup 会在写入状态或用户配置前以 `2` 退出。不提供公开的非交互或 JSONL 模式。

退出码：取消选择、取消审阅或确认 dry-run 为 `0`；安装中断为 `130`；下载失败、扩展包无效或关键安装任务失败为 `1`；计划被阻止、参数错误或缺少终端为 `2`。

## Setup

Setup 展示目录选项，将选择解析成一份计划，并在执行前展示该计划供确认。

Setup 在单个备用屏幕（alternate screen）的 Ink 视口中运行，阶段标签固定为 `Setup options`、`Review configuration` 和 `Installing`。只有当前阶段会高亮强调；每个阶段替换主体内容，不能返回上一个阶段。重新进入、选择和 Clean & Install 确认都位于第一阶段的主体中；review 和 install 会替换该主体。在 `Review configuration` 按 Esc 会在不写入任何内容的情况下取消。若计划已被阻止，则输出阻止项摘要并以状态 `2` 退出，而不是重新打开选择界面。最终摘要打印前会恢复终端。当可选的 `Accounts & access` 阶段适用时，标题栏在该阶段显示期间会增加这第四个标签。该阶段和 Powerlevel10k 的询问都在最终摘要之前。运行结束时，即使有任务失败，也会打印由 `suitup.mini.png` 生成的 Suitup 品牌像素图：终端够宽时与摘要并排，否则放在摘要上方，无色时使用 ASCII 版本。中断时打印普通摘要，保留已记录的错误。两种情况都不需要再按键。彩色像素图仅在 Terminal.app 做过原生实测；Ghostty 和 Kitty 的内嵌图输出只校验了发送的协议字节，未在这两个终端实机验收。

尚不存在 Suitup 管理的文件时，第一阶段直接打开选择列表。已存在时，会打开重新进入菜单：Previous selections 在已勾齐前置项时进入 Review，否则打开选择列表，方便你补选前置项或取消依赖它的选项。Reselect 始终打开列表并保留已保存的勾选，Clean & Install… 打开下文说明的确认页。

### 只预览，不执行

在终端里直接预览 `v3` 分支，无需先安装 Suitup：

```bash
curl -fsSL https://raw.githubusercontent.com/ChangeHow/suitup/v3/install.sh | SUITUP_REF=v3 bash -s -- --dry-run
```

引导脚本使用当前用户目录、路径和已保存的选择预览指定版本。应用及运行依赖放在临时目录，依赖的安装脚本禁用；仅在需要时才把固定版本的 Node.js 下载到同一临时目录。退出时清理该目录，已有启动器、应用和 npm 缓存保持原样。也可以写成 `setup --dry-run`，用 `setup` 时，`--extension <HTTPS URL>` 可放在 `--dry-run` 前或后。

如果已安装支持这些参数的 Suitup，可用 `suitup` 或 `~/.local/bin/suitup`：

```bash
suitup setup --dry-run
suitup setup --dry-run --extension 'https://intranet.example.invalid/suitup/team-v1.json'
```

Dry-run 会下载显式指定的扩展，使用与正式安装相同的选择界面和计划。有可重建的自有文件时，可按原流程选择 Clean & Install；在全新的用户目录中，会提示没有可重建的文件。确认或取消审阅都会保留原有选择和文件，不会创建备份、安装目录中的组件，或进入账号操作和 Powerlevel10k 后续流程。可以用同一份已保存的选择反复预览。

### 添加私有 Setup 扩展

提供一个可信的静态 JSON 包的直连 HTTPS URL。无需 token、额外请求头或第二次下载。默认 Setup 不会联系扩展主机。已安装时运行：

```bash
suitup setup --extension 'https://intranet.example.invalid/suitup/team-v1.json'
```

用一行命令引导并运行 `v3` 分支：

```bash
curl -fsSL https://raw.githubusercontent.com/ChangeHow/suitup/v3/install.sh | SUITUP_REF=v3 bash -s -- setup --extension 'https://intranet.example.invalid/suitup/team-v1.json'
```

把示例 URL 换成团队提供的、可直连的文件地址。扩展选项位于独立分组；对应选项不可用时，已保存的扩展选项不会参与本次运行。正式确认时只保存选项 ID。已存在的扩展目标文件原样保留，Clean & Install 也不会删除它们。

审阅时，将焦点移到扩展选项上，即可查看来源、计划处理的文件及内容，或账号脚本及其前置条件。用 `←`/`→` 翻看较长的详情。正式安装成功后，在 `Accounts & access` 中选中对应操作，按 Enter 才会在前台运行，也可以跳过。请只使用可信发布方：你主动启动的脚本会以当前用户身份运行。Suitup 报告脚本退出状态，不推断登录是否成功。参见[扩展包格式和示例](docs/setup-contract.md#setup-extension-package)。

| 界面 | 按键 |
|------|------|
| 重新进入菜单 | `↑`/`↓` 移动，`enter` 选择，`ctrl-c` 取消 |
| 选择列表 | `↑`/`↓` 移动，`tab`/`shift+tab` 或 `PgUp`/`PgDn` 翻列表，`←`/`→` 翻详情，`space` 切换勾选，`c` 清空全部，`enter` 继续，`ctrl-c` 取消 |
| Clean & Install 确认 | `↑`/`↓`/`←`/`→` 移动，`enter` 选择，`esc` 或 `ctrl-c` 取消；文件列表放不下时用 `tab`/`shift+tab` 滚动 |
| `Review configuration` | `↑`/`↓` 移动，`tab`/`shift+tab` 或 `PgUp`/`PgDn` 翻列表，`←`/`→` 翻详情，`enter` 应用或确认 dry-run，`esc` 或 `ctrl-c` 取消 |
| `Installing` | `↑`/`↓` 选择任务，`PgUp`/`PgDn` 翻页，`tab`/`shift+tab` 在 `Selected` 和 `Running` 日志视图间切换，`ctrl-c` 取消 |
| `Accounts & access` | `↑`/`↓` 移动，`s` 跳过，`f` 或 `esc`/`ctrl-c` 结束；Git identity 显示 `enter edit`，GitHub CLI 显示 `enter sign in`，扩展操作显示 `enter run script`。在 Git 身份表单中 `tab` 切到下一个字段，`enter` 保存，`esc` 返回，`ctrl-c` 结束 |

终端宽度至少 72 列时，当前选项的详情显示在右侧带边框的面板中，约占 60% 宽度，面板上边框显示该选项名称。左侧列表只保留选项名称和 `Requires:` 前置项；说明、选择后的实际行为、与其他选项的搭配，以及可选的官方项目或文档链接都放在右侧面板中，内容较长时用 `←`/`→` 翻页。移动焦点时，无论详情长短或有无，列表和页脚都保持原位。更窄的终端改为把详情叠放在列表下方。按 `c` 会一次清空所有勾选，包括自动勾选的前置项；这是唯一绕过单项依赖锁的操作。

选择列表保留原有分组，同组的依赖项会以树形显示。选项下方的 `Requires:` 一行列出前置项。勾选选项时，会自动勾上还没选的前置项，包括间接依赖。取消勾选时，只有不再被其他已选项需要的自动勾选项才会一起取消。手动勾选的项和进入列表时已勾选的项会保留；没有其他选项依赖时，可以手动取消。例如 Powerlevel10k 需要 Zinit。下次确认安装时，Suitup 会从已保存的选择中移除已退役的 Oh My Zsh 选项；已有的 Oh My Zsh 文件和启动配置保持原样。

`Review configuration` 是只读的，只显示已勾选的选项，保持选择列表的分组和嵌套，名称前不加动作。将焦点移到某项，详情才会显示 Suitup 实际会做什么：安装、配置、复用、跳过或提供可选的账号操作。详情还会列出前置项、捆绑任务、计划设置和文件路径。确认前可在 Zsh 配置的详情里核对启动文件及备份路径（如有）。提示会标出自动勾选的前置项，包括自动加入的 Homebrew。确认 Review 后才会保存选择并开始安装。

`Installing` 顶部始终显示整体计数和正在运行的任务名。「已处理」包括成功、失败和跳过。日志窗格有两个固定视图：`Selected` 显示当前选中任务的输出，以及失败或跳过的原因；`Running` 汇总正在运行的任务的近期输出，并标明来源。切换视图不会改变当前选中的任务。

### 界面截图

所有截图都来自真实 CLI 在 Terminal.app 中运行，尺寸为 100×30，最后一张为 100×32。每次运行都使用隔离的测试 HOME，安装器为离线替身：没有真实安装任何内容，也没有浏览器登录或授权。它们分属几次独立的沙箱运行。窗口标题栏已裁掉。

![Setup options 阶段的重新进入菜单：Previous selections、Reselect 和 Clean & Install](docs/images/setup-reentry.webp)

后续运行时的第一阶段，焦点在 Previous selections。

![Setup options 阶段的选择列表，滚动到 Apps 分组](docs/images/setup-selection.webp)

早期版本的选择列表，滚动到 Apps 分组。AltTab 在那次沙箱运行中被勾选；首次设置时默认不勾选。

![Review configuration 阶段：行按 Configuration、Install、Reuse 分组排成两列](docs/images/setup-review.webp)

早期版本的 `Review configuration` 将六个选择解析为八个任务。Reuse 下的 AltTab 行是由可见的 AltTab 选项带入的应用依赖。

![Installing 阶段：带状态的任务行、每个运行中任务一个标签页，以及所选任务的日志](docs/images/setup-installing.webp)

早期版本的 `Installing`，当时还没有固定的 `Selected` 和 `Running` 日志视图。两个任务已完成，两个安装器同时运行。安装器是离线替身（`[git-double]`、`[fnm-double]`），日志行来自替身。

![Accounts & access 阶段：Git identity 和 GitHub CLI 需要处理，SSH keys 只读，Shuttle permissions 为手动](docs/images/setup-accounts.webp)

可选的第四个阶段，与 review 截图来自不同的沙箱运行。焦点在 Git identity 上时，页脚显示 `enter edit`；未登录的 GitHub CLI 显示 `enter sign in`，没有可用操作的项目不显示 `enter` 提示。没有输入任何 Git 身份值，`gh` 是一个报告“未登录”的替身，SSH 行只统计公钥文件数量。Shuttle 行只是提醒你自行授予权限；Suitup 不检测这些权限是否已开启。

![视口关闭后的成功运行：左侧是 Suitup 品牌像素图，右侧是摘要，最后是测试驱动的退出行](docs/images/setup-completed.webp)

Terminal.app 中 100×32 的成功运行，来自另一个拍摄批次，与上面的截图不是同一次运行。Suitup 恢复终端，在摘要旁打印品牌像素图——`Suitup: setup complete.` 标题下有一条分隔线把它和任务统计隔开，过长的行自动换行——然后立即退出、不等待按键；终端较窄时像素图在摘要上方。`[CLI exit 0 · 100 columns × 32 rows]` 一行是截图用的测试驱动在 Suitup 进程自动退出后打印的，既不是用户命令，也不是提示符。`Accounts & access:` 一行只报告后续状态。

- Setup 隐藏当前平台不可用的选项，也隐藏依赖它们的选项。只有首次运行会预选默认项；已保存的空选择保持为空。
- AltTab 应用这类隐藏的捆绑依赖，会出现在相应选项获得焦点时的 Review 详情中，无需额外勾选，也不会改变保存的选择。
- 计划中仍存在的冲突、循环依赖和缺失依赖会在执行前报告并阻止执行。
- 确认后的选择默认原子写入 `~/.local/state/suitup/state.json`。确认前取消、计划被阻止或使用 dry-run 都不会改动该文件。普通设置中确认空选择不会写入用户配置。即使本次选择为空，也不会清除为其他平台或当前不可用扩展保存的选项。
- 在 macOS 上，Review 根据 Homebrew 的启动器和核心文件判断能否复用，无需运行 `brew`。可识别但不完整的安装会标记为 `Install`；现有安装路径无法安全使用时，Review 会说明原因。确认后，新安装可能需要通过系统自己的提示取得管理员授权。Homebrew 官方安装器之后以非交互方式运行，不接管终端，也不会再次要求确认。复用或未选择 Homebrew，或者使用 dry-run 时，不会运行安装器或请求授权。
- 已安装的软件包会被复用，不会静默升级或卸载。
- 最终的 **Manual setup guide** 会列出已选但没有自动安装器的工具，以及 Suitup 未能应用的可选 macOS 偏好。关键失败仍按安装错误报告。

**Suitup 能装什么：**每个选项、默认状态、平台与手动安装限制、各应用细节，都见[应用指南](docs/apps.zh-CN.md)。

确认 Review 后，普通 Setup 会将所选项中过时的 Suitup 受管 Zsh 文件整份替换成内置版本，包括你在这些文件里改过的行。个人改动请放在 `~/.config/zsh/local/`：Setup 只在默认个人文件缺失时创建它们。自己添加到 `shared/tools/` 的工具文件不会因此变成受管文件。

### macOS 系统设置

这些偏好只影响当前 macOS 用户，无需管理员授权。如果 Suitup 未能应用某项可选偏好，最终的 **Manual setup guide** 会说明下一步，不会仅因此判定整轮安装失败。Suitup 不会绕过管理策略。

**System** 分组还有三个默认不勾选的选项：**Pointer size** 将指针放大到 2.85 倍，**Trackpad tap to click** 开启轻点来点按，**Trackpad three-finger drag** 开启三指拖移。触控板选项适用于内建和蓝牙触控板。Suitup 保留原有滑动、查询和拖移设置；它们可能与三指拖移冲突。Suitup 会核对已存储的偏好；如果当前会话没有生效，请注销并重新登录。如果 macOS 阻止写入指针大小，请到 **系统设置 → 辅助功能 → 显示 → 指针大小** 手动调整。

#### Dock 配置

在 macOS 上选择 **System → Dock configuration**，默认不勾选。确认审阅后，Suitup 会清空 Dock 中固定的 App、文件夹和文档，开启自动隐藏，并关闭建议和最近使用的 App。Finder、废纸篓、正在运行的 App，以及 macOS 或管理策略要求的项目仍可能显示。实际的 App 和文件不会被删除，其他 Dock 设置保持原样。这只影响当前用户，无需管理员权限。

需要修改时，Suitup 会先创建并校验私有 Dock 偏好备份，再写入设置；如果 Dock 正在运行，会重新加载一次。Dry-run 和 Reuse 不创建备份，也不重载 Dock。如果写入失败，Suitup 会报告恢复路径；可以重试，之前的备份会保留。

要撤销本次修改，请将下面的示例路径换成对应运行的 `com.apple.dock.plist` 备份路径。导入会恢复备份时的整份 Dock 偏好，包括备份后改动的其他 Dock 设置。导入后注销并重新登录，以重新加载 Dock。

```bash
/usr/bin/defaults import com.apple.dock "/path/to/backup/com.apple.dock.plist"
```

备份位于 `~/.local/state/suitup/backups/dock-*/`；如果设置了 `XDG_STATE_HOME`，则位于 `$XDG_STATE_HOME/suitup/backups/dock-*/`。

#### Alfred 或 Raycast 的聚焦搜索快捷键

选择 Alfred 或 Raycast 时，Review 会列出 macOS 的「聚焦搜索」快捷键。如果 macOS 提供可写的快捷键设置，Suitup 会在所选启动器全部安装或复用后关闭它。注销并重新登录后，快捷键变更生效。

如果该设置缺失、无法读取或受管理，启动器的 Review 详情会显示 **Skip**。要手动关闭，请前往 **系统设置 → 键盘 → 键盘快捷键 → 聚焦**。如果这台 Mac 受策略管理，请向管理员咨询。聚焦搜索本身和其他快捷键仍然可用；Suitup 不会为启动器指定快捷键。

### Clean & Install

当已存在 Suitup 管理的文件时，第一阶段会打开重新进入菜单：Previous selections、Reselect 和 Clean & Install…。

Clean & Install… 先显示确认页，列出将要备份和删除的文件；Cancel 返回重新进入菜单。确认后，选择列表的标题为 `Suitup · Clean & Install`，询问重建后要安装什么。

Clean & Install 会：

1. 列出将要备份并删除的具体 Suitup 自有文件
2. 复制到 `~/.local/state/suitup/backups/<timestamp>/`
3. 删除任何内容前校验每份备份
4. 只删除这些文件，然后执行已确认的计划
5. 如果重建或安装失败或被中断，在输出摘要前恢复已校验的备份

如果已选配置项拥有的文件会被 Clean & Install 删除，Review 会在该选项的详情里显示 `Configure` 而不是 `Reuse`；没有选中对应配置项的文件删除后不会重建。

它绝不会重建 `~/.config/zsh/local/` 个人文件、`~/.p10k.zsh`、密钥或无关配置，也绝不会卸载软件包。

### Zsh 启动和命令别名

选择 **Zsh configuration**；要使用 `reload-zsh` 等快捷命令，还需要选择 **Shell aliases**。在 Review 中将焦点移到 **Zsh configuration**，即可在详情中查看本次备份路径。确认后，Suitup 会在同目录备份普通个人 `~/.zshrc`，验证备份后再用[受管入口模板](setup/dotfiles/zsh/zshrc.template)替换原文件。完成摘要会显示备份位置；把备份复制回 `~/.zshrc` 即可恢复。个人 `~/.zprofile` 和 `~/.zshenv` 保持不变。

带标记的 Suitup 区块会加载 `~/.config/zsh/` 下的配置模块。个人设置可写在该目录下的 `local/machine.zsh`（在补全初始化 `compinit` 之后加载），别名可写在 `local/aliases.zsh`。若启动文件不可安全替换（例如符号链接、硬链接、文件不可读或已导出自定义 `$ZDOTDIR`），Suitup 会保持原样并给出手动操作指引。新开一个 Zsh 标签页即可加载保留下来的改动。

如果 Suitup 受管的 `~/.zshrc` 或所选 Zsh 模块已过时，Review 会显示 **Configure**；确认后会用当前模板或内置模块替换这些生成文件。同目录备份只用于个人 `~/.zshrc`。

要在补全初始化后加载个人的 `local/tools/mole.zsh`，可以在 `local/machine.zsh` 写 `_load_tool_config mole "$ZSH_CONFIG/local/tools"`。省略目录参数时，加载器从 `shared/tools/` 查找；找不到文件会提示路径，并继续启动。

### Vim 配置

**Developer tools → Vim configuration** 首次运行时默认勾选。要加入已保存的选项，请通过 **Reselect** 手动勾选。确认 Review 后，Suitup 只在 `~/.config/zsh/local/config.vim` 不存在时写入预设；已有文件会保留。

当没有现成的用户 Vim 启动配置时（包括 `~/.vimrc`、`~/.vim/vimrc` 或 XDG Vim 配置），Suitup 还会新建一个薄的 `~/.vimrc`，在确认文件可读后用 `source ~/.config/zsh/local/config.vim` 加载预设。已有的 `~/.vimrc` 或其他 Vim 启动配置保持原样；如果它还没加载预设，可以自行加上这一行，按旧布局 source 的配置会继续工作。

预设恢复语法高亮、相对行号、两空格缩进和当前行高亮。插入模式下用 `jk` 退出，Ctrl 快捷键可以让光标一次跳三行或三个词。预设不会安装 Vim 或插件。

### Powerlevel10k

勾选 Powerlevel10k 后，受管提示符会将 OpenCode worktree 的项目哈希显示为 `01234567...`。

Suitup 在审阅确认后的安装阶段将 Powerlevel10k 安装为 Zinit 主题。`~/.zshrc` 仍是统一入口，主题最后由 `~/.config/zsh/shared/prompt.zsh` 加载。新配置可显示 Git 状态，首次启动时无需下载可选的 gitstatus 守护程序。

新开一个 Zsh 标签页即可加载主题。Suitup 保留 `~/.p10k.zsh` 和 `~/.config/zsh/local/p10k.zsh`；两个文件同时存在时，优先使用旧路径 `~/.p10k.zsh`。

如果主题已在磁盘上，但 Suitup 受管的加载配置需要更新，Review 会显示 **Configure**，继续复用现有主题。个人提示符加载文件或插件管理器配置可能需要手动启用；个人启动配置里已设置的提示符优先。可在新终端运行 `zinit plugins powerlevel10k`，看到 `L` 表示已加载。

### Accounts & access

正式安装结束后，Suitup 会逐项检查内置后续操作的条件。无关任务失败，不会挡住已安装或复用工具的后续操作。`Accounts & access` 与安装期间的 macOS 管理员授权是两回事；只有有内容可显示时才会打开，dry-run 或安装中断不会打开该页。Suitup 不会自动登录或授予应用权限。跳过、取消或账号操作失败都不会改变安装摘要或退出码。扩展账号脚本仍要求整轮安装成功。

| 项目 | 出现条件 | Suitup 做什么 |
|------|----------|---------------|
| Git identity | 显式选择的 Commitizen、git-cz 和 GitHub CLI 中至少一项成功安装或复用，Git 能读取全局配置，且 `user.name` 或 `user.email` 缺失 | `enter edit` 只为缺失字段打开编辑器。已有值不会显示也不会被覆盖，保存之前不写入任何内容 |
| GitHub CLI | 选择了 GitHub CLI 且已安装或复用 | 报告 `gh` 是否已登录。`enter sign in` 在前台运行官方 `gh auth login --hostname github.com --web --skip-ssh-key`，之后检查 `gh auth status` |
| SSH keys | 与 GitHub CLI 项目一起出现 | 只读统计 `~/.ssh` 中的 `*.pub` 文件数量，从不读取、创建或上传密钥 |
| Shuttle permissions | 选择了 Shuttle 且已安装或复用 | 显示提醒：为 Shuttle 授予辅助功能（Accessibility）和屏幕录制（Screen Recording）权限，并自行运行 `shuttle mcp`。Suitup 不授予权限、不启动任何程序，也不检测这些权限是否已开启。在这里按 `enter` 只会重复提醒，不会打开系统设置或浏览器 |

摘要随后会多出一行 `Accounts & access:`，列出仍需处理、已跳过或属于手动后续的项目。

## 安装后的目录结构

```text
~/.local/bin/suitup                    # 持久启动器（curl 引导）
~/.local/bin/<command>                 # 所选工具安装的命令，例如 fnm、bun、pnpm、gh、shuttle、cz、git-cz、code
~/.local/share/suitup/
  app/v<version>/                      # 安装后的应用及生产依赖
  runtime/node-v26.13.1-<os>-<arch>/   # 私有 Node.js（仅在没有兼容 node 时）
  npm/                                 # 私有 npm 缓存与配置
~/.local/state/suitup/
  state.json                           # 最近一次接受的显式选择
  backups/<timestamp>/                 # 已校验的 Clean & Install 备份
  backups/dock-*/com.apple.dock.plist    # 私有 Dock 偏好快照（需要修改时创建）

~/.zshrc                               # 受管入口；替换个人文件时在同目录保留备份
~/.zprofile                            # 登录 Shell 环境
~/.zshenv                              # 非交互式 shell 的最小环境入口
~/.p10k.zsh                            # 旧位置的个人 Powerlevel10k 配置（如果存在则保留）
~/.gitconfig                           # Git 常用的全局配置文件；Suitup 通过 Git 保存缺失的身份字段
~/.czrc                                # git-cz 配置（选择时）
~/.vimrc                               # Vim 预设的薄加载器（仅在不存在用户 Vim 启动配置时）
~/.config/zsh/
  core/
    perf.zsh                           # 启动计时
    env.zsh                            # 环境变量
    paths.zsh                          # PATH 与工具引导配置
    options.zsh                        # Zsh 选项
  shared/
    startup.zsh                        # 个人 .zshrc 加载的托管入口
    tools.zsh                          # 工具初始化编排入口
    tools/                             # fzf、runtime、atuin、bun 和 loader 模块
    plugins.zsh                        # 插件声明
    plugin-manager.zsh                 # 选中的插件管理器
    plugins-standalone.zsh             # Zinit 历史命令建议插件加载（选择时）
    syntax-highlighting.zsh            # Zinit 语法高亮插件加载（选择时）
    highlighting.zsh                   # 语法高亮样式
    aliases.zsh                        # 共享 aliases
    completion.zsh                     # 原生补全配置
    prompt.zsh                         # 提示符主题加载
  local/
    machine.zsh                        # 机器本地覆盖，在 compinit 之后加载
    aliases.zsh                        # 用户 alias，更新时保留
    p10k.zsh                           # 可选的个人 Powerlevel10k 配置
    config.vim                         # Vim 预设，文件不存在时创建（选择时）
    secrets.zsh                        # 个人密钥（手动创建）

~/.config/ghostty/
  config                               # Suitup 模块化入口（选择时）
  conf.d/                              # 行为、外观、窗口、快捷键
  themes/suitup                        # ghostty-theme 写入的主题预设

~/Applications/
  *.app                                # 新安装的 GUI 应用（选择时）
  Loomhand/Shuttle.app                 # Shuttle（选择且不存在时）

~/Library/Fonts/
  *.ttf, *.otf                        # 可选字体预设（选择时）

~/Library/Preferences/
  com.lwouis.alt-tab-macos.plist       # AltTab 偏好设置（选择且文件不存在时）
```

GUI 应用安装到 `~/Applications`。用户目录或共享 `/Applications` 中结构完整的应用包会被复用，不会升级。如果只剩损坏的用户副本，Review 可以列出重装计划；Suitup 会先验证新包并核对应用身份，再移动旧副本。共享目录始终只读。参见[应用指南](docs/apps.zh-CN.md)。

勾选 Itsycal、Postman、Space Mono、`eza`、`htop`、`tree` 或 `jq` 时，如果还没勾选 **Foundations → Homebrew**，列表会自动勾上。这些选项首次运行都默认不勾选。确认 Review 后，Setup 先安装或复用 Homebrew，再安装缺少的选项。应用放在 `~/Applications`，Space Mono 放在 `~/Library/Fonts`，formula 命令放在 Homebrew 的 `bin` 目录。参见 [Homebrew 选项](docs/apps.zh-CN.md#homebrew-选项)。

勾选 `fzf` 时，也会勾上还没选的 `fd`、`bat`、`eza` 和 `eza` 需要的 Homebrew。在 Suitup 的 Zsh 配置中，`Ctrl-T` 用 `fd` 列出路径，用 `bat` 预览文件，用 `eza` 预览目录。旧选择里如果勾了 `fzf` 却缺少前置项，**Previous selections** 会打开选择列表并保留已有勾选。你可以补选缺少的项、取消 `fzf`，也可以取消后重新勾选 `fzf`，一次带齐它的前置项。

Setup 会复用在 `PATH` 或 Suitup 受管 npm 前缀（`~/.local`）中找到的兼容 Commitizen 安装。如果在 `PATH` 上找不到其中任一命令，Setup 会直接检查 `~/.local/bin`。复用要求 `cz` 和 `git-cz` 指向同一个 Commitizen 可执行文件，且该安装能找到 `cz-conventional-changelog` 适配器。单独的 **git-cz** 选项只在 `~/.czrc` 不存在时创建该文件。

受管的 [Ghostty 配置](docs/apps.zh-CN.md#ghostty) 设置 4 点窗口内边距，将 `Cmd+Shift+K` 映射为发送 `Ctrl+L`，选中文本后需要手动复制。可选的 Suitup 主题只写配色；要在 setup 中启用它，请同时选择 **Ghostty configuration** 和 **Ghostty theme**。

可选字体预设只安装到 `~/Library/Fonts`，并打印需要添加到你的 Ghostty 配置的准确 `font-family` 行；同时选择 `Ghostty configuration` 时会把它加入全新的受管外观。Suitup 不会编辑已有的非 Suitup 配置，也不会覆盖已有字体文件；字体预设不会修改你的字体大小。

## 测试

```bash
npm test           # 运行全套测试
npm run test:watch # 监视模式
```

测试使用沙箱临时 HOME。引导测试会隔离 `HOME`、`TMPDIR` 和 npm 路径，使用本地伪造的 `curl`/Node/npm 与 PTY 驱动；不会访问网络或安装真实软件。

实现细节和架构说明见 `AGENTS.md`。

## 支持的平台

- Apple Silicon 上的 macOS：主要测试平台
- Intel 上的 macOS：同一代码路径支持，但未声明已测试
- Linux：在已安装 Node.js 22+ 和 zsh 的前提下可本地运行 CLI。Setup 只显示当前平台可用的选项，这不代表所有安装器都支持 Linux 或已在 Linux 测试。curl 引导不会安装 zsh 或包管理器。

curl 引导支持 `darwin-arm64`、`darwin-x64`、`linux-x64` 和 `linux-arm64`；其他架构会在下载前被拒绝。

## 系统要求

- 本地仓库运行需要 Node.js 22 或更高；curl 引导会在需要时安装固定版本 Node.js LTS
- 生成的 Shell 配置需要 zsh
- `setup` 和 `ghostty-theme` 需要交互式终端

## 许可证

[Apache-2.0](LICENSE)
