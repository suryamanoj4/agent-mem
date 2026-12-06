import type { AgentMemConfig } from "../config.js";
import type { LearningProposal, ProposalSource, ProposalStatus } from "../domain/proposal.js";
import type { Skill, SkillScope, SkillSource } from "../domain/skill.js";
import type { PrivacyPolicy } from "../ports/privacy.js";
import type { SkillProjection } from "../ports/skills.js";
import type { ProposalStore, SkillStore } from "../ports/stores.js";
import type { Clock, IdGenerator } from "../ports/system.js";
import { ConflictError, NotFoundError, PrivacyBlockedError, ValidationError } from "./errors.js";
import { sha256 } from "./hash.js";
import { lintSkillContent, parseSkillFrontmatter, type SkillLintIssue } from "./skill-lint.js";

export interface SkillCreateInput {
  readonly scope: SkillScope;
  readonly projectKey?: string;
  readonly path: string;
  readonly name: string;
  readonly description: string;
  readonly content: string;
  readonly source: ProposalSource;
  readonly evidence?: readonly string[];
  readonly confidence?: number;
}

export interface SkillPatchInput {
  readonly skillId: string;
  readonly content: string;
  readonly source: ProposalSource;
  readonly evidence?: readonly string[];
  readonly confidence?: number;
}

export interface SkillArchiveInput {
  readonly skillId: string;
  readonly source: ProposalSource;
  readonly evidence?: readonly string[];
  readonly confidence?: number;
}

export type SkillChangeResult =
  | {
      readonly status: "applied";
      readonly skill: Skill;
      readonly warnings: readonly SkillLintIssue[];
    }
  | {
      readonly status: "pending_approval";
      readonly proposal: LearningProposal;
      readonly warnings: readonly SkillLintIssue[];
    };

export interface SkillServiceDeps {
  readonly store: SkillStore;
  readonly proposals: ProposalStore;
  readonly projection: SkillProjection;
  readonly privacy: PrivacyPolicy;
  readonly clock: Clock;
  readonly ids: IdGenerator;
  readonly config: AgentMemConfig;
}

/**
 * Manages agent-mem-owned skills.
 *
 * External skills are intentionally outside this service. A host adapter may
 * index them for context, but only managed skills can be created or patched
 * here. Archive is a soft operation: the active document is moved out of the
 * discoverable path and a copy is retained.
 */
export class SkillService {
  constructor(private readonly deps: SkillServiceDeps) {}

  async proposeCreate(input: SkillCreateInput): Promise<SkillChangeResult> {
    this.validatePlacement(input.scope, input.projectKey);
    this.validateMetadata(input.name, input.description);
    const content = this.inspect(input.content);
    const lint = lintSkillContent(content);
    const existing = await this.deps.store.findByPath(input.scope, input.projectKey, input.path);
    if (existing !== undefined) {
      throw new ConflictError(`A managed skill already exists at ${input.path}.`, {
        skillId: existing.id,
      });
    }

    const proposal = await this.createProposal({
      kind: "skill_create",
      scope: input.scope,
      ...(input.projectKey === undefined ? {} : { projectKey: input.projectKey }),
      targetId: this.deps.ids.next(),
      targetPath: input.path,
      proposedContent: content,
      source: input.source,
      evidence: input.evidence,
      confidence: input.confidence,
      name: input.name,
      description: input.description,
      warnings: lint.issues,
    });

    return this.maybeApply(proposal, input.source, lint.issues);
  }

