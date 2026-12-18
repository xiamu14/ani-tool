import { mkdirSync, existsSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { ToolError } from "./errors.ts";

export interface RuntimePaths {
  readonly rootDir: string;
  readonly configFile: string;
  readonly skillsDir: string;
  readonly connectorsDir: string;
  readonly mcpRegistryFile: string;
  readonly localDir: string;
  readonly databaseFile: string;
  readonly vaultFile: string;
  readonly daemonSocketFile: string;
  readonly daemonPidFile: string;
  readonly linkManifestFile: string;
  readonly sdkDir: string;
  readonly mcpSdkDir: string;
  readonly connectorSdkDir: string;
  readonly logsDir: string;
}

export function resolveRuntimePaths(overrideRoot?: string): RuntimePaths {
  const rawRoot = overrideRoot ?? process.env.TOOL_HOME ?? join(homedir(), ".ani-tool");
  const rootDir = resolve(rawRoot);
  const localDir = join(rootDir, ".local");
  const sdkDir = join(localDir, "sdk");

  return {
    rootDir,
    configFile: join(rootDir, "config.json"),
    skillsDir: join(rootDir, "skills"),
    connectorsDir: join(rootDir, "connectors"),
    mcpRegistryFile: join(rootDir, "mcp-registry.json"),
    localDir,
    databaseFile: join(localDir, "state.db"),
    vaultFile: join(localDir, "vault.enc"),
    daemonSocketFile: join(localDir, "daemon.sock"),
    daemonPidFile: join(localDir, "daemon.pid"),
    linkManifestFile: join(localDir, "link-manifest.json"),
    sdkDir,
    mcpSdkDir: join(sdkDir, "mcp"),
    connectorSdkDir: join(sdkDir, "connectors"),
    logsDir: join(localDir, "logs"),
  };
}

function getFsErrorCode(err: unknown): string | undefined {
  return typeof err === "object" && err !== null ? (err as { code?: string }).code : undefined;
}

function isFsAccessError(code: string | undefined): boolean {
  return code === "EPERM" || code === "EACCES" || code === "EROFS";
}

export function ensureRuntimeDirs(paths: RuntimePaths): void {
  const dirs = [
    paths.rootDir,
    paths.skillsDir,
    paths.connectorsDir,
    paths.localDir,
    paths.sdkDir,
    paths.mcpSdkDir,
    paths.connectorSdkDir,
    paths.logsDir,
  ];
  for (const dir of dirs) {
    if (existsSync(dir)) {
      continue;
    }
    try {
      mkdirSync(dir, { recursive: true });
    } catch (err) {
      const code = getFsErrorCode(err);
      if (isFsAccessError(code) || code === "EEXIST") {
        throw new ToolError(
          "PERMISSION_DENIED",
          `Cannot access or create runtime directory "${dir}" (${code})`,
          {
            hint: `Check filesystem permissions or sandbox rules for "${paths.rootDir}", or set TOOL_HOME to a writable directory.`,
            cause: err,
          }
        );
      }
      throw err;
    }
  }
  const gitignorePath = join(paths.rootDir, ".gitignore");
  if (!existsSync(gitignorePath)) {
    try {
      writeFileSync(gitignorePath, ".local/\n.DS_Store\n", "utf8");
    } catch (err) {
      const code = getFsErrorCode(err);
      if (isFsAccessError(code)) {
        throw new ToolError(
          "PERMISSION_DENIED",
          `Cannot write "${gitignorePath}" (${code})`,
          {
            hint: `Check filesystem permissions or sandbox rules for "${paths.rootDir}", or set TOOL_HOME to a writable directory.`,
            cause: err,
          }
        );
      }
      throw err;
    }
  }
}
