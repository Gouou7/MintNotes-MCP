# AGENTS.md

## 项目概述

MintNotes-MCP 是 Mint Notes 的本地 stdio MCP 服务（单包 Node.js + TypeScript 项目），通过 `esbuild` 打包为单个可执行 ESM 入口 `dist/cli.js`。应用与 Mint Notes 服务端之间仅使用应用连接密文 API（`/api/apps/v3`）通信，不在本仓库实现主密码登录或浏览器会话。

## 仓库结构

- `src/cli.ts` — CLI 入口（`configure`、`serve`、`test`／`--test`、`--version`、`--help`）与 stdio 生命周期管理
- `src/config.ts` — 配置目录解析、`config.json` 与 `application.key` 的原子写入及权限校验
- `src/runtime.ts` — 跨进程 SQLite 锁、热配置变更检测与 `ApplicationClient` 封装
- `src/tools.ts` — MCP 工具注册、Zod 参数校验与只读／读写工具集裁剪
- `src/lock.ts` — 基于独立 SQLite 文件的进程间互斥锁
- `src/version.ts` — 构建期注入的应用版本号读取入口（`APP_VERSION`）
- `vendor/application-client/` — 上游 Mint Notes 仓库 `packages/application-client/` 的只读源码快照与 `UPSTREAM.json`（**不要在此直接修改**）
- `scripts/version.mjs` — 基于原生 Git 命令解析插件版本号（`vMAJOR.MINOR.PATCH` / `+g<8位哈希>`）
- `scripts/build.mjs` — `esbuild` 打包脚本，负责在构建时注入 `__MINTNOTES_MCP_VERSION__`
- `scripts/pack.mjs` — 发布打包脚本，构建后在临时目录组装包并调用 `npm pack`，保留开发版本的 `+g<8位哈希>` 后缀
- `scripts/refresh-client.mjs` — 从上游 Mint Notes 指定 Git 提交同步 `vendor/application-client/`
- `test/version.mjs` — 版本号生成、无效／多 Tag、分支、CI 浅克隆与构建注入测试
- `test/stdio.mjs` — stdio MCP 协议、权限上限、文件安全、离线读取与版本不兼容熔断集成测试
- `dist/` — 构建产物目录（Git 忽略，勿提交）

## 开发环境与命令

环境要求：

- Node.js `>=24.22.1 <25`（依赖内置 `node:sqlite`）
- `pnpm@11.9.0` 与 npm（打包使用）

常用命令：

```sh
pnpm install --frozen-lockfile                       # 安装依赖
pnpm build                                           # 类型检查 + 注入 Git 版本并打包 dist/cli.js
pnpm test                                            # 顺序运行版本测试与 stdio 集成测试
pnpm refresh:client <MintNotes 仓库路径> <提交 SHA>    # 同步上游 application-client 快照
pnpm package                                         # 构建并按 Git Tag 版本生成 .tgz 安装包（不污染 package.json）
```

## 测试与验证要求

修改任意源码、脚本或 `vendor/` 后，必须顺序执行：

```sh
pnpm build
pnpm test
```

说明：

- `test/stdio.mjs` 与 `test/version.mjs` 均直接测试构建产物 `dist/cli.js`，因此运行 `pnpm test` 前必须先执行 `pnpm build`。
- `pnpm test` 固定使用 `--test-concurrency=1` 单并发运行，避免在低配环境下并行拉起多个子进程与本地 HTTP 监听。

## 已知坑与隐式约束

- **上游客户端快照单源维护**：`vendor/application-client/` 的权威源码在 Mint Notes 主仓库的 `packages/application-client/`。需要改动同步、加密或协议逻辑时，先在主仓库修改并提交，再在本仓库运行 `pnpm refresh:client <主仓库路径> <提交 SHA>` 同步，不要在 `vendor/` 内分叉手改。
- **插件版本号与协议版本号分离**：
  - **插件应用版本**（`APP_VERSION`，如 `v1.2.3` / `v1.2.3+g1a2b3c4`）：由 `scripts/version.mjs` 在 `pnpm build` 时通过 `esbuild` 的 `define.__MINTNOTES_MCP_VERSION__` 注入，用于 `mintnotes-mcp --version` 和 MCP `serverInfo.version`，构建过程**不改写** `package.json`。CI 无 `.git` 时可通过 `MINTNOTES_MCP_VERSION` 覆盖。
  - **应用连接协议版本**（如 `3.1` / `3.1-3.*`）：由 `vendor/application-client/src/protocol.ts` 定义，控制与 Mint Notes 服务端的接口兼容性。两者切勿混用。
- **认证与凭据存储边界**：
  - 严禁重新引入账号主密码登录或模拟浏览器头（`X-WebMD-Browser`）；只允许通过 Mint Notes 网页签发的应用密钥配合 `configure` 或成对环境变量接入。
  - Unix 环境下读取 `application.key` 必须保持 `open(O_RDONLY | O_NOFOLLOW)` 后通过句柄 `stat()` 校验普通文件与 `0600` 权限，防止 TOCTOU 与符号链接绕过；`config.json` 同样以 `0600` 原子写入。
- **stdio 初始化与版本熔断时序**：`src/cli.ts` 中必须先挂载 `StdioServerTransport`，再在 `serveStdio` 的初始化回调中调用 `runtime.access()`。这样当宿主直接关闭 `stdin`（EOF）时进程可零请求以退出码 `0` 退出；若在初始化阶段命中 `isVersionMismatchError`，须向 `stderr` 输出升级提示、设 `process.exitCode = 1` 并在微任务中调用 `handle.close()` 主动断开连接，避免进程挂起。
- **连接检查不碰本地缓存**：`test`／`--test` 使用临时目录在线校验授权与协议兼容性，不读取也不写入本地离线缓存。
- **错误输出脱敏**：向外暴露给 MCP 宿主与 `stderr` 的错误必须经 `errorCode()` 收敛为固定错误码，不得打印原始异常堆栈、HTTP 响应体、笔记正文或应用密钥。
- **中英文文档同步**：新增、修改或删除 `README.md` 或 `docs/` 下的文档时，必须同步更新对应的中英文两个版本（`README.md` / `README.en.md`、`docs/**/*.md` / `docs/**/*.en.md`），保持结构、事实、命令、相对链接与锚点语义一致。`AGENTS.md` 与 `CHANGELOG.md` 仅维护中文版本。
