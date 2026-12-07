import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createPrivacyFilter } from "../adapters/privacy/filter.js";
import {
  createSqliteStores,
  openSqliteDatabase,
  type SqliteDatabase,
  type SqliteStores,
} from "../adapters/sqlite/index.js";
import { resolveConfig } from "../config.js";
import type { SkillProjection } from "../ports/skills.js";
import type { Clock, IdGenerator } from "../ports/system.js";
import { ConflictError } from "./errors.js";
import { ProposalService } from "./proposal-service.js";
import { SkillService } from "./skill-service.js";

class MemoryProjection implements SkillProjection {
  readonly files = new Map<string, string>();
  readonly archived = new Map<string, string>();

  async write(path: string, content: string): Promise<void> {
    this.files.set(path, content);
  }

  async archive(path: string, content: string): Promise<string> {
    const archivedPath = `${path}.archived`;
    this.archived.set(archivedPath, content);
    this.files.delete(path);
    return archivedPath;
  }

  async remove(path: string): Promise<void> {
    this.files.delete(path);
    this.archived.delete(path);
  }
}

let database: SqliteDatabase;
let stores: SqliteStores;
let clock: Clock;
let ids: IdGenerator;
let projection: MemoryProjection;

function makeIds(): IdGenerator {
  let value = 0;
  return {
    next: () => {
      value += 1;
      return `id-${value}`;
    },
  };
}

function makeClock(): Clock {
  let value = Date.parse("2026-01-01T00:00:00.000Z");
  return {
    now: () => {
      value += 1_000;
      return new Date(value);
    },
  };
}

function makeSkills(approvalSkills: "auto" | "always" | "explicit" = "always") {
  const config = resolveConfig({ approval: { skills: approvalSkills } });
  return new SkillService({
    store: stores.skills,
    overlays: stores.skillOverlays,
    proposals: stores.proposals,
    projection,
    privacy: createPrivacyFilter(),
    clock,
    ids,
    config,
  });
}

beforeEach(async () => {
  database = await openSqliteDatabase(":memory:");
  stores = createSqliteStores(database);
  clock = makeClock();
  ids = makeIds();
  projection = new MemoryProjection();
});

afterEach(() => {
  database.close();
});

