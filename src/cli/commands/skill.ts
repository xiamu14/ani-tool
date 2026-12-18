import { basename } from "node:path";
import type { AppRuntime } from "../../daemon/runtime-context.ts";
import { loadRuntimeConfig } from "../../shared/config.ts";
import { ToolError } from "../../shared/errors.ts";
import type { RuntimePaths } from "../../shared/paths.ts";
import { listSkills, readSkill, type FeedbackOutcome } from "../../skills/index.ts";
import { SELF_SKILL_NAME } from "../../skills/self-skill.ts";
import { boolFlag, isHelpRequested, parseCliArgs, strFlag } from "../format.ts";
import { COMMAND_HELP } from "../help.ts";

export function tryHandleReadOnlySkillCommand(
  paths: RuntimePaths,
  argv: readonly string[]
): { handled: true; result: unknown } | { handled: false } {
  const { positionals, flags } = parseCliArgs(argv);
  const sub = positionals[0];

  if (isHelpRequested(flags) || !sub || sub === "help") {
    return { handled: true, result: COMMAND_HELP.skill };
  }

  if (sub === "list") {
    return {
      handled: true,
      result: listSkills(paths, { fullDescription: boolFlag(flags, "full") }),
    };
  }

  if (sub === "read") {
    const name = positionals[1];
    if (!name) throw new ToolError("INVALID_INPUT", "Missing skill name");
    return { handled: true, result: readSkill(paths, name) };
  }

  return { handled: false };
}

export async function handleSkillCommand(
  runtime: AppRuntime,
  argv: readonly string[]
): Promise<unknown> {
  const readOnly = tryHandleReadOnlySkillCommand(runtime.paths, argv);
  if (readOnly.handled) {
    return readOnly.result;
  }

  const { positionals, flags } = parseCliArgs(argv);
  const sub = positionals[0];

  if (sub === "remove") {
    const sourceName = positionals[1];
    if (!sourceName) {
      throw new ToolError("INVALID_INPUT", "Missing <sourceName>", {
        hint: "Run 'ani skill remove <sourceName>'. Removing by individual skill name is disallowed to avoid leaving partial skills from the same source.",
      });
    }
    if (positionals.length > 2) {
      throw new ToolError(
        "INVALID_INPUT",
        `Unexpected extra arguments: ${positionals.slice(2).join(" ")}`,
        { hint: "Pass a single <sourceName> to 'ani skill remove <sourceName>'." }
      );
    }

    if (sourceName === SELF_SKILL_NAME) {
      throw new ToolError(
        "INVALID_INPUT",
        `Built-in skill "${SELF_SKILL_NAME}" cannot be removed individually`,
        {
          hint: "It is managed by ani-tool and removed automatically via 'ani uninstall --confirm'.",
        }
      );
    }

    const removed = runtime.skills.removeSource(sourceName);
    if (!removed) {
      const matchedSkill = runtime.skills.list().find((s) => s.name === sourceName);
      if (matchedSkill) {
        throw new ToolError(
          "INVALID_INPUT",
          `"${sourceName}" is a skill name, not a registered sourceName (belongs to source "${matchedSkill.sourceName}")`,
          {
            hint: `Run 'ani skill remove ${matchedSkill.sourceName}' to cleanly remove the entire source.`,
          }
        );
      }
      throw new ToolError("NOT_FOUND", `Skill source "${sourceName}" is not registered`, {
        hint: "Run 'ani skill list' to inspect each skill's sourceName.",
      });
    }

    const cfg = loadRuntimeConfig(runtime.paths);
    const prunedSymlinks =
      cfg.linkedAgents.length > 0 ? runtime.skills.linkAgents(cfg.linkedAgents).prunedSymlinks : 0;
    return { sourceName, removed: true, prunedSymlinks };
  }

  if (sub === "source") {
    const action = positionals[1];
    if (action === "add") {
      const dir = positionals[2];
      if (!dir) throw new ToolError("INVALID_INPUT", "Missing skill source directory");
      const name = strFlag(flags, "name") ?? basename(dir);
      const mode = (strFlag(flags, "mode") ?? "link") as "link" | "managed";
      const excludeRaw = strFlag(flags, "exclude-agents");
      const excludeAgents = excludeRaw
        ? excludeRaw
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean)
        : undefined;
      return runtime.skills.addSource({ name, path: dir, mode, excludeAgents });
    }
    throw new ToolError("INVALID_INPUT", `Unknown skill source action: ${action ?? "(none)"}`, {
      hint: "Use 'ani skill source add <dir>' or 'ani skill remove <sourceName>'.",
    });
  }

  if (sub === "link") {
    const targetRaw = strFlag(flags, "target");
    const targets = targetRaw
      ? targetRaw
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean)
      : undefined;
    return runtime.skills.linkAgents(targets);
  }

  if (sub === "unlink") {
    return runtime.skills.unlinkAll();
  }

  if (sub === "feedback") {
    const skillName = positionals[1];
    const note = strFlag(flags, "note");
    const outcome = (strFlag(flags, "outcome") ?? "correction") as FeedbackOutcome;
    if (!skillName || !note) {
      throw new ToolError("INVALID_INPUT", "Expected: ani skill feedback <name> --note <text>");
    }
    return runtime.skills.recordFeedback({
      skillName,
      outcome,
      note,
      agent: strFlag(flags, "agent"),
    });
  }

  if (sub === "feedback-list") {
    return runtime.skills.listFeedback(positionals[1]);
  }

  throw new ToolError("INVALID_INPUT", `Unknown skill subcommand: ${sub}`);
}
