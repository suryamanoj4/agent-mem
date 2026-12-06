import { access, mkdir, mkdtemp, readFile, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { FileSkillProjection } from "./file-projection.js";

const roots: string[] = [];

async function temporaryDirectory(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), "agent-mem-projection-"));
  roots.push(directory);
  return directory;
}

afterEach(async () => {
  await Promise.all(
    roots.splice(0).map((directory) => rm(directory, { recursive: true, force: true })),
  );
});

describe("file skill projection", () => {
  it("writes inside a configured managed root", async () => {
    const root = await temporaryDirectory();
    const projection = new FileSkillProjection({ roots: [root] });
    const target = join(root, "agent-mem", "demo", "SKILL.md");

    await projection.write(target, "---\nname: demo\n---\n");

    expect(await readFile(target, "utf8")).toContain("name: demo");
  });

  it("rejects a symlinked parent that escapes the managed root", async () => {
    const root = await temporaryDirectory();
    const outside = await temporaryDirectory();
    await mkdir(root, { recursive: true });
    await symlink(outside, join(root, "agent-mem"));
    const projection = new FileSkillProjection({ roots: [root] });
    const target = join(root, "agent-mem", "demo", "SKILL.md");

    await expect(projection.write(target, "---\nname: demo\n---\n")).rejects.toThrow(
      /escapes its configured root/,
    );
    await expect(access(join(outside, "demo", "SKILL.md"))).rejects.toThrow();
  });
});
