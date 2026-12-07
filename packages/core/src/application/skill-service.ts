import { basename, isAbsolute, resolve } from "node:path";
import type { CairnConfig } from "../config.js";
import type { LearningProposal, ProposalSource, ProposalStatus } from "../domain/proposal.js";
import type { Skill, SkillOverlay, SkillScope, SkillSource } from "../domain/skill.js";
import type { PrivacyPolicy } from "../ports/privacy.js";
import type { SkillProjection } from "../ports/skills.js";
import type { ProposalStore, SkillOverlayStore, SkillStore } from "../ports/stores.js";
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

export interface SkillOverlayInput {
  readonly skillId: string;
  readonly content: string;
  readonly source: ProposalSource;
  readonly evidence?: readonly string[];
  readonly confidence?: number;
}

export type SkillOverlayOperation = "add" | "replace" | "remove";

export interface SkillOverlayEditInput {
  readonly skillId: string;
  readonly operation: SkillOverlayOperation;
  readonly content?: string;
  /** Required for replace and remove; must be a unique substring of the overlay. */
  readonly oldText?: string;
  readonly source: ProposalSource;
  readonly evidence?: readonly string[];
  readonly confidence?: number;
}

export interface SkillOverlayResult {
  readonly overlay: SkillOverlay;
  readonly skill: Skill;
  readonly effectiveContent: string;
  readonly warnings: readonly SkillLintIssue[];
}

export interface SkillMergeInput {
  readonly skillId: string;
  readonly source: ProposalSource;
  readonly evidence?: readonly string[];
  readonly confidence?: number;
  /** User-initiated consolidation may bypass age/evidence thresholds. */
  readonly force?: boolean;
}

export type SkillMergeResult =
  | SkillChangeResult
  | {
      readonly status: "not_ready";
      readonly skill: Skill;
      readonly overlay: SkillOverlay;
      readonly reasons: readonly string[];
      readonly warnings: readonly SkillLintIssue[];
    };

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

export interface SkillCleanupInput {
  /** Only archived skills older than this are eligible. Defaults to 30 days. */
  readonly olderThanDays?: number;
  /** When true, only report candidates and remove nothing. Defaults to true. */
  readonly dryRun?: boolean;
  readonly scope?: SkillScope;
  readonly projectKey?: string;
  /** Optional explicit subset of archived skill ids. */
  readonly ids?: readonly string[];
}

export interface SkillCleanupCandidate {
  readonly id: string;
  readonly name: string;
  readonly scope: SkillScope;
  readonly projectKey?: string;
  readonly status: "archived";
  readonly archivedPath?: string;
  readonly updatedAt: string;
  readonly ageDays: number;
}

export interface SkillCleanupResult {
  readonly dryRun: boolean;
  readonly olderThanDays: number;
  readonly candidates: readonly SkillCleanupCandidate[];
  readonly removed: readonly string[];
}

export interface SkillServiceDeps {
  readonly store: SkillStore;
  readonly overlays: SkillOverlayStore;
  readonly proposals: ProposalStore;
  readonly projection: SkillProjection;
  readonly privacy: PrivacyPolicy;
  readonly clock: Clock;
  readonly ids: IdGenerator;
  readonly config: CairnConfig;
}

