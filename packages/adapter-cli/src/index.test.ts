import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { main } from "./index.js";

let home: string;

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), "agent-mem-cli-"));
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

    const approved = await runCli(["proposals", "approve", pending.proposal.id, "--home", home]);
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
