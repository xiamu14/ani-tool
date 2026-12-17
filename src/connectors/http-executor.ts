import type { ResponseCache } from "../cache/index.ts";
import { ToolError } from "../shared/errors.ts";
import type { CallOptions, CallResult } from "../shared/types.ts";
import type { CredentialVault } from "../vault/index.ts";
import { validateEndpointInput } from "./input-validator.ts";
import type { HttpConnectorSpec, HttpEndpointSpec } from "./spec-loader.ts";

function buildRequestUrl(
  baseUrl: string,
  pathTemplate: string,
  input: Record<string, unknown>,
  authQuery: Record<string, string>,
  isBodyMethod: boolean
): { url: string; bodyPayload: Record<string, unknown> | undefined } {
  const remaining: Record<string, unknown> = { ...input };
  const resolvedPath = pathTemplate.replace(/\{([^}]+)\}/g, (_, key: string) => {
    if (!(key in remaining) || remaining[key] === undefined) {
      throw new ToolError("INVALID_INPUT", `Missing required path parameter "${key}"`);
    }
    const val = String(remaining[key]);
    delete remaining[key];
    return encodeURIComponent(val);
  });

  const url = new URL(`${baseUrl}${resolvedPath.startsWith("/") ? resolvedPath : `/${resolvedPath}`}`);
  for (const [k, v] of Object.entries(authQuery)) {
    url.searchParams.set(k, v);
  }
  if (!isBodyMethod) {
    for (const [k, v] of Object.entries(remaining)) {
      if (v !== undefined && v !== null) {
        url.searchParams.set(k, String(v));
      }
    }
    return { url: url.toString(), bodyPayload: undefined };
  }
  return { url: url.toString(), bodyPayload: remaining };
}

function resolveVaultService(authRef?: string): string | null {
  if (!authRef) return null;
  return authRef.startsWith("vault:") ? authRef.slice("vault:".length) : authRef;
}

export async function executeHttpEndpoint(params: {
  connector: HttpConnectorSpec;
  endpoint: HttpEndpointSpec;
  input: Record<string, unknown>;
  options: CallOptions;
  vault: CredentialVault;
  cache: ResponseCache;
  fetchImpl?: typeof fetch;
}): Promise<CallResult> {
  const { connector, endpoint, input, options, vault, cache } = params;
  validateEndpointInput(`${connector.name}.${endpoint.name}`, input, endpoint.inputSchema);
  const fetchFn = params.fetchImpl ?? fetch;
  const profile = options.profile ?? "default";

  if (!options.noCache) {
    const cached = cache.lookup({
      service: connector.name,
      endpoint: endpoint.name,
      profile,
      input,
      idempotencyKey: options.idempotencyKey,
    });
    if (cached) {
      return {
        ok: true,
        data: cached.data,
        fromCache: true,
        cacheTier: cached.tier,
        statusCode: cached.statusCode,
      };
    }
  }

  const headers: Record<string, string> = {
    Accept: "application/json",
    ...connector.defaultHeaders,
    ...endpoint.headers,
  };
  let authQuery: Record<string, string> = {};
  const vaultService = resolveVaultService(connector.authRef);
  if (vaultService) {
    const resolved = await vault.resolveAuth(vaultService, profile);
    Object.assign(headers, resolved.headers);
    authQuery = resolved.query;
  }

  const isBodyMethod = endpoint.method !== "GET" && endpoint.method !== "DELETE";
  const { url, bodyPayload } = buildRequestUrl(
    connector.baseUrl,
    endpoint.path,
    input,
    authQuery,
    isBodyMethod
  );
  if (isBodyMethod) {
    headers["Content-Type"] = headers["Content-Type"] ?? "application/json";
  }

  const maxAttempts = Math.max(1, connector.retry.maxAttempts);
  let lastError: unknown;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      const response = await fetchFn(url, {
        method: endpoint.method,
        headers,
        body: isBodyMethod ? JSON.stringify(bodyPayload ?? {}) : undefined,
        signal: AbortSignal.timeout(connector.timeoutMs),
      });

      if (
        !response.ok &&
        connector.retry.retryStatuses.includes(response.status) &&
        attempt < maxAttempts
      ) {
        const delayMs = connector.retry.baseDelayMs * 2 ** (attempt - 1);
        await Bun.sleep(delayMs);
        continue;
      }

      const contentType = response.headers.get("content-type") ?? "";
      const data = contentType.includes("application/json")
        ? await response.json()
        : await response.text();

      if (!response.ok) {
        throw new ToolError(
          response.status === 401 || response.status === 403 ? "AUTH_FAILED" : "NETWORK_ERROR",
          `HTTP ${response.status} from ${connector.name}.${endpoint.name}`,
          { details: { statusCode: response.status, body: data } }
        );
      }

      const tier = cache.record({
        service: connector.name,
        endpoint: endpoint.name,
        profile,
        input,
        idempotencyKey: options.idempotencyKey,
        policy: endpoint.cache,
        data,
        statusCode: response.status,
      });

      return {
        ok: true,
        data,
        fromCache: false,
        cacheTier: tier,
        statusCode: response.status,
      };
    } catch (err) {
      if (err instanceof ToolError) {
        throw err;
      }
      lastError = err;
      if (attempt < maxAttempts) {
        await Bun.sleep(connector.retry.baseDelayMs * 2 ** (attempt - 1));
      }
    }
  }

  throw new ToolError("NETWORK_ERROR", `Request failed for ${connector.name}.${endpoint.name}`, {
    cause: lastError,
  });
}
