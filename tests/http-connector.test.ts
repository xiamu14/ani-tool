import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createAppRuntime } from "../src/daemon/runtime-context.ts";
import { generateConnectorClient } from "../src/discovery/client-codegen.ts";
import { resolveRuntimePaths } from "../src/shared/paths.ts";
import { EncryptedFileBackend, parseInjectionRule } from "../src/vault/index.ts";

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("ConnectorManager", () => {
  test("registers YAML spec, injects auth, caches terminal responses, and cascades remove", async () => {
    const root = mkdtempSync(join(tmpdir(), "connector-test-"));
    tempDirs.push(root);
    const paths = resolveRuntimePaths(root);

    let fetchCalls = 0;
    let seenAuthHeader: string | null = null;
    const mockFetch: typeof fetch = (async (url, init) => {
      fetchCalls += 1;
      seenAuthHeader = new Headers(init?.headers).get("X-API-Key");
      if (String(url).endsWith("/tasks/t-42")) {
        return new Response(JSON.stringify({ id: "t-42", status: "completed", url: "https://cdn/v.mp4" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }) as typeof fetch;

    const runtime = createAppRuntime(paths, {
      secretBackend: new EncryptedFileBackend(paths.vaultFile, "test-pass"),
      fetchImpl: mockFetch,
    });

    await runtime.vault.setSecret({
      service: "demo-api",
      secret: "secret-xyz",
      injection: parseInjectionRule("header:X-API-Key={secret}"),
    });

    const specPath = join(root, "demo-api.yaml");
    writeFileSync(
      specPath,
      `name: demo-api
base_url: https://api.example.test/v1
auth: vault:demo-api
endpoints:
  get_task:
    method: GET
    path: /tasks/{task_id}
    summary: Fetch async job status
    cache:
      ttl: 10s
      immutable_when: "status in ['completed', 'failed']"
`,
      "utf8"
    );

    const spec = runtime.connectors.registerFromFile(specPath);
    const sdkFile = generateConnectorClient(paths, spec);
    expect(existsSync(sdkFile)).toBe(true);

    const first = await runtime.connectors.call("demo-api.get_task", { task_id: "t-42" });
    expect(first.fromCache).toBe(false);
    expect(first.cacheTier).toBe("immutable");
    expect(seenAuthHeader).toBe("secret-xyz");
    expect(fetchCalls).toBe(1);

    const second = await runtime.connectors.call("demo-api.get_task", { task_id: "t-42" });
    expect(second.fromCache).toBe(true);
    expect(second.cacheTier).toBe("immutable");
    expect(fetchCalls).toBe(1);

    const removed = await runtime.connectors.remove("demo-api", { purgeAuth: true });
    expect(removed.removed).toBe(true);
    expect(removed.clearedCacheEntries).toBe(1);
    expect(removed.removedAuth).toBe(true);
    expect(existsSync(sdkFile)).toBe(false);

    await runtime.close();
  });
});