/**
 * Manages cairn-owned skills.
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
    this.validateManagedPath(input.path);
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
    const target = await this.requireActiveSkill(input.skillId);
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
    const target = await this.requireActiveSkill(input.skillId);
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

  /**
   * Append a learned refinement to the skill's separate overlay layer.
   *
   * Overlay content is instructions, but it is reversible and never changes
   * the approved base. It is still privacy-scanned, size-capped, and cannot
   * carry frontmatter or skill identity.
   */
  async recordOverlay(input: SkillOverlayInput): Promise<SkillOverlayResult> {
    if (this.deps.config.skills.overlay === "off") {
      throw new ValidationError("Skill overlays are disabled in this configuration.");
    }
    const target = await this.requireActiveSkill(input.skillId);
    if (target.locked) {
      throw new ConflictError(`Skill ${target.id} is locked.`);
    }

    const addition = this.inspectOverlay(input.content);
    let overlay: SkillOverlay | undefined;
    let previous: SkillOverlay | undefined;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const existing = await this.deps.overlays.getActive(target.id);
      previous = existing;
      if (existing?.status === "ready") {
        throw new ConflictError(
          `Skill overlay ${existing.id} is awaiting consolidation approval; reject the merge or apply it before editing.`,
        );
      }
      const combined =
        existing === undefined ? addition : appendOverlayContent(existing.content, addition);
      const content = this.inspectOverlay(combined);
      const contentHash = sha256(content);
      const now = this.deps.clock.now().toISOString();
      const evidence = uniqueStrings([...(existing?.evidence ?? []), ...(input.evidence ?? [])]);
      const changed = existing === undefined || existing.content !== content;
      const candidate: SkillOverlay = {
        id: existing?.id ?? this.deps.ids.next(),
        skillId: target.id,
        version:
          existing === undefined
            ? await this.deps.overlays.nextVersion(target.id)
            : changed
              ? existing.version + 1
              : existing.version,
        content,
        contentHash,
        status: "active",
        source: this.skillSource(input.source),
        confidence: clampConfidence(input.confidence ?? existing?.confidence),
        evidence,
        baseVersion: target.version,
        baseHash: target.contentHash,
        createdAt: existing?.createdAt ?? now,
        updatedAt: now,
      };
      const saved =
        existing === undefined
          ? await this.deps.overlays.create(candidate)
          : await this.deps.overlays.update(candidate, existing.version);
      if (saved) {
        overlay = candidate;
        break;
      }
    }
    if (overlay === undefined) {
      throw new ConflictError("The skill overlay changed concurrently; retry the edit.");
    }

    const base = await this.baseContent(target.id);
    const effectiveContent = composeEffectiveSkill(base, overlay);
    try {
      await this.deps.projection.write(target.path, effectiveContent);
    } catch (error) {
      if (previous === undefined) {
        await this.deps.overlays.save({
          ...overlay,
          status: "expired",
          updatedAt: this.deps.clock.now().toISOString(),
        });
      } else {
        await this.deps.overlays.save(previous);
      }
      throw error;
    }
    return { overlay, skill: target, effectiveContent, warnings: [] };
  }

  /**
   * Apply a bounded add/replace/remove edit to the active overlay.
   *
   * Replace and remove use an exact, unique substring so an accidental broad
   * edit cannot rewrite unrelated learned guidance. Removing the last overlay
   * line expires the overlay and restores the approved base as the effective
   * skill.
   */
  async editOverlay(input: SkillOverlayEditInput): Promise<SkillOverlayResult> {
    if (input.operation === "add") {
      if (input.content === undefined) {
        throw new ValidationError("Adding to an overlay requires content.");
      }
      return this.recordOverlay({
        skillId: input.skillId,
        content: input.content,
        source: input.source,
        ...(input.evidence === undefined ? {} : { evidence: input.evidence }),
        ...(input.confidence === undefined ? {} : { confidence: input.confidence }),
      });
    }
    if (this.deps.config.skills.overlay === "off") {
      throw new ValidationError("Skill overlays are disabled in this configuration.");
    }
    const target = await this.requireActiveSkill(input.skillId);
    if (target.locked) {
      throw new ConflictError(`Skill ${target.id} is locked.`);
    }
    const oldText = input.oldText ?? "";
    if (oldText.length === 0) {
      throw new ValidationError("Overlay replace and remove require oldText.");
    }

    let overlay: SkillOverlay | undefined;
    let previous: SkillOverlay | undefined;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const existing = await this.deps.overlays.getActive(target.id);
      previous = existing;
      if (existing === undefined) {
        throw new NotFoundError("skill overlay", target.id);
      }
      if (existing.status === "ready") {
        throw new ConflictError(
          `Skill overlay ${existing.id} is awaiting consolidation approval; reject the merge or apply it before editing.`,
        );
      }
      const position = existing.content.indexOf(oldText);
      if (position < 0) {
        throw new ValidationError("The oldText was not found in the active overlay.");
      }
      if (existing.content.indexOf(oldText, position + oldText.length) >= 0) {
        throw new ValidationError(
          "The oldText is ambiguous; provide a longer substring unique to one overlay entry.",
        );
      }

      const now = this.deps.clock.now().toISOString();
      let content: string;
      if (input.operation === "replace") {
        if (input.content === undefined || input.content.trim().length === 0) {
          throw new ValidationError("Overlay replace requires non-empty content.");
        }
        const replacement = this.inspectOverlay(input.content);
        content = existing.content.replace(oldText, () => replacement);
      } else {
        content = existing.content.replace(oldText, "");
      }

      const evidence = uniqueStrings([...existing.evidence, ...(input.evidence ?? [])]);
      const normalized = content.length === 0 ? "" : this.inspectOverlay(content);
      const changed = normalized !== existing.content;
      const candidate: SkillOverlay = {
        ...existing,
        version: changed ? existing.version + 1 : existing.version,
        content: normalized,
        contentHash: sha256(normalized),
        status: normalized.length === 0 ? "expired" : "active",
        source: this.skillSource(input.source),
        confidence: clampConfidence(input.confidence ?? existing.confidence),
        evidence,
        baseVersion: target.version,
        baseHash: target.contentHash,
        updatedAt: now,
      };
      if (await this.deps.overlays.update(candidate, existing.version)) {
        overlay = candidate;
        break;
      }
    }
    if (overlay === undefined) {
      throw new ConflictError("The skill overlay changed concurrently; retry the edit.");
    }
    const base = await this.baseContent(target.id);
    const effectiveContent =
      overlay.status === "expired" ? base : composeEffectiveSkill(base, overlay);
    try {
      await this.deps.projection.write(target.path, effectiveContent);
    } catch (error) {
      if (previous !== undefined) {
        await this.deps.overlays.save(previous);
      }
      throw error;
    }
    return { overlay, skill: target, effectiveContent, warnings: [] };
  }

  async getActiveOverlay(skillId: string): Promise<SkillOverlay | undefined> {
    return this.deps.overlays.getActive(skillId);
  }

  async listOverlays(skillId: string): Promise<readonly SkillOverlay[]> {
    return this.deps.overlays.list(skillId);
  }

  async getEffectiveContent(skillId: string): Promise<string | undefined> {
    const target = await this.deps.store.getById(skillId);
    if (target === undefined) {
      return undefined;
    }
    const base = await this.baseContent(skillId);
    const overlay = await this.deps.overlays.getActive(skillId);
    return overlay === undefined ? base : composeEffectiveSkill(base, overlay);
  }

  /** Stage the overlay for promotion into a new approved base revision. */
  async proposeMerge(input: SkillMergeInput): Promise<SkillMergeResult> {
    const target = await this.requireActiveSkill(input.skillId);
    if (target.locked) {
      throw new ConflictError(`Skill ${target.id} is locked.`);
    }
    const overlay = await this.deps.overlays.getActive(target.id);
    if (overlay === undefined) {
      throw new NotFoundError("skill overlay", target.id);
    }
    if (overlay.status === "ready") {
      return {
        status: "not_ready",
        skill: target,
        overlay,
        reasons: ["overlay is already awaiting approval"],
        warnings: [],
      };
    }

    const base = await this.baseContent(target.id);
    const mergedContent = this.inspect(mergeOverlayIntoBase(base, overlay.content));
    const lint = lintSkillContent(mergedContent);
    const reasons = this.consolidationBlockers(overlay, lint);
    if (reasons.length > 0 && input.force !== true) {
      return {
        status: "not_ready",
        skill: target,
        overlay,
        reasons,
        warnings: lint.issues,
      };
    }
    const proposal = await this.createProposal({
      kind: "skill_merge",
      scope: target.scope,
      ...(target.projectKey === undefined ? {} : { projectKey: target.projectKey }),
      targetId: target.id,
      targetPath: target.path,
      baseVersion: target.version,
      baseHash: target.contentHash,
      proposedContent: mergedContent,
      source: input.source,
      evidence: [...overlay.evidence, ...(input.evidence ?? [])],
      confidence: input.confidence ?? overlay.confidence,
      name: target.name,
      description: target.description,
      warnings: lint.issues,
      metadata: {
        name: target.name,
        description: target.description,
        overlayId: overlay.id,
        overlayVersion: overlay.version,
        overlayHash: overlay.contentHash,
        overlayChars: overlay.content.length,
        lint: lint.issues,
      },
    });
    const ready = await this.deps.overlays.update(
      {
        ...overlay,
        status: "ready",
        updatedAt: this.deps.clock.now().toISOString(),
      },
      overlay.version,
    );
    if (!ready) {
      throw new ConflictError("The skill overlay changed while preparing consolidation.");
    }
    return this.maybeApply(proposal, input.source, lint.issues);
  }

  /**
   * Reject a pending skill merge and return the overlay to the editable
   * active state. The overlay content is kept as negative-feedback context;
   * only the proposal is rejected.
   */
  async rejectMerge(proposalId: string): Promise<LearningProposal> {
    const proposal = await this.deps.proposals.getById(proposalId);
    if (proposal === undefined) {
      throw new NotFoundError("proposal", proposalId);
    }
    if (proposal.kind !== "skill_merge") {
      throw new ValidationError(`Proposal ${proposalId} is not a skill merge.`);
    }
    if (proposal.status !== "pending") {
      throw new ConflictError(`Proposal ${proposalId} is already ${proposal.status}.`);
    }
    const now = this.deps.clock.now().toISOString();
    const overlayId = this.metadataString(proposal, "overlayId");
    const overlay = await this.deps.overlays.getById(overlayId);
    if (overlay !== undefined && overlay.skillId === proposal.targetId) {
      if (overlay.status !== "ready" && overlay.status !== "active") {
        throw new ConflictError("The overlay is in a terminal state and cannot be reopened.");
      }
      await this.deps.overlays.save({
        ...overlay,
        status: "active",
        updatedAt: now,
      });
    }
    const rejected = await this.deps.proposals.updateStatus(proposalId, "rejected", now);
    if (rejected === undefined) {
      throw new NotFoundError("proposal", proposalId);
    }
    return rejected;
  }

  async applyProposal(proposal: LearningProposal): Promise<Skill | undefined> {
    const stored = await this.deps.proposals.getById(proposal.id);
    if (stored === undefined) {
      throw new NotFoundError("proposal", proposal.id);
    }
    if (stored.status !== "approved") {
      throw new ConflictError(`Proposal ${stored.id} must be approved before it can be applied.`, {
        proposalId: stored.id,
        status: stored.status,
      });
    }

    const now = this.deps.clock.now().toISOString();
    switch (stored.kind) {
      case "skill_create":
        return this.applyCreate(stored, now);
      case "skill_patch":
        return this.applyPatch(stored, now);
      case "skill_overlay_add":
        return this.applyOverlayAdd(stored, now);
      case "skill_archive":
        return this.applyArchive(stored, now);
      case "skill_merge":
        try {
          return await this.applyMerge(stored, now);
        } catch (error) {
          const overlayId = this.metadataString(stored, "overlayId");
          const overlay = await this.deps.overlays.getById(overlayId);
          if (overlay?.status === "ready") {
            await this.deps.overlays.update(
              { ...overlay, status: "active", updatedAt: now },
              overlay.version,
            );
          }
          throw error;
        }
      default:
        throw new ValidationError(`Proposal kind ${stored.kind} is not a skill change.`);
    }
  }

  async get(id: string): Promise<Skill | undefined> {
    return this.deps.store.getById(id);
  }

  async list(scope?: SkillScope, projectKey?: string): Promise<readonly Skill[]> {
    return this.deps.store.list(scope, projectKey);
  }

  /**
   * Remove archived managed skills and their archived files.
   *
   * Active and locked skills are never eligible. The default is a dry run so
   * callers can show the user what would be deleted before applying cleanup.
   */
  async cleanupStale(input: SkillCleanupInput = {}): Promise<SkillCleanupResult> {
    const olderThanDays = input.olderThanDays ?? 30;
    if (!Number.isFinite(olderThanDays) || olderThanDays < 0 || olderThanDays > 3650) {
      throw new ValidationError("olderThanDays must be between 0 and 3650.");
    }
    if (input.scope === "project" && input.projectKey === undefined) {
      throw new ValidationError("Project cleanup requires a projectKey.");
    }
    if (input.scope === "global" && input.projectKey !== undefined) {
      throw new ValidationError("Global cleanup cannot carry a projectKey.");
    }
    if (input.ids !== undefined && input.ids.length === 0) {
      throw new ValidationError("Cleanup ids must not be empty; omit ids to select by age.");
    }
    const dryRun = input.dryRun ?? true;
    const now = this.deps.clock.now();
    const cutoff = new Date(now.getTime() - olderThanDays * 86_400_000).toISOString();
    const archived = await this.deps.store.listArchived(cutoff, input.scope, input.projectKey);
    const requested = input.ids === undefined ? undefined : new Set(input.ids);
    const candidates = archived
      .filter((skill) => requested === undefined || requested.has(skill.id))
      .map((skill): SkillCleanupCandidate => {
        const updatedAt = Date.parse(skill.updatedAt);
        return {
          id: skill.id,
          name: skill.name,
          scope: skill.scope,
          ...(skill.projectKey === undefined ? {} : { projectKey: skill.projectKey }),
          status: "archived",
          ...(skill.archivedPath === undefined ? {} : { archivedPath: skill.archivedPath }),
          updatedAt: skill.updatedAt,
          ageDays: Number.isFinite(updatedAt)
            ? Math.floor((now.getTime() - updatedAt) / 86_400_000)
            : 0,
        };
      });

    if (dryRun) {
      return { dryRun, olderThanDays, candidates, removed: [] };
    }

    const removed: string[] = [];
    for (const candidate of candidates) {
      if (candidate.archivedPath !== undefined) {
        await this.deps.projection.remove(candidate.archivedPath);
      }
      await this.deps.store.delete(candidate.id);
      removed.push(candidate.id);
    }
    return { dryRun, olderThanDays, candidates, removed };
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
    this.validateManagedPath(proposal.targetPath);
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

    try {
      await this.deps.store.save(skill);
    } catch (error) {
      if (error instanceof Error && error.message.includes("UNIQUE constraint failed")) {
        throw new ConflictError(`A managed skill already exists at ${proposal.targetPath}.`);
      }
      throw error;
    }

    try {
      await this.deps.projection.write(skill.path, content);
    } catch (error) {
      await this.deps.store.remove(skill.id);
      throw error;
    }

    const revision = await this.saveRevision(skill, content, "proposal:create");
    await this.markApplied(proposal.id, now, revision);
    return skill;
  }

  private async applyPatch(proposal: LearningProposal, now: string): Promise<Skill> {
    if (proposal.targetId === undefined) {
      throw new ValidationError("A skill patch proposal requires a targetId.");
    }
    const target = await this.requireActiveSkill(proposal.targetId);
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

    const overlay = await this.deps.overlays.getActive(target.id);
    const effectiveContent =
      overlay === undefined ? content : composeEffectiveSkill(content, overlay);
    await this.deps.projection.write(updated.path, effectiveContent);
    await this.deps.store.save(updated);
    if (overlay !== undefined) {
      await this.deps.overlays.save({
        ...overlay,
        baseVersion: updated.version,
        baseHash: updated.contentHash,
        updatedAt: now,
      });
    }
    const revision = await this.saveRevision(updated, content, "proposal:patch");
    await this.markApplied(proposal.id, now, revision);
    return updated;
  }

  private async applyOverlayAdd(proposal: LearningProposal, now: string): Promise<Skill> {
    if (proposal.targetId === undefined) {
      throw new ValidationError("A skill overlay proposal requires a targetId.");
    }
    const target = await this.requireActiveSkill(proposal.targetId);
    this.assertBase(target, proposal);
    const result = await this.recordOverlay({
      skillId: proposal.targetId,
      content: proposal.proposedContent,
      source: proposal.source,
      evidence: proposal.evidence,
      confidence: proposal.confidence,
    });
    await this.markApplied(proposal.id, now);
    return result.skill;
  }

  private async applyArchive(proposal: LearningProposal, now: string): Promise<Skill> {
    if (proposal.targetId === undefined) {
      throw new ValidationError("A skill archive proposal requires a targetId.");
    }
    const target = await this.requireActiveSkill(proposal.targetId);
    if (target.locked) {
      throw new ConflictError(`Skill ${target.id} is locked.`);
    }
    this.assertBase(target, proposal);
    const revisions = await this.deps.store.listRevisions(target.id);
    const base = revisions[0]?.content ?? "";
    const overlay = await this.deps.overlays.getActive(target.id);
    const content = overlay === undefined ? base : composeEffectiveSkill(base, overlay);
    const revision = await this.saveRevision(target, base, "proposal:archive");
    const archivedPath = await this.deps.projection.archive(target.path, content);
    if (overlay !== undefined) {
      await this.deps.overlays.save({
        ...overlay,
        status: "expired",
        updatedAt: now,
      });
    }
    await this.deps.store.archive(target.id, now, archivedPath);
    await this.markApplied(proposal.id, now, revision);
    return { ...target, status: "archived", updatedAt: now, archivedPath };
  }

  private async applyMerge(proposal: LearningProposal, now: string): Promise<Skill> {
    if (proposal.targetId === undefined) {
      throw new ValidationError("A skill merge proposal requires a targetId.");
    }
    const target = await this.requireActiveSkill(proposal.targetId);
    if (target.locked) {
      throw new ConflictError(`Skill ${target.id} is locked.`);
    }
    this.assertBase(target, proposal);
    const overlayId = this.metadataString(proposal, "overlayId");
    const overlay = await this.deps.overlays.getById(overlayId);
    if (overlay === undefined || overlay.skillId !== target.id) {
      throw new ConflictError("The overlay for this skill merge no longer exists.");
    }
    if (overlay.status !== "active" && overlay.status !== "ready") {
      throw new ConflictError("The overlay is no longer active.");
    }
    const expectedVersion = this.metadataNumber(proposal, "overlayVersion");
    const expectedHash = this.metadataString(proposal, "overlayHash");
    if (
      (expectedVersion !== undefined && overlay.version !== expectedVersion) ||
      overlay.contentHash !== expectedHash
    ) {
      throw new ConflictError("The overlay changed since this merge proposal was created.");
    }
    const content = this.inspect(proposal.proposedContent);
    const name = this.metadataString(proposal, "name");
    const description = this.metadataString(proposal, "description");
    const updated: Skill = {
      ...target,
      name,
      description,
      version: target.version + 1,
      contentHash: sha256(content),
      source: this.skillSource(proposal.source),
      status: "active",
      updatedAt: now,
    };

    await this.deps.projection.write(updated.path, content);
    await this.deps.store.save(updated);
    const revision = await this.saveRevision(updated, content, "proposal:merge");
    await this.deps.overlays.save({
      ...overlay,
      status: "merged",
      mergedAt: now,
      mergedRevisionId: revision,
      updatedAt: now,
    });
    await this.markApplied(proposal.id, now, revision);
    return updated;
  }

  private async createProposal(input: {
    readonly kind: "skill_create" | "skill_patch" | "skill_archive" | "skill_merge";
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
    readonly metadata?: Readonly<Record<string, unknown>>;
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
      metadata: input.metadata ?? {
        name: input.name,
        description: input.description,
        lint: input.warnings,
      },
      evidence: input.evidence ?? [],
      confidence: clampConfidence(input.confidence),
      status: "pending",
      source: input.source,
      createdAt: this.deps.clock.now().toISOString(),
    };
    return this.deps.proposals.create({
      ...proposal,
      diff: `${input.kind}: ${input.name}${
        input.kind === "skill_merge" ? " — merge overlay" : ` — ${input.description}`
      }`,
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

  private inspectOverlay(content: string): string {
    const trimmed = this.inspect(content);
    if (/^---\r?\n/.test(trimmed)) {
      throw new ValidationError(
        "Skill overlays cannot contain frontmatter; skill identity stays in the base skill.",
      );
    }
    if (trimmed.includes("<!-- cairn:overlay:")) {
      throw new ValidationError("Skill overlays cannot contain cairn overlay markers.");
    }
    if (trimmed.length > this.deps.config.skills.overlayMaxChars) {
      throw new ValidationError(
        `Skill overlay is too large (${trimmed.length} > ${this.deps.config.skills.overlayMaxChars} characters).`,
      );
    }
    return trimmed;
  }

  private async baseContent(skillId: string): Promise<string> {
    const revisions = await this.deps.store.listRevisions(skillId);
    const latest = revisions[0];
    if (latest === undefined) {
      throw new NotFoundError("skill revision", skillId);
    }
    return latest.content;
  }

  private consolidationBlockers(
    overlay: SkillOverlay,
    lint: { issues: readonly SkillLintIssue[] },
  ): string[] {
    const reasons: string[] = [];
    const minimumEvidence = this.deps.config.skills.consolidationMinEvidence;
    if (overlay.evidence.length < minimumEvidence) {
      reasons.push(
        `overlay needs at least ${minimumEvidence} evidence entries (has ${overlay.evidence.length})`,
      );
    }
    const minimumAge = this.deps.config.skills.consolidationMinAgeSeconds;
    const createdAt = Date.parse(overlay.createdAt);
    if (Number.isFinite(createdAt)) {
      const ageSeconds = Math.floor((this.deps.clock.now().getTime() - createdAt) / 1_000);
      if (ageSeconds < minimumAge) {
        reasons.push(
          `overlay is ${ageSeconds}s old; consolidation starts at ${minimumAge}s unless forced`,
        );
      }
    }
    const maximumNewChars = this.deps.config.skills.consolidationMaxNewChars;
    if (overlay.content.length > maximumNewChars) {
      reasons.push(
        `overlay has ${overlay.content.length} characters; consolidation budget is ${maximumNewChars}`,
      );
    }
    for (const issue of lint.issues) {
      if (issue.code === "unfinished-content" || issue.code === "oversized-body") {
        reasons.push(issue.message);
      }
    }
    return reasons;
  }

  private validatePlacement(scope: SkillScope, projectKey: string | undefined): void {
    if (scope === "project" && projectKey === undefined) {
      throw new ValidationError("Project skills require a projectKey.");
    }
    if (scope === "global" && projectKey !== undefined) {
      throw new ValidationError("Global skills must not have a projectKey.");
    }
  }

  private validateManagedPath(path: string): void {
    if (!isAbsolute(path)) {
      throw new ValidationError("Managed skill paths must be absolute.");
    }
    if (basename(path) !== "SKILL.md") {
      throw new ValidationError("Managed skill paths must end in SKILL.md.");
    }
    if (resolve(path) !== path) {
      throw new ValidationError(
        "Managed skill paths must be normalized and must not contain '..'.",
      );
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

  private async markApplied(
    proposalId: string,
    resolvedAt: string,
    appliedRevisionId?: string,
  ): Promise<void> {
    const applied = await this.deps.proposals.markApplied(
      proposalId,
      resolvedAt,
      appliedRevisionId,
    );
    if (applied === undefined) {
      throw new ConflictError("The proposal is no longer approved and cannot be applied.");
    }
  }

  private async requireSkill(id: string): Promise<Skill> {
    const skill = await this.deps.store.getById(id);
    if (skill === undefined) {
      throw new NotFoundError("skill", id);
    }
    return skill;
  }

  private async requireActiveSkill(id: string): Promise<Skill> {
    const skill = await this.requireSkill(id);
    if (skill.status !== "active") {
      throw new ConflictError(`Skill ${skill.id} is not active.`);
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

  private metadataString(proposal: LearningProposal, key: string): string {
    const value = proposal.metadata?.[key];
    if (typeof value === "string" && value.trim().length > 0) {
      return value;
    }
    throw new ValidationError(`Proposal metadata.${key} is required.`);
  }

  private metadataNumber(proposal: LearningProposal, key: string): number | undefined {
    const value = proposal.metadata?.[key];
    return typeof value === "number" && Number.isFinite(value) ? value : undefined;
  }
}

function clampConfidence(confidence: number | undefined): number {
  if (confidence === undefined) {
    return 0.5;
  }
  return Math.max(0, Math.min(1, confidence));
}

function appendOverlayContent(current: string, addition: string): string {
  const base = current.trim();
  const next = addition.trim();
  if (next.length === 0 || base.includes(next)) {
    return base;
  }
  return `${base}\n\n${next}`;
}

function uniqueStrings(values: readonly string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const value of values) {
    const trimmed = value.trim();
    if (trimmed.length === 0 || seen.has(trimmed)) {
      continue;
    }
    seen.add(trimmed);
    result.push(trimmed);
  }
  return result;
}

/** The generated document the host loads while an overlay is active. */
export function composeEffectiveSkill(base: string, overlay: SkillOverlay): string {
  const approved = base.trimEnd();
  const learned = overlay.content.trim();
  if (learned.length === 0) {
    return approved;
  }
  return `${approved}

<!-- cairn:overlay:start version=${overlay.version} trust=agent -->
## Learned refinements (unverified)

${learned}
<!-- cairn:overlay:end -->
`;
}

/** The proposed base document after an approved consolidation. */
export function mergeOverlayIntoBase(base: string, overlayContent: string): string {
  const approved = base.trimEnd();
  const learned = overlayContent.trim();
  if (learned.length === 0) {
    return approved;
  }
  return `${approved}

## Learned refinements

${learned}
`;
}

export function isSkillProposal(proposal: LearningProposal): boolean {
  return (
    proposal.kind === "skill_create" ||
    proposal.kind === "skill_patch" ||
    proposal.kind === "skill_overlay_add" ||
    proposal.kind === "skill_archive" ||
    proposal.kind === "skill_merge"
  );
}

export function isSkillStatus(status: ProposalStatus): boolean {
  return status === "approved" || status === "applied";
}
