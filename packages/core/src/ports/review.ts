import type { LearningProposal } from "../domain/proposal.js";

export interface ReviewInput {
  readonly hostSessionId: string;
  readonly workstreamSessionId?: string;
  readonly agent: string;
  readonly signals: readonly string[];
  readonly maxInputTokens: number;
}

export interface ReviewResult {
  readonly proposals: readonly LearningProposal[];
  readonly inputTokens: number;
  readonly outputTokens: number;
}

export interface ReviewExecutor {
  review(input: ReviewInput): Promise<ReviewResult>;
}
