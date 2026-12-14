# ani-tool

A cross-agent shared capability, credential vault, 3-layer cached HTTP/MCP connector, and skill manager CLI built with Bun + TypeScript.

Designed as an **Agent-First** tool shared across Claude Code, Antigravity (AGY), Codex, Cursor, and custom agents:

- **One-step install & auto-wire**: `bun run setup` compiles a single binary, initializes `~/.ani-tool/`, and wires detected agents automatically.
- **Vaulted credentials (zero secret leakage)**: Stores API keys and OAuth tokens in OS Keychain (with AES-256-GCM fallback) and injects auth headers at request time.
- **Generic HTTP Connectors & MCP hosting**: Declarative YAML/JSON HTTP specs + stdio/HTTP MCP servers with deterministic thin SDK generation in `~/.ani-tool/.local/sdk/` and cascading cleanup on `remove`.
- **3-layer response cache**: TTL cache, immutable terminal-state cache (`immutable_when`), and write idempotency dedup.
- **Zero-copy shared skills**: Links external skill development repos without copying, projects symlinks to agents with manifest-tracked clean rollback, and records skill evolution feedback.
- **Single-entry Ultra-MCP gateway**: `ani serve --mcp` exposes 4 fixed meta-tools (`search_capabilities`, `describe_capability`, `call_capability`, `load_skill`) for MCP-only clients.

## Quick Start

```bash
bun install
bun run setup
```

### Common Commands

```bash
ani search <keyword>
ani describe <id>

ani auth import <service> --from-env <file>:<ENV_KEY> --inject bearer
ani auth list

ani connector register <spec.yaml>
ani connector call <service>.<endpoint> --json '{"...":"..."}'
ani connector remove <service> [--purge-auth]

ani mcp install <name> --url <http-url> | --command <bin>
ani mcp call <server>.<tool> --json '{"...":"..."}'
ani mcp remove <name>

ani skill source add <dir> --name <alias> --mode link [--exclude-agents agy]
ani skill link
ani skill list
ani skill remove <sourceName>
```

### Uninstall

```bash
# Safe uninstall (reverts agent symlinks & instructions, removes binary, keeps ~/.ani-tool & Keychain)
ani uninstall --confirm

# Full purge (also deletes ~/.ani-tool and vaulted credentials)
ani uninstall --purge-all --confirm
```

## Architecture

See [docs/architecture.md](./docs/architecture.md).

## Testing

```bash
bun run test
```
