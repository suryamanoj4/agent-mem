import type { ContextSnapshot } from "../domain/context.js";
import type { Decision, DecisionType } from "../domain/decision.js";
import type { LockMode, WorkspaceLock } from "../domain/lock.js";
import type { MemoryEntry, MemoryRevision, MemoryScope } from "../domain/memory.js";
import type { LearningProposal, ProposalStatus } from "../domain/proposal.js";
import type { Skill, SkillOverlay, SkillOverlayStatus, SkillRevision } from "../domain/skill.js";

export type NewDecision = Omit<Decision, "id" | "timestamp" | "archived"> & {
  readonly timestamp?: string;
};

export interface DecisionSearchInput {
  readonly sessionId: string;
  readonly query?: string;
  readonly decisionTypes?: readonly DecisionType[];
  readonly actorId?: string;
  readonly includeArchived?: boolean;
  readonly limit?: number;
}

export interface DecisionStore {
  append(input: NewDecision): Promise<Decision>;
  getById(id: string): Promise<Decision | undefined>;
  findByIdempotencyKey(key: string, sessionId: string): Promise<Decision | undefined>;
  search(input: DecisionSearchInput): Promise<readonly Decision[]>;
  listByType(
    sessionId: string,
    decisionType: DecisionType,
    limit?: number,
  ): Promise<readonly Decision[]>;
}

export type NewMemoryEntry = Omit<
  MemoryEntry,
  "id" | "contentHash" | "charCount" | "version" | "createdAt" | "updatedAt"
>;

export interface MemoryStore {
  save(entry: MemoryEntry): Promise<MemoryEntry>;
  getById(id: string): Promise<MemoryEntry | undefined>;
  findActiveByHash(
    scope: MemoryScope,
    projectKey: string | undefined,
    sessionId: string | undefined,
    contentHash: string,
  ): Promise<MemoryEntry | undefined>;
  list(
    scope: MemoryScope,
    projectKey?: string,
    sessionId?: string,
  ): Promise<readonly MemoryEntry[]>;
  listAllActive(projectKey?: string, sessionId?: string): Promise<readonly MemoryEntry[]>;
  search(
    query: string,
    options?: {
      scope?: MemoryScope;
      projectKey?: string;
      sessionId?: string;
      limit?: number;
    },
  ): Promise<readonly MemoryEntry[]>;
  archive(id: string, updatedAt: string): Promise<void>;
  saveRevision(revision: MemoryRevision): Promise<void>;
  listRevisions(memoryId: string): Promise<readonly MemoryRevision[]>;
}

export interface SkillStore {
  save(skill: Skill): Promise<Skill>;
  getById(id: string): Promise<Skill | undefined>;
  findByPath(
    scope: Skill["scope"],
    projectKey: string | undefined,
    path: string,
  ): Promise<Skill | undefined>;
  list(scope?: Skill["scope"], projectKey?: string): Promise<readonly Skill[]>;
  listArchived(
    olderThan: string,
    scope?: Skill["scope"],
    projectKey?: string,
  ): Promise<readonly Skill[]>;
  archive(id: string, updatedAt: string, archivedPath?: string): Promise<void>;
  delete(id: string): Promise<void>;
  remove(id: string): Promise<void>;
  saveRevision(revision: SkillRevision): Promise<void>;
  listRevisions(skillId: string): Promise<readonly SkillRevision[]>;
}

export interface SkillOverlayStore {
  save(overlay: SkillOverlay): Promise<SkillOverlay>;
  /** Insert only when no conflicting active/ready overlay or version exists. */
  create(overlay: SkillOverlay): Promise<boolean>;
  /** Update only when the stored version still matches expectedVersion. */
  update(overlay: SkillOverlay, expectedVersion: number): Promise<boolean>;
  getById(id: string): Promise<SkillOverlay | undefined>;
  getActive(skillId: string): Promise<SkillOverlay | undefined>;
  list(skillId: string, status?: SkillOverlayStatus): Promise<readonly SkillOverlay[]>;
  nextVersion(skillId: string): Promise<number>;
}

export interface ProposalStore {
  create(proposal: LearningProposal): Promise<LearningProposal>;
  getById(id: string): Promise<LearningProposal | undefined>;
  list(status?: ProposalStatus): Promise<readonly LearningProposal[]>;
  updateStatus(
    id: string,
    status: ProposalStatus,
    resolvedAt: string,
  ): Promise<LearningProposal | undefined>;
  markApplied(
    id: string,
    resolvedAt: string,
    appliedRevisionId?: string,
  ): Promise<LearningProposal | undefined>;
  /** Return an approved-but-unapplied proposal to the pending queue. */
  reopen(id: string): Promise<LearningProposal | undefined>;
}

export interface ContextSnapshotStore {
  get(hostSessionId: string, agent: string): Promise<ContextSnapshot | undefined>;
  save(snapshot: ContextSnapshot): Promise<void>;
  delete(hostSessionId: string, agent: string): Promise<void>;
}

export interface LockStore {
  acquire(lock: WorkspaceLock): Promise<boolean>;
  release(scopeKey: string, path: string, ownerActor: string): Promise<boolean>;
  get(scopeKey: string, path: string): Promise<WorkspaceLock | undefined>;
  listByScope(scopeKey: string): Promise<readonly WorkspaceLock[]>;
  listExpired(now: string): Promise<readonly WorkspaceLock[]>;
  deleteExpired(now: string): Promise<number>;
}

export interface ActivityRecord {
  readonly id: string;
  readonly hostSessionId: string;
  readonly actorId: string;
  readonly kind: string;
  readonly path?: string;
  readonly metadata?: Readonly<Record<string, unknown>>;
  readonly createdAt: string;
}

export interface ActivityStore {
  record(activity: ActivityRecord): Promise<void>;
  list(hostSessionId: string, limit?: number): Promise<readonly ActivityRecord[]>;
}

export type { LockMode };
