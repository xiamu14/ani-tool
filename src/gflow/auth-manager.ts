import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir, platform } from "node:os";
import { dirname, join, resolve } from "node:path";
import { ToolError } from "../shared/errors.ts";
import type { RuntimePaths } from "../shared/paths.ts";
import { assertNonHeadedGflowCommand } from "./headless-guard.ts";
import { loadRoxyConfig, RoxyClient } from "./roxy-client.ts";

export interface GflowProfileRecord {
  readonly profile: string;
  readonly source: "roxyChrome" | "json";
  readonly dirId?: string;
  readonly workspaceId?: string;
  readonly windowName?: string;
  readonly updatedAt: string;
}

export interface CommandRunnerResult {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
}

export type CommandRunner = (
  cmd: readonly string[],
  env?: Record<string, string | undefined>
) => Promise<CommandRunnerResult>;

async function defaultCommandRunner(
  cmd: readonly string[],
  env?: Record<string, string | undefined>
): Promise<CommandRunnerResult> {
  const proc = Bun.spawn([...cmd], {
    stdout: "pipe",
    stderr: "pipe",
    env: env ? { ...process.env, ...env } : process.env,
  });
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  return { exitCode, stdout, stderr };
}

export function resolveGflowHome(): string {
  if (process.env.GFLOW_CLI_HOME?.trim()) {
    return resolve(process.env.GFLOW_CLI_HOME.trim());
  }
  if (platform() === "darwin") {
    return join(homedir(), "Library", "Application Support", "gflow-cli");
  }
  if (platform() === "win32") {
    return join(process.env.LOCALAPPDATA ?? join(homedir(), "AppData", "Local"), "ffroliva", "gflow-cli");
  }
  return join(process.env.XDG_DATA_HOME ?? join(homedir(), ".local", "share"), "gflow-cli");
}

export function resolveGflowBin(): string {
  if (process.env.GFLOW_BIN?.trim()) return process.env.GFLOW_BIN.trim();
  const uvBin = join(homedir(), ".local", "bin", "gflow");
  return existsSync(uvBin) ? uvBin : "gflow";
}

export function resolveGflowPython(gflowBin: string): string {
  if (process.env.GFLOW_PYTHON?.trim()) return process.env.GFLOW_PYTHON.trim();
  if (existsSync(gflowBin)) {
    const firstLine = readFileSync(gflowBin, "utf8").split(/\r?\n/, 1)[0] ?? "";
    if (firstLine.startsWith("#!")) {
      const shebangPy = firstLine.slice(2).trim();
      if (shebangPy && existsSync(shebangPy)) return shebangPy;
    }
  }
  const uvPy = join(homedir(), ".local", "share", "uv", "tools", "gflow-cli", "bin", "python");
  return existsSync(uvPy) ? uvPy : "python3";
}

export function resolveBridgeScript(): string {
  const candidates = [
    process.env.GFLOW_COOKIE_BRIDGE?.trim(),
    resolve(process.cwd(), "scripts", "gflow-cookie-bridge.py"),
    resolve(dirname(Bun.main), "..", "scripts", "gflow-cookie-bridge.py"),
  ].filter((p): p is string => Boolean(p));

  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  throw new ToolError("NOT_FOUND", "Could not locate scripts/gflow-cookie-bridge.py", {
    hint: "Run from the ani-tool repo or set GFLOW_COOKIE_BRIDGE.",
  });
}

export class GflowAuthManager {
  private readonly metaFile: string;

  constructor(
    private readonly paths: RuntimePaths,
    private readonly runner: CommandRunner = defaultCommandRunner,
    private readonly roxyFactory: (envFile?: string) => RoxyClient = (envFile) =>
      new RoxyClient(loadRoxyConfig({ envFile, searchDirs: [paths.rootDir] }))
  ) {
    this.metaFile = join(paths.localDir, "gflow-profiles.json");
  }

  private loadMeta(): Record<string, GflowProfileRecord> {
    if (!existsSync(this.metaFile)) return {};
    try {
      return JSON.parse(readFileSync(this.metaFile, "utf8")) as Record<string, GflowProfileRecord>;
    } catch {
      return {};
    }
  }

  private saveMeta(records: Record<string, GflowProfileRecord>): void {
    mkdirSync(dirname(this.metaFile), { recursive: true });
    writeFileSync(this.metaFile, `${JSON.stringify(records, null, 2)}\n`, "utf8");
  }

