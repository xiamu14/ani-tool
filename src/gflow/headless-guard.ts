import { ToolError } from "../shared/errors.ts";

const HEADED_ONLY_GROUPS = new Set(["character", "scene", "instructions"]);

function getFlagValue(args: readonly string[], flag: string): string | undefined {
  for (let i = 0; i < args.length; i += 1) {
    const token = args[i]!;
    if (token === flag) {
      return args[i + 1];
    }
    if (token.startsWith(`${flag}=`)) {
      return token.slice(flag.length + 1);
    }
  }
  return undefined;
}

function rejectHeaded(reason: string): never {
  throw new ToolError("CONFIG_INVALID", `Headed Flow UI is disabled in ani gflow: ${reason}`, {
    hint: "Open RoxyBrowser directly with 'ani gflow roxy-open' for headed Flow UI operations.",
  });
}

export function assertNonHeadedGflowCommand(
  args: readonly string[],
  env: Record<string, string | undefined> = process.env
): void {
  const cmd = args[0]?.toLowerCase();
  const sub = args[1]?.toLowerCase();

  if (!cmd) return;

  const visibility = (getFlagValue(args, "--browser-visibility") ?? env.GFLOW_CLI_BROWSER_VISIBILITY)?.toLowerCase();
  if (visibility === "headed") {
    rejectHeaded("explicit headed visibility requested");
  }

  if (env.GFLOW_CLI_TRANSPORT?.toLowerCase() === "ui_automation") {
    rejectHeaded("GFLOW_CLI_TRANSPORT=ui_automation forces headed UI");
  }

  const uiMode = (getFlagValue(args, "--ui-mode") ?? env.GFLOW_CLI_UI_MODE)?.toLowerCase();
  if (uiMode === "agentic") {
    rejectHeaded("agentic UI mode requires headed Flow UI");
  }

  if (HEADED_ONLY_GROUPS.has(cmd)) {
    rejectHeaded(`'gflow ${cmd}' requires headed Flow UI`);
  }

  if (cmd === "image" && sub === "batch") {
    rejectHeaded("'gflow image batch' requires headed Flow UI");
  }

  if (cmd === "video" && sub === "edit") {
    rejectHeaded("'gflow video edit' requires headed Flow UI");
  }

  if (cmd === "video" && sub === "i2v" && args.some((a) => a === "--end-frame" || a.startsWith("--end-frame="))) {
    rejectHeaded("'gflow video i2v --end-frame' requires headed Flow UI");
  }

  if (cmd === "doctor" && args.includes("--composer")) {
    rejectHeaded("'gflow doctor --composer' requires headed Flow UI");
  }

  if (cmd === "project" && (sub === "create" || sub === "rename") && env.GFLOW_CLI_WIRE_WRITES !== "1") {
    rejectHeaded(`'gflow project ${sub}' requires headed Flow UI (unless GFLOW_CLI_WIRE_WRITES=1)`);
  }

  if (cmd === "auth" && sub === "accept-upload-terms") {
    rejectHeaded("'gflow auth accept-upload-terms' requires headed Flow UI");
  }
}
