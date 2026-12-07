import { mkdir, mkdtemp, readFile, realpath, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { main } from "./index.js";

let home: string;

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), "cairn-cli-"));
});

afterEach(async () => {
  vi.restoreAllMocks();
  await rm(home, { recursive: true, force: true });
});

async function runCli(args: readonly string[]): Promise<{
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
}> {
  const stdout: string[] = [];
  const stderr: string[] = [];
  vi.spyOn(process.stdout, "write").mockImplementation((chunk: unknown) => {
    stdout.push(String(chunk));
    return true;
  });
  vi.spyOn(process.stderr, "write").mockImplementation((chunk: unknown) => {
    stderr.push(String(chunk));
    return true;
  });

  const code = await main(args);
  return { code, stdout: stdout.join(""), stderr: stderr.join("") };
}

function parseJson<T>(value: string): T {
  return JSON.parse(value) as T;
}

describe("CLI adapter", () => {
  it("reports status for a fresh home", async () => {
    const result = await runCli(["status", "--home", home]);

    expect(result.code).toBe(0);
    expect(parseJson(result.stdout)).toMatchObject({
      memory: 0,
      pendingProposals: 0,
      managedSkills: 0,
    });
  });

  it("applies an explicit user preference and lists it", async () => {
    const preference = await runCli(["memory", "prefer", "Prefer short answers.", "--home", home]);
    expect(preference.code).toBe(0);
    expect(parseJson(preference.stdout)).toMatchObject({ status: "applied" });

    const listed = await runCli(["memory", "list", "--scope", "user", "--home", home]);
    expect(listed.code).toBe(0);
    expect(parseJson<readonly { content: string }[]>(listed.stdout)).toEqual(
      expect.arrayContaining([expect.objectContaining({ content: "Prefer short answers." })]),
    );
  });

  it("stages project memory and applies it after approval", async () => {
    const remembered = await runCli([
      "memory",
      "remember",
      "Use pnpm in this repository.",
      "--scope",
      "project",
      "--project",
      "demo-project",
      "--home",
      home,
    ]);
    expect(remembered.code).toBe(0);
    const pending = parseJson<{ status: string; proposal: { id: string } }>(remembered.stdout);
    expect(pending.status).toBe("pending_approval");

    const approved = await runCli([
      "proposals",
      "approve",
      pending.proposal.id,
      "--project",
      "demo-project",
      "--home",
      home,
    ]);
    expect(approved.code).toBe(0);

    const listed = await runCli([
      "memory",
      "list",
      "--scope",
      "project",
      "--project",
      "demo-project",
      "--home",
      home,
    ]);
    expect(listed.code).toBe(0);
    expect(parseJson<readonly { content: string; trust: string }[]>(listed.stdout)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          content: "Use pnpm in this repository.",
          trust: "approved",
        }),
      ]),
    );
  });

  it("scopes proposal listing and resolution to the current project", async () => {
    const projectA = await runCli([
      "memory",
      "remember",
      "Project A convention.",
      "--scope",
      "project",
      "--project",
      "project-a",
      "--home",
      home,
    ]);
    const projectB = await runCli([
      "memory",
      "remember",
      "Project B convention.",
      "--scope",
      "project",
      "--project",
      "project-b",
      "--home",
      home,
    ]);
    const proposalA = parseJson<{ proposal: { id: string } }>(projectA.stdout).proposal;
    const proposalB = parseJson<{ proposal: { id: string } }>(projectB.stdout).proposal;

    const listed = await runCli(["proposals", "list", "--project", "project-a", "--home", home]);
    const visible = parseJson<readonly { id: string }[]>(listed.stdout);
    expect(visible.map((proposal) => proposal.id)).toEqual([proposalA.id]);

    const denied = await runCli([
      "proposals",
      "approve",
      proposalB.id,
      "--project",
      "project-a",
      "--home",
      home,
    ]);
    expect(denied.code).toBe(1);
    expect(denied.stderr).toContain("not found in this project");

    const approved = await runCli([
      "proposals",
      "approve",
      proposalB.id,
      "--project",
      "project-b",
      "--home",
      home,
    ]);
    expect(approved.code).toBe(0);
  });

  it("creates and applies a managed skill through the proposal queue", async () => {
    const contentFile = join(home, "SKILL.md");
    await writeFile(
      contentFile,
      "---\nname: release-check\ndescription: Check a release before publishing.\n---\n\n## Procedure\n\nRun the checks.\n",
      "utf8",
    );

    const created = await runCli([
      "skills",
      "create",
      "Release Check",
      "Check a release before publishing.",
      "--content-file",
      contentFile,
      "--home",
      home,
    ]);
    expect(created.code).toBe(0);
    const pending = parseJson<{ status: string; proposal: { id: string } }>(created.stdout);
    expect(pending.status).toBe("pending_approval");

    const approved = await runCli(["proposals", "approve", pending.proposal.id, "--home", home]);
    expect(approved.code).toBe(0);

    const path = join(home, "skills", "release-check", "SKILL.md");
    await expect(readFile(path, "utf8")).resolves.toContain("Run the checks.");
  });

  it("applies a project skill proposed by the OpenCode adapter", async () => {
    await runCli(["status", "--home", home]);
    const projectDir = join(home, "project");
    await mkdir(projectDir, { recursive: true });
    const canonicalProject = await realpath(projectDir);
    const skillPath = join(
      canonicalProject,
      ".opencode",
      "skills",
      "cairn",
      "release-check",
      "SKILL.md",
    );

    const database = new DatabaseSync(join(home, "cairn.db"));
    database
      .prepare(
        "INSERT INTO learning_proposals (id, kind, scope, project_key, target_type, target_id, target_path, proposed_content, status, source, created_at, metadata) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      )
      .run(
        "proposal-from-opencode",
        "skill_create",
        "project",
        canonicalProject,
        "skill",
        "skill-from-opencode",
        skillPath,
        "---\nname: release-check\ndescription: Check a release before publishing.\n---\n\n## Procedure\n\nRun the checks.\n",
        "pending",
        "agent",
        new Date().toISOString(),
        JSON.stringify({
          name: "release-check",
          description: "Check a release before publishing.",
        }),
      );
    database.close();

    const previous = process.cwd();
    process.chdir(canonicalProject);
    try {
      const approved = await runCli([
        "proposals",
        "approve",
        "proposal-from-opencode",
        "--home",
        home,
      ]);
      expect(approved.code, approved.stderr).toBe(0);
    } finally {
      process.chdir(previous);
    }

    await expect(readFile(skillPath, "utf8")).resolves.toContain("Run the checks.");
  });

  it("layers learned refinements and consolidates them only after approval", async () => {
    const contentFile = join(home, "SKILL.md");
    await writeFile(
      contentFile,
      "---\nname: layered-cli\ndescription: Test layered CLI skills.\n---\n\n## Procedure\n\nRun the checks.\n",
      "utf8",
    );
    const created = await runCli([
      "skills",
      "create",
      "Layered CLI",
      "Test layered CLI skills.",
      "--content-file",
      contentFile,
      "--home",
      home,
    ]);
    const createProposal = parseJson<{ proposal: { id: string } }>(created.stdout).proposal;
    await runCli(["proposals", "approve", createProposal.id, "--home", home]);

    const listed = await runCli(["skills", "list", "--home", home]);
    const skill = parseJson<readonly { id: string; name: string }[]>(listed.stdout).find(
      (item) => item.name === "Layered CLI",
    );
    if (skill === undefined) {
      throw new Error("expected layered skill");
    }

    const overlayFile = join(home, "overlay.md");
    await writeFile(overlayFile, "- Always run `npm run check` before packaging.\n", "utf8");
    const learned = await runCli([
      "skills",
      "learn",
      skill.id,
      "--content-file",
      overlayFile,
      "--evidence",
      "cli-live-test",
      "--home",
      home,
    ]);
    expect(learned.code).toBe(0);

    const layered = await runCli(["skills", "overlay", skill.id, "--home", home]);
    expect(parseJson<{ effectiveContent: string }>(layered.stdout).effectiveContent).toContain(
      "Learned refinements (unverified)",
    );

    const editFile = join(home, "overlay-edit.md");
    await writeFile(editFile, "- Always run checks and inspect the package.\n", "utf8");
    const edited = await runCli([
      "skills",
      "edit",
      skill.id,
      "--operation",
      "replace",
      "--old-text",
      "- Always run `npm run check` before packaging.",
      "--content-file",
      editFile,
      "--home",
      home,
    ]);
    expect(edited.code).toBe(0);
    expect(
      parseJson<{ effectiveContent: string }>(
        (await runCli(["skills", "overlay", skill.id, "--home", home])).stdout,
      ).effectiveContent,
    ).toContain("inspect the package");

    const consolidation = await runCli([
      "skills",
      "consolidate",
      skill.id,
      "--force",
      "--home",
      home,
    ]);
    expect(consolidation.code).toBe(0);
    const mergeProposal = parseJson<{ status: string; proposal: { id: string } }>(
      consolidation.stdout,
    );
    expect(mergeProposal.status).toBe("pending_approval");
    expect(
      parseJson<{ effectiveContent: string }>(
        (await runCli(["skills", "overlay", skill.id, "--home", home])).stdout,
      ).effectiveContent,
    ).toContain("unverified");

    await runCli(["proposals", "approve", mergeProposal.proposal.id, "--home", home]);
    const merged = parseJson<{ effectiveContent: string; overlays: readonly { status: string }[] }>(
      (await runCli(["skills", "overlay", skill.id, "--home", home])).stdout,
    );
    expect(merged.effectiveContent).toContain("## Learned refinements");
    expect(merged.effectiveContent).not.toContain("unverified");
    expect(merged.overlays[0]?.status).toBe("merged");
  });

  it("previews and cleans archived managed skills", async () => {
    const contentFile = join(home, "stale-SKILL.md");
    await writeFile(
      contentFile,
      "---\nname: stale-cli\ndescription: Test cleanup.\n---\n\n## Procedure\n\nRemove later.\n",
      "utf8",
    );
    const created = await runCli([
      "skills",
      "create",
      "Stale CLI",
      "Test cleanup.",
      "--content-file",
      contentFile,
      "--home",
      home,
    ]);
    const createProposal = parseJson<{ proposal: { id: string } }>(created.stdout).proposal;
    await runCli(["proposals", "approve", createProposal.id, "--home", home]);
    const skill = parseJson<readonly { id: string; name: string }[]>(
      (await runCli(["skills", "list", "--home", home])).stdout,
    ).find((item) => item.name === "Stale CLI");
    if (skill === undefined) {
      throw new Error("expected stale skill");
    }

    const archived = await runCli(["skills", "archive", skill.id, "--home", home]);
    const archiveProposal = parseJson<{ proposal: { id: string } }>(archived.stdout).proposal;
    await runCli(["proposals", "approve", archiveProposal.id, "--home", home]);

    const preview = await runCli(["skills", "cleanup", "--older-than-days", "0", "--home", home]);
    expect(preview.code).toBe(0);
    const previewResult = parseJson<{
      dryRun: boolean;
      candidates: readonly { id: string }[];
      removed: readonly string[];
    }>(preview.stdout);
    expect(previewResult.dryRun).toBe(true);
    expect(previewResult.candidates.map((candidate) => candidate.id)).toContain(skill.id);
    expect(previewResult.removed).toEqual([]);

    const applied = await runCli([
      "skills",
      "cleanup",
      "--older-than-days",
      "0",
      "--apply",
      "--home",
      home,
    ]);
    expect(applied.code).toBe(0);
    expect(parseJson<{ removed: readonly string[] }>(applied.stdout).removed).toContain(skill.id);

    const database = new DatabaseSync(join(home, "cairn.db"));
    const row = database
      .prepare("SELECT count(*) AS count FROM skills WHERE id = ?")
      .get(skill.id) as { count: number };
    database.close();
    expect(row.count).toBe(0);
  });

  it("creates a usable backup and refuses to overwrite an existing target", async () => {
    const output = join(home, "backups", "manual.db");

    const created = await runCli(["backup", "--output", output, "--home", home]);
    expect(created.code).toBe(0);
    expect(parseJson(created.stdout)).toMatchObject({ path: output });
    const backupStat = await stat(output);
    expect(backupStat.size).toBeGreaterThan(0);

    const backup = new DatabaseSync(output);
    const tables = backup.prepare("SELECT count(*) AS count FROM schema_migrations").get() as {
      count: number;
    };
    backup.close();
    expect(tables.count).toBeGreaterThan(0);

    const repeated = await runCli(["backup", "--output", output, "--home", home]);
    expect(repeated.code).toBe(1);
    expect(repeated.stderr).toContain("already exists");
    expect((await stat(output)).size).toBe(backupStat.size);
  });

  it("imports legacy decisions idempotently and preserves timestamps", async () => {
    const legacyPath = join(home, "legacy.db");
    const legacy = new DatabaseSync(legacyPath);
    legacy.exec(`
      CREATE TABLE decisions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        session_id TEXT NOT NULL,
        agent_id TEXT NOT NULL,
        author_type TEXT NOT NULL,
        content TEXT NOT NULL,
        decision_type TEXT NOT NULL,
        timestamp INTEGER NOT NULL,
        archived INTEGER NOT NULL DEFAULT 0
      )
    `);
    const insert = legacy.prepare(
      "INSERT INTO decisions (session_id, agent_id, author_type, content, decision_type, timestamp, archived) VALUES (?, ?, ?, ?, ?, ?, ?)",
    );
    insert.run(
      "feature-auth",
      "claude",
      "agent",
      JSON.stringify({ summary: "Chose JWT for auth.", tags: ["auth"] }),
      "architecture",
      1_700_000_000,
      0,
    );
    insert.run(
      "feature-auth",
      "codex",
      "agent",
      JSON.stringify({ summary: "Old archived note." }),
      "note",
      1_700_000_100,
      1,
    );
    legacy.close();

    const imported = await runCli([
      "import",
      "legacy",
      "--from",
      legacyPath,
      "--project",
      "demo",
      "--home",
      home,
    ]);
    expect(imported.code).toBe(0);
    expect(parseJson(imported.stdout)).toMatchObject({
      total: 2,
      imported: 1,
      skippedArchived: 1,
      rejected: 0,
    });

    const current = new DatabaseSync(join(home, "cairn.db"));
    const rows = current
      .prepare(
        "SELECT summary, project_key, idempotency_key, timestamp, source FROM decisions ORDER BY timestamp",
      )
      .all<{
        summary: string;
        project_key: string;
        idempotency_key: string;
        timestamp: string;
        source: string;
      }>();
    current.close();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      summary: "Chose JWT for auth.",
      project_key: "demo",
      idempotency_key: expect.stringMatching(/^legacy:[a-f0-9]+:1$/),
      timestamp: "2023-11-14T22:13:20.000Z",
      source: "legacy-import",
    });

    const repeated = await runCli([
      "import",
      "legacy",
      "--from",
      legacyPath,
      "--project",
      "demo",
      "--home",
      home,
    ]);
    expect(repeated.code).toBe(0);
    expect(parseJson(repeated.stdout)).toMatchObject({ imported: 0, skippedExisting: 1 });
  });

  it("sets up OpenCode with a local plugin shim and default config", async () => {
    const pluginDir = join(home, "plugin");
    const opencodeDir = join(home, "opencode");
    await mkdir(join(pluginDir, "dist"), { recursive: true });
    await writeFile(join(pluginDir, "dist", "index.js"), "export default {};\n", "utf8");

    const result = await runCli([
      "setup",
      "opencode",
      "--home",
      home,
      "--opencode-dir",
      opencodeDir,
      "--local-plugin",
      pluginDir,
    ]);

    expect(result.code).toBe(0);
    expect(
      parseJson<{ plugin: { mode: string; shim: string } }>(result.stdout).plugin,
    ).toMatchObject({
      mode: "local",
      shim: join(opencodeDir, "plugins", "cairn.ts"),
    });
    expect(await readFile(join(home, "config.json"), "utf8")).toContain('"review"');
    expect(await readFile(join(opencodeDir, "plugins", "cairn.ts"), "utf8")).toContain(
      join(pluginDir, "dist", "index.js"),
    );
  });

  it("lints skill content and fails only on hard errors", async () => {
    const good = join(home, "good.md");
    const empty = join(home, "empty.md");
    await writeFile(good, "## Procedure\n\nDo the work.\n", "utf8");
    await writeFile(empty, "   \n", "utf8");

    const goodResult = await runCli(["skills", "lint", "--content-file", good, "--home", home]);
    expect(goodResult.code).toBe(0);
    expect(parseJson(goodResult.stdout)).toMatchObject({ valid: true });

    const emptyResult = await runCli(["skills", "lint", "--content-file", empty, "--home", home]);
    expect(emptyResult.code).toBe(1);
    expect(parseJson(emptyResult.stdout)).toMatchObject({ valid: false });
  });
});
