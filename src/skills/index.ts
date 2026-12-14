import type { Database } from "bun:sqlite";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { loadRuntimeConfig, updateRuntimeConfig } from "../shared/config.ts";
import { ToolError } from "../shared/errors.ts";
import type { RuntimePaths } from "../shared/paths.ts";
import type { CapabilityDescriptor, SkillMeta, SkillSourceConfig } from "../shared/types.ts";
import { SkillFeedbackStore, type FeedbackOutcome, type SkillFeedbackEntry } from "./feedback.ts";
import {
  defaultAgentTargets,
  detectInstalledAgents,
  projectToAgents,
  unlinkAllProjections,
  type AgentTargetSpec,
} from "./projector.ts";
import { discoverSkills } from "./registry.ts";
import { ensureSelfSkill, SELF_SKILL_NAME } from "./self-skill.ts";

export type { AgentTargetSpec, FeedbackOutcome, SkillFeedbackEntry };
export { defaultAgentTargets, detectInstalledAgents };

export class SkillManager {
  private readonly feedback: SkillFeedbackStore;

  constructor(
    private readonly paths: RuntimePaths,
    db: Database
  ) {
    this.feedback = new SkillFeedbackStore(db);
  }

  addSource(source: SkillSourceConfig): SkillSourceConfig {
    const absPath = resolve(source.path);
    if (!existsSync(absPath)) {
      throw new ToolError("NOT_FOUND", `Skill source directory not found: ${absPath}`);
    }
    const normalized: SkillSourceConfig = {
      name: source.name,
      path: absPath,
      mode: source.mode,
      ...(source.excludeAgents && source.excludeAgents.length > 0
        ? { excludeAgents: source.excludeAgents }
        : {}),
    };
    updateRuntimeConfig(this.paths, (cfg) => ({
      ...cfg,
      skillSources: [
        ...cfg.skillSources.filter((s) => s.name !== normalized.name),
        normalized,
      ],
    }));
    return normalized;
  }

  removeSource(name: string): boolean {
    let removed = false;
    updateRuntimeConfig(this.paths, (cfg) => {
      const next = cfg.skillSources.filter((s) => s.name !== name);
      removed = next.length !== cfg.skillSources.length;
      return { ...cfg, skillSources: next };
    });
    return removed;
  }

  list(options?: { includeSelf?: boolean }): SkillMeta[] {
    const config = loadRuntimeConfig(this.paths);
    const all = discoverSkills(this.paths, config.skillSources);
    if (options?.includeSelf) {
      return all;
    }
    return all.filter((s) => s.name !== SELF_SKILL_NAME);
  }

  read(name: string): { meta: SkillMeta; content: string } {
    const meta = this.list({ includeSelf: true }).find((s) => s.name === name);
    if (!meta) {
      throw new ToolError("NOT_FOUND", `Skill "${name}" not found`, {
        hint: "Run 'ani skill list' to see available skills.",
      });
    }
    return { meta, content: readFileSync(meta.skillFile, "utf8") };
  }

  listCapabilities(): CapabilityDescriptor[] {
    return this.list().map((skill) => ({
      id: skill.name,
      source: "skill",
      service: skill.sourceName,
      name: skill.name,
      summary: skill.description || `Skill from ${skill.sourceName}`,
      tags: skill.tags,
    }));
  }

  linkAgents(
    targetIds?: readonly string[],
    customTargets?: readonly AgentTargetSpec[]
  ): { linkedAgents: string[]; createdSymlinks: number; prunedSymlinks: number } {
    ensureSelfSkill(this.paths);
    const pool = customTargets ?? defaultAgentTargets();
    const selected =
      targetIds && targetIds.length > 0
        ? pool.filter((t) => targetIds.includes(t.id))
        : detectInstalledAgents(pool);

    const result = projectToAgents({
      paths: this.paths,
      skills: this.list({ includeSelf: true }),
      targets: selected,
    });

    updateRuntimeConfig(this.paths, (cfg) => ({
      ...cfg,
      linkedAgents: Array.from(new Set([...cfg.linkedAgents, ...result.linkedAgents])).sort(),
    }));

    return result;
  }

  unlinkAll(): { removedSymlinks: number; cleanedInstructions: number } {
    const result = unlinkAllProjections(this.paths);
    updateRuntimeConfig(this.paths, (cfg) => ({ ...cfg, linkedAgents: [] }));
    return result;
  }

  recordFeedback(params: {
    skillName: string;
    outcome: FeedbackOutcome;
    note: string;
    agent?: string;
  }): SkillFeedbackEntry {
    return this.feedback.record(params);
  }

  listFeedback(skillName?: string): SkillFeedbackEntry[] {
    return this.feedback.list(skillName);
  }
}
