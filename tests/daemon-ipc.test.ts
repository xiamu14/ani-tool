import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pingDaemon, sendDaemonRpc } from "../src/daemon/client.ts";
import { createAppRuntime } from "../src/daemon/runtime-context.ts";
import { startDaemonServer } from "../src/daemon/server.ts";
import { handleGatewayRequest } from "../src/gateway/mcp-server.ts";
import { resolveRuntimePaths } from "../src/shared/paths.ts";
import { EncryptedFileBackend } from "../src/vault/index.ts";

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("Daemon IPC & Ultra-MCP Gateway", () => {
  test("serves JSON-RPC over Unix socket and exposes exactly 4 MCP meta-tools", async () => {
    const root = mkdtempSync(join(tmpdir(), "daemon-test-"));
    tempDirs.push(root);
    const paths = resolveRuntimePaths(root);

    const runtime = createAppRuntime(paths, {
      secretBackend: new EncryptedFileBackend(paths.vaultFile, "test-pass"),
    });

    const specPath = join(root, "ping-api.yaml");
    writeFileSync(
      specPath,
      `name: ping-api
base_url: https://ping.example.test
endpoints:
  health:
    method: GET
    path: /health
    summary: Check service health
`,
      "utf8"
    );
    runtime.connectors.registerFromFile(specPath);

    // Verify Ultra-MCP gateway exposes exactly 4 meta-tools.
    const listRes = (await handleGatewayRequest(runtime, {
      id: 1,
      method: "tools/list",
    })) as { result: { tools: Array<{ name: string }> } };
    expect(listRes.result.tools.map((t) => t.name)).toEqual([
      "search_capabilities",
      "describe_capability",
      "call_capability",
      "load_skill",
    ]);

    // Start local Unix socket daemon and query via IPC client.
    const daemon = startDaemonServer(runtime, { idleTimeoutMs: 0 });
    const ping = await pingDaemon(paths);
    expect(ping?.pid).toBe(process.pid);

    const found = await sendDaemonRpc<Array<{ id: string }>>(
      paths.daemonSocketFile,
      "discovery.search",
      { query: "health" }
    );
    expect(found.map((c) => c.id)).toContain("ping-api.health");

    await daemon.stop();
    expect(existsSync(paths.daemonSocketFile)).toBe(false);
  });
});
