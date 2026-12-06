import type { ContextSnapshot } from "../domain/context.js";
import type { Decision, DecisionType } from "../domain/decision.js";
import type { LockMode, WorkspaceLock } from "../domain/lock.js";
import type { MemoryEntry, MemoryScope } from "../domain/memory.js";
import type { LearningProposal, ProposalStatus } from "../domain/proposal.js";
import type { Skill } from "../domain/skill.js";

export type NewDecision = Omit<Decision, "id" | "timestamp" | "archived">;

export interface DecisionStore {
  append(input: NewDecision): Promise<Decision>;
  search(sessionId: string, query?: string, limit?: number): Promise<readonly Decision[]>;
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
  list(scope: MemoryScope, projectKey?: string): Promise<readonly MemoryEntry[]>;
  archive(id: string, updatedAt: string): Promise<void>;
}

export interface SkillStore {
  save(skill: Skill): Promise<Skill>;
  getById(id: string): Promise<Skill | undefined>;
  list(scope?: Skill["scope"], projectKey?: string): Promise<readonly Skill[]>;
  archive(id: string, updatedAt: string): Promise<void>;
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
  listExpired(now: string): Promise<readonly WorkspaceLock[]>;
}

export type { LockMode };
