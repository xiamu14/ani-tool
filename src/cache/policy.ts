import { createHash } from "node:crypto";
import type { CachePolicySpec } from "../shared/types.ts";

export type CacheTier = "ttl" | "immutable" | "idempotency";

export interface CacheWriteDecision {
  readonly shouldStore: boolean;
  readonly tier?: CacheTier;
  readonly immutable: boolean;
  readonly expiresAtMs: number | null;
}

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableStringify(item)).join(",")}]`;
  }
  const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) =>
    a.localeCompare(b)
  );
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableStringify(v)}`).join(",")}}`;
}

export function buildCacheKey(params: {
  service: string;
  endpoint: string;
  profile: string;
  input: unknown;
  idempotencyKey?: string;
}): string {
  const payload = params.idempotencyKey
    ? `idem:${params.idempotencyKey}`
    : stableStringify(params.input ?? {});
  const digest = createHash("sha256")
    .update(`${params.service}|${params.endpoint}|${params.profile}|${payload}`)
    .digest("hex");
  return `${params.service}:${params.endpoint}:${digest.slice(0, 24)}`;
}

function readNestedField(data: unknown, path: string): unknown {
  let current: unknown = data;
  for (const segment of path.split(".")) {
    if (current === null || typeof current !== "object") {
      return undefined;
    }
    current = (current as Record<string, unknown>)[segment];
  }
  return current;
}

export function evaluateCacheWrite(
  policy: CachePolicySpec | undefined,
  responseData: unknown,
  nowMs: number = Date.now()
): CacheWriteDecision {
  if (!policy) {
    return { shouldStore: false, immutable: false, expiresAtMs: null };
  }

  if (policy.immutableWhen) {
    const fieldVal = readNestedField(responseData, policy.immutableWhen.field);
    if (typeof fieldVal === "string") {
      const lowerVal = fieldVal.toLowerCase();
      const matched = policy.immutableWhen.values.some((v) => v.toLowerCase() === lowerVal);
      if (matched) {
        return {
          shouldStore: true,
          tier: "immutable",
          immutable: true,
          expiresAtMs: null,
        };
      }
    }
  }

  if (policy.idempotencyTtlSeconds && policy.idempotencyTtlSeconds > 0) {
    return {
      shouldStore: true,
      tier: "idempotency",
      immutable: false,
      expiresAtMs: nowMs + policy.idempotencyTtlSeconds * 1000,
    };
  }

  if (policy.ttlSeconds && policy.ttlSeconds > 0) {
    return {
      shouldStore: true,
      tier: "ttl",
      immutable: false,
      expiresAtMs: nowMs + policy.ttlSeconds * 1000,
    };
  }

  return { shouldStore: false, immutable: false, expiresAtMs: null };
}
