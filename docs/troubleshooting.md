# 常见问题与排障

[返回项目说明](../README.md) · [配置与运行指南](configuration.md) · [可用工具与调用说明](tools.md) | [English](troubleshooting.en.md)

本文提供 `mintnotes-mcp` 的基础排查流程、常见使用问题与完整错误码对照表。

## 目录

- [基础排查步骤](#基础排查步骤)
- [常见现象排查](#常见现象排查)
- [错误码对照表](#错误码对照表)

---

## 基础排查步骤

遇到连接或启动异常时，先在终端运行以下两条命令：

```sh
mintnotes-mcp --version
mintnotes-mcp test
```

如果终端校验通过，但 Agent 宿主仍然无法连接，请对照宿主日志逐项检查：

- 宿主使用的 Node.js 版本是否满足 `>=24.22.1 <25`。
- 宿主是否能找到 `mintnotes-mcp` 可执行文件路径。
- 宿主进程中的 `MINTNOTES_CONFIG_DIR`、`MINTNOTES_STATE_DIR` 是否与终端一致。
- 宿主是否注入了 `MINTNOTES_URL`、`MINTNOTES_APPLICATION_KEY` 或 `MINTNOTES_ACCESS`，覆盖了配置文件。

---

## 常见现象排查

### 找不到 `mintnotes-mcp` 或宿主无法启动全局命令

- 确认 npm 全局命令目录在 `PATH` 中。
- 若宿主无法解析全局命令（包括部分无法直接运行 npm shim 的 Windows 宿主），可在宿主配置中将 `command` 设为 Node.js 的绝对路径，并将 `args` 设为 `npm root -g` 目录下 `mintnotes-mcp/dist/cli.js` 的绝对路径和 `"serve"`。

### 只能读取，宿主看不到写入工具

- 运行 `mintnotes-mcp test` 查看输出的有效权限。
- 核对 Mint Notes 网页端「设置 → 应用连接」中的授权级别，以及本地 `config.json` 中的 `access` 或环境变量 `MINTNOTES_ACCESS`。
- 有效权限取两者中较低的一项；更新配置后请重启宿主中的 MCP 连接。

### 执行 `test` 提示未知命令或参数错误

- 从 `v0.2.0` 标签构建的 CLI 尚未包含 `test` 子命令。
- 运行 `mintnotes-mcp --help` 确认当前版本是否支持 `test`，需要时安装较新的构建。

### 修改配置或轮换密钥后调用失败

- 运行中的 `serve` 进程检测到 `config.json`、`application.key` 或离线开关变化后，会返回 `CONFIG_CHANGED` 拒绝继续使用旧配置。
- 在宿主中重启 MCP 连接即可加载最新配置。

---

## 错误码对照表

| 错误码 | 原因与处理建议 |
| --- | --- |
| `CONFIG_UNAVAILABLE` | 无法读取配置目录中的 `config.json` 或 `application.key`。检查实际配置目录，必要时在同一目录设置下重新运行 `configure`。 |
| `INVALID_CONFIG` | `config.json` 格式无效或缺少合法 `url`、`offlineReads` 字段。修正文件或重新运行 `configure`。 |
| `INVALID_CONFIG_DIR` | `MINTNOTES_CONFIG_DIR` 不是绝对路径。请改为绝对路径或取消设置。 |
| `INVALID_STATE_DIR` | `MINTNOTES_STATE_DIR` 不是绝对路径。请改为绝对路径或取消设置。 |
| `INSECURE_KEY_PERMISSIONS` | Unix 下 `application.key` 不是普通文件、为符号链接，或权限对同组／其他用户可见。将其权限设为 `0600`；若为符号链接请重新生成配置。 |
| `ENV_PAIR_REQUIRED` | 仅设置了 `MINTNOTES_URL` 或 `MINTNOTES_APPLICATION_KEY` 其中一个。请同时提供两者，或同时移除以改用配置文件。 |
| `TTY_REQUIRED` | `configure` 在非交互式终端中运行。请在交互式终端执行该命令。 |
| `INVALID_SERVER_URL` | 服务器地址不符合要求。请使用 HTTPS 源（本地开发可用回环 HTTP），并移除子路径、查询参数和片段。 |
| `NETWORK_UNAVAILABLE` | 无法访问 Mint Notes 服务端。确认宿主网络可达，检查服务状态、DNS、TLS 证书与反向代理；应用 API 请求不能依赖重定向。 |
| `INVALID_APPLICATION_KEY` | 应用密钥格式无效。请确认完整粘贴了网页端签发的密钥。 |
| `APPLICATION_INVALID` | 服务端不认可当前连接凭据。检查服务器地址与所用密钥是否匹配。 |
| `APPLICATION_REVOKED` | 应用连接已在网页端撤销。请重新签发密钥，并更新本地配置或宿主环境变量。 |
| `APPLICATION_EXPIRED` | 应用连接已过期或超过闲置有效期。请重新签发密钥并更新配置。 |
| `CLIENT_UPGRADE_REQUIRED`、`PROTOCOL_UPGRADE_REQUIRED` | 当前 MCP 客户端与服务端协议不兼容。请升级 MintNotes-MCP，保留配置与状态目录中的密钥和待同步写入。 |
| `SERVER_UPGRADE_REQUIRED` | 服务端应用连接协议版本过低。请升级 Mint Notes 服务端，保留配置与状态目录中的密钥和待同步写入。 |
| `OFFLINE_CACHE_MISSING` | 离线模式下本地没有所请求的缓存数据。恢复联网并完成同步或读取后再尝试离线读取。 |
| `OFFLINE_WRITE_DISABLED` | 离线状态下不支持新写入。请恢复联网后重试。 |
| `LOCAL_READ_ONLY` | 本地配置将连接限制为只读，拒绝写入调用。确认是否需要读写权限，调整 `access` / `MINTNOTES_ACCESS` 并重启连接。 |
| `CONFIG_CHANGED` | 服务启动后配置文件或密钥发生变更。请重启宿主中的 MCP 连接。 |
| `FOLDER_PREVIEW_CHANGED`、`FOLDER_STATE_CHANGED` | 目录状态、成员或修订号已变。先查询实际进度，再重新预览和确认。 |
| `FOLDER_PENDING` | 目录中有待同步写入，或存在重叠的文件夹操作。用 `mint_notes_status` 核对并处理原操作。 |
| `FOLDER_NOT_FOUND`、`FOLDER_CYCLE`、`NAME_CONFLICT` | 核对当前父级、同级名称和修订号。恢复应先处理失效的父链或重名。 |
| `SYNC_EPOCH_CHANGED` | 服务端已切换同步世代。核对实际目录和已完成项，再重新预览需要的操作。 |
| `CACHE_VERSION_UNSUPPORTED` | 本地状态目录曾被较新版客户端打开。请使用支持该缓存版本的 MCP，保留原状态目录以续跑待处理操作。 |