  private async runBridge(args: readonly string[]): Promise<Record<string, unknown>> {
    const gflowBin = resolveGflowBin();
    const python = resolveGflowPython(gflowBin);
    const script = resolveBridgeScript();
    const res = await this.runner([python, script, ...args]);
    if (res.exitCode !== 0) {
      let detail = res.stderr.trim() || res.stdout.trim();
      try {
        const parsed = JSON.parse(detail) as { error?: string };
        if (parsed.error) detail = parsed.error;
      } catch {
        // Keep raw stderr text
      }
      throw new ToolError("UPSTREAM_ERROR", `Cookie bridge failed: ${detail}`);
    }
    return JSON.parse(res.stdout.trim()) as Record<string, unknown>;
  }

  private async runGflow(
    args: readonly string[],
    env?: Record<string, string | undefined>
  ): Promise<CommandRunnerResult> {
    return this.runner([resolveGflowBin(), ...args], env);
  }

  async loginFromRoxy(options: {
    profile: string;
    ws?: string;
    dirId?: string;
    workspaceId?: string;
    name?: string;
    openIfClosed?: boolean;
    dumpFile?: string;
    allDomains?: boolean;
    merge?: boolean;
    setDefault?: boolean;
    verify?: boolean;
    envFile?: string;
  }): Promise<Record<string, unknown>> {
    let wsUrl = options.ws;
    let resolvedDirId = options.dirId;
    let resolvedWorkspaceId = options.workspaceId;
    let resolvedName = options.name;
    let openedWindow = false;

    if (!wsUrl) {
      const client = this.roxyFactory(options.envFile);
      const endpoint = await client.resolveCdpEndpoint({
        dirId: options.dirId,
        workspaceId: options.workspaceId,
        name: options.name,
        openIfClosed: options.openIfClosed,
      });
      wsUrl = endpoint.ws;
      resolvedDirId = endpoint.dirId;
      resolvedWorkspaceId = endpoint.workspaceId;
      resolvedName = endpoint.windowName;
      openedWindow = endpoint.opened;
    }

    const profileDir = join(resolveGflowHome(), `profile_${options.profile}`);
    const bridgeArgs = ["export-cdp", "--ws", wsUrl, "--profile-dir", profileDir];
    if (options.dumpFile) bridgeArgs.push("--dump", options.dumpFile);
    if (options.allDomains) bridgeArgs.push("--all-domains");
    if (options.merge) bridgeArgs.push("--merge");

    const bridgeResult = await this.runBridge(bridgeArgs);

    const meta = this.loadMeta();
    meta[options.profile] = {
      profile: options.profile,
      source: "roxyChrome",
      dirId: resolvedDirId,
      workspaceId: resolvedWorkspaceId,
      windowName: resolvedName,
      updatedAt: new Date().toISOString(),
    };
    this.saveMeta(meta);

    if (options.setDefault !== false) {
      await this.runGflow(["auth", "use", options.profile]);
    }

    let verified: { ok: boolean; output: string } | undefined;
    if (options.verify === true) {
      const statusRes = await this.runGflow(["auth", "status", "--profile", options.profile]);
      verified = {
        ok: statusRes.exitCode === 0,
        output: (statusRes.stdout || statusRes.stderr).trim(),
      };
    }

    return {
      profile: options.profile,
      source: "roxyChrome",
      dirId: resolvedDirId,
      workspaceId: resolvedWorkspaceId,
      windowName: resolvedName,
      openedWindow,
      defaultSet: options.setDefault !== false,
      bridge: bridgeResult,
      verified,
    };
  }

  async importCookieFile(options: {
    profile: string;
    inputFile: string;
    allDomains?: boolean;
    merge?: boolean;
    setDefault?: boolean;
    verify?: boolean;
  }): Promise<Record<string, unknown>> {
    const profileDir = join(resolveGflowHome(), `profile_${options.profile}`);
    const bridgeArgs = ["import-json", "--input", options.inputFile, "--profile-dir", profileDir];
    if (options.allDomains) bridgeArgs.push("--all-domains");
    if (options.merge) bridgeArgs.push("--merge");

    const bridgeResult = await this.runBridge(bridgeArgs);
    const meta = this.loadMeta();
    meta[options.profile] = {
      profile: options.profile,
      source: "json",
      updatedAt: new Date().toISOString(),
    };
    this.saveMeta(meta);

    if (options.setDefault !== false) {
      await this.runGflow(["auth", "use", options.profile]);
    }

    let verified: { ok: boolean; output: string } | undefined;
    if (options.verify === true) {
      const statusRes = await this.runGflow(["auth", "status", "--profile", options.profile]);
      verified = {
        ok: statusRes.exitCode === 0,
        output: (statusRes.stdout || statusRes.stderr).trim(),
      };
    }

    return { profile: options.profile, source: "json", defaultSet: options.setDefault !== false, bridge: bridgeResult, verified };
  }

