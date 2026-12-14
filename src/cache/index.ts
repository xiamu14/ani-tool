import type { Database } from "bun:sqlite";
import type { CachePolicySpec } from "../shared/types.ts";
import { buildCacheKey, evaluateCacheWrite, type CacheTier } from "./policy.ts";
import { ResponseCacheStore, type CachedEntry } from "./store.ts";

export type { CacheTier, CachedEntry };

export class ResponseCache {
  private readonly store: ResponseCacheStore;

  constructor(db: Database) {
    this.store = new ResponseCacheStore(db);
  }

  lookup(params: {
    service: string;
    endpoint: string;
    profile: string;
    input: unknown;
    idempotencyKey?: string;
    nowMs?: number;
  }): CachedEntry | null {
    const key = buildCacheKey(params);
    return this.store.get(key, params.nowMs);
  }

  record(params: {
    service: string;
    endpoint: string;
    profile: string;
    input: unknown;
    idempotencyKey?: string;
    policy: CachePolicySpec | undefined;
    data: unknown;
    statusCode?: number;
    nowMs?: number;
  }): CacheTier | undefined {
    const decision = evaluateCacheWrite(params.policy, params.data, params.nowMs);
    if (!decision.shouldStore || !decision.tier) {
      return undefined;
    }
    const cacheKey = buildCacheKey(params);
    this.store.put(
      {
        cacheKey,
        service: params.service,
        endpoint: params.endpoint,
        tier: decision.tier,
        data: params.data,
        statusCode: params.statusCode,
        immutable: decision.immutable,
        expiresAtMs: decision.expiresAtMs,
      },
      params.nowMs
    );
    return decision.tier;
  }

  invalidateService(service: string): number {
    return this.store.invalidateService(service);
  }

  clearAll(): number {
    return this.store.clearAll();
  }
}
