import type { AppRuntime } from "../../daemon/runtime-context.ts";
import { generateMcpClient, rebuildSdkBarrel } from "../../discovery/client-codegen.ts";
import { ToolError } from "../../shared/errors.ts";
import { boolFlag, parseCliArgs, parseJsonArg, strFlag } from "../format.ts";

function parseTimeoutFlag(raw?: string): number | undefined {
  if (!raw) return undefined;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    throw new ToolError("INVALID_INPUT", `Invalid --timeout value: ${raw}`, {
      hint: "Expected positive integer milliseconds (e.g. --timeout 300000).",
    });
  }
  return parsed;
}

export async function handleMcpCommand(
  runtime: AppRuntime,
  argv: readonly string[]
): Promise<unknown> {
  const { positionals, flags } = parseCliArgs(argv);
  const sub = positionals[0];

  if (!sub || sub === "help") {
    return {
      usage: [
        "ani mcp install <name> --url <http-url> [--auth vault:<svc>] [--timeout <ms>] [--skip-introspect]",
        "ani mcp install <name> --command <bin> [--args '[\"...\"]'] [--timeout <ms>] [--skip-introspect]",
        "ani mcp list",
        "ani mcp call <server>.<tool> [--json '{...}'] [--profile default] [--timeout <ms>]",
        "ani mcp remove <name> [--purge-auth]",
      ],
    };
  }

  if (sub === "install") {
    const name = positionals[1];
    if (!name) {
      throw new ToolError("INVALID_INPUT", "Missing MCP server name");
    }
    const url = strFlag(flags, "url");
    const command = strFlag(flags, "command");
    if (!url && !command) {
      throw new ToolError("INVALID_INPUT", "Specify either --url (http) or --command (stdio)");
    }
    const rawArgs = strFlag(flags, "args");
    const args = rawArgs ? (JSON.parse(rawArgs) as string[]) : [];
    const entry = await runtime.mcp.install({
      name,
      transport: url ? "http" : "stdio",
      url,
      command,
      args,
      authRef: strFlag(flags, "auth"),
      timeoutMs: parseTimeoutFlag(strFlag(flags, "timeout")),
      skipIntrospect: boolFlag(flags, "skip-introspect"),
    });
    const sdkFile = generateMcpClient(runtime.paths, entry);
    return {
      name: entry.name,
      transport: entry.transport,
      tools: entry.tools.map((t) => t.name),
      sdkFile,
    };
  }

  if (sub === "list") {
    return runtime.mcp.list().map((s) => ({
      name: s.name,
      transport: s.transport,
      toolCount: s.tools.length,
      authRef: s.authRef,
    }));
  }

  if (sub === "call") {
    const id = positionals[1];
    if (!id) {
      throw new ToolError("INVALID_INPUT", "Missing <server>.<tool>");
    }
    return runtime.mcp.call(id, parseJsonArg(strFlag(flags, "json")), {
      profile: strFlag(flags, "profile"),
      timeoutMs: parseTimeoutFlag(strFlag(flags, "timeout")),
    });
  }

  if (sub === "remove") {
    const name = positionals[1];
    if (!name) {
      throw new ToolError("INVALID_INPUT", "Missing MCP server name");
    }
    const result = await runtime.mcp.remove(name, {
      purgeAuth: boolFlag(flags, "purge-auth"),
    });
    rebuildSdkBarrel(runtime.paths);
    return { name, ...result };
  }

  throw new ToolError("INVALID_INPUT", `Unknown mcp subcommand: ${sub}`);
}
