import type { AppRuntime } from "../../daemon/runtime-context.ts";
import { GflowAuthManager } from "../../gflow/auth-manager.ts";
import { ToolError } from "../../shared/errors.ts";
import { boolFlag, parseCliArgs, strFlag } from "../format.ts";

const GFLOW_HELP = {
  usage: [
    "ani gflow auth login --from roxyChrome [--dir-id <id> | --name <window>] [--workspace-id <id>] [--ws <wsUrl>] [--profile default] [--open] [--dump <file>] [--verify] [--no-default] [--env-file .env]",
    "ani gflow auth login --from-file <cookies.json> [--profile default] [--verify] [--no-default]",
    "ani gflow auth switch <profile> [--from roxyChrome ...] [--from-file <cookies.json>]",
    "ani gflow auth use <profile>",
    "ani gflow auth logout [--profile <name>]",
    "ani gflow auth status [--profile <name>]",
    "ani gflow auth list",
    "ani gflow auth export --profile <name> --out <cookies.json>",
    "ani gflow auth roxy-list [--workspace-id <id>] [--env-file .env]",
  ],
};

export async function handleGflowCommand(
  runtime: AppRuntime,
  argv: readonly string[],
  manager: GflowAuthManager = new GflowAuthManager(runtime.paths)
): Promise<unknown> {
  const { positionals, flags } = parseCliArgs(argv);
  const group = positionals[0];

  if (!group || group === "help" || boolFlag(flags, "help")) {
    return GFLOW_HELP;
  }

  if (group !== "auth") {
    throw new ToolError("INVALID_INPUT", `Unknown gflow subcommand: ${group}`, {
      hint: "Currently supported: ani gflow auth <login|switch|use|logout|status|list|export|roxy-list>",
    });
  }

  const action = positionals[1];
  if (!action || action === "help") {
    return GFLOW_HELP;
  }

  const from = strFlag(flags, "from")?.toLowerCase();
  const fromFile = strFlag(flags, "from-file");
  const profile = strFlag(flags, "profile") ?? "default";

  if (action === "login") {
    if (fromFile) {
      return manager.importCookieFile({
        profile,
        inputFile: fromFile,
        allDomains: boolFlag(flags, "all-domains"),
        merge: boolFlag(flags, "merge"),
        setDefault: !boolFlag(flags, "no-default"),
        verify: boolFlag(flags, "verify"),
      });
    }
    if (from === "roxychrome" || from === "roxybrowser" || from === "roxy") {
      return manager.loginFromRoxy({
        profile,
        ws: strFlag(flags, "ws"),
        dirId: strFlag(flags, "dir-id"),
        workspaceId: strFlag(flags, "workspace-id"),
        name: strFlag(flags, "name"),
        openIfClosed: boolFlag(flags, "open"),
        dumpFile: strFlag(flags, "dump"),
        allDomains: boolFlag(flags, "all-domains"),
        merge: boolFlag(flags, "merge"),
        setDefault: !boolFlag(flags, "no-default"),
        verify: boolFlag(flags, "verify"),
        envFile: strFlag(flags, "env-file"),
      });
    }
    throw new ToolError("INVALID_INPUT", "Specify --from roxyChrome or --from-file <cookies.json>", {
      hint: "Example: ani gflow auth login --from roxyChrome --profile default",
    });
  }

  if (action === "switch" || action === "use") {
    const targetProfile = positionals[2] ?? strFlag(flags, "profile");
    if (!targetProfile) {
      throw new ToolError("INVALID_INPUT", "Missing target profile name", {
        hint: "Example: ani gflow auth switch <profile>",
      });
    }
    if (fromFile) {
      return manager.importCookieFile({
        profile: targetProfile,
        inputFile: fromFile,
        allDomains: boolFlag(flags, "all-domains"),
        merge: boolFlag(flags, "merge"),
        setDefault: true,
        verify: boolFlag(flags, "verify"),
      });
    }
    if (from === "roxychrome" || from === "roxybrowser" || from === "roxy") {
      return manager.loginFromRoxy({
        profile: targetProfile,
        ws: strFlag(flags, "ws"),
        dirId: strFlag(flags, "dir-id"),
        workspaceId: strFlag(flags, "workspace-id"),
        name: strFlag(flags, "name"),
        openIfClosed: boolFlag(flags, "open"),
        dumpFile: strFlag(flags, "dump"),
        allDomains: boolFlag(flags, "all-domains"),
        merge: boolFlag(flags, "merge"),
        setDefault: true,
        verify: boolFlag(flags, "verify"),
        envFile: strFlag(flags, "env-file"),
      });
    }
    return manager.switchProfile(targetProfile);
  }

  if (action === "logout") {
    return manager.logout(positionals[2] ?? strFlag(flags, "profile"));
  }

  if (action === "status") {
    return manager.status(positionals[2] ?? strFlag(flags, "profile"));
  }

  if (action === "list") {
    return manager.listProfiles();
  }

  if (action === "export") {
    const out = strFlag(flags, "out");
    if (!out) {
      throw new ToolError("INVALID_INPUT", "Missing --out <cookies.json>");
    }
    return manager.exportCookieFile({
      profile: positionals[2] ?? profile,
      outputFile: out,
      allDomains: boolFlag(flags, "all-domains"),
    });
  }

  if (action === "roxy-list") {
    return manager.listRoxyProfiles({
      workspaceId: strFlag(flags, "workspace-id"),
      envFile: strFlag(flags, "env-file"),
    });
  }

  throw new ToolError("INVALID_INPUT", `Unknown gflow auth action: ${action}`, {
    hint: "Run 'ani gflow auth help' for available actions.",
  });
}
