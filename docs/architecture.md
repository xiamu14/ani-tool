# 架构与目录设计

本文档定义本工具（跨 Agent 的有状态能力与凭证管理工具）的通用架构、模块边界、代码目录结构、运行时数据目录及分阶段演进路线。

## 1. 目标、职责边界与核心定位

解决多 Agent 生态（Claude Code、Antigravity / AGY、Codex、ChatGPT、Cursor 及自研 Agent）中普遍存在的三个割裂问题：

1. **MCP 重复配置与上下文爆炸**：每个 Agent 各自维护 `mcp.json`，启动时全量注入几十上百个 Tool Schema。
2. **登录态与 Token 碎片化**：OAuth Token、API Key、自定义 Secret 散落在不同项目的 `.env` 或不同 Agent 配置里，无法共享、并发刷新易互踢、易泄露给 LLM 上下文。
3. **能力孤岛与重复造轮子**：本地修改的 Skill 停留在单机单 Agent；缺乏官方 MCP 的外部 HTTP API 每次会话都要重新手写鉴权、重试与缓存逻辑。

### 清晰的职责边界（本工具 vs. Agent）

| 维度 | 本工具职责（管理与代理层） | Agent 职责（推理与执行层） |
| :--- | :--- | :--- |
| **能力与状态管理** | 统一管理 Skill、MCP、HTTP API 的注册、发现、版本同步与跨端投影 | 按需检索与选用能力 |
| **凭证与缓存** | 托管 Keychain / OAuth 刷新锁、维护 MCP 热连接池与三层响应缓存 | 永远不接触明文密钥，仅通过逻辑标识调用 |
| **Code-Mode 协作** | 根据已注册 Schema 自动生成强类型本地客户端/SDK Stub，并通过 Daemon RPC 代理真实请求 | **在 Agent 自己的执行环境中编写并运行编排代码**（通过生成的客户端或 CLI 发起调用） |

> **关键约束**：本工具**不承担代码执行器或脚本沙箱职责**；写代码与执行代码完全归属各 Agent 自身。

### 核心设计原则

- **Agent-First（面向多 Agent 共享，而非让人背命令）**：CLI 保留完整清晰的命令面供脚本与调试使用，但**默认交互范式是用户在任意 Agent 中用自然语言提需求，由 Agent 自动发现并调用本工具完成**。因此所有命令必须满足：非 TTY 自动输出紧凑 JSON、零阻塞交互菜单、自带 `--help` 自描述、报错携带可执行的 `hint` 供 Agent 自动纠错。
- **安装即初始化（一步到位）**：安装过程自动初始化运行时目录并自动探测本机已安装的 Agent 完成接入，无需用户手工分步配置。
- **完全动态泛化，零业务固化**：只提供通用协议与管理原语（Auth Vault、三层缓存、MCP 托管、通用 HTTP/OpenAPI 连接器、动态类型 Stub 生成、Skill 统一索引与进化），**不内置也不固化任何具体业务脚本、具体第三方服务或特定本机路径**。
- **一核・三态・两入口**：单一懒启动本地 Daemon 托管连接、凭据与缓存；同时提供 **CLI 零配置入口**（给带终端的 Agent）和 **单入口 Ultra-MCP 网关**（给无终端的纯 MCP 客户端）。
- **深模块与窄接口（Deep Modules）**：复杂细节（连接池、OAuth 刷新锁、三层缓存、类型声明生成、跨端投影）全部下沉到各自领域模块内部，对外只暴露极简命令式接口。
- **严格单向依赖（Acyclic DAG）**：`entry (cli / gateway / daemon)` → `domain (skills / mcp / connectors / discovery)` → `infra (vault / cache / storage)` → `shared`，禁止循环依赖与跨层网状调用。
- **技术栈与工程约束**：TypeScript + Bun（内置 `bun:sqlite`，支持 `bun build --compile` 产单二进制）；通用文件/类/变量按职责命名；单文件控制在 200 行以内（硬上限 500 行）。

---

## 2. 系统总体架构

