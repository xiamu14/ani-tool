import { existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import type { ResponseCache } from "../cache/index.ts";
import { ToolError } from "../shared/errors.ts";
import type { RuntimePaths } from "../shared/paths.ts";
import type { CallOptions, CallResult, CapabilityDescriptor } from "../shared/types.ts";
import type { CredentialVault } from "../vault/index.ts";
import type { McpServerEntry, McpToolSchema } from "./client.ts";
import { loadMcpRegistry, saveMcpRegistry } from "./installer.ts";
import { McpConnectionPool } from "./pool.ts";

export type { McpServerEntry, McpToolSchema };

export interface InstallMcpInput {
  readonly name: string;
  readonly transport: "stdio" | "http";
  readonly command?: string;
  readonly args?: readonly string[];
  readonly url?: string;
  readonly authRef?: string;
  readonly timeoutMs?: number;
  readonly skipIntrospect?: boolean;
}

export class McpManager {
  private readonly pool = new McpConnectionPool();

  constructor(
    private readonly paths: RuntimePaths,
    private readonly vault: CredentialVault,
    private readonly cache: ResponseCache
  ) {}

  async install(input: InstallMcpInput): Promise<McpServerEntry> {
    let entry: McpServerEntry = {
      name: input.name,
      transport: input.transport,
      command: input.command,
      args: input.args,
      url: input.url,
      authRef: input.authRef,
      timeoutMs: input.timeoutMs,
      tools: [],
      installedAt: new Date().toISOString(),
    };

    if (!input.skipIntrospect) {
      const headers = await this.resolveHeaders(entry.authRef);
      const client = await this.pool.getOrConnect(entry, headers);
      const tools = await client.listTools();
      entry = { ...entry, tools };
    }

    const servers = loadMcpRegistry(this.paths);
    servers[entry.name] = entry;
    saveMcpRegistry(this.paths, servers);
    return entry;
  }

  async remove(
    name: string,
    options?: { purgeAuth?: boolean }
  ): Promise<{ removed: boolean; clearedCacheEntries: number; removedAuth: boolean }> {
    await this.pool.disconnect(name);
    const servers = loadMcpRegistry(this.paths);
    const removed = name in servers;
    if (removed) {
      delete servers[name];
      saveMcpRegistry(this.paths, servers);
    }
    const sdkFile = join(this.paths.mcpSdkDir, `${name}.ts`);
    if (existsSync(sdkFile)) {
      rmSync(sdkFile, { force: true });
    }
    const clearedCacheEntries = this.cache.invalidateService(`mcp:${name}`);
    const removedAuth = options?.purgeAuth ? await this.vault.deleteSecret(name) : false;
    return { removed, clearedCacheEntries, removedAuth };
  }

  list(): McpServerEntry[] {
    return Object.values(loadMcpRegistry(this.paths)).sort((a, b) => a.name.localeCompare(b.name));
  }

  get(name: string): McpServerEntry | null {
    return loadMcpRegistry(this.paths)[name] ?? null;
  }

  listCapabilities(): CapabilityDescriptor[] {
    const out: CapabilityDescriptor[] = [];
    for (const server of this.list()) {
      for (const tool of server.tools) {
        out.push({
          id: `${server.name}.${tool.name}`,
          source: "mcp",
          service: server.name,
          name: tool.name,
          summary: tool.description ?? `MCP tool ${server.name}.${tool.name}`,
          tags: ["mcp", server.name],
          inputSchema: tool.inputSchema,
          authRef: server.authRef,
        });
      }
    }
    return out;
  }

  async call(
    capabilityId: string,
    args: Record<string, unknown> = {},
    options: CallOptions = {}
  ): Promise<CallResult> {
    const dotIdx = capabilityId.indexOf(".");
    if (dotIdx === -1) {
      throw new ToolError("INVALID_INPUT", `Invalid MCP capability id: ${capabilityId}`, {
        hint: 'Expected format "<server>.<tool>".',
      });
    }
    const serverName = capabilityId.slice(0, dotIdx);
    const toolName = capabilityId.slice(dotIdx + 1);
    const entry = this.get(serverName);
    if (!entry) {
      throw new ToolError("NOT_FOUND", `MCP server "${serverName}" is not installed`);
    }
    const headers = await this.resolveHeaders(entry.authRef, options.profile);
    const client = await this.pool.getOrConnect(entry, headers);
    const data = await client.callTool(toolName, args, options.timeoutMs);
    return { ok: true, data, fromCache: false };
  }

  async closeAll(): Promise<void> {
    await this.pool.closeAll();
  }

  private async resolveHeaders(
    authRef?: string,
    profile = "default"
  ): Promise<Record<string, string>> {
    if (!authRef) return {};
    const service = authRef.startsWith("vault:") ? authRef.slice("vault:".length) : authRef;
    const resolved = await this.vault.resolveAuth(service, profile);
    return resolved.headers;
  }
}