  async proposePatch(input: SkillPatchInput): Promise<SkillChangeResult> {
    const target = await this.requireSkill(input.skillId);
    if (target.locked) {
      throw new ConflictError(`Skill ${target.id} is locked.`);
    }
    const content = this.inspect(input.content);
    const lint = lintSkillContent(content);
    const metadata = parseSkillFrontmatter(content);
    const proposal = await this.createProposal({
      kind: "skill_patch",
      scope: target.scope,
      ...(target.projectKey === undefined ? {} : { projectKey: target.projectKey }),
      targetId: target.id,
      targetPath: target.path,
      baseVersion: target.version,
      baseHash: target.contentHash,
      proposedContent: content,
      source: input.source,
      evidence: input.evidence,
      confidence: input.confidence,
      name: metadata.name ?? target.name,
      description: metadata.description ?? target.description,
      warnings: lint.issues,
    });
    return this.maybeApply(proposal, input.source, lint.issues);
  }

  async proposeArchive(input: SkillArchiveInput): Promise<SkillChangeResult> {
    const target = await this.requireSkill(input.skillId);
    if (target.locked) {
      throw new ConflictError(`Skill ${target.id} is locked.`);
    }
    const proposal = await this.createProposal({
      kind: "skill_archive",
      scope: target.scope,
      ...(target.projectKey === undefined ? {} : { projectKey: target.projectKey }),
      targetId: target.id,
      targetPath: target.path,
      baseVersion: target.version,
      baseHash: target.contentHash,
      proposedContent: "",
      source: input.source,
      evidence: input.evidence,
      confidence: input.confidence,
      name: target.name,
      description: target.description,
      warnings: [],
    });
    return this.maybeApply(proposal, input.source, []);
  }

  async applyProposal(proposal: LearningProposal): Promise<Skill | undefined> {
    if (proposal.status !== "approved") {
      throw new ConflictError(
        `Proposal ${proposal.id} must be approved before it can be applied.`,
        { proposalId: proposal.id, status: proposal.status },
      );
    }

    const now = this.deps.clock.now().toISOString();
    switch (proposal.kind) {
      case "skill_create":
        return this.applyCreate(proposal, now);
      case "skill_patch":
        return this.applyPatch(proposal, now);
      case "skill_archive":
        return this.applyArchive(proposal, now);
      default:
        throw new ValidationError(`Proposal kind ${proposal.kind} is not a skill change.`);
    }
  }

  async get(id: string): Promise<Skill | undefined> {
    return this.deps.store.getById(id);
  }

  async list(scope?: SkillScope, projectKey?: string): Promise<readonly Skill[]> {
    return this.deps.store.list(scope, projectKey);
  }

  lint(content: string): SkillLintIssue[] {
    return [...lintSkillContent(content).issues];
  }

  async getContent(skillId: string): Promise<string | undefined> {
    const revisions = await this.deps.store.listRevisions(skillId);
    const latest = [...revisions].sort((left, right) => right.version - left.version)[0];
    return latest?.content;
  }

  async listRevisions(skillId: string) {
    return this.deps.store.listRevisions(skillId);
  }

  private async applyCreate(proposal: LearningProposal, now: string): Promise<Skill> {
    if (proposal.targetId === undefined || proposal.targetPath === undefined) {
      throw new ValidationError("A skill create proposal requires a targetId and targetPath.");
    }
    this.validatePlacement(proposal.scope as SkillScope, proposal.projectKey);
    const name = this.metadataString(proposal, "name");
    const description = this.metadataString(proposal, "description");
    this.validateMetadata(name, description);
    const content = this.inspect(proposal.proposedContent);
    const existing = await this.deps.store.findByPath(
      proposal.scope as SkillScope,
      proposal.projectKey,
      proposal.targetPath,
    );
    if (existing !== undefined) {
      throw new ConflictError(`A managed skill already exists at ${proposal.targetPath}.`);
    }

    const skill: Skill = {
      id: proposal.targetId,
      managed: true,
      scope: proposal.scope as SkillScope,
      ...(proposal.projectKey === undefined ? {} : { projectKey: proposal.projectKey }),
      path: proposal.targetPath,
      name,
      description,
      version: 1,
      contentHash: sha256(content),
      status: "active",
      source: this.skillSource(proposal.source),
      locked: false,
      successCount: 0,
      failureCount: 0,
      createdAt: now,
      updatedAt: now,
    };

    await this.deps.projection.write(skill.path, content);
    await this.deps.store.save(skill);
    const revision = await this.saveRevision(skill, content, "proposal:create");
    await this.deps.proposals.markApplied(proposal.id, now, revision);
    return skill;
  }