describe("skill service", () => {
  it("stages a managed skill until it is approved", async () => {
    const skills = makeSkills();
    const proposals = new ProposalService({ store: stores.proposals, clock });

    const result = await skills.proposeCreate({
      scope: "global",
      path: "/tmp/cairn/skills/release/SKILL.md",
      name: "release",
      description: "Release the package safely.",
      content: "# Release\n\nRun the checks.",
      source: "agent",
    });

    expect(result.status).toBe("pending_approval");
    expect(projection.files.size).toBe(0);

    if (result.status !== "pending_approval") {
      throw new Error("expected a pending proposal");
    }
    await proposals.approve(result.proposal.id);
    const approved = await proposals.get(result.proposal.id);
    if (approved === undefined) {
      throw new Error("expected an approved proposal");
    }
    const skill = await skills.applyProposal(approved);

    expect(skill?.status).toBe("active");
    expect(skill?.managed).toBe(true);
    expect(skill?.version).toBe(1);
    expect(projection.files.get("/tmp/cairn/skills/release/SKILL.md")).toBe(
      "# Release\n\nRun the checks.",
    );
  });

  it("serializes concurrent creation of the same skill path", async () => {
    const skills = makeSkills("auto");
    const path = "/tmp/cairn/skills/concurrent/SKILL.md";
    const results = await Promise.allSettled([
      skills.proposeCreate({
        scope: "global",
        path,
        name: "concurrent",
        description: "Only one creation may win.",
        content: "# Concurrent\n\nFirst writer.",
        source: "agent",
      }),
      skills.proposeCreate({
        scope: "global",
        path,
        name: "concurrent",
        description: "Only one creation may win.",
        content: "# Concurrent\n\nSecond writer.",
        source: "agent",
      }),
    ]);

    const fulfilled = results.filter((result) => result.status === "fulfilled");
    const rejected = results.filter((result) => result.status === "rejected");
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect((rejected[0] as PromiseRejectedResult).reason).toBeInstanceOf(ConflictError);
    await expect(stores.skills.list("global")).resolves.toHaveLength(1);
    expect(projection.files.has(path)).toBe(true);
  });

  it("applies and patches skills immediately when approval is automatic", async () => {
    const skills = makeSkills("auto");
    const created = await skills.proposeCreate({
      scope: "global",
      path: "/tmp/cairn/skills/testing/SKILL.md",
      name: "testing",
      description: "Run the test suite.",
      content: "# Testing\n\nRun tests.",
      source: "agent",
    });

    expect(created.status).toBe("applied");
    if (created.status !== "applied") {
      throw new Error("expected an applied skill");
    }

    const patched = await skills.proposePatch({
      skillId: created.skill.id,
      content:
        "---\nname: testing\ndescription: Run tests before committing.\n---\n\n# Testing\n\nRun tests before committing.",
      source: "agent",
    });

    expect(patched.status).toBe("applied");
    if (patched.status === "applied") {
      expect(patched.skill.version).toBe(2);
      expect(patched.skill.description).toBe("Run tests before committing.");
      expect(patched.skill.contentHash).not.toBe(created.skill.contentHash);
    }
    expect(projection.files.get(created.skill.path)).toContain("before committing");
    await expect(skills.getContent(created.skill.id)).resolves.toBe(
      "---\nname: testing\ndescription: Run tests before committing.\n---\n\n# Testing\n\nRun tests before committing.",
    );
  });

  it("rejects a patch when the target changed after the proposal was made", async () => {
    const skills = makeSkills("auto");
    const created = await skills.proposeCreate({
      scope: "global",
      path: "/tmp/cairn/skills/conflict/SKILL.md",
      name: "conflict",
      description: "Test conflicts.",
      content: "# Conflict\n\nFirst.",
      source: "agent",
    });
    if (created.status !== "applied") {
      throw new Error("expected an applied skill");
    }

    const proposal = await stores.proposals.create({
      id: "manual-proposal",
      kind: "skill_patch",
      scope: "global",
      targetType: "skill",
      targetId: created.skill.id,
      targetPath: created.skill.path,
      baseVersion: 1,
      baseHash: created.skill.contentHash,
      proposedContent: "# Conflict\n\nStale.",
      evidence: [],
      confidence: 0.5,
      status: "approved",
      source: "agent",
      createdAt: clock.now().toISOString(),
    });

    await skills.proposePatch({
      skillId: created.skill.id,
      content: "# Conflict\n\nSecond.",
      source: "agent",
    });

    await expect(skills.applyProposal(proposal)).rejects.toBeInstanceOf(ConflictError);
  });

  it("archives rather than deleting the canonical file", async () => {
    const skills = makeSkills("auto");
    const created = await skills.proposeCreate({
      scope: "global",
      path: "/tmp/cairn/skills/archive/SKILL.md",
      name: "archive",
      description: "Archive this skill.",
      content: "# Archive\n\nKeep a copy.",
      source: "agent",
    });
    if (created.status !== "applied") {
      throw new Error("expected an applied skill");
    }

    const archived = await skills.proposeArchive({
      skillId: created.skill.id,
      source: "agent",
    });

    expect(archived.status).toBe("applied");
    expect(projection.files.has(created.skill.path)).toBe(false);
    expect(projection.archived.get(`${created.skill.path}.archived`)).toBe(
      "# Archive\n\nKeep a copy.",
    );
  });

  it("cleans archived skills only after a dry-run preview", async () => {
    const skills = makeSkills("auto");
    const created = await skills.proposeCreate({
      scope: "global",
      path: "/tmp/cairn/skills/cleanup/SKILL.md",
      name: "cleanup",
      description: "Remove stale archived skill.",
      content: "# Cleanup\n\nRemove this later.",
      source: "agent",
    });
    if (created.status !== "applied") {
      throw new Error("expected an applied skill");
    }
    await skills.proposeArchive({ skillId: created.skill.id, source: "agent" });

    const dryRun = await skills.cleanupStale({ olderThanDays: 0 });
    expect(dryRun.dryRun).toBe(true);
    expect(dryRun.candidates.map((candidate) => candidate.id)).toEqual([created.skill.id]);
    expect(dryRun.removed).toEqual([]);
    expect(await skills.get(created.skill.id)).toBeDefined();

    const applied = await skills.cleanupStale({ olderThanDays: 0, dryRun: false });
    expect(applied.removed).toEqual([created.skill.id]);
    expect(await skills.get(created.skill.id)).toBeUndefined();
    expect(projection.archived.has(`${created.skill.path}.archived`)).toBe(false);

    const active = await skills.proposeCreate({
      scope: "global",
      path: "/tmp/cairn/skills/keep/SKILL.md",
      name: "keep",
      description: "Keep active skill.",
      content: "# Keep\n\nNever delete active skills.",
      source: "agent",
    });
    if (active.status !== "applied") {
      throw new Error("expected an applied skill");
    }
    const protectedRun = await skills.cleanupStale({ olderThanDays: 0, dryRun: false });
    expect(protectedRun.candidates).toEqual([]);
    expect(await skills.get(active.skill.id)).toBeDefined();
  });

  it("keeps learned refinements in a separate overlay until consolidation is approved", async () => {
    const skills = makeSkills("auto");
    const gate = new SkillService({
      store: stores.skills,
      overlays: stores.skillOverlays,
      proposals: stores.proposals,
      projection,
      privacy: createPrivacyFilter(),
      clock,
      ids,
      config: resolveConfig({ approval: { skills: "always" } }),
    });
    const proposals = new ProposalService({ store: stores.proposals, clock });
    const created = await skills.proposeCreate({
      scope: "global",
      path: "/tmp/cairn/skills/layered/SKILL.md",
      name: "layered",
      description: "Test layered learning.",
      content:
        "---\nname: layered\ndescription: Test layered learning.\n---\n\n# Layered\n\nBase procedure.",
      source: "agent",
    });
    if (created.status !== "applied") {
      throw new Error("expected an applied skill");
    }
    const base = await skills.getContent(created.skill.id);

    const first = await skills.recordOverlay({
      skillId: created.skill.id,
      content: "- Run `npm run check` before packaging.",
      source: "agent",
      evidence: ["session-1"],
    });
    expect(first.overlay.status).toBe("active");
    expect(first.overlay.version).toBe(1);
    expect(projection.files.get(created.skill.path)).toContain("Learned refinements (unverified)");
    expect(projection.files.get(created.skill.path)).toContain("npm run check");
    expect(await skills.getContent(created.skill.id)).toBe(base);

    await skills.recordOverlay({
      skillId: created.skill.id,
      content: "- If the package version is unchanged, ask the user.",
      source: "agent",
      evidence: ["session-2"],
    });
    await skills.recordOverlay({
      skillId: created.skill.id,
      content: "- Never publish from a dirty worktree.",
      source: "agent",
      evidence: ["session-3"],
    });

    const active = await skills.getActiveOverlay(created.skill.id);
    expect(active?.version).toBe(3);
    await skills.recordOverlay({
      skillId: created.skill.id,
      content: "- Never publish from a dirty worktree.",
      source: "agent",
      evidence: ["session-3-duplicate"],
    });
    expect((await skills.getActiveOverlay(created.skill.id))?.version).toBe(3);

    const notReady = await gate.proposeMerge({
      skillId: created.skill.id,
      source: "user",
    });
    expect(notReady.status).toBe("not_ready");

    const merge = await gate.proposeMerge({
      skillId: created.skill.id,
      source: "user",
      force: true,
      evidence: ["explicit user consolidation"],
    });
    expect(merge.status).toBe("pending_approval");
    if (merge.status !== "pending_approval") {
      throw new Error("expected a pending merge proposal");
    }

    await proposals.approve(merge.proposal.id);
    const approved = await proposals.get(merge.proposal.id);
    if (approved === undefined) {
      throw new Error("expected an approved merge");
    }
    const merged = await skills.applyProposal(approved);
    expect(merged?.version).toBe(2);
    expect(await skills.getActiveOverlay(created.skill.id)).toBeUndefined();
    expect(projection.files.get(created.skill.path)).toContain("## Learned refinements");
    expect(projection.files.get(created.skill.path)).not.toContain("unverified");
    expect(await skills.getContent(created.skill.id)).toContain("npm run check");
    const overlays = await skills.listOverlays(created.skill.id);
    expect(overlays[0]?.status).toBe("merged");
  });

  it("edits overlays with bounded replace and remove operations", async () => {
    const skills = makeSkills("auto");
    const created = await skills.proposeCreate({
      scope: "global",
      path: "/tmp/cairn/skills/editable/SKILL.md",
      name: "editable",
      description: "Edit an overlay safely.",
      content: "---\nname: editable\n---\n\nBase procedure.",
      source: "agent",
    });
    if (created.status !== "applied") {
      throw new Error("expected an applied skill");
    }
    const base = await skills.getContent(created.skill.id);

    await skills.recordOverlay({
      skillId: created.skill.id,
      content: "- Run checks.\n- Keep the worktree clean.",
      source: "agent",
      evidence: ["session-1"],
    });

    const replaced = await skills.editOverlay({
      skillId: created.skill.id,
      operation: "replace",
      oldText: "- Run checks.",
      content: "- Run the full check suite.",
      source: "agent",
      evidence: ["session-2"],
    });
    expect(replaced.overlay.version).toBe(2);
    expect(replaced.overlay.content).toContain("Run the full check suite.");
    expect(await skills.getContent(created.skill.id)).toBe(base);

    await expect(
      skills.editOverlay({
        skillId: created.skill.id,
        operation: "remove",
        oldText: "missing text",
        source: "agent",
      }),
    ).rejects.toThrow(/not found/);

    await skills.editOverlay({
      skillId: created.skill.id,
      operation: "remove",
      oldText: "- Keep the worktree clean.",
      source: "agent",
    });
    const removedAll = await skills.editOverlay({
      skillId: created.skill.id,
      operation: "remove",
      oldText: "- Run the full check suite.",
      source: "agent",
    });
    expect(removedAll.overlay.status).toBe("expired");
    expect(await skills.getActiveOverlay(created.skill.id)).toBeUndefined();
    expect(removedAll.effectiveContent).toBe(base);
    expect(await skills.getContent(created.skill.id)).toBe(base);
  });

  it("serializes concurrent overlay appends without losing updates", async () => {
    const skills = makeSkills("auto");
    const created = await skills.proposeCreate({
      scope: "global",
      path: "/tmp/cairn/skills/concurrent/SKILL.md",
      name: "concurrent",
      description: "Handle concurrent overlay edits.",
      content: "---\nname: concurrent\n---\n\nBase procedure.",
      source: "agent",
    });
    if (created.status !== "applied") {
      throw new Error("expected an applied skill");
    }

    await Promise.all([
      skills.recordOverlay({
        skillId: created.skill.id,
        content: "- First concurrent line.",
        source: "agent",
        evidence: ["agent-a"],
      }),
      skills.recordOverlay({
        skillId: created.skill.id,
        content: "- Second concurrent line.",
        source: "agent",
        evidence: ["agent-b"],
      }),
    ]);

    const active = await skills.getActiveOverlay(created.skill.id);
    expect(active?.version).toBe(2);
    expect(active?.content).toContain("- First concurrent line.");
    expect(active?.content).toContain("- Second concurrent line.");
    expect(active?.evidence).toEqual(expect.arrayContaining(["agent-a", "agent-b"]));
  });

  it("gates oversized overlays and recovers a rejected merge", async () => {
    const creator = makeSkills("auto");
    const created = await creator.proposeCreate({
      scope: "global",
      path: "/tmp/cairn/skills/budget/SKILL.md",
      name: "budget",
      description: "Gate an oversized overlay.",
      content: "---\nname: budget\n---\n\nBase procedure.",
      source: "agent",
    });
    if (created.status !== "applied") {
      throw new Error("expected an applied skill");
    }
    const skills = new SkillService({
      store: stores.skills,
      overlays: stores.skillOverlays,
      proposals: stores.proposals,
      projection,
      privacy: createPrivacyFilter(),
      clock,
      ids,
      config: resolveConfig({
        approval: { skills: "always" },
        skills: { consolidationMaxNewChars: 10 },
      }),
    });
    await skills.recordOverlay({
      skillId: created.skill.id,
      content: "- This overlay is deliberately larger than ten characters.",
      source: "agent",
      evidence: ["one", "two", "three"],
    });

    const notReady = await skills.proposeMerge({
      skillId: created.skill.id,
      source: "agent",
    });
    expect(notReady.status).toBe("not_ready");
    if (notReady.status === "not_ready") {
      expect(notReady.reasons.join(" ")).toContain("consolidation budget");
    }

    const pending = await skills.proposeMerge({
      skillId: created.skill.id,
      source: "user",
      force: true,
    });
    expect(pending.status).toBe("pending_approval");
    if (pending.status !== "pending_approval") {
      throw new Error("expected a pending merge proposal");
    }
    await expect(
      skills.recordOverlay({
        skillId: created.skill.id,
        content: "- This edit must not stale the pending merge.",
        source: "agent",
      }),
    ).rejects.toThrow(/awaiting consolidation approval/);
    await expect(
      skills.editOverlay({
        skillId: created.skill.id,
        operation: "remove",
        oldText: "- This overlay",
        source: "agent",
      }),
    ).rejects.toThrow(/awaiting consolidation approval/);
    await skills.rejectMerge(pending.proposal.id);
    expect((await skills.getActiveOverlay(created.skill.id))?.status).toBe("active");
    expect((await stores.proposals.getById(pending.proposal.id))?.status).toBe("rejected");
  });

  it("rejects overlay frontmatter and carries an overlay through a base patch", async () => {
    const skills = makeSkills("auto");
    const created = await skills.proposeCreate({
      scope: "global",
      path: "/tmp/cairn/skills/carry/SKILL.md",
      name: "carry",
      description: "Carry overlay through a base patch.",
      content: "# Carry\n\nBase.",
      source: "agent",
    });
    if (created.status !== "applied") {
      throw new Error("expected an applied skill");
    }

    await expect(
      skills.recordOverlay({
        skillId: created.skill.id,
        content: "---\nname: hijack\n---\n\nBad.",
        source: "agent",
      }),
    ).rejects.toThrow(/frontmatter/);

    await skills.recordOverlay({
      skillId: created.skill.id,
      content: "- Learned detail.",
      source: "agent",
      evidence: ["session-1"],
    });

    const patched = await skills.proposePatch({
      skillId: created.skill.id,
      content: "# Carry\n\nBase v2.",
      source: "agent",
    });
    expect(patched.status).toBe("applied");
    expect(projection.files.get(created.skill.path)).toContain("Base v2.");
    expect(projection.files.get(created.skill.path)).toContain("Learned detail.");
    const overlay = await skills.getActiveOverlay(created.skill.id);
    expect(overlay?.baseVersion).toBe(2);
  });

  it("applies an approved overlay proposal without changing the base skill", async () => {
    const skills = makeSkills("auto");
    const proposals = new ProposalService({ store: stores.proposals, clock });
    const created = await skills.proposeCreate({
      scope: "global",
      path: "/tmp/cairn/skills/reviewed-overlay/SKILL.md",
      name: "reviewed-overlay",
      description: "Apply a reviewed overlay.",
      content: "---\nname: reviewed-overlay\n---\n\nBase procedure.",
      source: "agent",
    });
    if (created.status !== "applied") {
      throw new Error("expected an applied skill");
    }
    const base = await skills.getContent(created.skill.id);
    const proposal = await stores.proposals.create({
      id: "overlay-proposal",
      kind: "skill_overlay_add",
      scope: "global",
      targetType: "skill",
      targetId: created.skill.id,
      targetPath: created.skill.path,
      proposedContent: "- Prefer a clean worktree.",
      evidence: ["review"],
      confidence: 0.8,
      status: "pending",
      source: "review",
      createdAt: clock.now().toISOString(),
    });
    await proposals.approve(proposal.id);
    const approved = await proposals.get(proposal.id);
    if (approved === undefined) {
      throw new Error("expected an approved proposal");
    }

    const applied = await skills.applyProposal(approved);

    expect(applied?.id).toBe(created.skill.id);
    expect(await skills.getActiveOverlay(created.skill.id)).toMatchObject({
      content: "- Prefer a clean worktree.",
      status: "active",
    });
    expect(await skills.getContent(created.skill.id)).toBe(base);
    expect(projection.files.get(created.skill.path)).toContain("Learn");
    expect(projection.files.get(created.skill.path)).toContain("Prefer a clean worktree.");
    expect((await proposals.get(proposal.id))?.status).toBe("applied");
  });
});
