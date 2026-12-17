import { chmodSync, copyFileSync, existsSync, mkdirSync, renameSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { pingDaemon, stopRunningDaemon } from "../../daemon/client.ts";
import type { AppRuntime } from "../../daemon/runtime-context.ts";
import { startDaemonServer } from "../../daemon/server.ts";
import { runStdioMcpGateway } from "../../gateway/mcp-server.ts";
import { APP_VERSION, loadRuntimeConfig, saveRuntimeConfig } from "../../shared/config.ts";
import { ToolError } from "../../shared/errors.ts";
import { ensureRuntimeDirs } from "../../shared/paths.ts";
import type { CapabilitySource } from "../../shared/types.ts";
import { boolFlag, isHelpRequested, parseCliArgs, strFlag } from "../format.ts";
import { getCommandHelp } from "../help.ts";

function installBinaryPath(): string {
  return join(homedir(), ".local", "bin", "ani");
}

export async function handleSystemCommand(
  runtime: AppRuntime,
  command: string,
  argv: readonly string[]
): Promise<unknown> {
  const { positionals, flags } = parseCliArgs(argv);
  const help = getCommandHelp(command);
  const sub = positionals[0];

  if (
    help &&
    (isHelpRequested(flags) ||
      ((command === "cache" || command === "daemon") && (!sub || sub === "help")))
  ) {
    return help;
  }

  if (command === "setup" || command === "init") {
    ensureRuntimeDirs(runtime.paths);
    saveRuntimeConfig(runtime.paths, loadRuntimeConfig(runtime.paths));

    let installedBinary: string | undefined;
    const binarySrc = strFlag(flags, "binary");
    if (binarySrc && existsSync(binarySrc)) {
      const dest = installBinaryPath();
      const tmpDest = `${dest}.tmp-${process.pid}`;
      mkdirSync(join(homedir(), ".local", "bin"), { recursive: true });
      copyFileSync(binarySrc, tmpDest);
      chmodSync(tmpDest, 0o755);
      renameSync(tmpDest, dest);
      installedBinary = dest;
    }

    let linked: { linkedAgents: string[]; createdSymlinks: number; prunedSymlinks: number } = {
      linkedAgents: [],
      createdSymlinks: 0,
      prunedSymlinks: 0,
    };
    if (!boolFlag(flags, "no-init")) {
      const agentsRaw = strFlag(flags, "agents");
      const targets = agentsRaw
        ? agentsRaw
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean)
        : undefined;
      linked = runtime.skills.linkAgents(targets);
    }

    return {
      version: APP_VERSION,
      homeDir: runtime.paths.rootDir,
      ...(installedBinary ? { installedBinary } : {}),
      ...linked,
      mcpGatewayConfig: {
        command: installedBinary ?? "ani",
        args: ["serve", "--mcp"],
      },
    };
  }

  if (command === "unlink") {
    if (positionals.length > 0) {
      throw new ToolError(
        "INVALID_INPUT",
        `"ani unlink" does not accept positional arguments: ${positionals.join(" ")}`,
        {
          hint: "Use 'ani unlink' to revert all agent projections, or 'ani skill remove <sourceName>' to remove a specific skill source.",
        }
      );
    }
    return runtime.skills.unlinkAll();
  }

  if (command === "uninstall") {
    if (positionals.length > 0) {
      throw new ToolError(
        "INVALID_INPUT",
        `"ani uninstall" removes ani-tool itself and does not accept positional arguments: ${positionals.join(" ")}`,
        {
          hint: "To remove a skill source, MCP server, or HTTP connector, run 'ani skill remove <sourceName>', 'ani mcp remove <name>', or 'ani connector remove <name>'. To uninstall ani-tool itself, run 'ani uninstall --confirm'.",
        }
      );
    }

    const purgeAll = boolFlag(flags, "purge-all");
    if (!boolFlag(flags, "confirm")) {
      throw new ToolError(
        "ACTION_REQUIRED",
        purgeAll
          ? "Refusing to purge all data and credentials without --confirm"
          : "Refusing to uninstall ani-tool without --confirm",
        {
          hint: purgeAll
            ? "Re-run with 'ani uninstall --purge-all --confirm' to permanently delete ~/.ani-tool and vaulted credentials."
            : "Re-run with 'ani uninstall --confirm' to remove the ani binary and revert agent integrations.",
          actionRequired: purgeAll ? "confirm_purge_all" : "confirm_uninstall",
        }
      );
    }

    const unlinked = runtime.skills.unlinkAll();
    const daemonStopped = await stopRunningDaemon(runtime.paths);

    const binPath = installBinaryPath();
    let binaryRemoved = false;
    if (existsSync(binPath)) {
      rmSync(binPath, { force: true });
      binaryRemoved = true;
    }

    let purgedCredentials = 0;
    let purgedHomeDir = false;
    if (purgeAll) {
      purgedCredentials = await runtime.vault.purgeAll();
      await runtime.close();
      if (existsSync(runtime.paths.rootDir)) {
        rmSync(runtime.paths.rootDir, { recursive: true, force: true });
        purgedHomeDir = true;
      }
    }

    return {
      ...unlinked,
      daemonStopped,
      binaryRemoved,
      purgedCredentials,
      purgedHomeDir,
    };
  }

  if (command === "search") {
    const query = positionals.join(" ");
    const source = strFlag(flags, "source") as CapabilitySource | undefined;
    const limitRaw = strFlag(flags, "limit");
    return runtime.discovery.search(query, {
      source,
      limit: limitRaw ? Number(limitRaw) : undefined,
    });
  }

  if (command === "describe") {
    const id = positionals[0];
    if (!id) throw new ToolError("INVALID_INPUT", "Missing capability or service id");
    return runtime.discovery.describeTarget(id);
  }

  if (command === "sdk-path") {
    return {
      sdkDir: runtime.paths.sdkDir,
      connectorsDir: runtime.paths.connectorSdkDir,
      mcpDir: runtime.paths.mcpSdkDir,
    };
  }

  if (command === "cache") {
    const sub = positionals[0];
    if (sub === "clear") {
      const service = strFlag(flags, "service");
      const cleared = service
        ? runtime.cache.invalidateService(service)
        : runtime.cache.clearAll();
      return { cleared, ...(service ? { service } : {}) };
    }
    throw new ToolError("INVALID_INPUT", `Unknown cache subcommand: ${sub ?? "(none)"}`);
  }

  if (command === "daemon") {
    const sub = positionals[0];
    if (sub === "status") {
      const info = await pingDaemon(runtime.paths);
      return info ? { running: true, ...info } : { running: false };
    }
    if (sub === "stop") {
      return { stopped: await stopRunningDaemon(runtime.paths) };
    }
    if (sub === "start") {
      const daemon = startDaemonServer(runtime);
      await new Promise<void>((resolve) => {
        process.on("SIGINT", () => {
          void daemon.stop().then(resolve);
        });
        process.on("SIGTERM", () => {
          void daemon.stop().then(resolve);
        });
      });
      return { stopped: true };
    }
    throw new ToolError("INVALID_INPUT", `Unknown daemon subcommand: ${sub ?? "(none)"}`);
  }

  if (command === "serve") {
    if (!boolFlag(flags, "mcp")) {
      throw new ToolError("INVALID_INPUT", "Specify --mcp to start the single-entry MCP gateway");
    }
    await runStdioMcpGateway(runtime);
    return null;
  }

  throw new ToolError("INVALID_INPUT", `Unknown command: ${command}`);
}