```mermaid
flowchart TB
    subgraph Agents["外部 Agent（负责写代码与执行）"]
        A1["带终端 Agent<br/>(Claude Code / AGY / Codex / Cursor / 自研 Agent)"]
        A2["纯 MCP 客户端<br/>(ChatGPT / Claude Desktop)"]
    end

    subgraph Entry["Layer 3: 入口与传输层"]
        CLI["CLI 入口<br/>(零配置管理与单次调用)"]
        GW["Ultra-MCP 网关<br/>(仅暴露 4 个元工具)"]
        DM["Local Daemon<br/>(UDS 懒启动 / 空闲回收)"]
    end

    subgraph Domain["Layer 2: 领域深模块"]
        IDX["Unified Discovery & Codegen<br/>(统一检索 + 动态强类型 Stub 生成)"]
        SK["Skill Registry<br/>(多源纳管 / 跨端投影 / 受控自进化)"]
        MCP["MCP Pool & Installer<br/>(单命令安装 / 热连接池 / Schema 自省)"]
        CON["Generic HTTP Connector<br/>(动态 OpenAPI / Schema 驱动调用)"]
    end

    subgraph Infra["Layer 1: 基础设施与状态层"]
        VAULT["Auth & Token Vault<br/>(OS Keychain / 加密库 / OAuth 刷新锁)"]
        CACHE["3-Layer Response Cache<br/>(TTL / 终态永久缓存 / 幂等去重)"]
        DB["SQLite State Store<br/>(bun:sqlite 索引 / KV / 反馈日志)"]
    end

    A1 --> CLI
    A1 -. "import 生成的薄客户端直连 RPC" .-> DM
    A2 --> GW
    CLI --> DM
    GW --> DM
    DM --> IDX
    DM --> SK
    DM --> MCP
    DM --> CON
    MCP --> VAULT
    CON --> VAULT
    CON --> CACHE
    MCP --> CACHE
    IDX --> DB
    SK --> DB
    CACHE --> DB
```

---

## 3. 代码仓库目录设计

所有文件严格按**功能职责**命名，避免浅层透传文件，每个模块通过单一 `index.ts` 暴露窄公开契约。