  async exportCookieFile(options: { profile: string; outputFile: string; allDomains?: boolean }): Promise<Record<string, unknown>> {
    const profileDir = join(resolveGflowHome(), `profile_${options.profile}`);
    const bridgeArgs = ["export-json", "--profile-dir", profileDir, "--output", options.outputFile];
    if (options.allDomains) bridgeArgs.push("--all-domains");
    return this.runBridge(bridgeArgs);
  }

  async switchProfile(profile: string): Promise<Record<string, unknown>> {
    const res = await this.runGflow(["auth", "use", profile]);
    if (res.exitCode !== 0) {
      throw new ToolError("UPSTREAM_ERROR", (res.stderr || res.stdout).trim() || `Failed to switch to profile "${profile}"`);
    }
    return { activeProfile: profile, output: res.stdout.trim() };
  }

  async logout(profile?: string): Promise<Record<string, unknown>> {
    const args = profile ? ["auth", "logout", "--profile", profile] : ["auth", "logout"];
    const res = await this.runGflow(args);
    if (res.exitCode !== 0) {
      throw new ToolError("UPSTREAM_ERROR", (res.stderr || res.stdout).trim() || "gflow auth logout failed");
    }
    if (profile) {
      const meta = this.loadMeta();
      if (profile in meta) {
        delete meta[profile];
        this.saveMeta(meta);
      }
    }
    return { loggedOut: profile ?? "default", output: res.stdout.trim() };
  }

  async status(profile?: string): Promise<Record<string, unknown>> {
    const args = profile ? ["auth", "status", "--profile", profile] : ["auth", "status"];
    const res = await this.runGflow(args);
    return { profile: profile ?? "default", ok: res.exitCode === 0, output: (res.stdout || res.stderr).trim() };
  }

  async listProfiles(): Promise<Record<string, unknown>> {
    const res = await this.runGflow(["auth", "list"]);
    return {
      ok: res.exitCode === 0,
      gflowOutput: (res.stdout || res.stderr).trim(),
      trackedSources: Object.values(this.loadMeta()),
    };
  }

  async listRoxyProfiles(options?: { workspaceId?: string; envFile?: string }): Promise<Record<string, unknown>> {
    const client = this.roxyFactory(options?.envFile);
    const workspaces = options?.workspaceId
      ? [{ id: options.workspaceId, workspaceName: "" }]
      : await client.listWorkspaces();
    const active = await client.getConnectionInfo();
    const activeByDirId = new Map(active.map((a) => [a.dirId, a]));

    const profiles: Array<Record<string, unknown>> = [];
    for (const ws of workspaces) {
      const browsers = await client.listBrowsers(ws.id);
      for (const b of browsers) {
        const conn = activeByDirId.get(b.dirId);
        profiles.push({
          workspaceId: b.workspaceId || ws.id,
          workspaceName: ws.workspaceName,
          dirId: b.dirId,
          windowName: b.windowName,
          windowRemark: b.windowRemark,
          isOpen: Boolean(conn),
          ws: conn?.ws,
        });
      }
    }
    return { workspaceCount: workspaces.length, activeCount: active.length, profiles };
  }

  async openRoxyWindow(options?: {
    dirId?: string;
    workspaceId?: string;
    name?: string;
    envFile?: string;
  }): Promise<Record<string, unknown>> {
    const client = this.roxyFactory(options?.envFile);
    const endpoint = await client.resolveCdpEndpoint({
      dirId: options?.dirId,
      workspaceId: options?.workspaceId,
      name: options?.name,
      openIfClosed: true,
    });
    return {
      dirId: endpoint.dirId,
      workspaceId: endpoint.workspaceId,
      windowName: endpoint.windowName,
      ws: endpoint.ws,
      openedNow: endpoint.opened,
    };
  }

  async passthrough(args: readonly string[]): Promise<Record<string, unknown>> {
    assertNonHeadedGflowCommand(args);
    const res = await this.runGflow(args, { GFLOW_CLI_BROWSER_VISIBILITY: "headless" });
    if (res.exitCode !== 0) {
      throw new ToolError(
        "UPSTREAM_ERROR",
        (res.stderr || res.stdout).trim() || `gflow exited with code ${res.exitCode}`
      );
    }
    return {
      ok: true,
      command: ["gflow", ...args].join(" "),
      output: res.stdout.trim(),
    };
  }
}
