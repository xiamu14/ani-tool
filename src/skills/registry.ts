import { existsSync, lstatSync, readdirSync, readFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { ToolError } from "../shared/errors.ts";
import type { RuntimePaths } from "../shared/paths.ts";
import type { SkillMeta, SkillSourceConfig } from "../shared/types.ts";

interface Frontmatter {
  name?: string;
  description?: string;
  tags?: string[];
}

function getFsErrorCode(err: unknown): string | undefined {
  return typeof err === "object" && err !== null ? (err as { code?: string }).code : undefined;
}

function isEnoent(err: unknown): boolean {
  return getFsErrorCode(err) === "ENOENT";
}

function wrapFsPermissionError(err: unknown, targetPath: string): never {
  const code = getFsErrorCode(err);
  if (code === "EPERM" || code === "EACCES") {
    throw new ToolError("PERMISSION_DENIED", `Permission denied accessing "${targetPath}" (${code})`, {
      hint: `Check filesystem permissions or sandbox rules for "${targetPath}".`,
      cause: err,
    });
  }
  throw err;
}

function readSkillFile(skillFile: string): string {
  try {
    return readFileSync(skillFile, "utf8");
  } catch (err) {
    wrapFsPermissionError(err, skillFile);
  }
}

export function parseSkillFrontmatter(markdown: string, sourceFile: string): Frontmatter {
  const match = markdown.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!match) {
    return {};
  }
  let parsed: unknown;
  try {
    parsed = Bun.YAML.parse(match[1] ?? "");
  } catch (err) {
    throw new ToolError("CONFIG_INVALID", `Malformed YAML frontmatter in ${sourceFile}`, {
      cause: err,
    });
  }
  if (!parsed || typeof parsed !== "object") {
    throw new ToolError("CONFIG_INVALID", `Frontmatter must be a YAML object in ${sourceFile}`);
  }
  const obj = parsed as Record<string, unknown>;
  return {
    name: typeof obj.name === "string" ? obj.name.trim() : undefined,
    description: typeof obj.description === "string" ? obj.description.trim() : undefined,
    tags: Array.isArray(obj.tags) ? obj.tags.map(String) : undefined,
  };
}

function scanSkillDirectory(
  rootDir: string,
  sourceName: string,
  sourceMode: "link" | "managed",
  excludeAgents: readonly string[] | undefined,
  into: Map<string, SkillMeta>
): void {
  if (!existsSync(rootDir)) {
    return;
  }

  const directSkillFile = join(rootDir, "SKILL.md");
  if (existsSync(directSkillFile)) {
    const content = readSkillFile(directSkillFile);
    const fm = parseSkillFrontmatter(content, directSkillFile);
    const name = fm.name || basename(rootDir);
    into.set(name, {
      name,
      description: fm.description ?? "",
      sourceName,
      sourceMode,
      rootDir,
      skillFile: directSkillFile,
      tags: fm.tags ?? [],
      ...(excludeAgents && excludeAgents.length > 0 ? { excludeAgents } : {}),
    });
    return;
  }

  let entries: string[];
  try {
    entries = readdirSync(rootDir);
  } catch (err) {
    wrapFsPermissionError(err, rootDir);
  }

  for (const entry of entries) {
    if (entry.startsWith(".") || entry === "node_modules") {
      continue;
    }
    const candidateDir = join(rootDir, entry);
    let stat;
    try {
      stat = lstatSync(candidateDir);
    } catch (err) {
      if (isEnoent(err)) continue;
      wrapFsPermissionError(err, candidateDir);
    }
    if (!stat.isDirectory() && !stat.isSymbolicLink()) {
      continue;
    }
    const skillFile = join(candidateDir, "SKILL.md");
    if (!existsSync(skillFile)) {
      continue;
    }
    const content = readSkillFile(skillFile);
    const fm = parseSkillFrontmatter(content, skillFile);
    const name = fm.name || entry;
    into.set(name, {
      name,
      description: fm.description ?? "",
      sourceName,
      sourceMode,
      rootDir: candidateDir,
      skillFile,
      tags: fm.tags ?? [],
      ...(excludeAgents && excludeAgents.length > 0 ? { excludeAgents } : {}),
    });
  }
}

export function discoverSkills(
  paths: RuntimePaths,
  externalSources: readonly SkillSourceConfig[]
): SkillMeta[] {
  const byName = new Map<string, SkillMeta>();
  scanSkillDirectory(paths.skillsDir, "managed", "managed", undefined, byName);
  for (const src of externalSources) {
    scanSkillDirectory(resolve(src.path), src.name, src.mode, src.excludeAgents, byName);
  }
  return Array.from(byName.values()).sort((a, b) => a.name.localeCompare(b.name));
}
