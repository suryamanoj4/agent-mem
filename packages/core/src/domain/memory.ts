export type MemoryScope = "user" | "agent" | "project" | "workstream";

export type MemoryKind = "preference" | "fact" | "convention" | "lesson" | "constraint";

export type TrustLevel = "user" | "approved" | "agent";

export type MemoryStatus = "active" | "archived";

export type MemorySource = "user" | "agent" | "review" | "import";

export interface MemoryEntry {
  readonly id: string;
  readonly scope: MemoryScope;
  readonly projectKey?: string;
  readonly sessionId?: string;
  readonly kind: MemoryKind;
  readonly content: string;
  readonly contentHash: string;
  readonly charCount: number;
  readonly version: number;
  readonly status: MemoryStatus;
  readonly source: MemorySource;
  readonly confidence: number;
  readonly trust: TrustLevel;
  readonly supersedesId?: string;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly lastUsedAt?: string;
}

export const MEMORY_SCOPE_PRECEDENCE: readonly MemoryScope[] = [
  "user",
  "project",
  "agent",
  "workstream",
];

export interface MemoryRevision {
  readonly id: string;
  readonly memoryId: string;
  readonly version: number;
  readonly content: string;
  readonly contentHash: string;
  readonly source: MemorySource;
  readonly reason?: string;
  readonly createdAt: string;
}

export interface MemoryBudget {
  readonly user: number;
  readonly agent: number;
  readonly project: number;
  readonly workstream: number;
}

/** Character budgets, not tokens. Intentionally small and configurable. */
export const DEFAULT_MEMORY_BUDGETS: MemoryBudget = {
  user: 1_400,
  agent: 2_200,
  project: 3_000,
  workstream: 5_000,
};

export function memoryBudgetFor(scope: MemoryScope, budget = DEFAULT_MEMORY_BUDGETS): number {
  return budget[scope];
}

export function memoryScopeRank(scope: MemoryScope): number {
  const rank = MEMORY_SCOPE_PRECEDENCE.indexOf(scope);
  return rank === -1 ? Number.MAX_SAFE_INTEGER : rank;
}
