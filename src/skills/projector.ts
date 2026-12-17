import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import type { RuntimePaths } from "../shared/paths.ts";
import type { SkillMeta } from "../shared/types.ts";

export interface AgentTargetSpec {
  readonly id: string;
  readonly detectDir: string;
  readonly skillsDir: string;
  readonly instructionFile: string;
}

export interface LinkManifest {
  readonly symlinks: string[];
  readonly instructionFiles: string[];
}

const START_MARKER = "<!-- ani-tool:start -->";
const END_MARKER = "<!-- ani-tool:end -->";

export const META_GUIDANCE_BLOCK = `${START_MARKER}
## Shared Capability & Credential Tool (\`ani\`)
- To call a managed HTTP API or MCP tool, run \`ani search <service-or-keyword>\` or \`ani describe <service>\` once to get all endpoints, schemas, notes, and examples — avoid running \`ani skill list\` or grepping local repos first.
- Never ask for or print raw API keys if a service is already managed in \`ani auth list\`; call \`ani connector call\` / \`ani mcp call\` or import generated thin clients from \`~/.ani-tool/.local/sdk/\`.
- When looking for shared skills, run \`ani skill list\`; when you discover a pitfall or improvement for a skill, record it via \`ani skill feedback <name> --outcome correction --note "<detail>"\`.
${END_MARKER}`;

export function defaultAgentTargets(homeDir: string = homedir()): AgentTargetSpec[] {
  return [
    {
      id: "claude",
      detectDir: join(homeDir, ".claude"),
      skillsDir: join(homeDir, ".claude", "skills"),
      instructionFile: join(homeDir, ".claude", "CLAUDE.md"),
    },
    {
      id: "agy",
      detectDir: join(homeDir, ".gemini", "config"),
      skillsDir: join(homeDir, ".gemini", "config", "skills"),
      instructionFile: join(homeDir, ".gemini", "config", "AGENTS.md"),
    },
    {
      id: "codex",
      detectDir: join(homeDir, ".codex"),
      skillsDir: join(homeDir, ".codex", "skills"),
      instructionFile: join(homeDir, ".codex", "AGENTS.md"),
    },
    {
      id: "cursor",
      detectDir: join(homeDir, ".cursor"),
      skillsDir: join(homeDir, ".cursor", "skills"),
      instructionFile: join(homeDir, ".cursor", "AGENTS.md"),
    },
  ];
}

export function detectInstalledAgents(targets: readonly AgentTargetSpec[]): AgentTargetSpec[] {
  return targets.filter((t) => existsSync(t.detectDir));
}

function loadManifest(paths: RuntimePaths): LinkManifest {
  if (!existsSync(paths.linkManifestFile)) {
    return { symlinks: [], instructionFiles: [] };
  }
  const raw = JSON.parse(readFileSync(paths.linkManifestFile, "utf8")) as Partial<LinkManifest>;
  return {
    symlinks: Array.isArray(raw.symlinks) ? raw.symlinks : [],
    instructionFiles: Array.isArray(raw.instructionFiles) ? raw.instructionFiles : [],
  };
}

function saveManifest(paths: RuntimePaths, manifest: LinkManifest): void {
  mkdirSync(dirname(paths.linkManifestFile), { recursive: true });
  writeFileSync(paths.linkManifestFile, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
}

export function upsertInstructionBlock(filePath: string): void {
  mkdirSync(dirname(filePath), { recursive: true });
  const existing = existsSync(filePath) ? readFileSync(filePath, "utf8") : "";
  const pattern = new RegExp(`${START_MARKER}[\\s\\S]*?${END_MARKER}`, "g");
  const updated = pattern.test(existing)
    ? existing.replace(pattern, META_GUIDANCE_BLOCK)
    : existing.trim().length > 0
      ? `${existing.trimEnd()}\n\n${META_GUIDANCE_BLOCK}\n`
      : `${META_GUIDANCE_BLOCK}\n`;
  writeFileSync(filePath, updated, "utf8");
}

export function removeInstructionBlock(filePath: string): boolean {
  if (!existsSync(filePath)) {
    return false;
  }
  const existing = readFileSync(filePath, "utf8");
  const pattern = new RegExp(`\\n*${START_MARKER}[\\s\\S]*?${END_MARKER}\\n*`, "g");
  if (!pattern.test(existing)) {
    return false;
  }
  const cleaned = existing.replace(pattern, "\n").trim();
  writeFileSync(filePath, cleaned ? `${cleaned}\n` : "", "utf8");
  return true;
}

function lstatOrNull(filePath: string) {
  try {
    return lstatSync(filePath);
  } catch (err) {
    if (typeof err === "object" && err !== null && (err as { code?: string }).code === "ENOENT") {
      return null;
    }
    throw err;
  }
}

export function projectToAgents(params: {
  paths: RuntimePaths;
  skills: readonly SkillMeta[];
  targets: readonly AgentTargetSpec[];
}): { linkedAgents: string[]; createdSymlinks: number; prunedSymlinks: number } {
  const manifest = loadManifest(params.paths);
  const linkSet = new Set(manifest.symlinks);
  const instrSet = new Set(manifest.instructionFiles);
  let createdSymlinks = 0;
  let prunedSymlinks = 0;

  for (const target of params.targets) {
    mkdirSync(target.skillsDir, { recursive: true });
    upsertInstructionBlock(target.instructionFile);
    instrSet.add(target.instructionFile);

    const desiredForTarget = new Set<string>();
    for (const skill of params.skills) {
      if (skill.excludeAgents?.includes(target.id)) {
        continue;
      }
      const dest = join(target.skillsDir, skill.name);
      desiredForTarget.add(dest);
      const existing = lstatOrNull(dest);
      if (existing) {
        if (existing.isSymbolicLink()) {
          rmSync(dest, { force: true });
        } else {
          // Preserve non-symlink user files without overwriting.
          continue;
        }
      }
      symlinkSync(skill.rootDir, dest, "dir");
      linkSet.add(dest);
      createdSymlinks += 1;
    }

    // Prune previously managed symlinks in this target dir that are no longer desired.
    const prefix = `${target.skillsDir}/`;
    for (const existingLink of Array.from(linkSet)) {
      if (existingLink.startsWith(prefix) && !desiredForTarget.has(existingLink)) {
        const stat = lstatOrNull(existingLink);
        if (stat?.isSymbolicLink()) {
          rmSync(existingLink, { force: true });
          prunedSymlinks += 1;
        }
        linkSet.delete(existingLink);
      }
    }
  }

  saveManifest(params.paths, {
    symlinks: Array.from(linkSet).sort(),
    instructionFiles: Array.from(instrSet).sort(),
  });

  return {
    linkedAgents: params.targets.map((t) => t.id),
    createdSymlinks,
    prunedSymlinks,
  };
}

export function unlinkAllProjections(paths: RuntimePaths): {
  removedSymlinks: number;
  cleanedInstructions: number;
} {
  const manifest = loadManifest(paths);
  let removedSymlinks = 0;
  let cleanedInstructions = 0;

  for (const linkPath of manifest.symlinks) {
    const stat = lstatOrNull(linkPath);
    if (stat?.isSymbolicLink()) {
      rmSync(linkPath, { force: true });
      removedSymlinks += 1;
    }
  }

  for (const instrFile of manifest.instructionFiles) {
    if (removeInstructionBlock(instrFile)) {
      cleanedInstructions += 1;
    }
  }

  saveManifest(paths, { symlinks: [], instructionFiles: [] });
  return { removedSymlinks, cleanedInstructions };
}
