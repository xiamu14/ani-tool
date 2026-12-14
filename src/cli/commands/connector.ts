import type { AppRuntime } from "../../daemon/runtime-context.ts";
import { generateConnectorClient, rebuildSdkBarrel } from "../../discovery/client-codegen.ts";
import { ToolError } from "../../shared/errors.ts";
import { boolFlag, parseCliArgs, parseJsonArg, strFlag } from "../format.ts";

export async function handleConnectorCommand(
  runtime: AppRuntime,
  argv: readonly string[]
): Promise<unknown> {
  const { positionals, flags } = parseCliArgs(argv);
  const sub = positionals[0];

  if (!sub || sub === "help") {
    return {
      usage: [
        "ani connector register <spec.yaml|spec.json>",
        "ani connector list",
        "ani connector describe <name>",
        "ani connector call <name>.<endpoint> [--json '{...}'] [--profile default] [--no-cache] [--idempotency-key <k>]",
        "ani connector remove <name> [--purge-auth]",
      ],
    };
  }

  if (sub === "register") {
    const specFile = positionals[1];
    if (!specFile) {
      throw new ToolError("INVALID_INPUT", "Missing connector spec path");
    }
    const spec = runtime.connectors.registerFromFile(specFile);
    const sdkFile = generateConnectorClient(runtime.paths, spec);
    return {
      name: spec.name,
      endpoints: Object.keys(spec.endpoints),
      sdkFile,
    };
  }

  if (sub === "list") {
    return runtime.connectors.list().map((c) => ({
      name: c.name,
      baseUrl: c.baseUrl,
      authRef: c.authRef,
      endpoints: Object.keys(c.endpoints),
    }));
  }

  if (sub === "describe") {
    const name = positionals[1];
    if (!name) {
      throw new ToolError("INVALID_INPUT", "Missing connector name");
    }
    const spec = runtime.connectors.get(name);
    if (!spec) {
      throw new ToolError("NOT_FOUND", `Connector "${name}" not found`);
    }
    return spec;
  }

  if (sub === "call") {
    const id = positionals[1];
    if (!id) {
      throw new ToolError("INVALID_INPUT", "Missing <connector>.<endpoint>");
    }
    return runtime.connectors.call(id, parseJsonArg(strFlag(flags, "json")), {
      profile: strFlag(flags, "profile"),
      noCache: boolFlag(flags, "no-cache"),
      idempotencyKey: strFlag(flags, "idempotency-key"),
    });
  }

  if (sub === "remove") {
    const name = positionals[1];
    if (!name) {
      throw new ToolError("INVALID_INPUT", "Missing connector name");
    }
    const result = await runtime.connectors.remove(name, {
      purgeAuth: boolFlag(flags, "purge-auth"),
    });
    rebuildSdkBarrel(runtime.paths);
    return { name, ...result };
  }

  throw new ToolError("INVALID_INPUT", `Unknown connector subcommand: ${sub}`);
}
