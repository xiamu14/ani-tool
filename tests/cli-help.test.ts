import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { handleAuthCommand } from "../src/cli/commands/auth.ts";
import { handleConnectorCommand } from "../src/cli/commands/connector.ts";
import { handleGflowCommand } from "../src/cli/commands/gflow.ts";
import { handleMcpCommand } from "../src/cli/commands/mcp.ts";
import { handleSkillCommand } from "../src/cli/commands/skill.ts";
import { handleSystemCommand } from "../src/cli/commands/system.ts";
import { isHelpRequested, parseCliArgs } from "../src/cli/format.ts";
import { COMMAND_HELP } from "../src/cli/help.ts";
import { createAppRuntime } from "../src/daemon/runtime-context.ts";
import { GflowAuthManager, type CommandRunner } from "../src/gflow/auth-manager.ts";
import { resolveRuntimePaths } from "../src/shared/paths.ts";
import { EncryptedFileBackend } from "../src/vault/index.ts";

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

function createTestRuntime() {
  const root = mkdtempSync(join(tmpdir(), "cli-help-"));
  tempDirs.push(root);
  const paths = resolveRuntimePaths(root);
  return createAppRuntime(paths, {
    secretBackend: new EncryptedFileBackend(paths.vaultFile, "test-pass"),
  });
}

describe("CLI -h / --help support", () => {
  test("parseCliArgs treats -h and --help as boolean flags and respects --", () => {
    expect(isHelpRequested(parseCliArgs(["-h"]).flags)).toBe(true);
    expect(isHelpRequested(parseCliArgs(["--help"]).flags)).toBe(true);
    expect(isHelpRequested(parseCliArgs(["--mcp", "-h"]).flags)).toBe(true);
    expect(isHelpRequested(parseCliArgs(["--help", "set"]).flags)).toBe(true);
    expect(parseCliArgs(["--help", "set"]).positionals).toEqual(["set"]);

    const afterSeparator = parseCliArgs(["search", "--", "-h"]);
    expect(isHelpRequested(afterSeparator.flags)).toBe(false);
    expect(afterSeparator.positionals).toEqual(["search", "-h"]);
  });

  test("command groups return help on -h, --help, and nested subcommand help", async () => {
    const runtime = createTestRuntime();
    try {
      for (const flag of ["-h", "--help"]) {
        expect(await handleAuthCommand(runtime, [flag])).toEqual(COMMAND_HELP.auth);
        expect(await handleAuthCommand(runtime, ["set", flag])).toEqual(COMMAND_HELP.auth);

        expect(await handleConnectorCommand(runtime, [flag])).toEqual(COMMAND_HELP.connector);
        expect(await handleConnectorCommand(runtime, ["call", flag])).toEqual(COMMAND_HELP.connector);

        expect(await handleMcpCommand(runtime, [flag])).toEqual(COMMAND_HELP.mcp);
        expect(await handleMcpCommand(runtime, ["install", flag])).toEqual(COMMAND_HELP.mcp);

        expect(await handleSkillCommand(runtime, [flag])).toEqual(COMMAND_HELP.skill);
        expect(await handleSkillCommand(runtime, ["remove", flag])).toEqual(COMMAND_HELP.skill);
      }
    } finally {
      await runtime.close();
    }
  });

  test("system commands return help on -h and --help without side effects", async () => {
    const runtime = createTestRuntime();
    try {
      const commands = [
        "setup",
        "init",
        "search",
        "describe",
        "sdk-path",
        "cache",
        "daemon",
        "serve",
        "unlink",
        "uninstall",
      ] as const;

      for (const cmd of commands) {
        expect(await handleSystemCommand(runtime, cmd, ["-h"])).toEqual(COMMAND_HELP[cmd]);
        expect(await handleSystemCommand(runtime, cmd, ["--help"])).toEqual(COMMAND_HELP[cmd]);
      }

      expect(await handleSystemCommand(runtime, "cache", ["clear", "-h"])).toEqual(COMMAND_HELP.cache);
      expect(await handleSystemCommand(runtime, "daemon", ["start", "--help"])).toEqual(COMMAND_HELP.daemon);
      expect(await handleSystemCommand(runtime, "serve", ["--mcp", "-h"])).toEqual(COMMAND_HELP.serve);
      expect(await handleSystemCommand(runtime, "uninstall", ["--confirm", "-h"])).toEqual(COMMAND_HELP.uninstall);
    } finally {
      await runtime.close();
    }
  });

  test("gflow handles -h/--help for built-in actions while keeping passthrough help", async () => {
    const runtime = createTestRuntime();
    const forwarded: string[][] = [];
    const runner: CommandRunner = async (cmd) => {
      forwarded.push([...cmd]);
      return { exitCode: 0, stdout: "gflow credits help", stderr: "" };
    };
    const manager = new GflowAuthManager(runtime.paths, runner);

    try {
      expect(await handleGflowCommand(runtime, ["-h"], manager)).toEqual(COMMAND_HELP.gflow);
      expect(await handleGflowCommand(runtime, ["--help"], manager)).toEqual(COMMAND_HELP.gflow);
      expect(await handleGflowCommand(runtime, ["auth", "-h"], manager)).toEqual(COMMAND_HELP.gflow);
      expect(await handleGflowCommand(runtime, ["auth", "--help"], manager)).toEqual(COMMAND_HELP.gflow);
      expect(await handleGflowCommand(runtime, ["auth", "login", "-h"], manager)).toEqual(COMMAND_HELP.gflow);
      expect(await handleGflowCommand(runtime, ["roxy-open", "--help"], manager)).toEqual(COMMAND_HELP.gflow);
      expect(forwarded.length).toBe(0);

      await handleGflowCommand(runtime, ["credits", "--help"], manager);
      expect(forwarded.length).toBe(1);
      expect(forwarded[0]).toContain("credits");
      expect(forwarded[0]).toContain("--help");
    } finally {
      await runtime.close();
    }
  });
});
