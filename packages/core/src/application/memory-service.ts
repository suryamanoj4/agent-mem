import type { AgentMemConfig } from "../config.js";
import type {
  MemoryEntry,
  MemoryKind,
  MemoryScope,
  MemorySource,
  TrustLevel,
} from "../domain/memory.js";
import { memoryBudgetFor } from "../domain/memory.js";
import type { LearningProposal } from "../domain/proposal.js";
import type { PrivacyPolicy } from "../ports/privacy.js";
import type { MemoryStore, ProposalStore } from "../ports/stores.js";
import type { Clock, IdGenerator } from "../ports/system.js";
import {
  BudgetExceededError,
  ConflictError,
  NotFoundError,
  PrivacyBlockedError,
  ValidationError,
} from "./errors.js";
import { sha256 } from "./hash.js";

export interface RememberInput {
  readonly scope: MemoryScope;
  readonly kind: MemoryKind;
  readonly content: string;
  readonly source: MemorySource;
  readonly projectKey?: string;
  readonly sessionId?: string;
  readonly confidence?: number;
  readonly trust?: TrustLevel;
  readonly supersedesId?: string;
  readonly evidence?: readonly string[];
}

export type RememberResult =
  | { readonly status: "applied"; readonly entry: MemoryEntry }
  | { readonly status: "pending_approval"; readonly proposal: LearningProposal };

export interface MemoryServiceDeps {
  readonly store: MemoryStore;
  readonly proposals: ProposalStore;
  readonly privacy: PrivacyPolicy;
  readonly clock: Clock;
  readonly ids: IdGenerator;
  readonly config: AgentMemConfig;
}

export class MemoryService {
  constructor(private readonly deps: MemoryServiceDeps) {}

  async remember(input: RememberInput): Promise<RememberResult> {
    const content = this.inspect(input.content);
    this.validatePlacement(input.scope, input.projectKey, input.sessionId);
    const existing = await this.deps.store.findActiveByHash(
      input.scope,
      input.projectKey,
      input.sessionId,
      sha256(content),
    );
    if (existing !== undefined) {
      return { status: "applied", entry: existing };
    }

    if (this.needsApproval(input.scope, input.source)) {
      const proposal = await this.createProposal(input, content);
      return { status: "pending_approval", proposal };
    }

    const entry = await this.persistNew(input, content, this.trustFor(input));
    return { status: "applied", entry };
  }

