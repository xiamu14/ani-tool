# `ohmyrust` 功能分析与 `ani-tool` 接入记录

本文档记录对 [agnogad/ohmyrust](https://github.com/agnogad/ohmyrust) 的功能拆解、与 `ani-tool` 的职责边界评估，以及将其 Skill 与 MCP Server 接入 `ani-tool` 统一管理的实操与验收结果。

## 1. 功能拆解

`ohmyrust` 是面向 AI 编程 Agent 的 **Rust 工程 Skill + 零依赖确定性 CLI 工具箱 + 原生 stdio MCP Server**，用于解决 AI 开发 Rust 时的典型问题（`RUSTC_WRAPPER` 冲突、`./target` 磁盘膨胀、生产代码滥用 `.unwrap()`/`expect()`、缺少 `// SAFETY:` 注释与 `#[allow(...)]` 理由、慢编译退化等）。

按形态可分为 4 个模块：

1. **AI Agent Skill 知识包（`skills/ohmyrust/`）**
   - `SKILL.md`：核心路由与硬约束规范（单一 `RUSTC_WRAPPER`、`./target` 体积边界、生产代码禁止 panic、显式 safety/suppression 注释等）。
   - `references/`：深入的 Rust 工程实践、Lint 规则与 Agent 踩坑指南。
2. **原生 stdio MCP Server（`ohmyrust mcp`）**
   - 零依赖 JSON-RPC 2.0 stdio 服务，暴露 15 个确定性工具：
     - 体检与脚手架：`ohmyrust_doctor`、`ohmyrust_init`、`ohmyrust_new`
     - 静态审计与门禁：`ohmyrust_audit`、`ohmyrust_gate`、`ohmyrust_waive`、`ohmyrust_fix`
     - 诊断与改进闭环：`ohmyrust_investigate`、`ohmyrust_prescribe`、`ohmyrust_improve`
     - 构建、依赖与迁移：`ohmyrust_timings`、`ohmyrust_deps`、`ohmyrust_inspect`、`ohmyrust_clean`、`ohmyrust_port`
   - 所有工具均支持通过 `cwd` 参数显式指定目标 Rust 项目目录。
3. **独立确定性 CLI 工具集**
   - 与上述 MCP 工具一一对应，全子命令支持 `--json` 输出与标准退出码（`0` 通过、`2` 阻塞失败）。
4. **自带多 Agent 安装与 Hooks 注入器**
   - `ohmyrust install --mcp`、`ohmyrust mcp install`、`ohmyrust init --hooks`、`--uninstall`：向 Claude Code、Cursor、Codex、Gemini/AGY、OpenCode 等宿主目录写入 Skill、MCP 配置与项目 Hooks。

## 2. 接入 `ani-tool` 的边界评估

对照 `ani-tool` 的架构定位（见 [architecture.md](../architecture.md)）：统一管理 Skill 投影、MCP 托管与单入口收敛、Vault 凭据与 HTTP Connector，**不接管单项目构建与代码执行**。

### 适合接入 `ani-tool` 管理

| 模块 | 接入方式 | 收益 | 注意事项 |
| :--- | :--- | :--- | :--- |
| **Skill 知识包**（`skills/ohmyrust/`） | `ani skill source add <repo>/skills --name ohmyrust --mode link` + `ani skill link` | 零拷贝软链统一投影到多 Agent；纳入 `.local/link-manifest.json` 追踪支持干净回滚；可用 `ani skill feedback` 沉淀 Rust 踩坑反馈。 | 不要执行 `ohmyrust install`，避免在各 Agent 目录留下重复副本。 |
| **MCP Server**（`ohmyrust mcp`） | `ani mcp install ohmyrust --command <bin> --args '["mcp"]' --timeout 180000` | 由 Daemon 统一托管 15 个工具；纯 MCP 客户端经 `ani serve --mcp` 的 4 个元工具按需调用，避免上下文膨胀；自动生成薄 SDK，移除时级联清理。 | 调用时需通过 `cwd` 传入目标 Rust 项目路径；`gate` / `timings` 等耗时命令建议放宽 `--timeout`。 |

### 不适合交给 `ani-tool` 管理

- **自带多 Agent 注入器**（`ohmyrust install --mcp` / `ohmyrust mcp install`）：与 `ani-tool` 的 `init`、`skill link`、`mcp install` 职责直接冲突，混用会导致双份配置并破坏 `ani uninstall` 的零残留保障。
- **项目级 Hooks 与仓库内构建配置**（`ohmyrust init --hooks`、`clippy.toml` / `deny.toml` / `justfile`、`./target` 清理）：强绑定单个 Rust 仓库，应在目标项目内由 Agent 按需调用。
- **Vault / HTTP Connector / 3 层缓存**：纯本地零网络依赖工具，无需托管凭据；且 `audit` / `gate` / `timings` 依赖本地实时代码状态，不应缓存。

## 3. 接入步骤（标准流程）

```bash
# 1. 仅从本地克隆仓库编译安装二进制（不运行 ohmyrust install）
cargo install --path /Users/ben/Workspace/project/skills/ohmyrust --locked

# 2. 注册 stdio MCP Server（使用绝对路径避免 GUI Agent PATH 缺失）
ani mcp install ohmyrust --command /Users/ben/.cargo/bin/ohmyrust --args '["mcp"]' --timeout 180000

# 3. 以零拷贝软链模式挂载 Skill 源并投影到已接入的 Agent
ani skill source add /Users/ben/Workspace/project/skills/ohmyrust/skills --name ohmyrust --mode link
ani skill link
```

## 4. 验收记录（2026-12-17）

- **二进制安装**：`ohmyrust v0.5.0` 安装至 `/Users/ben/.cargo/bin/ohmyrust`（编译耗时 3.96s）。
- **MCP 托管与自省**：成功注册 `ohmyrust`（stdio），自省 15 个工具并生成薄 SDK `~/.ani-tool/.local/sdk/mcp/ohmyrust.ts`。
- **Skill 投影**：注册源 `ohmyrust`（`mode: link`），执行 `ani skill link` 投影至 `agy`。
- **统一发现与端到端调用**：
  - `ani search ohmyrust` 同时索引到 `skill` 与全部 15 个 `mcp` 工具。
  - 执行 `ani mcp call ohmyrust.ohmyrust_doctor --json '{"cwd":"/Users/ben/Workspace/project/skills/ohmyrust"}'` 返回 `status: "ok"`、`exit_code: 0`，正常识别本地 `rustc` / `cargo` / `clippy` / `rustfmt`。

## 5. 对 `ani-tool` 后续演进的参考

- **显式降级标记（`degraded`）**：`ohmyrust` 在 `doctor` / `gate` 中遇到缺失外部依赖时显式报告 `degraded` 而非静默跳过，可供 `ani-tool` 后续扩展自检命令时参考。
- **证据 → 方案 → 验证回执闭环**：`investigate → prescribe → improve` 的三段式状态流转，对 `ani-tool` 的 `skill feedback → evolve (Diff) → review` 演进闭环具有参考价值。