```text
ani-tool/
├── AGENTS.md                         # 仓库开发与工具链约束
├── package.json                      # Bun 脚本、依赖与 bin 入口定义
├── bun.lock                          # Bun 唯一锁文件
├── tsconfig.json                     # 严格 TypeScript 配置
├── docs/
│   └── architecture.md               # 本文档：架构与目录设计
├── src/
│   ├── main.ts                       # 唯一可执行入口（装配与分发）
│   │
│   ├── shared/                       # [Layer 0] 纯类型、错误与路径约定（零 IO）
│   │   ├── errors.ts                 # 统一结构化错误码（Auth / Cache / Protocol / Config）
│   │   ├── paths.ts                  # 运行时目录与 XDG/Home 路径解析
│   │   ├── types.ts                  # 跨模块核心契约（CapabilityDescriptor / SkillMeta / AuthRef）
│   │   └── config.ts                 # 全局配置 Schema 与默认值加载
│   │
│   ├── storage/                      # [Layer 1] 持久化原语
│   │   ├── database.ts               # bun:sqlite 连接管理与轻量 Schema 迁移
│   │   └── kv-store.ts               # 跨会话/跨 Agent 命名空间 KV 存储
│   │
│   ├── vault/                        # [Layer 1] 凭证托管与登录态管理
│   │   ├── index.ts                  # 对外窄入口：getSecret / setSecret / resolveAuthHeader
│   │   ├── keychain.ts               # 系统 Keychain（macOS security / Linux secret-tool）封装
│   │   ├── encrypted-file.ts         # 无 Keychain 环境下的加密文件 Vault 兜底
│   │   └── oauth-manager.ts          # OAuth 2.1 登录流、Token 换取与集中刷新互斥锁
│   │
│   ├── cache/                        # [Layer 1] 统一响应缓存层
│   │   ├── index.ts                  # 缓存读写门面（按 service / endpoint / params 键控）
│   │   ├── policy.ts                 # 三层策略：TTL 缓存、终态永久缓存、写操作幂等去重
│   │   └── store.ts                  # SQLite 缓存表读写与过期清理
│   │
│   ├── skills/                       # [Layer 2] Skill 动态多源管理、跨端投影与自进化
│   │   ├── index.ts                  # 对外窄入口：source / list / search / read / sync / link / evolve
│   │   ├── registry.ts               # 动态多源发现（任意本地路径 / Git 仓库）、Frontmatter 解析
│   │   ├── projector.ts              # 跨 Agent 目录投影（软链/同步适配器）
│   │   ├── feedback.ts               # 使用轨迹与修正反馈采集
│   │   └── evolution.ts              # 基于反馈生成 Unified Diff 提案与人工审核合入
│   │
│   ├── mcp/                          # [Layer 2] MCP 单命令安装与连接池
│   │   ├── index.ts                  # 对外窄入口：install / remove / list / call / introspect
│   │   ├── installer.ts              # 一键安装（stdio / Streamable HTTP / SSE）与认证引导
│   │   ├── pool.ts                   # 常驻热连接池、健康探活与空闲连接回收
│   │   └── client.ts                 # MCP 协议客户端适配与工具 Schema 归一化
│   │
│   ├── connectors/                   # [Layer 2] 通用声明式 HTTP/OpenAPI 连接器
│   │   ├── index.ts                  # 对外窄入口：register / remove / list / describe / call
│   │   ├── spec-loader.ts            # 动态解析 OpenAPI 3.x / JSON Schema / 轻量 HTTP 描述文件
│   │   └── http-executor.ts          # 通用 HTTP 执行器（Vault 注入 + 重试 + 三层缓存）
│   │
│   ├── discovery/                    # [Layer 2] 统一发现索引与 Code-Mode 客户端生成
│   │   ├── index.ts                  # 跨 Skill / MCP / HTTP API 统一意图检索与详情自省
│   │   └── client-codegen.ts         # 按注册 Schema 动态生成薄客户端/类型声明（供 Agent 代码 import）
│   │
│   ├── daemon/                       # [Layer 3] 懒启动本地守护进程
│   │   ├── server.ts                 # Unix Domain Socket JSON-RPC 服务与空闲自动退出
│   │   ├── client.ts                 # CLI / 生成客户端共用连接器（未启动时自动拉起 Daemon）
│   │   └── protocol.ts               # 内部 RPC 请求/响应契约
│   │
│   ├── gateway/                      # [Layer 3] 单入口 Ultra-MCP 网关
│   │   └── mcp-server.ts             # `serve --mcp` 实现，仅暴露 4 个固定元工具
│   │
│   └── cli/                          # [Layer 3] 命令行解析与输出渲染
│       ├── router.ts                 # 子命令路由与全局参数（--json / --profile / --no-cache）
│       ├── commands/
│       │   ├── auth.ts               # auth set / import / login / list / profile
│       │   ├── mcp.ts                # mcp install / list / call / remove
│       │   ├── connector.ts          # connector register / list / describe / call / remove
│       │   ├── skill.ts              # skill source / list / read / link / feedback / evolve / sync
│       │   ├── discover.ts           # search / describe / sdk-path（供 Agent 快速发现与对接）
│       │   └── system.ts             # init / serve / daemon status / cache clear
│       └── format.ts                 # 面向人类终端与面向 LLM（精简 JSON/Markdown）双模式输出
│
└── tests/                            # 边界测试（面向公开 API，避免耦合私有实现）
    ├── vault.test.ts
    ├── cache-policy.test.ts
    ├── http-connector.test.ts
    ├── skill-registry.test.ts
    ├── client-codegen.test.ts
    └── daemon-ipc.test.ts
```

---

## 4. 运行时数据目录设计（`~/.ani-tool/`）

运行时数据严格区分**“可 Git 同步的声明式配置”**与**“仅限本机的运行态/加密态”**，所有外部 Skill 源、MCP、HTTP Connector 均通过配置动态注册，不写死任何路径或服务名。

```text
~/.ani-tool/
├── config.toml                       # [可同步] 全局配置（profile、skill 外部源列表、link 目标、空闲超时）
├── skills/                           # [可同步 / 可选 Git 仓库] 托管的 Skill 存储区
├── connectors/                       # [可同步] 动态注册的 OpenAPI / 轻量 HTTP 描述文件（仅含 vault: 引用）
├── mcp-registry.json                 # [可同步] 动态安装的 MCP 清单与传输配置（无明文密钥）
│
├── .local/                           # [仅本机，默认 .gitignore]
│   ├── daemon.sock                   # Unix Domain Socket 文件
│   ├── daemon.pid                    # 守护进程 PID 与版本锁
│   ├── state.db                      # SQLite：检索索引、三层响应缓存、命名空间 KV、反馈记录
│   ├── vault.enc                     # 无系统 Keychain 时的加密凭据兜底文件
│   ├── sdk/                          # 动态生成的薄客户端与类型声明（纯派生缓存，供 Agent 脚本 import）
│   └── logs/                         # 结构化运行日志（脱敏，严禁打印 Secret/Header）
```

