import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createOpenCodeRuntime, type OpenCodeRuntime } from "./runtime.js";

let runtime: OpenCodeRuntime | undefined;
let directory: string | undefined;

afterEach(() => {
  runtime?.close();
  if (directory !== undefined) {
    rmSync(directory, { recursive: true, force: true });
  }
  runtime = undefined;
  directory = undefined;
});

describe("opencode runtime", () => {
  it("creates a durable database and wires the core services", async () => {
    directory = mkdtempSync(join(tmpdir(), "agent-mem-opencode-"));
    const globalSkillsDir = join(directory, "global-skills");
    runtime = await createOpenCodeRuntime({ dataDir: directory, globalSkillsDir });

    const result = await runtime.memory.remember({
      scope: "user",
      kind: "preference",
      content: "Prefer short answers.",
      source: "user",
    });
    expect(result.status).toBe("applied");

    const snapshot = await runtime.context.assemble({
      hostSessionId: "host-1",
      agent: "build",
    });
    expect(snapshot.renderedText).toContain("Prefer short answers.");
    expect(runtime.config.home).toBe(directory);
    expect(runtime.skillsRoot).toBe(join(globalSkillsDir, "agent-mem"));
  });

  it("reads config.json and lets explicit plugin options override it", async () => {
    directory = mkdtempSync(join(tmpdir(), "agent-mem-opencode-"));
    writeFileSync(
      join(directory, "config.json"),
      JSON.stringify({ skills: { overlay: "off" }, review: { mode: "auto" } }),
    );
    runtime = await createOpenCodeRuntime({
      dataDir: directory,
      config: { review: { mode: "suggest" } },
    });
    expect(runtime.config.skills.overlay).toBe("off");
    expect(runtime.config.review.mode).toBe("suggest");
  });
});
