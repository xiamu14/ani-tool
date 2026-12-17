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

  test("preserves notes/examples, indexes schema enums in search, describes by service, validates inputs, and deduplicates re-registration", async () => {
    const root = mkdtempSync(join(tmpdir(), "connector-discovery-"));
    tempDirs.push(root);
    const paths = resolveRuntimePaths(root);

    let fetchCalls = 0;
    const mockFetch: typeof fetch = (async () => {
      fetchCalls += 1;
      return new Response(JSON.stringify({ id: "job-1" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }) as typeof fetch;

    const runtime = createAppRuntime(paths, {
      secretBackend: new EncryptedFileBackend(paths.vaultFile, "test-pass"),
      fetchImpl: mockFetch,
    });

    const jsonSpecPath = join(root, "img-api.json");
    writeFileSync(
      jsonSpecPath,
      JSON.stringify({
        name: "img-api",
        base_url: "https://api.img.test",
        endpoints: {
          create_image: { method: "POST", path: "/v1/images" },
        },
      }),
      "utf8"
    );
    runtime.connectors.registerFromFile(jsonSpecPath);

    const yamlSpecPath = join(root, "img-api.yaml");
    writeFileSync(
      yamlSpecPath,
      `name: img-api
base_url: https://api.img.test
notes: Use HTTPS URLs for reference images.
endpoints:
  create_image:
    method: POST
    path: /v1/images
    summary: Submit image generation job
    notes: Returns async task id; poll get_task for result.
    examples:
      - model: nano-banana-2
        prompt: Studio portrait
    input_schema:
      type: object
      required:
        - model
        - prompt
      properties:
        model:
          type: string
          description: Target image model identifier
          enum:
            - nano-banana-2
            - flux-pro
        prompt:
          type: string
        image_urls:
          type: array
          items:
            type: string
`,
      "utf8"
    );
    runtime.connectors.registerFromFile(yamlSpecPath);

    // Re-registering .yaml over .json must not leave duplicate entries
    expect(runtime.connectors.list()).toHaveLength(1);

    // Search matches enum value inside inputSchema and returns notes/examples
    const searchHits = runtime.discovery.search("nano-banana-2");
    expect(searchHits).toHaveLength(1);
    expect(searchHits[0]?.id).toBe("img-api.create_image");
    expect(searchHits[0]?.notes).toContain("HTTPS URLs");
    expect(searchHits[0]?.notes).toContain("poll get_task");
    expect(searchHits[0]?.examples).toHaveLength(1);

    // describeTarget works with service name directly
    const serviceDesc = runtime.discovery.describeTarget("img-api");
    expect("capabilities" in serviceDesc).toBe(true);
    if ("capabilities" in serviceDesc) {
      expect(serviceDesc.service).toBe("img-api");
      expect(serviceDesc.baseUrl).toBe("https://api.img.test");
      expect(serviceDesc.capabilities).toHaveLength(1);
    }

    // Pre-request schema validation rejects bad enum before calling fetch
    await expect(
      runtime.connectors.call("img-api.create_image", {
        model: "gemini-nano-banana-3",
        prompt: "test",
      })
    ).rejects.toThrow(/Invalid value "gemini-nano-banana-3" for "model"/);
    expect(fetchCalls).toBe(0);

    // Pre-request schema validation rejects missing required fields
    await expect(
      runtime.connectors.call("img-api.create_image", { model: "nano-banana-2" })
    ).rejects.toThrow(/Missing required field\(s\).*prompt/);
    expect(fetchCalls).toBe(0);

    // Valid input succeeds
    const res = await runtime.connectors.call("img-api.create_image", {
      model: "nano-banana-2",
      prompt: "test",
    });
    expect(res.ok).toBe(true);
    expect(fetchCalls).toBe(1);

    await runtime.close();
  });
});