---

## 5. 关键模块契约与交互流

### 5.1 统一能力描述符（`shared/types.ts`）

Skill、MCP 工具、HTTP API 端点在发现层全部归一化为同一结构，完全数据驱动：

```ts
export type CapabilitySource = "skill" | "mcp" | "http";

export interface CapabilityDescriptor {
  readonly id: string;               // 如 "<service>.<operation>" 或 "<skill-name>"
  readonly source: CapabilitySource;
  readonly summary: string;          // 极简描述，供检索与按需披露
  readonly tags: readonly string[];
  readonly inputSchema?: Record<string, unknown>;
  readonly authRef?: string;         // 仅存逻辑引用，如 "vault:<service>"
}
```

### 5.2 Code-Mode 协作机制（`discovery/client-codegen.ts`）

本工具不执行业务代码，而是为 Agent 的 Code-Mode 提供**零配置强类型调用面**：

- 每当安装新 MCP 或注册新 HTTP Connector 时，`client-codegen.ts` 根据最新 Schema 在 `.local/sdk/` **确定性自动生成**极薄的客户端与类型声明；
- 当执行 `mcp remove <name>` 或 `connector remove <name>` 时，**自动级联删除**对应的注册项、生成客户端、检索索引与缓存数据（加 `--purge-auth` 同时清理托管凭据）；
- Agent 在自己的执行环境中直接 `import` 生成的薄客户端（或通过 CLI 调用）编写任意多步编排逻辑；
- 薄客户端只把 `(capabilityId, args, options)` 经由 UDS 转发给本地 Daemon，**明文凭证注入、指数退避重试、三层缓存全部由 Daemon 透明兜底**，Agent 运行环境里不出现任何宿主机密钥。

### 5.3 Skill 源码所有权与软链策略

- **托管型 Skill**：统一迁入 `~/.ani-tool/skills/<name>/` 作为唯一真相源（可关联 Git 同步）；
- **外部开发源码（不拷贝）**：对独立开发中的本地 Skill 目录，仅在 `~/.ani-tool/skills/` 建立指向原目录的软链（或登记为外部源），再统一软链投影到各 Agent 目录，确保全机只有 1 份真实源码、零重复拷贝。

### 5.3 Ultra-MCP 单入口网关（`gateway/mcp-server.ts`）

面对不支持 Shell 的客户端，仅暴露 **4 个固定元工具**（避免工具清单膨胀打穿 Prompt Cache）：

1. `search_capabilities(query, source?)` — 按意图检索最相关的 Skill / MCP / HTTP API 摘要。
2. `describe_capability(id)` — 按需拉取单个能力的完整入参 Schema 或调用说明。
3. `call_capability(id, input?, options?)` — 经由 Daemon 注入凭证、走三层缓存并执行单次能力调用。
4. `load_skill(name)` — 读取指定 Skill 正文与关联参考文件。

### 5.4 三层缓存策略（`cache/policy.ts`）

| 缓存层级 | 触发条件 | 行为 | 适用模式 |
| :--- | :--- | :--- | :--- |
| **TTL 缓存** | 只读端点声明 `ttl` | 命中有效期内直接返回 | 元数据查询、列表、配置拉取 |
| **终态永久缓存** | 端点声明 `immutable_when` 表达式 | 响应进入终态后标记不可变，永久命中 | 异步任务状态轮询（完成后零网络请求） |
| **写操作幂等去重** | 端点声明 `idempotency.ttl` | 按规范化参数哈希查近期成功记录；传 `--no-cache` 强制重跑 | 按次计费或高耗时异步生成请求 |

---

## 6. 安装、自动接入与卸载设计

为保证零门槛上手、多 Agent 自动共享且卸载零残留，安装与初始化合并为**单一步骤**，且所有外部副作用（软链、Agent 规则块、Keychain 条目、后台进程）均纳入可追踪清单管理。

### 6.1 一步安装即初始化

无论通过一键安装脚本还是源码本地安装（如 `bun run setup`），单条命令自动串联完成：

