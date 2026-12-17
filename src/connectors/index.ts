import { copyFileSync, existsSync, readdirSync, rmSync } from "node:fs";
import { extname, join } from "node:path";
import type { ResponseCache } from "../cache/index.ts";
import { ToolError } from "../shared/errors.ts";
import type { RuntimePaths } from "../shared/paths.ts";
import { ensureRuntimeDirs } from "../shared/paths.ts";
import type { CallOptions, CallResult, CapabilityDescriptor } from "../shared/types.ts";
import type { CredentialVault } from "../vault/index.ts";
import { executeHttpEndpoint } from "./http-executor.ts";
import { loadConnectorSpecFile, type HttpConnectorSpec } from "./spec-loader.ts";

export type { HttpConnectorSpec };

export interface ConnectorRemoveResult {
  readonly removed: boolean;
  readonly clearedCacheEntries: number;
  readonly removedAuth: boolean;
}

export class ConnectorManager {
  constructor(
    private readonly paths: RuntimePaths,
    private readonly vault: CredentialVault,
    private readonly cache: ResponseCache,
    private readonly fetchImpl?: typeof fetch
  ) {}

  registerFromFile(sourceFile: string): HttpConnectorSpec {
    const spec = loadConnectorSpecFile(sourceFile);
    ensureRuntimeDirs(this.paths);
    for (const oldExt of [".yaml", ".yml", ".json"]) {
      const existing = join(this.paths.connectorsDir, `${spec.name}${oldExt}`);
      if (existsSync(existing)) {
        rmSync(existing, { force: true });
      }
    }
    const ext = extname(sourceFile) || ".yaml";
    const dest = join(this.paths.connectorsDir, `${spec.name}${ext}`);
    copyFileSync(sourceFile, dest);
    return spec;
  }

  async remove(name: string, options?: { purgeAuth?: boolean }): Promise<ConnectorRemoveResult> {
    let removed = false;
    for (const ext of [".yaml", ".yml", ".json"]) {
      const candidate = join(this.paths.connectorsDir, `${name}${ext}`);
      if (existsSync(candidate)) {
        rmSync(candidate, { force: true });
        removed = true;
      }
    }
    const sdkFile = join(this.paths.connectorSdkDir, `${name}.ts`);
    if (existsSync(sdkFile)) {
      rmSync(sdkFile, { force: true });
    }
    const clearedCacheEntries = this.cache.invalidateService(name);
    const removedAuth = options?.purgeAuth ? await this.vault.deleteSecret(name) : false;
    return { removed, clearedCacheEntries, removedAuth };
  }

  list(): HttpConnectorSpec[] {
    if (!existsSync(this.paths.connectorsDir)) {
      return [];
    }
    const files = readdirSync(this.paths.connectorsDir)
      .filter((f) => /\.(ya?ml|json)$/i.test(f))
      .sort();
    return files.map((file) => loadConnectorSpecFile(join(this.paths.connectorsDir, file)));
  }

  get(name: string): HttpConnectorSpec | null {
    for (const ext of [".yaml", ".yml", ".json"]) {
      const candidate = join(this.paths.connectorsDir, `${name}${ext}`);
      if (existsSync(candidate)) {
        return loadConnectorSpecFile(candidate);
      }
    }
    return null;
  }

  listCapabilities(): CapabilityDescriptor[] {
    const out: CapabilityDescriptor[] = [];
    for (const connector of this.list()) {
      for (const ep of Object.values(connector.endpoints)) {
        const mergedNotes = [connector.notes, ep.notes].filter(Boolean).join("\n") || undefined;
        out.push({
          id: `${connector.name}.${ep.name}`,
          source: "http",
          service: connector.name,
          name: ep.name,
          summary: ep.summary,
          tags: ep.tags,
          ...(mergedNotes ? { notes: mergedNotes } : {}),
          ...(ep.examples ? { examples: ep.examples } : {}),
          inputSchema: ep.inputSchema,
          authRef: connector.authRef,
        });
      }
    }
    return out;
  }

  async call(
    capabilityId: string,
    input: Record<string, unknown> = {},
    options: CallOptions = {}
  ): Promise<CallResult> {
    const dotIdx = capabilityId.indexOf(".");
    if (dotIdx === -1) {
      throw new ToolError("INVALID_INPUT", `Invalid connector capability id: ${capabilityId}`, {
        hint: 'Expected format "<connector>.<endpoint>".',
      });
    }
    const serviceName = capabilityId.slice(0, dotIdx);
    const endpointName = capabilityId.slice(dotIdx + 1);
    const connector = this.get(serviceName);
    if (!connector) {
      const available = this.list().map((c) => c.name);
      throw new ToolError("NOT_FOUND", `Connector "${serviceName}" is not registered`, {
        hint:
          available.length > 0
            ? `Registered connectors: ${available.join(", ")}. Run 'ani connector list' for details.`
            : "No connectors registered yet. Run 'ani connector register <spec.yaml>'.",
      });
    }
    const endpoint = connector.endpoints[endpointName];
    if (!endpoint) {
      const available = Object.keys(connector.endpoints).sort();
      throw new ToolError(
        "NOT_FOUND",
        `Endpoint "${endpointName}" not found in connector "${serviceName}"`,
        {
          hint: `Available endpoints in "${serviceName}": ${available.join(", ") || "(none)"}. Run 'ani connector describe ${serviceName}' to inspect schemas.`,
        }
      );
    }
    return executeHttpEndpoint({
      connector,
      endpoint,
      input,
      options,
      vault: this.vault,
      cache: this.cache,
      fetchImpl: this.fetchImpl,
    });
  }
}
