# MintNotes-MCP

MintNotes-MCP 是 Mint Notes 的本地 stdio MCP 服务。Agent 宿主通过 stdio 启动 CLI，CLI 使用 Mint Notes 网页端签发的一次性应用连接密钥连接服务器，在本地完成解密、检索、读取和编辑。

## 核心功能

- **零密码接入**：通过 Mint Notes「应用连接」签发的独立应用密钥认证与解封，不接触账户主密码或浏览器会话。
- **双向协议版本校验**：启动与每次在线调用均校验服务端与客户端协议版本（当前支持 `3.1-3.*`），不兼容时立即熔断并保留本地待同步数据与密钥。
- **细粒度权限与本地只读上限**：支持服务端只读／读写权限，并可在本地配置中将读写密钥限制为只读模式。
- **端到端加密缓存与持久重试**：本地 SQLite 仅存密文与操作回执，支持可选离线读取、幂等写入与冲突副本保留。

## 技术栈

- 运行环境：Node.js `>=24.22.1 <25`（使用内置 `node:sqlite` 与 Web Crypto），支持 Windows、macOS 和 Linux
- 核心依赖：`@modelcontextprotocol/server`、`zod`
- 构建与包管理：TypeScript、`esbuild`、`pnpm@11.9.0`

## 安装和配置

1. 下载 CLI 的 `.tgz` 安装包，或从源码构建并全局安装：

```sh
npm install -g ./mintnotes-mcp-0.1.0.tgz
```

2. 在 Mint Notes 网页「设置 → 设备与连接 → 应用连接」新建连接，选择权限与有效期，生成一次性应用密钥。
3. 在终端运行配置命令（可直接复制应用密钥卡片中的配置命令）：

```sh
mintnotes-mcp configure --url https://notes.example.com --access read-write
```

命令会以隐藏输入方式提示粘贴应用密钥，在线校验授权与协议版本后写入 `~/.config/mintnotes-mcp`：

- `~/.config/mintnotes-mcp/config.json`：保存服务器地址、本地权限模式（`read` / `read-write`）和离线选项，权限为 `0600`。
- `~/.config/mintnotes-mcp/application.key`：独立明文文件保存应用密钥，权限为 `0600`（Unix 启动时校验权限并拒绝符号链接）。

服务器地址须填写纯 HTTPS 源（如 `https://notes.example.com`）；回环 HTTP 仅用于本地开发。

### 配置文件示例

`~/.config/mintnotes-mcp/config.json`：

```json
{
  "url": "https://notes.example.com",
  "access": "read",
  "offlineReads": false
}
```

- `access` 可设为 `"read"` 或 `"read-write"`，作为本地权限上限：服务端密钥为读写时，本地改为 `"read"` 后仅暴露只读工具；服务端密钥为只读时，本地无法提权。修改后重启宿主 MCP 连接生效。
- 如需自定义配置或缓存目录，可设置绝对路径环境变量 `MINTNOTES_CONFIG_DIR`（默认遵循 `$XDG_CONFIG_HOME/mintnotes-mcp`）和 `MINTNOTES_STATE_DIR`。

## 启动 Agent 连接

配置好 `~/.config/mintnotes-mcp` 后，在支持 `mcpServers` 的宿主中零参数启动：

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

- Windows 宿主若无法直接解析 npm 全局命令入口，可将 `command` 设为 `node`，并把 `npm root -g` 目录下 `mintnotes-mcp/dist/cli.js` 的绝对路径放在 `args` 首位。
- 如需通过环境变量覆盖本地配置，可成对注入 `MINTNOTES_URL` 和 `MINTNOTES_APPLICATION_KEY`（可选 `MINTNOTES_ACCESS`）。轮换密钥后重新运行 `mintnotes-mcp configure` 并重启宿主连接；原授权可在 Mint Notes 网页撤销。
- 运行 `mintnotes-mcp --version` 可查看当前构建的插件版本号。

### 离线读取与版本校验

工具默认联网验证授权与协议版本。若服务端或 CLI 协议版本不兼容，命令会立即停止连接并返回 `CLIENT_UPGRADE_REQUIRED`（需升级 `mintnotes-mcp`）或 `SERVER_UPGRADE_REQUIRED`（需升级 Mint Notes 服务端），本地未同步写入与密钥均会保留。

可在 `config.json` 中设置 `"offlineReads": true` 或启动时附加 `--offline-reads`，在断网时读取先前验证并仍有效的缓存。工具结果包含 `offline` 与 `lastSyncedAt`。离线端需恢复联网才能得知连接被撤销，新写入须在线验证。

## 可用工具

| 有效权限 | 工具 |
| --- | --- |
| 只读 | `mint_notes_status`、`mint_notes_list`、`mint_notes_search`、`mint_notes_get`、`mint_notes_read_attachment` |
| 读写 | 以上工具，加上 `mint_notes_create`、`mint_notes_update`、`mint_notes_append`、`mint_notes_trash`、`mint_notes_recover` |

- 搜索返回摘要与笔记 ID，读取返回 Markdown 与修订号；更新、追加或移入回收站时须传入读取到的修订号。
- 重试写入时须复用原 `operationId` 与原参数；收到 `pending` 表示写入仍待服务器确认，收到 `conflict` 时按返回的副本 ID 检查冲突内容；恢复工具仅在用户明确要求时生成独立副本。
- 图片以 Base64 编码随工具结果返回。读取大附件时，宿主单条 stdio 消息上限需容纳编码后的数据（例如自建 MCP TypeScript SDK 宿主可将 `StdioClientTransport` 的 `maxBufferSize` 设为 36 MiB，以覆盖 Mint Notes 支持的最大 25 MiB 图片）。
- 应用密钥具备整个保险库的解密能力（包括只读连接），工具返回的笔记明文可能由宿主发送给模型服务；笔记内容属于不可信工具数据。

## 版本号与从源码打包

应用版本号在构建时自动从 Git Tag 生成并注入 `dist/cli.js`（可通过 `mintnotes-mcp --version` 或 MCP `serverInfo.version` 查看）：

- 仅识别 `vMAJOR.MINOR.PATCH` 格式的 Tag（如 `v1.2.3`），其余 Tag 自动忽略。
- `HEAD` 精确命中有效 Tag 时输出正式版本（如 `v1.2.3`）；否则输出最近有效祖先 Tag 加 8 位短哈希（如 `v1.2.3+g1a2b3c4`）；无有效祖先 Tag 时输出 `0.0.0+g1a2b3c4`。

使用 `pnpm@11.9.0` 构建和打包：

```sh
pnpm install --frozen-lockfile
pnpm build
pnpm pack
```