1. **安装单二进制**：通过 `bun build --compile` 产出单二进制并放入 `PATH`（默认 `~/.local/bin/`），零外部运行时依赖。
2. **自动初始化运行目录**：创建 `~/.ani-tool/` 及 `.local/`（自动生成 `.gitignore` 防止误提交运行态与密钥）。
3. **自动探测并接入本机已安装的 Agent**（可通过 `--no-init` 跳过，或后续重新运行 `init` 补接）：
   - **元引导注入**：自动检测本机存在的 Agent 配置目录（如 Claude Code、AGY、Codex、Cursor），在其全局规则文件中写入带边界标记的 10 行元引导（`<!-- ani-tool:start --> ... <!-- ani-tool:end -->`），教会 Agent 在收到用户自然语言需求时主动调用本工具；重复执行幂等覆盖，不破坏原有内容。
   - **Skill 原生投影**：按需建立软链到各 Agent 原生目录，并将每条软链登记到 `.local/link-manifest.json`。
   - **纯 MCP 客户端提示**：输出单入口配置片段（仅 `serve --mcp` 一项），安装结束时打印一份简洁接入报告。

### 6.2 Agent-First CLI 契约

人类无需记忆子命令；命令面同时为 **Agent 自动调用** 做了专门优化：

- **自动 JSON 模式**：检测到非 TTY（被 Agent 通过 Shell 调用）时默认输出紧凑 JSON，省去多余排版 token；人工在终端直接运行时输出人类可读表格。
- **非阻塞与可纠错**：默认零交互式 TUI 阻塞；遇到缺凭证、需 OAuth 登录或高危操作时，返回结构化 `{ code, message, hint, action_required }`，由 Agent 决定自动补救或向用户发起清晰引导。
- **自描述发现**：Agent 仅凭极薄元引导即可通过 `search` / `describe` / `--help` 动态掌握所有已注册能力与参数，无需提前注入全量 Schema。

### 6.3 升级与热重启

- 重新执行安装命令替换二进制后，下次调用时 CLI 自动比对运行中 Daemon 的版本；若版本不一致，优雅重启 Daemon 并保留全部配置、凭据与缓存。

### 6.4 分级卸载（零残留）

提供显式卸载命令，按安全等级分三档，绝不误删用户自有文件：

| 命令 | 清理范围 |
| :--- | :--- |
| `unlink --all` | 按 `.local/link-manifest.json` 精准移除所有本工具创建的软链；按起止标记块精准摘除各 Agent 全局规则中的元引导块。 |
| `uninstall`（默认安全模式） | 执行 `unlink --all` → 停止 Daemon 并清理 `daemon.sock` / `daemon.pid` → 删除可执行文件；**保留** `~/.ani-tool/` 声明式配置、Skill 与 Keychain 凭据。 |
| `uninstall --purge-all`（需二次确认） | 在默认模式基础上，额外删除 `~/.ani-tool/` 全部目录，并按命名空间前缀清理系统 Keychain 中的托管凭据条目，实现 100% 零残留。 |

---

## 7. 分阶段实施路线

- **Phase 1（MVP：底座 + 凭证 + 通用 HTTP Connector + 基础 MCP）**
  - 完成 `shared/`、`storage/`、`vault/`、`cache/`、`daemon/`、`connectors/`、`mcp/` 与核心 `cli/` 命令。
  - 验收标准：任意外部 REST API 可通过声明式 Schema + Vault 凭证接入并享受三层缓存；任意 MCP 支持单命令安装调用；多 Agent 共享同一份登录态。
- **Phase 2（统一发现 + 动态客户端生成 + Ultra-MCP 网关）**
  - 完成 `discovery/index.ts`、`discovery/client-codegen.ts`、`gateway/mcp-server.ts`。
  - 验收标准：Agent 在自身执行环境中可直接 `import` 动态生成的薄客户端串联多个能力，全程不接触明文密钥；纯 MCP 客户端仅配置 1 个入口即可使用全部能力。
- **Phase 3（Skill 动态多源纳管 + 跨端投影 + 受控自进化）**
  - 完成 `skills/` 全量模块与 `cli init` 元引导注入。
  - 验收标准：支持动态挂载任意本地目录或 Git 仓库作为 Skill 源，一键投影到多 Agent，跑通 `feedback → evolve (Diff) → review → sync` 闭环。
