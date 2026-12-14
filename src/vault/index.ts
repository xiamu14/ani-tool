import type { Database } from "bun:sqlite";
import { existsSync, readFileSync } from "node:fs";
import { ToolError } from "../shared/errors.ts";
import type { RuntimePaths } from "../shared/paths.ts";
import type { AuthInjectionRule, AuthMetadata } from "../shared/types.ts";
import { EncryptedFileBackend } from "./encrypted-file.ts";
import { OsKeychainBackend, type SecretBackend } from "./keychain.ts";
import { OAuthTokenManager } from "./oauth-manager.ts";

export type { SecretBackend };
export { EncryptedFileBackend, OsKeychainBackend, OAuthTokenManager };

export interface ResolvedAuth {
  readonly headers: Record<string, string>;
  readonly query: Record<string, string>;
}

function accountKey(service: string, profile: string): string {
  return `${service}:${profile}`;
}

export function parseInjectionRule(raw?: string): AuthInjectionRule {
  if (!raw || raw === "bearer") {
    return { kind: "bearer", target: "Authorization", template: "Bearer {secret}" };
  }
  if (raw.startsWith("header:")) {
    const rest = raw.slice("header:".length);
    const eqIdx = rest.indexOf("=");
    if (eqIdx === -1) {
      return { kind: "header", target: rest.trim(), template: "{secret}" };
    }
    return {
      kind: "header",
      target: rest.slice(0, eqIdx).trim(),
      template: rest.slice(eqIdx + 1).trim(),
    };
  }
  if (raw.startsWith("query:")) {
    return { kind: "query", target: raw.slice("query:".length).trim(), template: "{secret}" };
  }
  throw new ToolError("INVALID_INPUT", `Unsupported auth injection rule: ${raw}`, {
    hint: 'Use "bearer", "header:X-API-Key={secret}", or "query:api_key".',
  });
}

function readEnvValue(envPath: string, keyName: string): string {
  if (!existsSync(envPath)) {
    throw new ToolError("NOT_FOUND", `Env file not found: ${envPath}`);
  }
  const lines = readFileSync(envPath, "utf8").split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) {
      continue;
    }
    const eqIdx = line.indexOf("=");
    if (eqIdx === -1) {
      continue;
    }
    const k = line.slice(0, eqIdx).trim().replace(/^export\s+/, "");
    if (k !== keyName) {
      continue;
    }
    let val = line.slice(eqIdx + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    if (!val) {
      break;
    }
    return val;
  }
  throw new ToolError("NOT_FOUND", `Env key "${keyName}" not found in ${envPath}`);
}

export class CredentialVault {
  readonly oauth = new OAuthTokenManager();
  private readonly backend: SecretBackend;

  constructor(
    private readonly db: Database,
    paths: RuntimePaths,
    backendOverride?: SecretBackend
  ) {
    if (backendOverride) {
      this.backend = backendOverride;
    } else if (process.env.TOOL_VAULT_BACKEND === "file") {
      this.backend = new EncryptedFileBackend(paths.vaultFile);
    } else {
      const keychain = new OsKeychainBackend();
      this.backend = keychain.isAvailable()
        ? keychain
        : new EncryptedFileBackend(paths.vaultFile);
    }
  }

  async setSecret(params: {
    service: string;
    secret: string;
    profile?: string;
    injection?: AuthInjectionRule;
  }): Promise<AuthMetadata> {
    const profile = params.profile ?? "default";
    const injection = params.injection ?? parseInjectionRule("bearer");
    await this.backend.set(accountKey(params.service, profile), params.secret);
    const updatedAt = new Date().toISOString();
    this.db
      .query(
        `INSERT INTO auth_meta (service, profile, injection_json, updated_at)
         VALUES (?1, ?2, ?3, ?4)
         ON CONFLICT(service, profile) DO UPDATE SET
           injection_json = excluded.injection_json,
           updated_at = excluded.updated_at`
      )
      .run(params.service, profile, JSON.stringify(injection), updatedAt);
    return { service: params.service, profile, injection, updatedAt };
  }

  async importFromEnvFile(params: {
    service: string;
    envPath: string;
    envKey: string;
    profile?: string;
    injection?: AuthInjectionRule;
  }): Promise<AuthMetadata> {
    const secret = readEnvValue(params.envPath, params.envKey);
    return this.setSecret({
      service: params.service,
      secret,
      profile: params.profile,
      injection: params.injection,
    });
  }

  async deleteSecret(service: string, profile = "default"): Promise<boolean> {
    const removed = await this.backend.delete(accountKey(service, profile));
    const res = this.db
      .query("DELETE FROM auth_meta WHERE service = ?1 AND profile = ?2")
      .run(service, profile);
    return removed || res.changes > 0;
  }

  listCredentials(): AuthMetadata[] {
    const rows = this.db
      .query<{ service: string; profile: string; injection_json: string; updated_at: string }, []>(
        "SELECT service, profile, injection_json, updated_at FROM auth_meta ORDER BY service ASC, profile ASC"
      )
      .all();
    return rows.map((row) => ({
      service: row.service,
      profile: row.profile,
      injection: JSON.parse(row.injection_json) as AuthInjectionRule,
      updatedAt: row.updated_at,
    }));
  }

  async resolveAuth(service: string, profile = "default"): Promise<ResolvedAuth> {
    const row = this.db
      .query<{ injection_json: string }, [string, string]>(
        "SELECT injection_json FROM auth_meta WHERE service = ?1 AND profile = ?2"
      )
      .get(service, profile);
    const secret = await this.backend.get(accountKey(service, profile));
    if (!row || !secret) {
      throw new ToolError("AUTH_MISSING", `No credential stored for "${service}" (profile: ${profile})`, {
        hint: `Run 'ani auth set ${service}' or 'ani auth import ${service} --from-env <file>:<KEY>'.`,
        actionRequired: "provide_credential",
      });
    }
    const rule = JSON.parse(row.injection_json) as AuthInjectionRule;
    const value = (rule.template ?? "{secret}").replaceAll("{secret}", secret);
    if (rule.kind === "query") {
      return { headers: {}, query: { [rule.target]: value } };
    }
    return { headers: { [rule.target]: value }, query: {} };
  }

  async purgeAll(): Promise<number> {
    const items = this.listCredentials();
    let count = 0;
    for (const item of items) {
      if (await this.deleteSecret(item.service, item.profile)) {
        count += 1;
      }
    }
    return count;
  }
}
