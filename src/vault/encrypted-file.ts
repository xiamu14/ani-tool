import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from "node:crypto";
import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { hostname, userInfo } from "node:os";
import type { SecretBackend } from "./keychain.ts";

interface EncryptedEnvelope {
  readonly v: 1;
  readonly salt: string;
  readonly iv: string;
  readonly tag: string;
  readonly data: string;
}

function deriveKey(passphrase: string, salt: Buffer): Buffer {
  return scryptSync(passphrase, salt, 32);
}

function defaultPassphrase(vaultPath: string): string {
  const user = userInfo().username;
  return process.env.TOOL_VAULT_KEY ?? `${user}@${hostname()}:${vaultPath}`;
}

export class EncryptedFileBackend implements SecretBackend {
  constructor(
    private readonly filePath: string,
    private readonly passphrase: string = defaultPassphrase(filePath)
  ) {}

  private loadMap(): Record<string, string> {
    if (!existsSync(this.filePath)) {
      return {};
    }
    const raw = readFileSync(this.filePath, "utf8");
    const envelope = JSON.parse(raw) as EncryptedEnvelope;
    const salt = Buffer.from(envelope.salt, "base64");
    const iv = Buffer.from(envelope.iv, "base64");
    const tag = Buffer.from(envelope.tag, "base64");
    const ciphertext = Buffer.from(envelope.data, "base64");

    const key = deriveKey(this.passphrase, salt);
    const decipher = createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAuthTag(tag);
    const plain = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
    return JSON.parse(plain) as Record<string, string>;
  }

  private saveMap(map: Record<string, string>): void {
    const salt = randomBytes(16);
    const iv = randomBytes(12);
    const key = deriveKey(this.passphrase, salt);
    const cipher = createCipheriv("aes-256-gcm", key, iv);
    const plain = Buffer.from(JSON.stringify(map), "utf8");
    const ciphertext = Buffer.concat([cipher.update(plain), cipher.final()]);
    const tag = cipher.getAuthTag();

    const envelope: EncryptedEnvelope = {
      v: 1,
      salt: salt.toString("base64"),
      iv: iv.toString("base64"),
      tag: tag.toString("base64"),
      data: ciphertext.toString("base64"),
    };
    writeFileSync(this.filePath, `${JSON.stringify(envelope)}\n`, { encoding: "utf8", mode: 0o600 });
    if (process.platform !== "win32") {
      chmodSync(this.filePath, 0o600);
    }
  }

  async get(account: string): Promise<string | null> {
    const map = this.loadMap();
    return map[account] ?? null;
  }

  async set(account: string, secret: string): Promise<void> {
    const map = this.loadMap();
    map[account] = secret;
    this.saveMap(map);
  }

  async delete(account: string): Promise<boolean> {
    const map = this.loadMap();
    if (!(account in map)) {
      return false;
    }
    delete map[account];
    this.saveMap(map);
    return true;
  }
}
