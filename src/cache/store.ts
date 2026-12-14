import type { Database } from "bun:sqlite";
import type { CacheTier } from "./policy.ts";

export interface CachedEntry {
  readonly cacheKey: string;
  readonly service: string;
  readonly endpoint: string;
  readonly tier: CacheTier;
  readonly data: unknown;
  readonly statusCode?: number;
  readonly immutable: boolean;
  readonly expiresAtMs: number | null;
}

interface CacheRow {
  cache_key: string;
  service: string;
  endpoint: string;
  tier: string;
  payload_json: string;
  status_code: number | null;
  immutable: number;
  expires_at: number | null;
}

export class ResponseCacheStore {
  constructor(private readonly db: Database) {}

  get(cacheKey: string, nowMs: number = Date.now()): CachedEntry | null {
    const row = this.db
      .query<CacheRow, [string]>(
        `SELECT cache_key, service, endpoint, tier, payload_json, status_code, immutable, expires_at
         FROM response_cache WHERE cache_key = ?1`
      )
      .get(cacheKey);
    if (!row) {
      return null;
    }
    const isImmutable = row.immutable === 1;
    if (!isImmutable && row.expires_at !== null && row.expires_at <= nowMs) {
      this.db.query("DELETE FROM response_cache WHERE cache_key = ?1").run(cacheKey);
      return null;
    }
    return {
      cacheKey: row.cache_key,
      service: row.service,
      endpoint: row.endpoint,
      tier: row.tier as CacheTier,
      data: JSON.parse(row.payload_json),
      ...(row.status_code !== null ? { statusCode: row.status_code } : {}),
      immutable: isImmutable,
      expiresAtMs: row.expires_at,
    };
  }

  put(entry: CachedEntry, nowMs: number = Date.now()): void {
    this.db
      .query(
        `INSERT INTO response_cache (
           cache_key, service, endpoint, tier, payload_json, status_code, immutable, expires_at, created_at
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
         ON CONFLICT(cache_key) DO UPDATE SET
           tier = excluded.tier,
           payload_json = excluded.payload_json,
           status_code = excluded.status_code,
           immutable = excluded.immutable,
           expires_at = excluded.expires_at,
           created_at = excluded.created_at`
      )
      .run(
        entry.cacheKey,
        entry.service,
        entry.endpoint,
        entry.tier,
        JSON.stringify(entry.data),
        entry.statusCode ?? null,
        entry.immutable ? 1 : 0,
        entry.expiresAtMs,
        nowMs
      );
  }

  invalidateService(service: string): number {
    const res = this.db.query("DELETE FROM response_cache WHERE service = ?1").run(service);
    return res.changes;
  }

  clearAll(): number {
    const res = this.db.query("DELETE FROM response_cache").run();
    return res.changes;
  }
}
