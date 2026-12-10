# MintNotes-MCP

MintNotes-MCP 是 Mint Notes 的本地 stdio MCP 服务。Agent 宿主启动 CLI，CLI 通过 HTTPS 连接 Mint Notes，在本地解密、搜索和编辑笔记。需要 Node.js `>=24.22.1 <25`，支持 Windows、macOS 和 Linux。

## 安装和登录

1. 下载 CLI 的 `.tgz` 安装包，或从源码构建并全局安装：

```sh
npm install -g ./mintnotes-mcp-0.1.0.tgz
```

2. 运行登录命令，在终端直接连接服务器并签发应用密钥：

```sh
mintnotes-mcp login --url https://notes.example.com --access read-write
```

命令会提示输入账号和密码，在本地通过 Argon2id 解锁保险库并向服务器注册应用连接，完成后自动注销临时登录会话，并将配置和密钥写入 `~/.config/mintnotes-mcp`：

- `~/.config/mintnotes-mcp/config.json`：保存服务器地址、本地权限模式（`read` / `read-write`）和离线选项。
- `~/.config/mintnotes-mcp/application.key`：独立明文文件保存应用密钥，权限为 `0600`（Unix 启动时会校验权限）。

也可以在 Mint Notes 网页「设置 → 设备与连接 → 应用连接」手动创建密钥，再用 `mintnotes-mcp configure` 录入到同一目录。服务器地址填写纯 HTTPS 源，例如 `https://notes.example.com`；回环 HTTP 仅用于本地开发。

## 配置文件

`~/.config/mintnotes-mcp/config.json` 示例：

```json
{
  "url": "https://notes.example.com",
  "access": "read",
  "offlineReads": false
}
```

- `access` 可设为 `"read"`（只读）或 `"read-write"`（读写），作为本地权限上限：若服务端密钥为读写，将本地改为 `"read"` 后只暴露只读工具；若服务端密钥本身为只读，本地无法提权。修改配置后重启宿主 MCP 连接即可生效。
- 如需自定义配置目录或缓存目录，可分别设置绝对路径环境变量 `MINTNOTES_CONFIG_DIR`（默认遵循 `$XDG_CONFIG_HOME/mintnotes-mcp`，即 `~/.config/mintnotes-mcp`）和 `MINTNOTES_STATE_DIR`。

## 启动 Agent 连接

配置好 `~/.config/mintnotes-mcp` 后，在支持 `mcpServers` 的宿主中直接零参数启动即可：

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

若 Windows 宿主直接启动进程且无法解析 npm 的命令入口，可改用 `node` 作为命令，将 `npm root -g` 所显示目录下的 `mintnotes-mcp/dist/cli.js` 绝对路径放在参数首位。

如需通过环境变量覆盖本地配置，可成对注入 `MINTNOTES_URL` 和 `MINTNOTES_APPLICATION_KEY`（可选 `MINTNOTES_ACCESS`）。轮换密钥后重新运行 `mintnotes-mcp login` 或 `configure`，再重启宿主的 MCP 连接；原授权可在 Mint Notes 网页撤销。

工具默认联网验证授权。可在 `config.json` 中设置 `"offlineReads": true` 或启动时附加 `--offline-reads`，在断网时读取先前验证并仍有效的缓存。工具结果包含 `offline` 和 `lastSyncedAt`。离线端需恢复联网才能得知连接被撤销，新写入须在线验证。

## 可用工具

| 应用连接 | 工具 |
| --- | --- |
| 只读 | `mint_notes_status`、`mint_notes_list`、`mint_notes_search`、`mint_notes_get`、`mint_notes_read_attachment` |
| 读写 | 以上工具，加上 `mint_notes_create`、`mint_notes_update`、`mint_notes_append`、`mint_notes_trash` 和 `mint_notes_recover` |

搜索返回摘要和笔记 ID，读取返回 Markdown 和修订号。更新、追加或移入回收站时传入读取到的修订号。重试写入时应重用原 `operationId` 和原参数。收到 `pending` 表示写入仍待服务器确认，收到 `conflict` 时根据返回的副本 ID 检查冲突内容。恢复工具按用户明确要求生成独立副本。

图片以 Base64 编码随工具结果返回。读取大附件时，宿主的单条 stdio 消息上限需要容纳编码后的数据。例如使用 MCP TypeScript SDK 自建宿主时，可把 `StdioClientTransport` 的 `maxBufferSize` 设为 36 MiB，以读取 Mint Notes 支持的最大 25 MiB 图片。

应用密钥具备整个保险库的解密能力，包括只读应用连接。工具返回的笔记明文可能由 Agent 宿主发送给模型服务。应用密钥应妥善保管，笔记内容属于工具数据。

## 从源码打包

子仓库含构建所需的共享客户端快照。用 pnpm 11.9.0 构建和打包。

```sh
pnpm install --frozen-lockfile
pnpm build
pnpm pack
```

维护者可用 `pnpm refresh:client <MintNotes 仓库路径> <提交 SHA>` 更新共享客户端。命令从该 Git 提交复制构建所需的源码和许可证，来源记录在 `vendor/application-client/UPSTREAM.json`。
