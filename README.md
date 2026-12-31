<div align="center">
  <h1>MintNotes-MCP</h1>
  <p><strong>Mint Notes 的本地 stdio MCP 服务，通过独立应用密钥实现端到端加密接入</strong></p>

  <p>
    <a href="https://github.com/Gouou7/MintNotes-MCP/releases"><img src="https://img.shields.io/github/v/release/Gouou7/MintNotes-MCP?style=flat-square&color=00C387" alt="Release" /></a>
    <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-00C387?style=flat-square" alt="License: MIT" /></a>
    <img src="https://img.shields.io/badge/Node.js-24%20LTS-339933?style=flat-square&logo=nodedotjs&logoColor=white" alt="Node.js 24 LTS" />
    <img src="https://img.shields.io/badge/Protocol-3.1-0F766E?style=flat-square" alt="Protocol 3.1" />
  </p>

  <p>
    <a href="#核心特性">核心特性</a> ·
    <a href="#快速开始">快速开始</a> ·
    <a href="#安全须知">安全须知</a> ·
    <a href="#文档导航">文档导航</a> ·
    <a href="https://github.com/Gouou7/MintNotes-MCP/issues">反馈问题</a>
  </p>
</div>

Agent 宿主通过 stdio 启动 `mintnotes-mcp` CLI。CLI 使用 [Mint Notes](https://github.com/Gouou7/MintNotes) 网页端签发的独立应用连接密钥与服务端通信，在本机完成解密、检索、读取和编辑。

## 核心特性

- **应用密钥接入**：使用 Mint Notes「应用连接」签发的独立密钥认证与解封，网页仅在签发时展示一次，连接有效期间可重复使用。
- **双向协议版本校验**：启动与每次在线调用均校验协议版本（当前支持 `3.1-3.*`），不兼容时立即熔断并保留本地待同步数据与密钥。
- **权限上限控制**：支持服务端只读／读写授权，并可在本地配置或环境变量中将读写密钥限制为只读模式。
- **端到端加密缓存与重试**：本地 SQLite 仅存密文与操作回执，支持可选离线读取、幂等写入与冲突副本保留。

## 快速开始

需要 Node.js `>=24.22.1 <25` 和 npm（支持 macOS、Linux、Windows）；Mint Notes 服务端需支持应用连接协议 `3.1-3.*`（已验证 `v1.0.0`）。

### 1. 安装 CLI

从 [GitHub Releases](https://github.com/Gouou7/MintNotes-MCP/releases) 下载 `.tgz` 安装包（若所需版本没有附件，请[从源码构建](docs/configuration.md#从源码构建)），在安装包所在目录执行以下命令并将示例文件名替换为实际文件：

```sh
node --version
npm install -g "./mintnotes-mcp-0.2.0.tgz"
mintnotes-mcp --version
```

### 2. 配置应用连接密钥

1. 联网打开并解锁 Mint Notes，在「设置 → 应用连接」新建连接，选择权限与有效期。
2. 在交互式终端执行命令，并将示例地址替换为你的服务器地址（需要编辑笔记时改为 `--access read-write`）：

   ```sh
   mintnotes-mcp configure --url https://notes.example.com --access read
   ```

3. 按提示粘贴应用密钥（输入隐藏），在线校验通过后自动保存配置。

### 3. 在 Agent 宿主中启用

在支持 `mcpServers` 的宿主中添加以下配置并重启 MCP 连接：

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

### 4. 检查连接

```sh
mintnotes-mcp test
```

也可使用 `mintnotes-mcp --test`。命令会在临时目录在线验证授权与协议，成功时输出有效权限。

> [!NOTE]
> - 服务器地址请填写 HTTPS 源（如 `https://notes.example.com`），不含路径、查询参数或片段；回环 HTTP 仅用于本地开发。
> - 环境变量模式、离线读取、密钥轮换与目录覆盖见[配置与运行指南](docs/configuration.md)。

## 安全须知

- **保护应用密钥**：`configure` 会将密钥明文存入 `application.key`（Unix 下以 `0600` 写入并拒绝符号链接及其他用户可访问的文件），请勿将密钥写入命令参数或提交到仓库。
- **密钥具备完整解密能力**：即使是只读连接，应用密钥也能解密整个保险库；工具返回的笔记明文可能由宿主发送给模型服务，且笔记内容属于不可信工具数据。
- **离线缓存与撤销延迟**：离线读取仅返回此前已同步且授权仍有效的本地缓存，连接撤销需恢复联网后才生效；轮换密钥或变更权限后需重启宿主连接。

## 技术栈

| 层级 | 核心技术 |
| --- | --- |
| 运行环境 | Node.js `>=24.22.1 <25`（内置 `node:sqlite`），支持 macOS、Linux、Windows |
| MCP 服务 | TypeScript、`@modelcontextprotocol/server`、Zod |
| 协议与构建 | 应用连接协议 `3.1`（`/api/apps/v3`）、`esbuild` 单文件 ESM 打包 |

## 文档导航

| 文档 | 说明 |
| --- | --- |
| [配置与运行指南](docs/configuration.md) | CLI 命令、目录布局、配置文件、环境变量模式、离线读取、密钥轮换与源码构建 |
| [可用工具与调用说明](docs/tools.md) | 只读／读写工具清单、参数约束、修订号与幂等写入、附件缓冲区与安全提示 |
| [常见问题与排障](docs/troubleshooting.md) | 基础排查流程、常见现象与完整错误码对照表 |
| [变更日志](CHANGELOG.md) | 各版本的新增功能、调整与安全变更记录 |

## 常见问题

<details>
<summary>宿主找不到 mintnotes-mcp 或无法启动全局命令怎么办？</summary>

确认 npm 全局命令目录在 `PATH` 中，或在宿主配置中将 `command` 设为 Node.js 绝对路径，`args` 依次填入 `npm root -g` 下 `mintnotes-mcp/dist/cli.js` 的绝对路径和 `serve`。

</details>

<details>
<summary>为什么宿主里看不到写入工具？</summary>

执行 `mintnotes-mcp test` 查看有效权限。有效权限取本地 `access` / `MINTNOTES_ACCESS` 与服务端授权中较低的一项；调整配置后需重启宿主 MCP 连接。

</details>

<details>
<summary>提示需要升级客户端或服务端怎么办？</summary>

`CLIENT_UPGRADE_REQUIRED` 与 `PROTOCOL_UPGRADE_REQUIRED` 需升级 MintNotes-MCP；`SERVER_UPGRADE_REQUIRED` 需升级 Mint Notes 服务端。升级期间请保留配置与状态目录中的密钥和待同步写入。

</details>

更多现象与完整错误码请参阅[常见问题与排障](docs/troubleshooting.md)。

## 开源许可

MintNotes-MCP 基于 [MIT 许可证](LICENSE) 开源。
