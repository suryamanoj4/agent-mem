export type DecisionType = "architecture" | "code_change" | "plan" | "note";

export type AuthorType = "agent" | "user";

export interface DecisionContent {
  readonly summary: string;
  readonly diff?: string;
  readonly tags?: readonly string[];
}

export interface Decision {
  readonly id: string;
  readonly projectKey?: string;
  readonly workstreamId?: string;
  readonly sessionId: string;
  readonly actorId: string;
  readonly authorType: AuthorType;
  readonly decisionType: DecisionType;
  readonly content: DecisionContent;
  readonly source?: string;
  readonly idempotencyKey?: string;
  readonly metadata?: Readonly<Record<string, unknown>>;
  readonly timestamp: string;
  readonly archived: boolean;
}
