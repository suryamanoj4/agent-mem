export type MemoryScope = "user" | "global" | "project" | "workstream";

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
  "global",
  "workstream",
];

export function memoryScopeRank(scope: MemoryScope): number {
  const rank = MEMORY_SCOPE_PRECEDENCE.indexOf(scope);
  return rank === -1 ? Number.MAX_SAFE_INTEGER : rank;
}
