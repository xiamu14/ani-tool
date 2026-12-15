import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ResponseCache } from "../src/cache/index.ts";
import { resolveRuntimePaths } from "../src/shared/paths.ts";
import { openStateDatabase } from "../src/storage/database.ts";

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("ResponseCache", () => {
  test("supports TTL expiration, immutable terminal caching, and service invalidation", () => {
    const root = mkdtempSync(join(tmpdir(), "cache-test-"));
    tempDirs.push(root);
    const db = openStateDatabase(resolveRuntimePaths(root));
    const cache = new ResponseCache(db);

    const t0 = 1_000_000;
    const tier1 = cache.record({
      service: "video-svc",
      endpoint: "list_models",
      profile: "default",
      input: { region: "us" },
      policy: { ttlSeconds: 60 },
      data: { models: ["v1"] },
      nowMs: t0,
    });
    expect(tier1).toBe("ttl");

    expect(
      cache.lookup({
        service: "video-svc",
        endpoint: "list_models",
        profile: "default",
        input: { region: "us" },
        nowMs: t0 + 30_000,
      })?.data
    ).toEqual({ models: ["v1"] });

    expect(
      cache.lookup({
        service: "video-svc",
        endpoint: "list_models",
        profile: "default",
        input: { region: "us" },
        nowMs: t0 + 61_000,
      })
    ).toBeNull();

    // In-progress status with immutableWhen-only policy should NOT be cached.
    const pendingTier = cache.record({
      service: "video-svc",
      endpoint: "get_task",
      profile: "default",
      input: { task_id: "t-pending" },
      policy: {
        immutableWhen: { field: "status", values: ["completed", "failed"] },
      },
      data: { status: "RUNNING" },
      nowMs: t0,
    });
    expect(pendingTier).toBeUndefined();

    // Case-insensitive terminal status match caches permanently.
    const immTier = cache.record({
      service: "video-svc",
      endpoint: "get_task",
      profile: "default",
      input: { task_id: "t1" },
      policy: {
        immutableWhen: { field: "status", values: ["completed", "failed"] },
      },
      data: { status: "COMPLETED", url: "https://example.com/out.mp4" },
      nowMs: t0,
    });
    expect(immTier).toBe("immutable");

    // Still hits far in the future because terminal state is immutable.
    const hit = cache.lookup({
      service: "video-svc",
      endpoint: "get_task",
      profile: "default",
      input: { task_id: "t1" },
      nowMs: t0 + 365 * 86_400_000,
    });
    expect(hit?.immutable).toBe(true);
    expect(hit?.data).toEqual({ status: "COMPLETED", url: "https://example.com/out.mp4" });

    expect(cache.invalidateService("video-svc")).toBe(1);
    db.close();
  });
});
