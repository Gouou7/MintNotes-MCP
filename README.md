<div align="center">
  <h1>MintNotes-MCP</h1>
  <p><strong>Mint Notes 的本地 stdio MCP 服务，通过独立应用密钥实现端到端加密接入。</strong></p>

  <p>
    <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-00C387?style=flat-square" alt="License: MIT" /></a>
    <a href="https://github.com/Gouou7/MintNotes-MCP/releases"><img src="https://img.shields.io/github/v/release/Gouou7/MintNotes-MCP?style=flat-square&logo=github&logoColor=white&label=Release&color=2496ED" alt="Release" /></a>
    <a href="package.json"><img src="https://img.shields.io/badge/Node.js-24%20LTS-339933?style=flat-square&logo=nodedotjs&logoColor=white" alt="Node.js 24 LTS" /></a>
    <img src="https://img.shields.io/badge/Protocol-3.1-0F766E?style=flat-square" alt="Protocol 3.1" />
  </p>

  <p>
    <strong>简体中文</strong> · <a href="README.en.md">English</a>
  </p>

  <p>
    <a href="#核心特性">核心特性</a> ·
    <a href="#快速开始">快速开始</a> ·
    <a href="#安全须知">安全须知</a> ·
    <a href="#文档导航">文档导航</a> ·
    <a href="https://github.com/Gouou7/MintNotes-MCP/issues">反馈问题</a>
  </p>
</div>

MintNotes-MCP 以本地 `mintnotes-mcp` CLI 形式运行，由 Agent 宿主通过 stdio 启动。服务使用 [Mint Notes](https://github.com/Gouou7/MintNotes) 网页端签发的独立应用密钥访问密文接口，在本机完成解密与操作，不接触账号主密码。

## 核心特性

- **独立应用密钥接入**：使用 Mint Notes「应用连接」签发的一次性展示密钥认证与解封，有效期内可复用，可随时在网页端撤销。
- **笔记、目录与附件操作**：支持笔记检索、读取、创建、更新、追加与回收，文件夹管理及整树回收／恢复，以及图片附件读取，详见[可用工具与调用说明](docs/tools.md)。
- **权限上限控制**：支持服务端只读／读写授权，并可在本地将读写密钥进一步限制为只读模式。
- **端到端加密缓存与可靠写入**：本地 SQLite 仅存密文与操作回执，支持可选离线读取、幂等写入与冲突副本保留。
- **双向协议版本校验**：启动与每次在线调用均校验应用连接协议版本（当前支持 `3.1-3.*`），不兼容时立即熔断并保留本地待同步数据与密钥。

## 快速开始

需要 Node.js `>=24.22.1 <25` 和 npm（支持 macOS、Linux、Windows），以及支持应用连接协议 `3.1-3.*` 的 Mint Notes 服务端（已验证 `v1.0.0`）。

### 1. 安装 CLI

从 [GitHub Releases](https://github.com/Gouou7/MintNotes-MCP/releases) 下载 `.tgz` 安装包（若需自行构建，见[从源码构建](docs/configuration.md#从源码构建)），在安装包所在目录执行以下命令并将示例文件名替换为实际文件：

```sh
node --version
npm install -g "./mintnotes-mcp-0.3.0.tgz"
mintnotes-mcp --version
```

### 2. 配置并验证连接

在 Mint Notes 网页端「设置 → 应用连接」新建连接并选择权限与有效期，然后在交互式终端中配置并验证（需要编辑笔记时将 `--access read` 改为 `--access read-write`）：

```sh
mintnotes-mcp configure --url https://notes.example.com --access read
mintnotes-mcp test
```

按提示粘贴应用密钥（输入隐藏），校验通过后即输出有效权限并保存配置。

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

> [!NOTE]
> 服务器地址请填写 HTTPS 源（不含子路径、查询参数或片段）；回环 HTTP 仅用于本地开发。

如需了解环境变量模式、宿主配置变体、离线读取、密钥轮换或目录覆盖，请阅读[配置与运行指南](docs/configuration.md)。

## 安全须知

- **妥善保管应用密钥**：密钥以明文保存在本地 `application.key`，文件位置与权限校验见[目录与文件布局](docs/configuration.md#目录与文件布局)；请勿将密钥写入命令参数或提交到仓库。
- **密钥具备完整解密能力**：即使只读连接也可解密整个保险库；工具返回的明文可能发送给模型服务，且笔记内容属于不可信工具数据，详见[数据安全提示](docs/tools.md#数据安全提示)。
- **离线缓存与变更生效**：[离线读取](docs/configuration.md#离线读取)仅返回此前已同步且授权仍有效的本地缓存，连接撤销需恢复联网后生效；轮换密钥或变更权限后需重启宿主连接。

## 技术栈

| 层级 | 核心技术 |
| --- | --- |
| 运行环境 | Node.js `>=24.22.1 <25`（内置 `node:sqlite`），支持 macOS、Linux、Windows |
| MCP 服务 | TypeScript、`@modelcontextprotocol/server`、Zod |
| 协议与构建 | 应用连接协议 `3.1`（`/api/apps/v3`）、`esbuild` 单文件 ESM 打包 |

## 文档导航

| 文档 | 说明 |
| --- | --- |
| [配置与运行指南](docs/configuration.md) | CLI 命令、宿主配置、目录布局、配置文件、环境变量模式、离线读取、密钥轮换与源码构建 |
| [可用工具与调用说明](docs/tools.md) | 只读／读写工具清单、参数约束、修订号与幂等写入、文件夹回收站与附件读取 |
| [常见问题与排障](docs/troubleshooting.md) | 基础排查流程、常见现象与完整错误码对照表 |
| [变更日志](CHANGELOG.md) | 各版本的新增功能、调整与安全变更记录 |

## 常见问题

<details>
<summary>宿主找不到 mintnotes-mcp 或无法启动全局命令怎么办？</summary>

确认 npm 全局命令目录在 `PATH` 中，或按[Agent 宿主配置](docs/configuration.md#agent-宿主配置)改为 Node.js 绝对路径直接启动 `dist/cli.js`。

</details>

<details>
<summary>为什么宿主里看不到写入工具？</summary>

运行 `mintnotes-mcp test` 查看有效权限。有效权限取本地 `access` / `MINTNOTES_ACCESS` 与服务端授权中较低的一项；修改后需重启宿主连接。

</details>

<details>
<summary>提示需要升级客户端或服务端怎么办？</summary>

`CLIENT_UPGRADE_REQUIRED` 与 `PROTOCOL_UPGRADE_REQUIRED` 需升级 MintNotes-MCP，`SERVER_UPGRADE_REQUIRED` 需升级 Mint Notes 服务端。升级期间请保留配置与状态目录中的密钥和待同步写入。

</details>

更多现象与完整错误码请参阅[常见问题与排障](docs/troubleshooting.md)。

## 开源许可

MintNotes-MCP 基于 [MIT 许可证](LICENSE) 开源。
