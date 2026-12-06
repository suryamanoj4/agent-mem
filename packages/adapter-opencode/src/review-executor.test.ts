import type { ReviewInput, SkillProjection } from "@agent-mem/core";
import { ProposalService, resolveConfig, SkillService } from "@agent-mem/core";
import { createPrivacyFilter } from "@agent-mem/core/privacy";
import { createSqliteStores, openSqliteDatabase } from "@agent-mem/core/sqlite";
import { describe, expect, it } from "vitest";
import { createOpenCodeReviewExecutor, type ManagedSkillTarget } from "./review-executor.js";
import type { OpenCodeContext } from "./types.js";

class MemorySkillProjection implements SkillProjection {
  readonly files = new Map<string, string>();

  async write(path: string, content: string): Promise<void> {
    this.files.set(path, content);
  }

  async archive(path: string, _content: string): Promise<string> {
    this.files.delete(path);
    return `${path}.archived`;
  }

  async remove(path: string): Promise<void> {
    this.files.delete(path);
  }
}

function reviewInput(overrides: Partial<ReviewInput> = {}): ReviewInput {
  return {
    hostSessionId: "session-1",
    agent: "user",
    signals: ["User prefers concise answers"],
    maxInputTokens: 12000,
    transcript: "User: I prefer concise answers.",
    projectKey: "project-1",
    ...overrides,
  };
}

function fakeContext(text: string): OpenCodeContext {
  return {
    experimental: {
      generate: {
        text: async () => ({ text }),
      },
    },
  } as unknown as OpenCodeContext;
}

const managedSkill: ManagedSkillTarget = {
  id: "skill-1",
  scope: "global",
  path: "/tmp/skills/skill-1/SKILL.md",
  name: "release",
  description: "Release the package.",
  version: 2,
  contentHash: "abc123",
};

describe("OpenCode review executor", () => {
  it("parses memory, skill create, overlay, and managed skill patch proposals", async () => {
    const context = fakeContext(
      JSON.stringify([
        {
          kind: "memory_add",
          scope: "user",
          memoryKind: "preference",
          proposedContent: "Prefers concise answers.",
          evidence: ["I prefer concise answers."],
          confidence: 0.9,
        },
        {
          kind: "skill_create",
          scope: "global",
          name: "verify-release",
          description: "Verify a release before publishing.",
          proposedContent:
            "---\nname: verify-release\ndescription: Verify a release before publishing.\n---\n\nRun tests.",
          evidence: ["We do this every release."],
          confidence: 0.8,
        },
        {
          kind: "skill_overlay_add",
          skillId: "skill-1",
          proposedContent: "- Run `npm run check` before packaging.",
          evidence: ["The release checklist changed."],
          confidence: 0.75,
        },
        {
          kind: "skill_patch",
          skillId: "skill-1",
          proposedContent:
            "---\nname: release\ndescription: Release the package.\n---\n\nRun the release checklist.",
          evidence: ["The release checklist changed."],
          confidence: 0.7,
        },
      ]),
    );
    const executor = createOpenCodeReviewExecutor(context, {
      resolveManagedSkill: async (id) => (id === "skill-1" ? managedSkill : undefined),
      resolveSkillPath: ({ scope, name }) =>
        scope === "global" ? `/tmp/skills/${name}/SKILL.md` : undefined,
    });

    const result = await executor.review(reviewInput());

    expect(result.proposals).toHaveLength(4);
    expect(result.proposals[0]).toMatchObject({
      kind: "memory_add",
      scope: "user",
      confidence: 0.9,
      status: "pending",
      source: "review",
    });
    expect(result.proposals[1]).toMatchObject({
      kind: "skill_create",
      scope: "global",
      targetType: "skill",
      targetPath: "/tmp/skills/verify-release/SKILL.md",
      metadata: {
        name: "verify-release",
        description: "Verify a release before publishing.",
      },
    });
    expect(result.proposals[1]?.targetId).toBeDefined();
    expect(result.proposals[2]).toMatchObject({
      kind: "skill_overlay_add",
      targetId: "skill-1",
      targetPath: managedSkill.path,
      baseVersion: 2,
      baseHash: "abc123",
      proposedContent: "- Run `npm run check` before packaging.",
    });
    expect(result.proposals[3]).toMatchObject({
      kind: "skill_patch",
      targetId: "skill-1",
      targetPath: managedSkill.path,
      baseVersion: 2,
      baseHash: "abc123",
    });
  });

  it("drops overlay additions for unknown or external skills", async () => {
    const context = fakeContext(
      JSON.stringify([
        {
          kind: "skill_overlay_add",
          skillId: "external-skill",
          proposedContent: "- Do not write this.",
        },
      ]),
    );
    const executor = createOpenCodeReviewExecutor(context, {
      resolveManagedSkill: async () => undefined,
    });

    const result = await executor.review(reviewInput());

    expect(result.proposals).toEqual([]);
  });

  it("drops project skill creates without a project key or resolved path", async () => {
    const context = fakeContext(
      JSON.stringify([
        {
          kind: "skill_create",
          scope: "project",
          name: "project-skill",
          description: "A project skill.",
          proposedContent: "---\nname: project-skill\n---\n",
        },
      ]),
    );
    const executor = createOpenCodeReviewExecutor(context, {
      resolveSkillPath: () => undefined,
    });

    const result = await executor.review(reviewInput({ projectKey: undefined }));

    expect(result.proposals).toEqual([]);
  });

  it("applies an approved review-created skill proposal", async () => {
    const database = await openSqliteDatabase(":memory:");
    try {
      const stores = createSqliteStores(database);
      const config = resolveConfig();
      const clock = { now: () => new Date() };
      let nextId = 0;
      const ids = { next: () => `id-${++nextId}` };
      const projection = new MemorySkillProjection();
      const skills = new SkillService({
        store: stores.skills,
        overlays: stores.skillOverlays,
        proposals: stores.proposals,
        projection,
        privacy: createPrivacyFilter(),
        clock,
        ids,
        config,
      });
      const proposals = new ProposalService({ store: stores.proposals, clock });
      const context = fakeContext(
        JSON.stringify([
          {
            kind: "skill_create",
            scope: "global",
            name: "reviewed-release",
            description: "Run the reviewed release checklist.",
            proposedContent: "---\nname: reviewed-release\n---\n\nRun the checklist.",
          },
        ]),
      );
      const executor = createOpenCodeReviewExecutor(context, {
        resolveSkillPath: ({ name }) => `/tmp/skills/${name}/SKILL.md`,
      });

      const result = await executor.review(reviewInput());
      const proposal = result.proposals[0];
      if (proposal === undefined) {
        throw new Error("expected a skill proposal");
      }
      await stores.proposals.create(proposal);
      const approved = await proposals.approve(proposal.id);
      if (approved === undefined) {
        throw new Error("expected an approved proposal");
      }
      const skill = await skills.applyProposal(approved);

      expect(skill).toMatchObject({
        name: "reviewed-release",
        managed: true,
        version: 1,
        status: "active",
      });
      expect(projection.files.get("/tmp/skills/reviewed-release/SKILL.md")).toContain(
        "Run the checklist.",
      );
    } finally {
      database.close();
    }
  });
});
