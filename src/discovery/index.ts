import type { ConnectorManager } from "../connectors/index.ts";
import type { McpManager } from "../mcp/index.ts";
import { ToolError } from "../shared/errors.ts";
import type { CapabilityDescriptor, CapabilitySource } from "../shared/types.ts";
import type { SkillManager } from "../skills/index.ts";

function scoreCapability(cap: CapabilityDescriptor, tokens: readonly string[]): number {
  if (tokens.length === 0) return 1;
  const idLower = cap.id.toLowerCase();
  const summaryLower = cap.summary.toLowerCase();
  const tagsLower = cap.tags.map((t) => t.toLowerCase());
  let score = 0;

  for (const tok of tokens) {
    if (idLower === tok) score += 10;
    else if (idLower.includes(tok)) score += 6;
    if (tagsLower.some((t) => t.includes(tok))) score += 4;
    if (summaryLower.includes(tok)) score += 2;
  }
  return score;
}

export class DiscoveryService {
  constructor(
    private readonly skills: SkillManager,
    private readonly mcp: McpManager,
    private readonly connectors: ConnectorManager
  ) {}

  listAll(sourceFilter?: CapabilitySource): CapabilityDescriptor[] {
    const all: CapabilityDescriptor[] = [];
    if (!sourceFilter || sourceFilter === "skill") {
      all.push(...this.skills.listCapabilities());
    }
    if (!sourceFilter || sourceFilter === "mcp") {
      all.push(...this.mcp.listCapabilities());
    }
    if (!sourceFilter || sourceFilter === "http") {
      all.push(...this.connectors.listCapabilities());
    }
    return all;
  }

  search(
    query: string,
    options?: { source?: CapabilitySource; limit?: number }
  ): CapabilityDescriptor[] {
    const tokens = query
      .trim()
      .toLowerCase()
      .split(/\s+/)
      .filter(Boolean);
    const candidates = this.listAll(options?.source);
    const limit = options?.limit ?? 12;

    if (tokens.length === 0) {
      return candidates.slice(0, limit);
    }

    return candidates
      .map((cap) => ({ cap, score: scoreCapability(cap, tokens) }))
      .filter((item) => item.score > 0)
      .sort((a, b) => b.score - a.score || a.cap.id.localeCompare(b.cap.id))
      .slice(0, limit)
      .map((item) => item.cap);
  }

  describe(id: string): CapabilityDescriptor {
    const found = this.listAll().find((cap) => cap.id === id);
    if (!found) {
      throw new ToolError("NOT_FOUND", `Capability "${id}" not found`, {
        hint: "Run 'ani search <keyword>' to discover registered skills, MCP tools, and HTTP connectors.",
      });
    }
    return found;
  }
}
