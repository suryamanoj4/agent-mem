import type { AuthorType, Decision, DecisionContent, DecisionType } from "../domain/decision.js";
import type { PrivacyPolicy } from "../ports/privacy.js";
import type { DecisionSearchInput, DecisionStore } from "../ports/stores.js";
import { PrivacyBlockedError, ValidationError } from "./errors.js";

export interface RecordDecisionInput {
  readonly sessionId: string;
  readonly actorId: string;
  readonly authorType: AuthorType;
  readonly decisionType: DecisionType;
  readonly content: DecisionContent;
  readonly projectKey?: string;
  readonly workstreamId?: string;
  readonly source?: string;
  readonly idempotencyKey?: string;
  readonly metadata?: Readonly<Record<string, unknown>>;
  readonly timestamp?: string;
}

export interface DecisionServiceDeps {
  readonly store: DecisionStore;
  readonly privacy: PrivacyPolicy;
}

export class DecisionService {
  constructor(private readonly deps: DecisionServiceDeps) {}

  async record(input: RecordDecisionInput): Promise<Decision> {
    if (input.sessionId.trim().length === 0) {
      throw new ValidationError("A decision requires a sessionId.");
    }
    if (input.actorId.trim().length === 0) {
      throw new ValidationError("A decision requires an actorId.");
    }
    if (input.content.summary.trim().length === 0) {
      throw new ValidationError("A decision requires a summary.");
    }

    const summary = this.inspect(input.content.summary);
    const diff = input.content.diff === undefined ? undefined : this.inspect(input.content.diff);
    const tags =
      input.content.tags === undefined
        ? undefined
        : input.content.tags
            .map((tag) => this.inspect(tag))
            .filter((tag): tag is string => tag.length > 0);
    let timestamp: string | undefined;
    if (input.timestamp !== undefined) {
      const parsed = new Date(input.timestamp);
      if (Number.isNaN(parsed.getTime())) {
        throw new ValidationError("Decision timestamp must be a valid ISO date.");
      }
      timestamp = parsed.toISOString();
    }

    return this.deps.store.append({
      sessionId: input.sessionId,
      actorId: input.actorId,
      authorType: input.authorType,
      decisionType: input.decisionType,
      content: {
        summary,
        ...(diff === undefined ? {} : { diff }),
        ...(tags === undefined || tags.length === 0 ? {} : { tags }),
      },
      ...(input.projectKey === undefined ? {} : { projectKey: input.projectKey }),
      ...(input.workstreamId === undefined ? {} : { workstreamId: input.workstreamId }),
      ...(input.source === undefined ? {} : { source: input.source }),
      ...(input.idempotencyKey === undefined ? {} : { idempotencyKey: input.idempotencyKey }),
      ...(input.metadata === undefined ? {} : { metadata: input.metadata }),
      ...(timestamp === undefined ? {} : { timestamp }),
    });
  }

  async search(input: DecisionSearchInput): Promise<readonly Decision[]> {
    return this.deps.store.search(input);
  }

  async findByIdempotencyKey(key: string, sessionId: string): Promise<Decision | undefined> {
    return this.deps.store.findByIdempotencyKey(key, sessionId);
  }

  private inspect(text: string): string {
    const result = this.deps.privacy.inspect(text.trim());
    if (result.action === "block") {
      throw new PrivacyBlockedError(result.reasons);
    }
    return result.text;
  }
}
