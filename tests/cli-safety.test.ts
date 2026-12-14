import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { handleSkillCommand } from "../src/cli/commands/skill.ts";
import { handleSystemCommand } from "../src/cli/commands/system.ts";
import { createAppRuntime } from "../src/daemon/runtime-context.ts";
import { resolveRuntimePaths } from "../src/shared/paths.ts";
import { EncryptedFileBackend } from "../src/vault/index.ts";

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("CLI destructive command safety", () => {
  test("rejects positional arguments on uninstall instead of self-uninstalling", async () => {
    const root = mkdtempSync(join(tmpdir(), "cli-safety-"));
    tempDirs.push(root);
    const paths = resolveRuntimePaths(root);
    const runtime = createAppRuntime(paths, {
      secretBackend: new EncryptedFileBackend(paths.vaultFile, "test-pass"),
    });

    await expect(
      handleSystemCommand(runtime, "uninstall", ["promote-short-dramas"])
    ).rejects.toThrow(/does not accept positional arguments/);

    await expect(
      handleSystemCommand(runtime, "uninstall", [])
    ).rejects.toThrow(/without --confirm/);

    await expect(
      handleSystemCommand(runtime, "unlink", ["some-skill"])
    ).rejects.toThrow(/does not accept positional arguments/);

    await runtime.close();
  });

  test("ani skill remove accepts sourceName only and rejects individual skill name", async () => {
    const root = mkdtempSync(join(tmpdir(), "cli-skill-rm-"));
    tempDirs.push(root);
    const srcDir = join(root, "pack");
    mkdirSync(join(srcDir, "alpha"), { recursive: true });
    writeFileSync(join(srcDir, "alpha", "SKILL.md"), "---\nname: alpha\ndescription: a\n---\n", "utf8");

    const paths = resolveRuntimePaths(join(root, "home"));
    const runtime = createAppRuntime(paths, {
      secretBackend: new EncryptedFileBackend(paths.vaultFile, "test-pass"),
    });
    runtime.skills.addSource({ name: "my-pack", path: srcDir, mode: "link" });

    await expect(handleSkillCommand(runtime, ["remove", "ani-tool"])).rejects.toThrow(
      /cannot be removed individually/
    );

    await expect(handleSkillCommand(runtime, ["remove", "alpha"])).rejects.toThrow(
      /not a registered sourceName/
    );

    const res = (await handleSkillCommand(runtime, ["remove", "my-pack"])) as {
      sourceName: string;
      removed: boolean;
    };
    expect(res.sourceName).toBe("my-pack");
    expect(res.removed).toBe(true);
    await runtime.close();
  });
});