  async applyProposal(proposal: LearningProposal): Promise<MemoryEntry | undefined> {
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
      case "memory_add": {
        const scope = stored.scope as MemoryScope;
        const content = this.inspect(stored.proposedContent);
        this.validatePlacement(scope, stored.projectKey, stored.sessionId);
        const entry = await this.persistNew(
          {
            scope,
            kind: stored.memoryKind ?? "fact",
            content,
            source: stored.source,
            ...(stored.projectKey === undefined ? {} : { projectKey: stored.projectKey }),
            ...(stored.sessionId === undefined ? {} : { sessionId: stored.sessionId }),
            confidence: stored.confidence,
            evidence: stored.evidence,
          },
          content,
          "approved",
        );
        const revision = await this.saveRevision(entry, "proposal:create");
        await this.markApplied(stored.id, now, revision);
        return entry;
      }
      case "memory_patch": {
        if (stored.targetId === undefined) {
          throw new ValidationError("A memory patch proposal requires a targetId.");
        }
        const target = await this.deps.store.getById(stored.targetId);
        if (target === undefined) {
          throw new NotFoundError("memory entry", stored.targetId);
        }
        this.assertTargetPlacement(stored, target);
        if (stored.baseVersion !== undefined && target.version !== stored.baseVersion) {
          throw new ConflictError("The memory entry changed since this proposal was created.", {
            expectedVersion: stored.baseVersion,
            actualVersion: target.version,
          });
        }
        if (stored.baseHash !== undefined && target.contentHash !== stored.baseHash) {
          throw new ConflictError("The memory entry hash changed since this proposal was created.");
        }
        const content = this.inspect(stored.proposedContent);
        await this.assertBudget(
          target.scope,
          target.projectKey,
          content.length,
          target.charCount,
          target.sessionId,
        );
        const updated: MemoryEntry = {
          ...target,
          content,
          contentHash: sha256(content),
          charCount: content.length,
          version: target.version + 1,
          trust: "approved",
          source: stored.source,
          updatedAt: now,
        };
        await this.deps.store.save(updated);
        const revision = await this.saveRevision(updated, "proposal:patch");
        await this.markApplied(stored.id, now, revision);
        return updated;
      }
      case "memory_remove": {
        if (stored.targetId === undefined) {
          throw new ValidationError("A memory removal proposal requires a targetId.");
        }
        const target = await this.deps.store.getById(stored.targetId);
        if (target === undefined) {
          throw new NotFoundError("memory entry", stored.targetId);
        }
        this.assertTargetPlacement(stored, target);
        await this.deps.store.archive(target.id, now);
        await this.markApplied(stored.id, now);
        return undefined;
      }
      default:
        throw new ValidationError(`Proposal kind ${stored.kind} is not a memory change.`);
    }
  }

  async get(id: string): Promise<MemoryEntry | undefined> {
    return this.deps.store.getById(id);
  }

  async list(
    scope: MemoryScope,
    projectKey?: string,
    sessionId?: string,
  ): Promise<readonly MemoryEntry[]> {
    return this.deps.store.list(scope, projectKey, sessionId);
  }

  async listAllActive(projectKey?: string, sessionId?: string): Promise<readonly MemoryEntry[]> {
    return this.deps.store.listAllActive(projectKey, sessionId);
  }

  async search(
    query: string,
    options: { scope?: MemoryScope; projectKey?: string; sessionId?: string; limit?: number } = {},
  ): Promise<readonly MemoryEntry[]> {
    return this.deps.store.search(query, options);
  }

  async archive(id: string): Promise<void> {
    const entry = await this.deps.store.getById(id);
    if (entry === undefined) {
      throw new NotFoundError("memory entry", id);
    }
    await this.deps.store.archive(id, this.deps.clock.now().toISOString());
  }

  private async createProposal(input: RememberInput, content: string): Promise<LearningProposal> {
    const proposal: LearningProposal = {
      id: this.deps.ids.next(),
      kind: "memory_add",
      scope: input.scope,
      ...(input.projectKey === undefined ? {} : { projectKey: input.projectKey }),
      ...(input.sessionId === undefined ? {} : { sessionId: input.sessionId }),
      memoryKind: input.kind,
      targetType: "memory",
      proposedContent: content,
      evidence: input.evidence ?? [],
      confidence: clampConfidence(input.confidence),
      status: "pending",
      source: input.source === "import" ? "agent" : input.source,
      createdAt: this.deps.clock.now().toISOString(),
    };
    return this.deps.proposals.create(proposal);
  }

  private async persistNew(
    input: RememberInput,
    content: string,
    trust: TrustLevel,
  ): Promise<MemoryEntry> {
    let replacing = 0;
    if (input.supersedesId !== undefined) {
      const previous = await this.deps.store.getById(input.supersedesId);
      if (previous !== undefined) {
        if (
          previous.scope !== input.scope ||
          previous.projectKey !== input.projectKey ||
          previous.sessionId !== input.sessionId
        ) {
          throw new ConflictError(
            "A memory entry can only be superseded by an entry in the same scope and workstream.",
          );
        }
        replacing = previous.charCount;
      }
    }
    await this.assertBudget(
      input.scope,
      input.projectKey,
      content.length,
      replacing,
      input.sessionId,
    );
    const now = this.deps.clock.now().toISOString();
    const entry: MemoryEntry = {
      id: this.deps.ids.next(),
      scope: input.scope,
      ...(input.projectKey === undefined ? {} : { projectKey: input.projectKey }),
      ...(input.sessionId === undefined ? {} : { sessionId: input.sessionId }),
      kind: input.kind,
      content,
      contentHash: sha256(content),
      charCount: content.length,
      version: 1,
      status: "active",
      source: input.source,
      confidence: clampConfidence(input.confidence),
      trust,
      ...(input.supersedesId === undefined ? {} : { supersedesId: input.supersedesId }),
      createdAt: now,
      updatedAt: now,
    };

    await this.deps.store.save(entry);
    await this.saveRevision(entry, "created");

    if (input.supersedesId !== undefined) {
      await this.deps.store.archive(input.supersedesId, now);
    }
    return entry;
  }

  private async saveRevision(entry: MemoryEntry, reason: string): Promise<string> {
    const id = this.deps.ids.next();
    await this.deps.store.saveRevision({
      id,
      memoryId: entry.id,
      version: entry.version,
      content: entry.content,
      contentHash: entry.contentHash,
      source: entry.source,
      reason,
      createdAt: entry.updatedAt,
    });
    return id;
  }

  private inspect(content: string): string {
    const trimmed = content.trim();
    if (trimmed.length === 0) {
      throw new ValidationError("Memory content cannot be empty.");
    }
    const result = this.deps.privacy.inspect(trimmed);
    if (result.action === "block") {
      throw new PrivacyBlockedError(result.reasons);
    }
    return result.text.trim();
  }

  private validatePlacement(
    scope: MemoryScope,
    projectKey: string | undefined,
    sessionId: string | undefined,
  ): void {
    if (scope === "project" && projectKey === undefined) {
      throw new ValidationError("Project memory requires a projectKey.");
    }
    if (scope !== "project" && scope !== "workstream" && projectKey !== undefined) {
      throw new ValidationError("Only project or workstream memory may carry a projectKey.");
    }
    if (scope === "workstream" && sessionId === undefined) {
      throw new ValidationError("Workstream memory requires a sessionId.");
    }
    if (scope !== "workstream" && sessionId !== undefined) {
      throw new ValidationError("Only workstream memory may carry a sessionId.");
    }
  }

  private assertTargetPlacement(proposal: LearningProposal, target: MemoryEntry): void {
    if (
      target.scope !== proposal.scope ||
      target.projectKey !== proposal.projectKey ||
      target.sessionId !== proposal.sessionId
    ) {
      throw new ConflictError("The proposal target does not match the proposal placement.");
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

  private needsApproval(scope: MemoryScope, source: MemorySource): boolean {
    const mode =
      scope === "user"
        ? this.deps.config.approval.user
        : scope === "project"
          ? this.deps.config.approval.project
          : scope === "agent"
            ? this.deps.config.approval.agent
            : "auto";
    if (mode === "auto") {
      return false;
    }
    if (mode === "explicit") {
      return source !== "user";
    }
    return true;
  }

  private trustFor(input: RememberInput): TrustLevel {
    if (input.source === "user") {
      return "user";
    }
    if (input.source === "review") {
      return "approved";
    }
    return "agent";
  }

  private async assertBudget(
    scope: MemoryScope,
    projectKey: string | undefined,
    incoming: number,
    replacing = 0,
    sessionId?: string,
  ): Promise<void> {
    const limit = memoryBudgetFor(scope, this.deps.config.memory);
    const entries = await this.deps.store.list(scope, projectKey, sessionId);
    const used = entries.reduce((total, entry) => total + entry.charCount, 0) - replacing;
    if (used + incoming > limit) {
      throw new BudgetExceededError(scope, used, limit, incoming);
    }
  }
}

function clampConfidence(confidence: number | undefined): number {
  if (confidence === undefined) {
    return 0.5;
  }
  return Math.max(0, Math.min(1, confidence));
}
