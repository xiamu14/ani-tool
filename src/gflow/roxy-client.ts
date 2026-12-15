import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { ToolError } from "../shared/errors.ts";

export interface RoxyConfig {
  readonly apiUrl: string;
  readonly apiKey: string;
  readonly limitPerMinute: number;
  readonly defaultWindowId?: string;
}

export interface RoxyWorkspace {
  readonly id: string;
  readonly workspaceName: string;
}

export interface RoxyBrowserProfile {
  readonly dirId: string;
  readonly workspaceId: string;
  readonly windowName?: string;
  readonly windowRemark?: string;
  readonly seq?: number;
}

export interface RoxyConnectionInfo {
  readonly dirId: string;
  readonly ws: string;
  readonly http?: string;
  readonly pid?: number;
}

interface RoxyApiEnvelope<T> {
  readonly code: number;
  readonly msg?: string;
  readonly data?: T;
}

export function parseEnvFile(envPath: string): Record<string, string> {
  if (!existsSync(envPath)) return {};
  const result: Record<string, string> = {};
  const lines = readFileSync(envPath, "utf8").split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eqIdx = line.indexOf("=");
    if (eqIdx === -1) continue;
    const key = line.slice(0, eqIdx).trim();
    let val = line.slice(eqIdx + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    if (key) {
      result[key] = val;
    }
  }
  return result;
}

export function loadRoxyConfig(options?: {
  envFile?: string;
  searchDirs?: readonly string[];
}): RoxyConfig {
  const candidates: string[] = [];
  if (options?.envFile) {
    candidates.push(resolve(options.envFile));
  } else {
    candidates.push(resolve(process.cwd(), ".env"));
    for (const dir of options?.searchDirs ?? []) {
      candidates.push(resolve(dir, ".env"));
    }
  }

  let fileEnv: Record<string, string> = {};
  for (const candidate of candidates) {
    if (existsSync(candidate)) {
      fileEnv = parseEnvFile(candidate);
      break;
    }
  }

  const pick = (key: string): string => {
    if (options?.envFile) {
      return (fileEnv[key] ?? process.env[key] ?? "").trim();
    }
    return (process.env[key] || fileEnv[key] || "").trim();
  };

  const rawApiUrl = pick("ROXY_API_URL").replace(/\/+$/, "");
  const apiUrl = rawApiUrl && !/^https?:\/\//i.test(rawApiUrl) ? `http://${rawApiUrl}` : rawApiUrl;
  const apiKey = pick("ROXY_API_KEY");
  const rawLimit = pick("ROXY_API_LIMIT_PER_MINUTES") || "50";
  const parsedLimit = Number.parseInt(rawLimit, 10);
  const limitPerMinute = Number.isFinite(parsedLimit) && parsedLimit > 0 ? parsedLimit : 50;
  const defaultWindowId = pick("ROXY_WINDOW_ID") || undefined;

  if (!apiUrl) {
    throw new ToolError("CONFIG_INVALID", "Missing ROXY_API_URL for RoxyBrowser Local API", {
      hint: "Set ROXY_API_URL in .env or environment (e.g. http://127.0.0.1:50000).",
    });
  }
  if (!apiKey) {
    throw new ToolError("CONFIG_INVALID", "Missing ROXY_API_KEY for RoxyBrowser Local API", {
      hint: "Set ROXY_API_KEY in .env or environment.",
    });
  }

  return { apiUrl, apiKey, limitPerMinute, defaultWindowId };
}

export class RoxyClient {
  constructor(
    private readonly config: RoxyConfig,
    private readonly fetchImpl: typeof fetch = fetch
  ) {}

  private async request<T>(
    method: "GET" | "POST",
    path: string,
    options?: { query?: Record<string, string | undefined>; body?: Record<string, unknown> }
  ): Promise<T> {
    const url = new URL(`${this.config.apiUrl}${path}`);
    if (options?.query) {
      for (const [k, v] of Object.entries(options.query)) {
        if (v !== undefined && v !== "") {
          url.searchParams.set(k, v);
        }
      }
    }

    let response: Response;
    try {
      response = await this.fetchImpl(url.toString(), {
        method,
        headers: {
          "Content-Type": "application/json",
          token: this.config.apiKey,
        },
        body: options?.body ? JSON.stringify(options.body) : undefined,
        signal: AbortSignal.timeout(15_000),
      });
    } catch (err) {
      throw new ToolError("NETWORK_ERROR", `Failed to reach RoxyBrowser Local API at ${this.config.apiUrl}`, {
        hint: "Ensure RoxyBrowser is running and Local API is enabled.",
        cause: err,
      });
    }

    if (!response.ok) {
      throw new ToolError("NETWORK_ERROR", `RoxyBrowser API HTTP ${response.status} on ${path}`);
    }

    const payload = (await response.json()) as RoxyApiEnvelope<T>;
    if (typeof payload.code === "number" && payload.code !== 0) {
      throw new ToolError(
        "UPSTREAM_ERROR",
        `RoxyBrowser API error (code ${payload.code}): ${payload.msg ?? "Unknown error"}`
      );
    }
    return payload.data as T;
  }

  async listWorkspaces(): Promise<RoxyWorkspace[]> {
    const data = await this.request<{ rows?: Array<Record<string, unknown>> } | Array<Record<string, unknown>>>(
      "GET",
      "/browser/workspace"
    );
    const rows = Array.isArray(data) ? data : (data?.rows ?? []);
    return rows.map((row) => ({
      id: String(row.id ?? row.workspaceId ?? ""),
      workspaceName: String(row.workspaceName ?? row.name ?? ""),
    }));
  }