  private async applyPatch(proposal: LearningProposal, now: string): Promise<Skill> {
    if (proposal.targetId === undefined) {
      throw new ValidationError("A skill patch proposal requires a targetId.");
    }
    const target = await this.requireSkill(proposal.targetId);
    if (target.locked) {
      throw new ConflictError(`Skill ${target.id} is locked.`);
    }
    this.assertBase(target, proposal);
    const content = this.inspect(proposal.proposedContent);
    const metadata = parseSkillFrontmatter(content);
    const updated: Skill = {
      ...target,
      name: metadata.name ?? target.name,
      description: metadata.description ?? target.description,
      version: target.version + 1,
      contentHash: sha256(content),
      source: this.skillSource(proposal.source),
      status: "active",
      updatedAt: now,
    };

    await this.deps.projection.write(updated.path, content);
    await this.deps.store.save(updated);
    const revision = await this.saveRevision(updated, content, "proposal:patch");
    await this.deps.proposals.markApplied(proposal.id, now, revision);
    return updated;
  }

  private async applyArchive(proposal: LearningProposal, now: string): Promise<Skill> {
    if (proposal.targetId === undefined) {
      throw new ValidationError("A skill archive proposal requires a targetId.");
    }
    const target = await this.requireSkill(proposal.targetId);
    if (target.locked) {
      throw new ConflictError(`Skill ${target.id} is locked.`);
    }
    this.assertBase(target, proposal);
    const revisions = await this.deps.store.listRevisions(target.id);
    const content = revisions[0]?.content ?? "";
    const revision = await this.saveRevision(target, content, "proposal:archive");
    const archivedPath = await this.deps.projection.archive(target.path, content);
    await this.deps.store.archive(target.id, now);
    await this.deps.proposals.markApplied(proposal.id, now, revision);
    return { ...target, status: "archived", updatedAt: now, path: archivedPath };
  }

  private async createProposal(input: {
    readonly kind: "skill_create" | "skill_patch" | "skill_archive";
    readonly scope: string;
    readonly projectKey?: string;
    readonly targetId: string;
    readonly targetPath: string;
    readonly baseVersion?: number;
    readonly baseHash?: string;
    readonly proposedContent: string;
    readonly source: ProposalSource;
    readonly evidence?: readonly string[] | undefined;
    readonly confidence?: number | undefined;
    readonly name: string;
    readonly description: string;
    readonly warnings: readonly SkillLintIssue[];
  }): Promise<LearningProposal> {
    const proposal: LearningProposal = {
      id: this.deps.ids.next(),
      kind: input.kind,
      scope: input.scope,
      ...(input.projectKey === undefined ? {} : { projectKey: input.projectKey }),
      targetType: "skill",
      targetId: input.targetId,
      targetPath: input.targetPath,
      ...(input.baseVersion === undefined ? {} : { baseVersion: input.baseVersion }),
      ...(input.baseHash === undefined ? {} : { baseHash: input.baseHash }),
      proposedContent: input.proposedContent,
      metadata: { name: input.name, description: input.description, lint: input.warnings },
      evidence: input.evidence ?? [],
      confidence: clampConfidence(input.confidence),
      status: "pending",
      source: input.source,
      createdAt: this.deps.clock.now().toISOString(),
    };
    return this.deps.proposals.create({
      ...proposal,
      diff: `${input.kind}: ${input.name} — ${input.description}`,
    });
  }

