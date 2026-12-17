export type CapabilitySource = "skill" | "mcp" | "http";

export interface CapabilityDescriptor {
  readonly id: string;
  readonly source: CapabilitySource;
  readonly service: string;
  readonly name: string;
  readonly summary: string;
  readonly tags: readonly string[];
  readonly notes?: string;
  readonly examples?: readonly Record<string, unknown>[];
  readonly inputSchema?: Record<string, unknown>;
  readonly authRef?: string;
}

export interface AuthInjectionRule {
  readonly kind: "header" | "query" | "bearer";
  readonly target: string;
  readonly template?: string;
}

export interface AuthMetadata {
  readonly service: string;
  readonly profile: string;
  readonly injection: AuthInjectionRule;
  readonly updatedAt: string;
}

export interface SkillSourceConfig {
  readonly name: string;
  readonly path: string;
  readonly mode: "link" | "managed";
  readonly excludeAgents?: readonly string[];
}

export interface SkillMeta {
  readonly name: string;
  readonly description: string;
  readonly sourceName: string;
  readonly sourceMode: "link" | "managed";
  readonly rootDir: string;
  readonly skillFile: string;
  readonly tags: readonly string[];
  readonly excludeAgents?: readonly string[];
}

export interface CachePolicySpec {
  readonly ttlSeconds?: number;
  readonly immutableWhen?: {
    readonly field: string;
    readonly values: readonly string[];
  };
  readonly idempotencyTtlSeconds?: number;
}

export interface CallOptions {
  readonly profile?: string;
  readonly noCache?: boolean;
  readonly idempotencyKey?: string;
  readonly timeoutMs?: number;
}

export interface CallResult {
  readonly ok: boolean;
  readonly data: unknown;
  readonly fromCache: boolean;
  readonly cacheTier?: "ttl" | "immutable" | "idempotency";
  readonly statusCode?: number;
}

export interface RuntimeConfig {
  readonly version: string;
  readonly defaultProfile: string;
  readonly daemonIdleSeconds: number;
  readonly skillSources: readonly SkillSourceConfig[];
  readonly linkedAgents: readonly string[];
}
