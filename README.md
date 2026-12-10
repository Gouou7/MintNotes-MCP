# MintNotes-MCP

MintNotes-MCP 是 Mint Notes 的本地 stdio MCP 服务。Agent 宿主启动 CLI，CLI 通过 HTTPS 连接 Mint Notes，在本地解密、搜索和编辑笔记。需要 Node.js `>=24.22.1 <25`，支持 Windows、macOS 和 Linux。

## 安装和授权

1. 在 Mint Notes 网页解锁保险库，从「设置 → 设备与连接 → 应用连接」为 Agent 宿主新建应用连接，选择只读或读写，复制一次性显示的应用密钥。
2. 下载 CLI 的 `.tgz` 安装包，或从源码构建。在 Windows PowerShell、macOS 或 Linux 终端运行以下命令安装并录入凭据。将文件名换成实际版本。

```sh
npm install -g ./mint-notes-mcp-0.1.0.tgz
mint-notes-mcp configure --profile personal
```

服务器地址填写纯 HTTPS 源，例如 `https://notes.example.com`。回环 HTTP 仅用于本地开发。密钥录入时隐藏，验证通过后存入 Windows 凭据管理器、macOS 钥匙串或 Linux Secret Service（如 GNOME Keyring 或 KWallet）。

## 启动 Agent 连接

在使用 `mcpServers` 的宿主中添加以下配置。其他宿主可使用相同的命令与参数。

```json
{
  "mcpServers": {
    "mint-notes": {
      "command": "mint-notes-mcp",
      "args": ["serve", "--profile", "personal"]
    }
  }
}
```

若 Windows 宿主直接启动进程且无法解析 npm 的命令入口，可改用 `node` 作为命令，将 `npm root -g` 所显示目录下的 `mint-notes-mcp/dist/cli.js` 绝对路径放在参数首位。

无桌面环境使用 `mint-notes-mcp serve`，并通过宿主的密钥配置成对注入 `MINTNOTES_URL` 和 `MINTNOTES_APPLICATION_KEY`。指定 `--profile` 时始终读取该配置的地址与系统凭据。轮换密钥后重新运行 `configure`，再重启宿主的 MCP 连接；原授权可在 Mint Notes 网页撤销。

如需自定义本机配置与密文缓存目录，给配置命令和宿主设置同一个绝对路径 `MINTNOTES_STATE_DIR`。

工具默认联网验证授权。启动时可附加 `--offline-reads`，在断网时读取先前验证并仍有效的缓存。工具结果包含 `offline` 和 `lastSyncedAt`。离线端需恢复联网才能得知连接被撤销，新写入须在线验证。

## 可用工具

| 应用连接 | 工具 |
| --- | --- |
| 只读 | `mint_notes_status`、`mint_notes_list`、`mint_notes_search`、`mint_notes_get`、`mint_notes_read_attachment` |
| 读写 | 以上工具，加上 `mint_notes_create`、`mint_notes_update`、`mint_notes_append`、`mint_notes_trash` 和 `mint_notes_recover` |

搜索返回摘要和笔记 ID，读取返回 Markdown 和修订号。更新、追加或移入回收站时传入读取到的修订号。重试写入时应重用原 `operationId` 和原参数。收到 `pending` 表示写入仍待服务器确认，收到 `conflict` 时根据返回的副本 ID 检查冲突内容。恢复工具按用户明确要求生成独立副本。

图片以 Base64 编码随工具结果返回。读取大附件时，宿主的单条 stdio 消息上限需要容纳编码后的数据。例如使用 MCP TypeScript SDK 自建宿主时，可把 `StdioClientTransport` 的 `maxBufferSize` 设为 36 MiB，以读取 Mint Notes 支持的最大 25 MiB 图片。

应用密钥具备整个保险库的解密能力，包括只读应用连接。工具返回的笔记明文可能由 Agent 宿主发送给模型服务。应用密钥应由宿主配置，笔记内容属于工具数据。

## 从源码打包

子仓库含构建所需的共享客户端快照。用 pnpm 11.9.0 构建和打包。

```sh
pnpm install --frozen-lockfile
pnpm build
pnpm pack
```

维护者可用 `pnpm refresh:client <MintNotes 仓库路径> <提交 SHA>` 更新共享客户端。命令从该 Git 提交复制构建所需的源码和许可证，来源记录在 `vendor/application-client/UPSTREAM.json`。
