import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { RuntimePaths } from "../shared/paths.ts";

export const SELF_SKILL_NAME = "ani-tool";

const SELF_SKILL_CONTENT = `---
name: ani-tool
description: >-
  Manage and invoke shared skills, vaulted API credentials, cached HTTP connectors,
  and MCP servers via the local \`ani\` CLI. Use when the user asks to use ani-tool,
  manage shared skills/MCP/tokens, call a managed external API, or avoid rewriting auth/scripts.
tags:
  - tools
  - mcp
  - skills
  - credentials
---

# ani-tool

Use the local \`ani\` CLI (non-TTY automatically outputs compact JSON) as the shared capability, credential, and cache layer across agents.

## Core Workflows

1. **Discover capabilities in one shot**
   - \`ani search <keyword>\` — search across HTTP connectors, MCP tools, and skills (indexes ids, tags, notes, and schema enums/fields).
   - \`ani describe <id|service>\` — inspect full metadata, input schema, notes, and examples for one capability or an entire service (e.g. \`ani describe evolink\`).

2. **Manage credentials (never print or ask for raw secrets if already stored)**
   - \`ani auth list\` — list managed services and injection rules.
   - \`ani auth import <service> --from-env <file>:<KEY> --inject bearer|header:X-API-Key={secret}\`
   - \`ani auth set <service> --secret <val> --inject ...\`

3. **Call HTTP connectors or MCP tools (with automatic auth injection & 3-layer cache)**
   - \`ani connector list\` / \`ani connector call <svc>.<endpoint> --json '{...}' [--no-cache]\`
   - \`ani connector register <spec.yaml>\` / \`ani connector remove <svc> [--purge-auth]\`
   - \`ani mcp list\` / \`ani mcp install <name> --url <url> | --command <bin>\` / \`ani mcp call <srv>.<tool> --json '{...}'\`
   - For multi-step code orchestration, run \`ani sdk-path\` and import the generated thin clients in your own execution environment.

4. **Manage & evolve shared skills**
   - \`ani skill list\` / \`ani skill read <name>\`
   - \`ani skill source add <dir> --name <alias> --mode link [--exclude-agents agy]\`
   - \`ani skill remove <sourceName>\` — remove an entire skill source and prune its symlinks.
   - \`ani skill link\` — sync symlink projections to installed agents.
   - \`ani skill feedback <name> --outcome correction|fail|success --note "<detail>"\`
`;

export function ensureSelfSkill(paths: RuntimePaths): string {
  const dir = join(paths.skillsDir, SELF_SKILL_NAME);
  mkdirSync(dir, { recursive: true });
  const file = join(dir, "SKILL.md");
  writeFileSync(file, SELF_SKILL_CONTENT, "utf8");
  return dir;
}
