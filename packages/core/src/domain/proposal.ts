import type { MemoryKind } from "./memory.js";

export type ProposalKind =
  | "memory_add"
  | "memory_patch"
  | "memory_remove"
  | "skill_create"
  | "skill_patch"
  | "skill_overlay_add"
  | "skill_archive"
  | "skill_merge"
  | "doc_patch";

export type ProposalStatus = "pending" | "approved" | "rejected" | "applied" | "superseded";

export type ProposalSource = "user" | "agent" | "review";

export interface LearningProposal {
  readonly id: string;
  readonly kind: ProposalKind;
  readonly scope: string;
  readonly projectKey?: string;
  readonly sessionId?: string;
  readonly memoryKind?: MemoryKind;
  readonly targetType: string;
  readonly targetId?: string;
  readonly targetPath?: string;
  readonly baseVersion?: number;
  readonly baseHash?: string;
  readonly proposedContent: string;
  readonly diff?: string;
  readonly metadata?: Readonly<Record<string, unknown>>;
  readonly evidence: readonly string[];
  readonly confidence: number;
  readonly status: ProposalStatus;
  readonly source: ProposalSource;
  readonly reviewRunId?: string;
  readonly createdAt: string;
  readonly resolvedAt?: string;
  readonly appliedRevisionId?: string;
}

export function isPendingProposal(proposal: LearningProposal): boolean {
  return proposal.status === "pending";
}
