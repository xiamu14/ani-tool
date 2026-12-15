import { createAppRuntime } from "../daemon/runtime-context.ts";
import { APP_VERSION } from "../shared/config.ts";
import { ToolError } from "../shared/errors.ts";
import { resolveRuntimePaths } from "../shared/paths.ts";
import { handleAuthCommand } from "./commands/auth.ts";
import { handleConnectorCommand } from "./commands/connector.ts";
import { handleGflowCommand } from "./commands/gflow.ts";
import { handleMcpCommand } from "./commands/mcp.ts";
import { handleSkillCommand } from "./commands/skill.ts";
import { handleSystemCommand } from "./commands/system.ts";
import { isHelpRequested, parseCliArgs, printError, printResult, shouldOutputJson } from "./format.ts";
import { getCommandHelp, TOP_LEVEL_HELP } from "./help.ts";

export async function runCli(argv: readonly string[]): Promise<number> {
  const { flags } = parseCliArgs(argv);
  const asJson = shouldOutputJson(flags);
  const cmd = argv[0];

  if (!cmd || cmd === "--help" || cmd === "-h") {
    printResult(TOP_LEVEL_HELP, asJson);
    return 0;
  }

  if (cmd === "help") {
    const target = argv[1];
    if (!target) {
      printResult(TOP_LEVEL_HELP, asJson);
      return 0;
    }
    const targetHelp = getCommandHelp(target);
    if (!targetHelp) {
      printError(
        new ToolError("INVALID_INPUT", `Unknown command: ${target}`, {
          hint: "Run 'ani --help' to list available commands.",
        }),
        asJson
      );
      return 1;
    }
    printResult(targetHelp, asJson);
    return 0;
  }

  if (cmd === "--version" || cmd === "-v") {
    printResult({ version: APP_VERSION }, asJson);
    return 0;
  }

  const paths = resolveRuntimePaths();
  const runtime = createAppRuntime(paths);
  let shouldClose = true;

  try {
    const rest = argv.slice(1);
    let result: unknown;

    switch (cmd) {
      case "auth":
        result = await handleAuthCommand(runtime, rest);
        break;
      case "connector":
        result = await handleConnectorCommand(runtime, rest);
        break;
      case "mcp":
        result = await handleMcpCommand(runtime, rest);
        break;
      case "gflow":
        result = await handleGflowCommand(runtime, rest);
        break;
      case "skill":
        result = await handleSkillCommand(runtime, rest);
        break;
      case "setup":
      case "init":
      case "unlink":
      case "uninstall":
      case "search":
      case "describe":
      case "sdk-path":
      case "cache":
      case "daemon":
      case "serve":
        if (
          cmd === "uninstall" &&
          !isHelpRequested(flags) &&
          rest.includes("--purge-all") &&
          rest.includes("--confirm")
        ) {
          shouldClose = false;
        }
        result = await handleSystemCommand(runtime, cmd, rest);
        break;
      default:
        throw new ToolError("INVALID_INPUT", `Unknown command: ${cmd}`, {
          hint: "Run 'ani --help' to list available commands.",
        });
    }

    if (result !== null && result !== undefined) {
      printResult(result, asJson);
    }
    return 0;
  } catch (err) {
    printError(err, asJson);
    return 1;
  } finally {
    if (shouldClose) {
      await runtime.close();
    }
  }
}
