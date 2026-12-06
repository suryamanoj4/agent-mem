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
      path: "/tmp/agent-mem/skills/release/SKILL.md",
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
    expect(projection.files.get("/tmp/agent-mem/skills/release/SKILL.md")).toBe(
      "# Release\n\nRun the checks.",
    );
  });

  it("applies and patches skills immediately when approval is automatic", async () => {
    const skills = makeSkills("auto");
    const created = await skills.proposeCreate({
      scope: "global",
      path: "/tmp/agent-mem/skills/testing/SKILL.md",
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
      path: "/tmp/agent-mem/skills/conflict/SKILL.md",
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
      path: "/tmp/agent-mem/skills/archive/SKILL.md",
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
});
