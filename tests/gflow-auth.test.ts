import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { handleGflowCommand } from "../src/cli/commands/gflow.ts";
import { handleMcpCommand } from "../src/cli/commands/mcp.ts";
import { createAppRuntime } from "../src/daemon/runtime-context.ts";
import { GflowAuthManager, type CommandRunner } from "../src/gflow/auth-manager.ts";
import { loadRoxyConfig, parseEnvFile, RoxyClient } from "../src/gflow/roxy-client.ts";
import { resolveRuntimePaths } from "../src/shared/paths.ts";

describe("gflow RoxyBrowser cookie bridge & auth commands", () => {
  let tempRoot: string;

  beforeEach(() => {
    tempRoot = mkdtempSync(join(tmpdir(), "ani-gflow-test-"));
  });

  afterEach(() => {
    rmSync(tempRoot, { recursive: true, force: true });
  });

  test("loads ROXY_API_URL and ROXY_API_KEY from .env file", () => {
    const envPath = join(tempRoot, ".env");
    writeFileSync(
      envPath,
      'ROXY_API_URL="http://127.0.0.1:50000/"\nROXY_API_KEY="test-key-123"\nROXY_API_LIMIT_PER_MINUTES=60\n',
      "utf8"
    );

    const parsed = parseEnvFile(envPath);
    expect(parsed.ROXY_API_KEY).toBe("test-key-123");

    const cfg = loadRoxyConfig({ envFile: envPath });
    expect(cfg.apiUrl).toBe("http://127.0.0.1:50000");
    expect(cfg.apiKey).toBe("test-key-123");
    expect(cfg.limitPerMinute).toBe(60);

    const noSchemePath = join(tempRoot, ".env.noscheme");
    writeFileSync(
      noSchemePath,
      'ROXY_API_URL="127.0.0.1:50000"\nROXY_API_KEY="k2"\nROXY_WINDOW_ID="win-default-1"\n',
      "utf8"
    );
    const noSchemeCfg = loadRoxyConfig({ envFile: noSchemePath });
    expect(noSchemeCfg.apiUrl).toBe("http://127.0.0.1:50000");
    expect(noSchemeCfg.defaultWindowId).toBe("win-default-1");
  });

  test("RoxyClient resolves active CDP endpoint and opens closed profile when requested", async () => {
    const calls: string[] = [];
    const mockFetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(typeof input === "string" ? input : input.toString());
      calls.push(`${init?.method ?? "GET"} ${url.pathname}${url.search}`);
      expect((init?.headers as Record<string, string>)?.token).toBe("secret-token");

      if (url.pathname === "/browser/workspace") {
        return Response.json({ code: 0, data: { rows: [{ id: "ws1", workspaceName: "Default" }] } });
      }
      if (url.pathname === "/browser/list_v3") {
        return Response.json({
          code: 0,
          data: { rows: [{ dirId: "dir-a", workspaceId: "ws1", windowName: "Google-Pro" }] },
        });
      }
      if (url.pathname === "/browser/connection_info") {
        return Response.json({ code: 0, data: [] });
      }
      if (url.pathname === "/browser/open") {
        return Response.json({
          code: 0,
          data: { dirId: "dir-a", ws: "ws://127.0.0.1:52314/devtools/browser/abc" },
        });
      }
      return new Response("Not Found", { status: 404 });
    }) as typeof fetch;

    const client = new RoxyClient(
      { apiUrl: "http://127.0.0.1:50000", apiKey: "secret-token", limitPerMinute: 50 },
      mockFetch
    );

    const resolved = await client.resolveCdpEndpoint({ name: "Google-Pro", openIfClosed: true });
    expect(resolved.ws).toBe("ws://127.0.0.1:52314/devtools/browser/abc");
    expect(resolved.dirId).toBe("dir-a");
    expect(resolved.opened).toBe(true);
    expect(calls.some((c) => c.startsWith("POST /browser/open"))).toBe(true);
  });

  test("ani gflow auth login/switch/logout delegates to cookie bridge and gflow CLI", async () => {
    const paths = resolveRuntimePaths(join(tempRoot, "ani-home"));
    const runtime = createAppRuntime(paths);
    const executed: string[][] = [];

    const runner: CommandRunner = async (cmd) => {
      executed.push([...cmd]);
      if (cmd.some((part) => part.endsWith("gflow-cookie-bridge.py"))) {
        return {
          exitCode: 0,
          stdout: JSON.stringify({ ok: true, profileDir: "/tmp/profile_work", cookieCount: 18, strategy: "chrome" }),
          stderr: "",
        };
      }
      if (cmd.includes("status")) {
        return { exitCode: 0, stdout: "Profile work: signed in", stderr: "" };
      }
      return { exitCode: 0, stdout: "ok", stderr: "" };
    };

    const mockRoxy = new RoxyClient(
      { apiUrl: "http://127.0.0.1:50000", apiKey: "k", limitPerMinute: 50 },
      (async (input: string | URL | Request) => {
        const url = new URL(typeof input === "string" ? input : input.toString());
        if (url.pathname === "/browser/connection_info") {
          return Response.json({
            code: 0,
            data: [{ dirId: "dir-1", ws: "ws://127.0.0.1:59999/devtools/browser/1" }],
          });
        }
        return Response.json({ code: 0, data: [] });
      }) as typeof fetch
    );

    const manager = new GflowAuthManager(paths, runner, () => mockRoxy);

    try {
      const loginRes = (await handleGflowCommand(
        runtime,
        ["auth", "login", "--from", "roxyChrome", "--profile", "work"],
        manager
      )) as Record<string, unknown>;
      expect(loginRes.profile).toBe("work");
      expect(loginRes.dirId).toBe("dir-1");
      expect(executed.some((c) => c.includes("export-cdp"))).toBe(true);
      expect(executed.some((c) => c.includes("use") && c.includes("work"))).toBe(true);

      const switchRes = (await handleGflowCommand(
        runtime,
        ["auth", "switch", "personal"],
        manager
      )) as Record<string, unknown>;
      expect(switchRes.activeProfile).toBe("personal");

      const logoutRes = (await handleGflowCommand(
        runtime,
        ["auth", "logout", "--profile", "work"],
        manager
      )) as Record<string, unknown>;
      expect(logoutRes.loggedOut).toBe("work");

      const creditsRes = (await handleGflowCommand(
        runtime,
        ["credits", "user"],
        manager
      )) as Record<string, unknown>;
      expect(creditsRes.ok).toBe(true);
      expect(executed.some((c) => c.includes("credits") && c.includes("user"))).toBe(true);

      const beforeBlockedCount = executed.length;
      for (const blocked of [
        ["image", "batch"],
        ["video", "edit"],
        ["character", "list"],
        ["scene", "create"],
        ["instructions", "list"],
        ["doctor", "--composer"],
        ["project", "create", "demo"],
        ["video", "i2v", "--end-frame", "end.png"],
        ["image", "t2i", "cat", "--browser-visibility", "headed"],
      ]) {
        await expect(handleGflowCommand(runtime, blocked, manager)).rejects.toThrow("Headed Flow UI is disabled");
      }
      expect(executed.length).toBe(beforeBlockedCount);
    } finally {
      await runtime.close();
    }
  });

  test("ani mcp install persists --timeout and rejects invalid values", async () => {
    const paths = resolveRuntimePaths(join(tempRoot, "ani-mcp-home"));
    const runtime = createAppRuntime(paths);
    try {
      await handleMcpCommand(runtime, [
        "install",
        "gflow",
        "--command",
        "gflow",
        "--args",
        '["mcp","run"]',
        "--timeout",
        "300000",
        "--skip-introspect",
      ]);
      const entry = runtime.mcp.get("gflow");
      expect(entry?.timeoutMs).toBe(300000);

      await expect(
        handleMcpCommand(runtime, [
          "install",
          "bad",
          "--command",
          "gflow",
          "--timeout",
          "-5",
          "--skip-introspect",
        ])
      ).rejects.toThrow("Invalid --timeout value");
    } finally {
      await runtime.close();
    }
  });
});
