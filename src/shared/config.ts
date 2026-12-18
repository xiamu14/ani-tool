import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { ToolError } from "./errors.ts";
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
  let raw: string;
  try {
    raw = readFileSync(paths.configFile, "utf8");
  } catch (err) {
    const code = typeof err === "object" && err !== null ? (err as { code?: string }).code : undefined;
    if (code === "EPERM" || code === "EACCES") {
      throw new ToolError(
        "PERMISSION_DENIED",
        `Permission denied reading "${paths.configFile}" (${code})`,
        {
          hint: `Check filesystem permissions or sandbox rules for "${paths.rootDir}", or set TOOL_HOME to an accessible directory.`,
          cause: err,
        }
      );
    }
    throw err;
  }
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
