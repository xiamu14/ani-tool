import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { resolveRuntimePaths } from "../src/shared/paths.ts";
import { openStateDatabase } from "../src/storage/database.ts";
import {
  CredentialVault,
  EncryptedFileBackend,
  parseInjectionRule,
} from "../src/vault/index.ts";

const tempDirs: string[] = [];

function makeTempRoot(): string {
  const dir = mkdtempSync(join(tmpdir(), "vault-test-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("CredentialVault", () => {
  test("imports secret from .env and resolves header without exposing secret in list", async () => {
    const root = makeTempRoot();
    const paths = resolveRuntimePaths(root);
    const db = openStateDatabase(paths);
    const vault = new CredentialVault(db, paths, new EncryptedFileBackend(paths.vaultFile, "test-pass"));

    const envFile = join(root, "sample.env");
    writeFileSync(envFile, 'OTHER=123\nSAMPLE_API_KEY="sk-live-999"\n', "utf8");

    await vault.importFromEnvFile({
      service: "media-api",
      envPath: envFile,
      envKey: "SAMPLE_API_KEY",
      injection: parseInjectionRule("header:X-API-Key={secret}"),
    });

    const list = vault.listCredentials();
    expect(list).toHaveLength(1);
    expect(JSON.stringify(list)).not.toContain("sk-live-999");

    const resolved = await vault.resolveAuth("media-api");
    expect(resolved.headers["X-API-Key"]).toBe("sk-live-999");

    const purged = await vault.purgeAll();
    expect(purged).toBe(1);
    expect(vault.listCredentials()).toHaveLength(0);
    db.close();
  });

  test("OAuthTokenManager deduplicates concurrent refreshes", async () => {
    const root = makeTempRoot();
    const paths = resolveRuntimePaths(root);
    const db = openStateDatabase(paths);
    const vault = new CredentialVault(db, paths, new EncryptedFileBackend(paths.vaultFile, "test-pass"));

    let refreshCount = 0;
    const expired = { accessToken: "old", refreshToken: "r1", expiresAtMs: 1000 };

    const [a, b] = await Promise.all([
      vault.oauth.ensureValidToken(
        "svc:default",
        expired,
        async () => {
          refreshCount += 1;
          await Bun.sleep(20);
          return { accessToken: "fresh", refreshToken: "r2", expiresAtMs: 999_999 };
        },
        async () => {},
        2000
      ),
      vault.oauth.ensureValidToken(
        "svc:default",
        expired,
        async () => {
          refreshCount += 1;
          return { accessToken: "fresh-2", refreshToken: "r3", expiresAtMs: 999_999 };
        },
        async () => {},
        2000
      ),
    ]);

    expect(refreshCount).toBe(1);
    expect(a.accessToken).toBe("fresh");
    expect(b.accessToken).toBe("fresh");
    db.close();
  });
});
