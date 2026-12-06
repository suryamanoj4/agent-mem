export type ContextMode = "frozen" | "live";

export interface ContextSnapshot {
  readonly hostSessionId: string;
  readonly agent: string;
  readonly projectKey?: string;
  readonly workstreamSessionId?: string;
  readonly mode: ContextMode;
  readonly renderedText: string;
  readonly renderedHash: string;
  readonly memoryVersion: number;
  readonly tokenCount: number;
  readonly createdAt: string;
  readonly refreshedAt?: string;
}
