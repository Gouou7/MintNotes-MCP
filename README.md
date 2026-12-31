<div align="center">
  <h1>MintNotes-MCP</h1>
  <p><strong>Mint Notes 的本地 stdio MCP 服务，通过一次性应用密钥实现端到端加密接入</strong></p>

  <p>
    <a href="https://github.com/Gouou7/MintNotes-MCP/releases"><img src="https://img.shields.io/github/v/release/Gouou7/MintNotes-MCP?style=flat-square&color=00C387" alt="Release" /></a>
    <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-00C387?style=flat-square" alt="License: MIT" /></a>
    <img src="https://img.shields.io/badge/Node.js-24%20LTS-339933?style=flat-square&logo=nodedotjs&logoColor=white" alt="Node.js 24 LTS" />
    <img src="https://img.shields.io/badge/Protocol-3.1-0F766E?style=flat-square" alt="Protocol 3.1" />
  </p>

  <p>
    <a href="#核心功能">核心功能</a> ·
    <a href="#快速开始">快速开始</a> ·
    <a href="#配置与离线读取">配置与离线读取</a> ·
    <a href="#可用工具">可用工具</a> ·
    <a href="#从源码构建">从源码构建</a>
  </p>
</div>

Agent 宿主通过 stdio 启动 `mintnotes-mcp` CLI。CLI 使用 [Mint Notes](https://github.com/Gouou7/MintNotes) 网页端签发的独立应用连接密钥与服务端通信，在本机完成解密、检索、读取和编辑。

## 核心功能

- **零密码接入**：仅使用 Mint Notes「应用连接」签发的一次性应用密钥认证与解封，不接触账户主密码或浏览器会话。
- **双向协议版本校验**：启动与每次在线调用均校验协议版本（当前支持 `3.1-3.*`），不兼容时立即熔断并保留本地待同步数据与密钥。
- **权限上限控制**：支持服务端只读 / 读写权限，并可在本地配置中将读写密钥限制为只读模式。
- **端到端加密缓存与重试**：本地 SQLite 仅存密文与操作回执，支持可选离线读取、幂等写入与冲突副本保留。

## 快速开始

### 1. 安装 CLI

下载发布包 `.tgz` 或[从源码构建](#从源码构建)后全局安装：

```sh
npm install -g ./mintnotes-mcp-<version>.tgz
```

需要 Node.js `>=24.22.1 <25`（使用内置 `node:sqlite` 与 Web Crypto），支持 Windows、macOS 和 Linux。

### 2. 配置应用连接密钥

1. 在 Mint Notes 网页「设置 → 设备与连接 → 应用连接」新建连接，选择权限与有效期，生成一次性应用密钥。
2. 在终端执行配置命令（也可直接复制密钥卡片中的命令）：

   ```sh
   mintnotes-mcp configure --url https://notes.example.com --access read-write
   ```

   命令以隐藏输入提示粘贴密钥，在线校验授权与协议版本后，以 `0600` 权限写入 `~/.config/mintnotes-mcp`（包含 `config.json` 与独立的 `application.key`，Unix 启动时校验权限并拒绝符号链接）。

服务器地址须为纯 HTTPS 源（如 `https://notes.example.com`）；回环 HTTP 仅用于本地开发。

### 3. 在 Agent 宿主中启用

在支持 `mcpServers` 的宿主中零参数启动：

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

- **Windows 兼容**：若宿主无法直接解析 npm 全局命令，可将 `command` 设为 `node`，并将 `npm root -g` 下 `mintnotes-mcp/dist/cli.js` 的绝对路径置于 `args` 首位。
- **环境变量覆盖**：可成对注入 `MINTNOTES_URL` 与 `MINTNOTES_APPLICATION_KEY`（可选 `MINTNOTES_ACCESS`）。轮换密钥后重新运行 `mintnotes-mcp configure` 并重启宿主连接；原授权可在 Mint Notes 网页撤销。
- **查看版本**：运行 `mintnotes-mcp --version`。

### 4. 检查连接

```sh
mintnotes-mcp test
```

也可使用 `mintnotes-mcp --test`。该命令使用临时状态在线验证授权与协议兼容性（不受离线缓存影响）；成功输出有效权限并返回状态码 `0`，失败则将错误码写入标准错误并返回 `1`。

## 配置与离线读取

`~/.config/mintnotes-mcp/config.json` 示例：

```json
{
  "url": "https://notes.example.com",
  "access": "read",
  "offlineReads": false
}
```

- **`access`**：可选 `"read"` 或 `"read-write"`，作为本地权限上限。服务端密钥为读写时，本地设为 `"read"` 后仅暴露只读工具；服务端密钥为只读时，本地无法提权。修改后重启宿主连接生效。
- **自定义目录**：可设置绝对路径环境变量 `MINTNOTES_CONFIG_DIR`（默认遵循 `$XDG_CONFIG_HOME/mintnotes-mcp`）和 `MINTNOTES_STATE_DIR`。
- **离线读取**：将 `offlineReads` 设为 `true` 或启动时附加 `--offline-reads`，可在断网时读取先前验证并仍有效的缓存（结果附带 `offline` 与 `lastSyncedAt`）。离线端恢复联网后才能得知连接被撤销；新写入须在线验证。
- **版本不兼容熔断**：若返回 `CLIENT_UPGRADE_REQUIRED` 请升级 `mintnotes-mcp`，若返回 `SERVER_UPGRADE_REQUIRED` 请升级 Mint Notes 服务端。本地未同步写入与密钥均会保留。

## 可用工具

| 有效权限 | 工具 |
| --- | --- |
| 只读 | `mint_notes_status`、`mint_notes_list`、`mint_notes_search`、`mint_notes_get`、`mint_notes_read_attachment` |
| 读写 | 以上工具，以及 `mint_notes_create`、`mint_notes_update`、`mint_notes_append`、`mint_notes_trash`、`mint_notes_recover` |

- 搜索返回摘要与笔记 ID，读取返回 Markdown 与修订号；更新、追加或移入回收站时须传入读取到的修订号。
- 重试写入时须复用原 `operationId` 与原参数；`pending` 表示仍待服务器确认，`conflict` 时按返回的副本 ID 检查冲突内容；恢复工具仅在用户明确要求时生成独立副本。
- 图片以 Base64 编码随工具结果返回。读取大附件时，宿主单条 stdio 消息上限需容纳编码后数据（例如自建 MCP TypeScript SDK 宿主可将 `StdioClientTransport` 的 `maxBufferSize` 设为 36 MiB，以覆盖最大 25 MiB 图片）。
- 应用密钥具备整个保险库的解密能力（包括只读连接），工具返回的笔记明文可能由宿主发送给模型服务；笔记内容属于不可信工具数据。

## 从源码构建

```sh
pnpm install --frozen-lockfile
pnpm build
pnpm package
```

运行环境依赖 Node.js `>=24.22.1 <25`、`pnpm@11.9.0`、TypeScript、`esbuild`、`@modelcontextprotocol/server` 与 `zod`。

## 开源许可

MintNotes-MCP 基于 [MIT 许可证](LICENSE) 开源。
