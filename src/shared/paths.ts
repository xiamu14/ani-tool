import { mkdirSync, existsSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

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
    mkdirSync(dir, { recursive: true });
  }
  const gitignorePath = join(paths.rootDir, ".gitignore");
  if (!existsSync(gitignorePath)) {
    writeFileSync(gitignorePath, ".local/\n.DS_Store\n", "utf8");
  }
}