  async listBrowsers(workspaceId?: string): Promise<RoxyBrowserProfile[]> {
    const data = await this.request<{ rows?: Array<Record<string, unknown>> } | Array<Record<string, unknown>>>(
      "GET",
      "/browser/list_v3",
      { query: { workspaceId, page_index: "1", page_size: "100" } }
    );
    const rows = Array.isArray(data) ? data : (data?.rows ?? []);
    return rows.map((row) => ({
      dirId: String(row.dirId ?? row.id ?? ""),
      workspaceId: String(row.workspaceId ?? workspaceId ?? ""),
      windowName: row.windowName ? String(row.windowName) : undefined,
      windowRemark: row.windowRemark ? String(row.windowRemark) : undefined,
      seq: typeof row.seq === "number" ? row.seq : undefined,
    }));
  }

  async getConnectionInfo(dirIds?: readonly string[]): Promise<RoxyConnectionInfo[]> {
    const data = await this.request<Array<Record<string, unknown>> | Record<string, unknown>>(
      "GET",
      "/browser/connection_info",
      { query: dirIds && dirIds.length > 0 ? { dirIds: dirIds.join(",") } : undefined }
    );
    const rows = Array.isArray(data) ? data : data ? [data] : [];
    return rows
      .filter((row) => typeof row.ws === "string" && row.ws.length > 0)
      .map((row) => ({
        dirId: String(row.dirId ?? row.id ?? ""),
        ws: String(row.ws),
        http: typeof row.http === "string" ? row.http : undefined,
        pid: typeof row.pid === "number" ? row.pid : undefined,
      }));
  }

  async openBrowser(workspaceId: string, dirId: string, args: readonly string[] = []): Promise<RoxyConnectionInfo> {
    const data = await this.request<Record<string, unknown>>("POST", "/browser/open", {
      body: { workspaceId, dirId, args },
    });
    const ws = typeof data?.ws === "string" ? data.ws : "";
    if (!ws) {
      throw new ToolError("UPSTREAM_ERROR", `RoxyBrowser did not return a CDP ws endpoint for dirId=${dirId}`);
    }
    return {
      dirId: String(data?.dirId ?? dirId),
      ws,
      http: typeof data?.http === "string" ? data.http : undefined,
      pid: typeof data?.pid === "number" ? data.pid : undefined,
    };
  }

  async resolveCdpEndpoint(params: {
    dirId?: string;
    workspaceId?: string;
    name?: string;
    openIfClosed?: boolean;
  }): Promise<{ ws: string; dirId: string; workspaceId?: string; windowName?: string; opened: boolean }> {
    let targetDirId = params.dirId ?? (!params.name ? this.config.defaultWindowId : undefined);
    let targetWorkspaceId = params.workspaceId;
    let targetName = params.name;

    if (!targetDirId && targetName) {
      const workspaces = targetWorkspaceId
        ? [{ id: targetWorkspaceId, workspaceName: "" }]
        : await this.listWorkspaces();
      for (const ws of workspaces) {
        const browsers = await this.listBrowsers(ws.id);
        const match = browsers.find(
          (b) => b.windowName?.toLowerCase() === targetName!.toLowerCase()
        );
        if (match) {
          targetDirId = match.dirId;
          targetWorkspaceId = match.workspaceId || ws.id;
          targetName = match.windowName;
          break;
        }
      }
      if (!targetDirId) {
        throw new ToolError("NOT_FOUND", `RoxyBrowser profile named "${targetName}" not found`);
      }
    }

    const active = await this.getConnectionInfo(targetDirId ? [targetDirId] : undefined);
    if (targetDirId) {
      const running = active.find((item) => item.dirId === targetDirId || !item.dirId);
      if (running) {
        return {
          ws: running.ws,
          dirId: targetDirId,
          workspaceId: targetWorkspaceId,
          windowName: targetName,
          opened: false,
        };
      }
    } else if (active.length === 1) {
      return {
        ws: active[0]!.ws,
        dirId: active[0]!.dirId,
        workspaceId: targetWorkspaceId,
        windowName: targetName,
        opened: false,
      };
    } else if (active.length > 1) {
      throw new ToolError("INVALID_INPUT", "Multiple RoxyBrowser windows are open; specify --dir-id or --name", {
        hint: `Open dirIds: ${active.map((a) => a.dirId).join(", ")}`,
      });
    }

    if (!targetDirId) {
      throw new ToolError("INVALID_INPUT", "No open RoxyBrowser window detected; specify --dir-id or --name", {
        hint: "Run 'ani gflow auth roxy-list' to inspect available RoxyBrowser profiles.",
      });
    }

    if (!params.openIfClosed) {
      throw new ToolError("NOT_FOUND", `RoxyBrowser profile "${targetDirId}" is not currently open`, {
        hint: "Open it in RoxyBrowser or pass --open to launch it automatically.",
      });
    }

    if (!targetWorkspaceId) {
      const workspaces = await this.listWorkspaces();
      for (const ws of workspaces) {
        const browsers = await this.listBrowsers(ws.id);
        const match = browsers.find((b) => b.dirId === targetDirId);
        if (match) {
          targetWorkspaceId = match.workspaceId || ws.id;
          targetName = targetName ?? match.windowName;
          break;
        }
      }
    }
    if (!targetWorkspaceId) {
      throw new ToolError("INVALID_INPUT", `Could not resolve workspaceId for dirId=${targetDirId}`, {
        hint: "Pass --workspace-id <id> explicitly.",
      });
    }

    const opened = await this.openBrowser(targetWorkspaceId, targetDirId);
    return {
      ws: opened.ws,
      dirId: targetDirId,
      workspaceId: targetWorkspaceId,
      windowName: targetName,
      opened: true,
    };
  }
}
