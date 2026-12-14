import { existsSync, readFileSync, writeFileSync } from "node:fs";
import type { RuntimePaths } from "./paths.ts";
import { ensureRuntimeDirs } from "./paths.ts";
import type { RuntimeConfig } from "./types.ts";

export const APP_VERSION = "0.1.0";

export function defaultRuntimeConfig(): RuntimeConfig {
  return {
    version: APP_VERSION,
    defaultProfile: "default",
    daemonIdleSeconds: 600,
    skillSources: [],
    linkedAgents: [],
  };
}

export function loadRuntimeConfig(paths: RuntimePaths): RuntimeConfig {
  if (!existsSync(paths.configFile)) {
    return defaultRuntimeConfig();
  }
  const raw = readFileSync(paths.configFile, "utf8");
  const parsed = JSON.parse(raw) as Partial<RuntimeConfig>;
  const defaults = defaultRuntimeConfig();
  return {
    version: parsed.version ?? defaults.version,
    defaultProfile: parsed.defaultProfile ?? defaults.defaultProfile,
    daemonIdleSeconds: parsed.daemonIdleSeconds ?? defaults.daemonIdleSeconds,
    skillSources: parsed.skillSources ?? defaults.skillSources,
    linkedAgents: parsed.linkedAgents ?? defaults.linkedAgents,
  };
}

export function saveRuntimeConfig(paths: RuntimePaths, config: RuntimeConfig): void {
  ensureRuntimeDirs(paths);
  writeFileSync(paths.configFile, `${JSON.stringify(config, null, 2)}\n`, "utf8");
}

export function updateRuntimeConfig(
  paths: RuntimePaths,
  updater: (current: RuntimeConfig) => RuntimeConfig
): RuntimeConfig {
  const next = updater(loadRuntimeConfig(paths));
  saveRuntimeConfig(paths, next);
  return next;
}
