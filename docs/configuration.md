# 配置与运行指南

[返回项目说明](../README.md) · [可用工具与调用说明](tools.md) · [常见问题与排障](troubleshooting.md) | [English](configuration.en.md)

本文说明 `mintnotes-mcp` 的 CLI 命令、Agent 宿主配置、配置与状态目录布局、配置文件与环境变量模式、离线读取、密钥轮换以及从源码构建安装包的方式。

## 目录

- [CLI 命令](#cli-命令)
- [Agent 宿主配置](#agent-宿主配置)
- [目录与文件布局](#目录与文件布局)
- [配置文件与权限上限](#配置文件与权限上限)
- [环境变量模式](#环境变量模式)
- [离线读取](#离线读取)
- [轮换密钥](#轮换密钥)
- [从源码构建](#从源码构建)

---

## CLI 命令

| 命令 | 说明 |
| --- | --- |
| `mintnotes-mcp configure [--url <url>] [--access read\|read-write]` | 在交互式终端中输入服务器地址、权限上限与隐藏应用密钥；在线校验通过后写入配置与密钥文件。 |
| `mintnotes-mcp serve [--offline-reads]` | 启动 stdio MCP 服务；加 `--offline-reads` 时可在当前进程启用离线读取。 |
| `mintnotes-mcp test`（别名 `--test`） | 在临时目录在线校验授权与协议兼容性，成功时输出有效权限，不读取也不写入本地离线缓存。 |
| `mintnotes-mcp --version`（短参数 `-v`） | 输出当前构建的完整版本号。 |
| `mintnotes-mcp --help`（短参数 `-h`） | 输出命令用法。 |

> [!NOTE]
> 从 `v0.2.0` 标签构建的 CLI 尚未包含 `test` 子命令。可执行 `mintnotes-mcp --help` 确认当前安装是否支持，需要时安装较新的构建。

---

## Agent 宿主配置

在支持 `mcpServers` 的宿主中添加标准配置并重启 MCP 连接：

```json
{
  "mcpServers": {
    "mint-notes": {
      "command": "mintnotes-mcp",
      "args": ["serve"]
    }
  }
}
```

常见调整方式：

- **启用离线读取**：在 `args` 中追加 `"--offline-reads"`，例如 `["serve", "--offline-reads"]`。
- **使用环境变量模式**：在宿主配置中通过 `env` 注入 `MINTNOTES_URL` 与 `MINTNOTES_APPLICATION_KEY`（以及可选的 `MINTNOTES_ACCESS`、`MINTNOTES_CONFIG_DIR`、`MINTNOTES_STATE_DIR`），详见[环境变量模式](#环境变量模式)。
- **宿主未继承 npm 全局 `PATH`**：部分宿主（含部分无法直接运行 npm shim 的 Windows 宿主）需要将 `command` 设为 Node.js 绝对路径，`args` 依次填入 `npm root -g` 下 `mintnotes-mcp/dist/cli.js` 的绝对路径和 `"serve"`，详见[常见问题与排障](troubleshooting.md#找不到-mintnotes-mcp-或宿主无法启动全局命令)。

修改配置文件、密钥或权限上限后，需重启宿主中的 MCP 连接以使变更生效。

---

## 目录与文件布局

默认路径如下，可分别通过绝对路径环境变量 `MINTNOTES_CONFIG_DIR` 和 `MINTNOTES_STATE_DIR` 覆盖：

| 平台 | 默认配置目录 | 默认状态目录 |
| --- | --- | --- |
| macOS | `$XDG_CONFIG_HOME/mintnotes-mcp`（未设置时 `~/.config/mintnotes-mcp`） | `~/Library/Application Support/MintNotes-MCP` |
| Linux | `$XDG_CONFIG_HOME/mintnotes-mcp`（未设置时 `~/.config/mintnotes-mcp`） | `$XDG_STATE_HOME/mintnotes-mcp`（未设置时 `~/.local/state/mintnotes-mcp`） |
| Windows | `$XDG_CONFIG_HOME/mintnotes-mcp`（未设置时 `~/.config/mintnotes-mcp`） | `%LOCALAPPDATA%\MintNotes-MCP`（未设置时 `%USERPROFILE%\AppData\Local\MintNotes-MCP`） |

文件职责与安全边界：

- `config.json`（配置目录）：存放服务器地址、本地权限上限与离线读取开关。Unix 下以 `0600` 原子写入。
- `application.key`（配置目录）：单独存放明文应用密钥。Unix 下以 `0600` 原子写入，读取时会拒绝符号链接及其他用户可访问的权限。
- 状态目录：存放端到端加密 SQLite 缓存、待同步写入队列与跨进程互斥锁文件。

请妥善保管 `application.key`，避免放进命令参数或提交到版本库。

---

## 配置文件与权限上限

以下为 `config.json` 示例：

```json
{
  "url": "https://notes.example.com",
  "access": "read",
  "offlineReads": false
}
```

| 字段 | 类型 | 默认值 | 说明 |
| --- | --- | --- | --- |
| `url` | string | 必填 | Mint Notes 服务端 HTTPS 源（不含子路径、查询参数或片段）；回环 HTTP 仅用于本地开发。 |
| `access` | `"read" \| "read-write"` | `"read-write"` | 本地权限上限。有效权限取本地上限与服务端授权中较低的一项。 |
| `offlineReads` | boolean | `false` | 是否启用离线读取。 |

服务运行期间若 `config.json` 或 `application.key` 被修改，在线调用会返回 `CONFIG_CHANGED`。修改配置后请重启宿主中的 MCP 连接。

---

## 环境变量模式

环境变量模式适合由 Agent 宿主统一管理凭据。只要设置了 `MINTNOTES_URL` 或 `MINTNOTES_APPLICATION_KEY` 中的任意一个，CLI 即进入环境变量模式并跳过配置文件。

| 环境变量 | 必填性 | 说明 |
| --- | --- | --- |
| `MINTNOTES_URL` | 与密钥成对必填 | Mint Notes 服务端 HTTPS 源。 |
| `MINTNOTES_APPLICATION_KEY` | 与地址成对必填 | Mint Notes 网页端签发的应用连接密钥。 |
| `MINTNOTES_ACCESS` | 可选 | 本地权限上限（`read` 或 `read-write`），用于进一步限制有效权限。 |
| `MINTNOTES_CONFIG_DIR` | 可选 | 覆盖默认配置目录（须为绝对路径）。 |
| `MINTNOTES_STATE_DIR` | 可选 | 覆盖默认状态目录（须为绝对路径）。 |

如果只设置了 `MINTNOTES_URL` 或 `MINTNOTES_APPLICATION_KEY` 其中一个，启动或检查时会返回 `ENV_PAIR_REQUIRED`。

---

## 离线读取

离线读取默认关闭，可通过以下任一方式启用：

- **配置文件模式**：在 `config.json` 中设置 `"offlineReads": true`。
- **命令行参数**（两种凭据模式均适用）：启动时传入 `mintnotes-mcp serve --offline-reads`。

注意事项：

- 离线返回结果包含 `offline` 与 `lastSyncedAt` 字段。
- 仅可读取此前已在线同步且授权仍有效的本地缓存。
- 连接撤销要在恢复联网后才能得知；新写入需要在线验证。

---

## 轮换密钥

1. 在 Mint Notes 网页端「设置 → 应用连接」签发新连接密钥。
2. 重新运行 `mintnotes-mcp configure`（注意：重新配置会将 `offlineReads` 重置为 `false`），或更新宿主注入的环境变量。
3. 重启宿主 MCP 连接，并运行 `mintnotes-mcp test` 确认新连接可用。
4. 确认无误后，再回到 Mint Notes 网页端撤销旧连接。

---

## 从源码构建

源码打包另需 Git、`pnpm@11.9.0` 与 npm，以及 Node.js `>=24.22.1 <25`。

```sh
git clone https://github.com/Gouou7/MintNotes-MCP.git
cd MintNotes-MCP
pnpm install --frozen-lockfile
pnpm package
```

`pnpm package` 会自动执行构建并在当前目录生成 `.tgz` 安装包，生成后按[安装步骤](../README.md#1-安装-cli)全局安装：

- 稳定标签 `v0.3.0` 对应 `mintnotes-mcp-0.3.0.tgz`。
- 带提交后缀的开发构建对应诸如 `mintnotes-mcp-0.3.0+g1a2b3c4.tgz` 的文件。
- 包内版本同样保留后缀，`mintnotes-mcp --version` 会输出完整构建版本。
