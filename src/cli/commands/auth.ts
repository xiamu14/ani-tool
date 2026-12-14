import type { AppRuntime } from "../../daemon/runtime-context.ts";
import { ToolError } from "../../shared/errors.ts";
import { parseInjectionRule } from "../../vault/index.ts";
import { parseCliArgs, strFlag } from "../format.ts";

export async function handleAuthCommand(
  runtime: AppRuntime,
  argv: readonly string[]
): Promise<unknown> {
  const { positionals, flags } = parseCliArgs(argv);
  const sub = positionals[0];

  if (!sub || sub === "help") {
    return {
      usage: [
        "ani auth list",
        "ani auth set <service> --secret <value> [--inject bearer|header:X-API-Key={secret}|query:key] [--profile default]",
        "ani auth import <service> --from-env <path>:<ENV_KEY> [--inject ...] [--profile default]",
        "ani auth delete <service> [--profile default]",
      ],
    };
  }

  if (sub === "list") {
    return runtime.vault.listCredentials();
  }

  if (sub === "set") {
    const service = positionals[1];
    const secret = strFlag(flags, "secret") ?? process.env.TOOL_SECRET;
    if (!service || !secret) {
      throw new ToolError("INVALID_INPUT", "Missing <service> or --secret", {
        hint: "Pass --secret <value> or set TOOL_SECRET env var.",
      });
    }
    return runtime.vault.setSecret({
      service,
      secret,
      profile: strFlag(flags, "profile"),
      injection: parseInjectionRule(strFlag(flags, "inject")),
    });
  }

  if (sub === "import") {
    const service = positionals[1];
    const fromEnv = strFlag(flags, "from-env");
    if (!service || !fromEnv || !fromEnv.includes(":")) {
      throw new ToolError("INVALID_INPUT", "Expected: ani auth import <service> --from-env <file>:<KEY>");
    }
    const splitIdx = fromEnv.lastIndexOf(":");
    const envPath = fromEnv.slice(0, splitIdx);
    const envKey = fromEnv.slice(splitIdx + 1);
    return runtime.vault.importFromEnvFile({
      service,
      envPath,
      envKey,
      profile: strFlag(flags, "profile"),
      injection: parseInjectionRule(strFlag(flags, "inject")),
    });
  }

  if (sub === "delete" || sub === "remove") {
    const service = positionals[1];
    if (!service) {
      throw new ToolError("INVALID_INPUT", "Missing <service>");
    }
    const deleted = await runtime.vault.deleteSecret(service, strFlag(flags, "profile") ?? "default");
    return { service, deleted };
  }

  throw new ToolError("INVALID_INPUT", `Unknown auth subcommand: ${sub}`);
}
