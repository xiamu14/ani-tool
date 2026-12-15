import { normalizeError, ToolError } from "../shared/errors.ts";

export interface ParsedCliArgs {
  readonly positionals: string[];
  readonly flags: Record<string, string | boolean>;
}

export function parseCliArgs(argv: readonly string[]): ParsedCliArgs {
  const positionals: string[] = [];
  const flags: Record<string, string | boolean> = {};

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i]!;
    if (token === "--") {
      positionals.push(...argv.slice(i + 1));
      break;
    }
    if (token === "-h" || token === "--help") {
      flags.help = true;
      continue;
    }
    if (token.startsWith("--")) {
      const body = token.slice(2);
      const eqIdx = body.indexOf("=");
      if (eqIdx !== -1) {
        flags[body.slice(0, eqIdx)] = body.slice(eqIdx + 1);
      } else {
        const next = argv[i + 1];
        if (next !== undefined && !next.startsWith("--") && next !== "-h") {
          flags[body] = next;
          i += 1;
        } else {
          flags[body] = true;
        }
      }
    } else {
      positionals.push(token);
    }
  }
  return { positionals, flags };
}

export function strFlag(flags: Record<string, string | boolean>, key: string): string | undefined {
  const val = flags[key];
  return typeof val === "string" ? val : undefined;
}

export function boolFlag(flags: Record<string, string | boolean>, key: string): boolean {
  return flags[key] === true || flags[key] === "true";
}

export function isHelpRequested(flags: Record<string, string | boolean>): boolean {
  return boolFlag(flags, "help");
}

export function parseJsonArg(raw?: string): Record<string, unknown> {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    throw new Error("Expected JSON object");
  } catch (err) {
    throw new ToolError("INVALID_INPUT", "Invalid --json payload; expected a JSON object", {
      cause: err,
    });
  }
}

export function shouldOutputJson(flags: Record<string, string | boolean>): boolean {
  if (boolFlag(flags, "json")) return true;
  if (boolFlag(flags, "human")) return false;
  return !process.stdout.isTTY;
}

export function printResult(data: unknown, asJson: boolean): void {
  if (asJson) {
    process.stdout.write(`${JSON.stringify({ ok: true, data })}\n`);
    return;
  }
  if (typeof data === "string") {
    process.stdout.write(`${data}\n`);
    return;
  }
  process.stdout.write(`${JSON.stringify(data, null, 2)}\n`);
}

export function printError(err: unknown, asJson: boolean): void {
  const payload = normalizeError(err);
  if (asJson) {
    process.stderr.write(`${JSON.stringify({ ok: false, error: payload })}\n`);
    return;
  }
  process.stderr.write(`Error [${payload.code}]: ${payload.message}\n`);
  if (payload.hint) {
    process.stderr.write(`Hint: ${payload.hint}\n`);
  }
}
