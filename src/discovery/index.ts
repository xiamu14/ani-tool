import type { ConnectorManager } from "../connectors/index.ts";
import type { McpManager } from "../mcp/index.ts";
import { ToolError } from "../shared/errors.ts";
import type { CapabilityDescriptor, CapabilitySource } from "../shared/types.ts";
import type { SkillManager } from "../skills/index.ts";

function collectSchemaText(node: unknown, parts: string[]): void {
  if (!node || typeof node !== "object") return;
  if (Array.isArray(node)) {
    for (const item of node) {
      if (typeof item === "string" || typeof item === "number") {
        parts.push(String(item).toLowerCase());
      } else {
        collectSchemaText(item, parts);
      }
    }
    return;
  }
  const obj = node as Record<string, unknown>;
  if (typeof obj.description === "string") {
    parts.push(obj.description.toLowerCase());
  }
  if (Array.isArray(obj.enum)) {
    for (const val of obj.enum) {
      parts.push(String(val).toLowerCase());
    }
  }
  if (obj.properties && typeof obj.properties === "object") {
    for (const [key, val] of Object.entries(obj.properties as Record<string, unknown>)) {
      parts.push(key.toLowerCase());
      collectSchemaText(val, parts);
    }
  }
  if (obj.items) {
    collectSchemaText(obj.items, parts);
  }
}

function scoreCapability(cap: CapabilityDescriptor, tokens: readonly string[]): number {
  if (tokens.length === 0) return 1;
  const idLower = cap.id.toLowerCase();
  const summaryLower = cap.summary.toLowerCase();
  const notesLower = (cap.notes ?? "").toLowerCase();
  const tagsLower = cap.tags.map((t) => t.toLowerCase());
  const schemaParts: string[] = [];
  collectSchemaText(cap.inputSchema, schemaParts);
  const schemaText = schemaParts.join(" ");
  let score = 0;

  for (const tok of tokens) {
    if (idLower === tok) score += 10;
    else if (idLower.includes(tok)) score += 6;
    if (tagsLower.some((t) => t.includes(tok))) score += 4;
    if (schemaText.includes(tok)) score += 3;
    if (summaryLower.includes(tok)) score += 2;
    if (notesLower.includes(tok)) score += 2;
  }
  return score;
}

export interface ServiceDescription {
  readonly service: string;
  readonly source: CapabilitySource;
  readonly baseUrl?: string;
  readonly notes?: string;
  readonly capabilities: readonly CapabilityDescriptor[];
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

  describeTarget(id: string): CapabilityDescriptor | ServiceDescription {
    const all = this.listAll();
    const exact = all.find((cap) => cap.id === id);
    if (exact) {
      return exact;
    }
    const byService = all.filter((cap) => cap.service === id);
    if (byService.length > 0) {
      const connector = this.connectors.get(id);
      return {
        service: id,
        source: byService[0]!.source,
        ...(connector ? { baseUrl: connector.baseUrl } : {}),
        ...(connector?.notes ? { notes: connector.notes } : {}),
        capabilities: byService,
      };
    }
    throw new ToolError("NOT_FOUND", `Capability or service "${id}" not found`, {
      hint: "Run 'ani search <keyword>' to discover registered skills, MCP tools, and HTTP connectors.",
    });
  }
}
