import { ToolError } from "../shared/errors.ts";

export interface SecretBackend {
  get(account: string): Promise<string | null>;
  set(account: string, secret: string): Promise<void>;
  delete(account: string): Promise<boolean>;
}

const KEYCHAIN_SERVICE = "local.capability-vault";
const MACOS_ERR_SEC_ITEM_NOT_FOUND = 44;

export class OsKeychainBackend implements SecretBackend {
  isAvailable(): boolean {
    return process.platform === "darwin" && Bun.which("security") !== null;
  }

  async get(account: string): Promise<string | null> {
    const proc = Bun.spawn(
      ["security", "find-generic-password", "-s", KEYCHAIN_SERVICE, "-a", account, "-w"],
      { stdout: "pipe", stderr: "pipe" }
    );
    const exitCode = await proc.exited;
    if (exitCode === MACOS_ERR_SEC_ITEM_NOT_FOUND) {
      return null;
    }
    if (exitCode !== 0) {
      const errText = (await new Response(proc.stderr).text()).trim();
      throw new ToolError("AUTH_FAILED", `Keychain read failed (exit ${exitCode}): ${errText}`);
    }
    const text = await new Response(proc.stdout).text();
    return text.replace(/\r?\n$/, "");
  }

  async set(account: string, secret: string): Promise<void> {
    const proc = Bun.spawn(
      ["security", "add-generic-password", "-U", "-s", KEYCHAIN_SERVICE, "-a", account, "-w", secret],
      { stdout: "pipe", stderr: "pipe" }
    );
    const exitCode = await proc.exited;
    if (exitCode !== 0) {
      const errText = (await new Response(proc.stderr).text()).trim();
      throw new ToolError("AUTH_FAILED", `Keychain write failed (exit ${exitCode}): ${errText}`);
    }
  }

  async delete(account: string): Promise<boolean> {
    const proc = Bun.spawn(
      ["security", "delete-generic-password", "-s", KEYCHAIN_SERVICE, "-a", account],
      { stdout: "pipe", stderr: "pipe" }
    );
    const exitCode = await proc.exited;
    if (exitCode === MACOS_ERR_SEC_ITEM_NOT_FOUND) {
      return false;
    }
    if (exitCode !== 0) {
      const errText = (await new Response(proc.stderr).text()).trim();
      throw new ToolError("AUTH_FAILED", `Keychain delete failed (exit ${exitCode}): ${errText}`);
    }
    return true;
  }
}
