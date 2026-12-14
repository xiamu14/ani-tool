import { existsSync, readFileSync, writeFileSync } from "node:fs";
import type { RuntimePaths } from "../shared/paths.ts";
import { ensureRuntimeDirs } from "../shared/paths.ts";
import type { McpServerEntry } from "./client.ts";

interface RegistryFile {
  servers: Record<string, McpServerEntry>;
}

export function loadMcpRegistry(paths: RuntimePaths): Record<string, McpServerEntry> {
  if (!existsSync(paths.mcpRegistryFile)) {
    return {};
  }
  const parsed = JSON.parse(readFileSync(paths.mcpRegistryFile, "utf8")) as Partial<RegistryFile>;
  return parsed.servers ?? {};
}

export function saveMcpRegistry(
  paths: RuntimePaths,
  servers: Record<string, McpServerEntry>
): void {
  ensureRuntimeDirs(paths);
  writeFileSync(paths.mcpRegistryFile, `${JSON.stringify({ servers }, null, 2)}\n`, "utf8");
}