  private async maybeApply(
    proposal: LearningProposal,
    source: ProposalSource,
    warnings: readonly SkillLintIssue[],
  ): Promise<SkillChangeResult> {
    if (this.needsApproval(source)) {
      return { status: "pending_approval", proposal, warnings };
    }
    const approved: LearningProposal = { ...proposal, status: "approved" };
    await this.deps.proposals.updateStatus(
      proposal.id,
      "approved",
      this.deps.clock.now().toISOString(),
    );
    const skill = await this.applyProposal(approved);
    if (skill === undefined) {
      throw new ConflictError("Skill proposal did not produce a skill.");
    }
    return { status: "applied", skill, warnings };
  }

  private needsApproval(source: ProposalSource): boolean {
    const mode = this.deps.config.approval.skills;
    if (mode === "auto") {
      return false;
    }
    if (mode === "explicit") {
      return source !== "user";
    }
    return true;
  }

  private inspect(content: string): string {
    const trimmed = content.trim();
    if (trimmed.length === 0) {
      throw new ValidationError("Skill content cannot be empty.");
    }
    const result = this.deps.privacy.inspect(trimmed);
    if (result.action === "block") {
      throw new PrivacyBlockedError(result.reasons);
    }
    return result.text.trim();
  }

  private validatePlacement(scope: SkillScope, projectKey: string | undefined): void {
    if (scope === "project" && projectKey === undefined) {
      throw new ValidationError("Project skills require a projectKey.");
    }
    if (scope === "global" && projectKey !== undefined) {
      throw new ValidationError("Global skills must not have a projectKey.");
    }
  }

  private validateMetadata(name: string, description: string): void {
    if (name.trim().length === 0) {
      throw new ValidationError("Skill name cannot be empty.");
    }
    if (description.trim().length === 0) {
      throw new ValidationError("Skill description cannot be empty.");
    }
    if (description.length > 200) {
      throw new ValidationError("Skill description must be at most 200 characters.");
    }
  }

  private async requireSkill(id: string): Promise<Skill> {
    const skill = await this.deps.store.getById(id);
    if (skill === undefined) {
      throw new NotFoundError("skill", id);
    }
    return skill;
  }

  private assertBase(skill: Skill, proposal: LearningProposal): void {
    if (proposal.baseVersion !== undefined && skill.version !== proposal.baseVersion) {
      throw new ConflictError("The skill changed since this proposal was created.", {
        expectedVersion: proposal.baseVersion,
        actualVersion: skill.version,
      });
    }
    if (proposal.baseHash !== undefined && skill.contentHash !== proposal.baseHash) {
      throw new ConflictError("The skill content changed since this proposal was created.");
    }
  }

  private async saveRevision(skill: Skill, content: string, reason: string): Promise<string> {
    const id = this.deps.ids.next();
    const effectiveContent = content.length > 0 ? content : "";
    await this.deps.store.saveRevision({
      id,
      skillId: skill.id,
      version: skill.version,
      content: effectiveContent,
      contentHash: effectiveContent.length > 0 ? sha256(effectiveContent) : skill.contentHash,
      source: skill.source,
      reason,
      createdAt: this.deps.clock.now().toISOString(),
    });
    return id;
  }

  private skillSource(source: ProposalSource): SkillSource {
    return source === "review" ? "review" : source;
  }

  private metadataString(proposal: LearningProposal, key: "name" | "description"): string {
    const value = proposal.metadata?.[key];
    if (typeof value === "string" && value.trim().length > 0) {
      return value;
    }
    throw new ValidationError(`A skill create proposal requires metadata.${key}.`);
  }
}

function clampConfidence(confidence: number | undefined): number {
  if (confidence === undefined) {
    return 0.5;
  }
  return Math.max(0, Math.min(1, confidence));
}

export function isSkillProposal(proposal: LearningProposal): boolean {
  return (
    proposal.kind === "skill_create" ||
    proposal.kind === "skill_patch" ||
    proposal.kind === "skill_archive"
  );
}

export function isSkillStatus(status: ProposalStatus): boolean {
  return status === "approved" || status === "applied";
}
