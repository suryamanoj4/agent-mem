import type { LearningProposal } from "../domain/proposal.js";

export interface ReviewInput {
  readonly hostSessionId: string;
  readonly workstreamSessionId?: string;
  readonly agent: string;
  readonly signals: readonly string[];
  readonly maxInputTokens: number;
  readonly transcript?: string;
  readonly projectKey?: string;
  readonly memoryContext?: string;
  readonly skillContext?: string;
}

export interface ReviewResult {
  readonly proposals: readonly LearningProposal[];
  readonly inputTokens: number;
  readonly outputTokens: number;
}

export interface ReviewExecutor {
  review(input: ReviewInput): Promise<ReviewResult>;
}
