import { existsSync, readFileSync } from "node:fs";
import { ToolError } from "../shared/errors.ts";
import type { CachePolicySpec } from "../shared/types.ts";

export interface RetryPolicySpec {
  readonly maxAttempts: number;
  readonly baseDelayMs: number;
  readonly retryStatuses: readonly number[];
}

export interface HttpEndpointSpec {
  readonly name: string;
  readonly method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  readonly path: string;
  readonly summary: string;
  readonly tags: readonly string[];
  readonly notes?: string;
  readonly examples?: readonly Record<string, unknown>[];
  readonly inputSchema?: Record<string, unknown>;
  readonly cache?: CachePolicySpec;
  readonly headers?: Record<string, string>;
}

export interface HttpConnectorSpec {
  readonly name: string;
  readonly baseUrl: string;
  readonly authRef?: string;
  readonly notes?: string;
  readonly defaultHeaders: Record<string, string>;
  readonly timeoutMs: number;
  readonly retry: RetryPolicySpec;
  readonly endpoints: Record<string, HttpEndpointSpec>;
}

export function parseDurationSeconds(raw: unknown): number | undefined {
  if (typeof raw === "number" && Number.isFinite(raw)) {
    return raw;
  }
  if (typeof raw !== "string") {
    return undefined;
  }
  const match = raw.trim().match(/^(\d+(?:\.\d+)?)\s*(ms|s|m|h|d)$/i);
  if (!match) {
    return undefined;
  }
  const value = Number(match[1]);
  const unit = (match[2] ?? "s").toLowerCase();
  if (unit === "ms") return value / 1000;
  if (unit === "s") return value;
  if (unit === "m") return value * 60;
  if (unit === "h") return value * 3600;
  if (unit === "d") return value * 86400;
  return undefined;
}

function parseCacheSpec(raw: unknown, idempotencyRaw?: unknown): CachePolicySpec | undefined {
  if (raw === false && !idempotencyRaw) {
    return undefined;
  }
  const obj = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const idem =
    idempotencyRaw && typeof idempotencyRaw === "object"
      ? (idempotencyRaw as Record<string, unknown>)
      : {};

  const ttlSeconds = parseDurationSeconds(obj.ttlSeconds ?? obj.ttl);
  const idempotencyTtlSeconds = parseDurationSeconds(
    obj.idempotencyTtlSeconds ?? idem.ttlSeconds ?? idem.ttl
  );

  let immutableWhen: CachePolicySpec["immutableWhen"];
  const rawImm = obj.immutableWhen ?? obj.immutable_when;
  if (rawImm && typeof rawImm === "object") {
    const immObj = rawImm as Record<string, unknown>;
    if (typeof immObj.field === "string" && Array.isArray(immObj.values)) {
      immutableWhen = {
        field: immObj.field,
        values: immObj.values.map(String),
      };
    }
  } else if (typeof rawImm === "string") {
    const match = rawImm.match(/^([\w.]+)\s+in\s+\[([^\]]+)\]$/);
    if (match) {
      const field = match[1] ?? "";
      const vals = (match[2] ?? "")
        .split(",")
        .map((s) => s.trim().replace(/^['"]|['"]$/g, ""))
        .filter(Boolean);
      if (field && vals.length > 0) {
        immutableWhen = { field, values: vals };
      }
    }
  }

  if (!ttlSeconds && !immutableWhen && !idempotencyTtlSeconds) {
    return undefined;
  }
  return { ttlSeconds, immutableWhen, idempotencyTtlSeconds };
}

export function parseConnectorText(content: string, sourceLabel: string): HttpConnectorSpec {
  let raw: unknown;
  try {
    raw = sourceLabel.endsWith(".json") ? JSON.parse(content) : Bun.YAML.parse(content);
  } catch (err) {
    throw new ToolError("CONFIG_INVALID", `Failed to parse connector spec: ${sourceLabel}`, {
      cause: err,
    });
  }

  if (!raw || typeof raw !== "object") {
    throw new ToolError("CONFIG_INVALID", `Connector spec must be an object: ${sourceLabel}`);
  }
  const obj = raw as Record<string, unknown>;
  const name = typeof obj.name === "string" ? obj.name.trim() : "";
  const baseUrl = String(obj.baseUrl ?? obj.base_url ?? "").trim().replace(/\/+$/, "");
  if (!name || !baseUrl) {
    throw new ToolError("CONFIG_INVALID", `Connector spec requires "name" and "baseUrl": ${sourceLabel}`);
  }

  const rawRetry = (obj.retry && typeof obj.retry === "object"
    ? obj.retry
    : {}) as Record<string, unknown>;
  const retry: RetryPolicySpec = {
    maxAttempts: Number(rawRetry.maxAttempts ?? rawRetry.max ?? 3),
    baseDelayMs: Number(rawRetry.baseDelayMs ?? 250),
    retryStatuses: Array.isArray(rawRetry.retryStatuses ?? rawRetry.on)
      ? ((rawRetry.retryStatuses ?? rawRetry.on) as number[])
      : [429, 502, 503, 504],
  };

  const rawEndpoints = obj.endpoints;
  if (!rawEndpoints || typeof rawEndpoints !== "object") {
    throw new ToolError("CONFIG_INVALID", `Connector "${name}" has no endpoints defined`);
  }

  const endpoints: Record<string, HttpEndpointSpec> = {};
  for (const [epName, epVal] of Object.entries(rawEndpoints as Record<string, unknown>)) {
    if (!epVal || typeof epVal !== "object") continue;
    const ep = epVal as Record<string, unknown>;
    const method = String(ep.method ?? "GET").toUpperCase() as HttpEndpointSpec["method"];
    const path = String(ep.path ?? "/");
    const rawNotes = typeof ep.notes === "string" ? ep.notes.trim() : "";
    const rawExamples = Array.isArray(ep.examples)
      ? ep.examples.filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"))
      : [];
    endpoints[epName] = {
      name: epName,
      method,
      path,
      summary: String(ep.summary ?? ep.description ?? `${method} ${path}`),
      tags: Array.isArray(ep.tags) ? ep.tags.map(String) : [name],
      ...(rawNotes ? { notes: rawNotes } : {}),
      ...(rawExamples.length > 0 ? { examples: rawExamples } : {}),
      inputSchema: (ep.inputSchema ?? ep.input_schema) as Record<string, unknown> | undefined,
      cache: parseCacheSpec(ep.cache, ep.idempotency),
      headers: ep.headers as Record<string, string> | undefined,
    };
  }

  const timeoutSec = parseDurationSeconds(obj.timeout ?? 30) ?? 30;
  const connectorNotes =
    typeof (obj.notes ?? obj.description) === "string"
      ? String(obj.notes ?? obj.description).trim()
      : "";
  return {
    name,
    baseUrl,
    authRef: typeof (obj.authRef ?? obj.auth) === "string" ? String(obj.authRef ?? obj.auth) : undefined,
    ...(connectorNotes ? { notes: connectorNotes } : {}),
    defaultHeaders: (obj.headers && typeof obj.headers === "object"
      ? (obj.headers as Record<string, string>)
      : {}),
    timeoutMs: Math.round(timeoutSec * 1000),
    retry,
    endpoints,
  };
}

export function loadConnectorSpecFile(filePath: string): HttpConnectorSpec {
  if (!existsSync(filePath)) {
    throw new ToolError("NOT_FOUND", `Connector spec file not found: ${filePath}`);
  }
  return parseConnectorText(readFileSync(filePath, "utf8"), filePath);
}
