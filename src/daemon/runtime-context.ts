import type { Database } from "bun:sqlite";
import { ResponseCache } from "../cache/index.ts";
import { ConnectorManager } from "../connectors/index.ts";
import { DiscoveryService } from "../discovery/index.ts";
import { McpManager } from "../mcp/index.ts";
import type { RuntimePaths } from "../shared/paths.ts";
import { ensureRuntimeDirs } from "../shared/paths.ts";
import { openStateDatabase } from "../storage/database.ts";
import { KvStore } from "../storage/kv-store.ts";
import { SkillManager } from "../skills/index.ts";
import { CredentialVault, type SecretBackend } from "../vault/index.ts";

export interface AppRuntime {
  readonly paths: RuntimePaths;
  readonly db: Database;
  readonly kv: KvStore;
  readonly vault: CredentialVault;
  readonly cache: ResponseCache;
  readonly connectors: ConnectorManager;
  readonly mcp: McpManager;
  readonly skills: SkillManager;
  readonly discovery: DiscoveryService;
  close(): Promise<void>;
}

export function createAppRuntime(
  paths: RuntimePaths,
  options?: {
    secretBackend?: SecretBackend;
    fetchImpl?: typeof fetch;
  }
): AppRuntime {
  ensureRuntimeDirs(paths);
  const db = openStateDatabase(paths);
  const kv = new KvStore(db);
  const vault = new CredentialVault(db, paths, options?.secretBackend);
  const cache = new ResponseCache(db);
  const connectors = new ConnectorManager(paths, vault, cache, options?.fetchImpl);
  const mcp = new McpManager(paths, vault, cache);
  const skills = new SkillManager(paths, db);
  const discovery = new DiscoveryService(skills, mcp, connectors);

  return {
    paths,
    db,
    kv,
    vault,
    cache,
    connectors,
    mcp,
    skills,
    discovery,
    async close() {
      await mcp.closeAll();
      db.close();
    },
  };
}
