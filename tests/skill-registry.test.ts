import { afterEach, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { tryHandleReadOnlySkillCommand } from "../src/cli/commands/skill.ts";
import { createAppRuntime } from "../src/daemon/runtime-context.ts";
import { ensureRuntimeDirs, resolveRuntimePaths } from "../src/shared/paths.ts";
import { summarizeSkillDescription, type AgentTargetSpec } from "../src/skills/index.ts";
import type { SkillMeta } from "../src/shared/types.ts";
import { EncryptedFileBackend } from "../src/vault/index.ts";

const tempDirs: string[] = [];
const restorePermissions: string[] = [];

afterEach(() => {
  while (restorePermissions.length > 0) {
    try {
      chmodSync(restorePermissions.pop()!, 0o755);
    } catch {
      // ignore cleanup errors
    }
  }
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("SkillManager", () => {
  test("links external dev skill without copying and cleanly reverts agent projections", async () => {
    const root = mkdtempSync(join(tmpdir(), "skill-test-"));
    tempDirs.push(root);

    const toolHome = join(root, "tool-home");
    const devSkillsDir = join(root, "dev-skills");
    const mySkillDir = join(devSkillsDir, "clean-code");
    mkdirSync(mySkillDir, { recursive: true });
    writeFileSync(
      join(mySkillDir, "SKILL.md"),
      "---\nname: clean-code\ndescription: Keep modules deep\n---\nInitial rule.\n",
      "utf8"
    );

    const fakeAgentDir = join(root, "fake-agent");
    const fakeSkillsDir = join(fakeAgentDir, "skills");
    const fakeInstrFile = join(fakeAgentDir, "AGENTS.md");
    mkdirSync(fakeSkillsDir, { recursive: true });
    writeFileSync(fakeInstrFile, "# Existing user rules\nKeep this intact.\n", "utf8");

    const paths = resolveRuntimePaths(toolHome);
    const runtime = createAppRuntime(paths, {
      secretBackend: new EncryptedFileBackend(paths.vaultFile, "test-pass"),
    });

    runtime.skills.addSource({ name: "dev", path: devSkillsDir, mode: "link" });
    const listed = runtime.skills.list();
    expect(listed.map((s) => s.name)).toEqual(["clean-code"]);

    const target: AgentTargetSpec = {
      id: "fake",
      detectDir: fakeAgentDir,
      skillsDir: fakeSkillsDir,
      instructionFile: fakeInstrFile,
    };

    const linked = runtime.skills.linkAgents(["fake"], [target]);
    // Includes both clean-code and built-in ani-tool self-skill in projection,
    // while default skill.list() filters out ani-tool itself.
    expect(linked.createdSymlinks).toBe(2);
    expect(existsSync(join(fakeSkillsDir, "ani-tool", "SKILL.md"))).toBe(true);
    expect(runtime.skills.list().map((s) => s.name)).toEqual(["clean-code"]);

    const projectedLink = join(fakeSkillsDir, "clean-code");
    expect(lstatSync(projectedLink).isSymbolicLink()).toBe(true);

    // Edit source directly and confirm zero-copy live reflection.
    writeFileSync(
      join(mySkillDir, "SKILL.md"),
      "---\nname: clean-code\ndescription: Keep modules deep\n---\nUpdated rule v2.\n",
      "utf8"
    );
    expect(readFileSync(join(projectedLink, "SKILL.md"), "utf8")).toContain("Updated rule v2.");

    // Meta guidance was injected alongside existing user instructions.
    const instrWithBlock = readFileSync(fakeInstrFile, "utf8");
    expect(instrWithBlock).toContain("Existing user rules");
    expect(instrWithBlock).toContain("<!-- ani-tool:start -->");

    // Excluding "fake" prunes clean-code symlink while keeping ani-tool.
    runtime.skills.addSource({
      name: "dev",
      path: devSkillsDir,
      mode: "link",
      excludeAgents: ["fake"],
    });
    const relinked = runtime.skills.linkAgents(["fake"], [target]);
    expect(relinked.prunedSymlinks).toBe(1);
    expect(existsSync(projectedLink)).toBe(false);
    expect(existsSync(join(fakeSkillsDir, "ani-tool", "SKILL.md"))).toBe(true);

    // Feedback recording works.
    const fb = runtime.skills.recordFeedback({
      skillName: "clean-code",
      outcome: "correction",
      note: "Add boundary test reminder",
    });
    expect(fb.skillName).toBe("clean-code");
    expect(runtime.skills.listFeedback("clean-code")).toHaveLength(1);

    // Unlink cleanly removes remaining symlink & guidance block while preserving user instructions.
    const unlinked = runtime.skills.unlinkAll();
    expect(unlinked.removedSymlinks).toBe(1);
    expect(unlinked.cleanedInstructions).toBe(1);
    expect(existsSync(join(fakeSkillsDir, "ani-tool"))).toBe(false);

    const instrAfter = readFileSync(fakeInstrFile, "utf8");
    expect(instrAfter).toContain("Existing user rules");
    expect(instrAfter).not.toContain("<!-- ani-tool:start -->");

    await runtime.close();
  });

  test("throws CONFIG_INVALID on malformed SKILL.md frontmatter instead of silently swallowing", async () => {
    const root = mkdtempSync(join(tmpdir(), "skill-bad-fm-"));
    tempDirs.push(root);
    const badDir = join(root, "bad-skills", "broken");
    mkdirSync(badDir, { recursive: true });
    writeFileSync(join(badDir, "SKILL.md"), "---\nname: [unclosed\n---\nbody\n", "utf8");

    const paths = resolveRuntimePaths(join(root, "home"));
    const runtime = createAppRuntime(paths, {
      secretBackend: new EncryptedFileBackend(paths.vaultFile, "test-pass"),
    });
    runtime.skills.addSource({ name: "bad", path: join(root, "bad-skills"), mode: "link" });

    expect(() => runtime.skills.list()).toThrow(/Malformed YAML frontmatter/);
    await runtime.close();
  });

  test("summarizes overly long skill descriptions in CLI list by default and preserves full with --full", () => {
    const root = mkdtempSync(join(tmpdir(), "skill-summary-"));
    tempDirs.push(root);

    const srcDir = join(root, "skills");
    const longSkillDir = join(srcDir, "ai-director");
    mkdirSync(longSkillDir, { recursive: true });
    const longDesc =
      "AI导演完整版。影视级全流程 AI 导演 Skill，也是一个会引导创作者做判断的决策系统：开工先判定作品形态，再让创作者指定导演、摄影机、镜头、布光与美学；确认后按影视工业标准连续完成 P0 到 P6 全流程交付。".repeat(
        6
      );
    writeFileSync(
      join(longSkillDir, "SKILL.md"),
      `---\nname: ai-director\ndescription: ${JSON.stringify(longDesc)}\n---\nBody.\n`,
      "utf8"
    );

    const toolHome = join(root, "home");
    mkdirSync(toolHome, { recursive: true });
    writeFileSync(
      join(toolHome, "config.json"),
      JSON.stringify({
        version: "0.1.0",
        defaultProfile: "default",
        daemonIdleSeconds: 600,
        skillSources: [{ name: "personal", path: srcDir, mode: "link" }],
        linkedAgents: [],
      }),
      "utf8"
    );

    const paths = resolveRuntimePaths(toolHome);
    const defaultRes = tryHandleReadOnlySkillCommand(paths, ["list"]);
    expect(defaultRes.handled).toBe(true);
    const defaultList = (defaultRes as { handled: true; result: SkillMeta[] }).result;
    expect(defaultList).toHaveLength(1);
    expect(defaultList[0]!.description.length).toBeLessThanOrEqual(185);
    expect(defaultList[0]!.description.endsWith("…")).toBe(true);

    const fullRes = tryHandleReadOnlySkillCommand(paths, ["list", "--full"]);
    expect(fullRes.handled).toBe(true);
    const fullList = (fullRes as { handled: true; result: SkillMeta[] }).result;
    expect(fullList[0]!.description).toBe(longDesc);

    expect(summarizeSkillDescription("Short description.")).toBe("Short description.");
  });

  test("runs read-only skill list without creating runtime dirs or sqlite on a read-only TOOL_HOME", () => {
    const root = mkdtempSync(join(tmpdir(), "skill-ro-"));
    tempDirs.push(root);

    const srcDir = join(root, "skills");
    mkdirSync(join(srcDir, "demo"), { recursive: true });
    writeFileSync(
      join(srcDir, "demo", "SKILL.md"),
      "---\nname: demo\ndescription: Read-only test skill\n---\nBody.\n",
      "utf8"
    );

    const toolHome = join(root, "ro-home");
    mkdirSync(toolHome, { recursive: true });
    writeFileSync(
      join(toolHome, "config.json"),
      JSON.stringify({
        version: "0.1.0",
        defaultProfile: "default",
        daemonIdleSeconds: 600,
        skillSources: [{ name: "personal", path: srcDir, mode: "link" }],
        linkedAgents: [],
      }),
      "utf8"
    );
    chmodSync(toolHome, 0o555);
    restorePermissions.push(toolHome);

    const paths = resolveRuntimePaths(toolHome);
    const res = tryHandleReadOnlySkillCommand(paths, ["list"]);
    expect(res.handled).toBe(true);
    const list = (res as { handled: true; result: SkillMeta[] }).result;
    expect(list.map((s) => s.name)).toEqual(["demo"]);
    expect(existsSync(paths.localDir)).toBe(false);
    expect(existsSync(paths.databaseFile)).toBe(false);

    // Calling ensureRuntimeDirs on the read-only TOOL_HOME should surface PERMISSION_DENIED, not raw EEXIST.
    expect(() => ensureRuntimeDirs(paths)).toThrow(/Cannot access or create runtime directory/);
  });
});
