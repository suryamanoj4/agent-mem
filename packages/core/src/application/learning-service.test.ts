import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  createSqliteStores,
  openSqliteDatabase,
  type SqliteDatabase,
  type SqliteStores,
} from "../adapters/sqlite/index.js";
import { resolveConfig } from "../config.js";
import type { LearningProposal } from "../domain/proposal.js";
import type { ReviewInput, ReviewResult } from "../ports/review.js";
import type { Clock } from "../ports/system.js";
import { detectLearningSignals, LearningService } from "./learning-service.js";

class FakeReviewer {
  lastInput: ReviewInput | undefined;

  async review(input: ReviewInput): Promise<ReviewResult> {
    this.lastInput = input;
    const proposal: LearningProposal = {
      id: "review-proposal",
      kind: "memory_add",
      scope: "user",
      memoryKind: "preference",
      targetType: "memory",
      proposedContent: "Prefer short answers.",
      evidence: ["user correction"],
      confidence: 0.9,
      status: "pending",
      source: "review",
      createdAt: "2026-01-01T00:00:00.000Z",
    };
    return { proposals: [proposal], inputTokens: 100, outputTokens: 20 };
  }
}

let database: SqliteDatabase;
let stores: SqliteStores;
let clock: Clock;

beforeEach(async () => {
  database = await openSqliteDatabase(":memory:");
  stores = createSqliteStores(database);
  clock = { now: () => new Date("2026-01-01T00:00:00.000Z") };
});

afterEach(() => {
  database.close();
});

describe("learning service", () => {
  it("detects preference and correction signals without a model call", async () => {
    const reviewer = new FakeReviewer();
    const learning = new LearningService({
      proposals: stores.proposals,
      clock,
      config: resolveConfig({ review: { mode: "suggest" } }),
      executor: reviewer,
    });

    const result = await learning.review({
      hostSessionId: "host-1",
      agent: "build",
      transcript: "I prefer concise answers.\nActually use pnpm instead.\nJust a normal line.",
    });

    expect(result.signals.map((signal) => signal.kind)).toEqual(["preference", "correction"]);
    expect(result.proposals).toHaveLength(0);
    expect(reviewer.lastInput).toBeUndefined();
  });

  it("creates pending proposals from the model-assisted review", async () => {
    const reviewer = new FakeReviewer();
    const learning = new LearningService({
      proposals: stores.proposals,
      clock,
      config: resolveConfig({ review: { mode: "auto" } }),
      executor: reviewer,
    });

    const result = await learning.review({
      hostSessionId: "host-1",
      agent: "build",
      transcript: "I prefer short answers.",
      memoryContext: "<memory />",
    });

    expect(result.proposals).toHaveLength(1);
    expect(result.proposals[0]?.status).toBe("pending");
    expect(result.proposals[0]?.source).toBe("review");
    expect(reviewer.lastInput?.transcript).toContain("short answers");
    expect(reviewer.lastInput?.memoryContext).toBe("<memory />");
  });

  it("can force review in suggest mode", async () => {
    const reviewer = new FakeReviewer();
    const learning = new LearningService({
      proposals: stores.proposals,
      clock,
      config: resolveConfig({ review: { mode: "suggest" } }),
      executor: reviewer,
    });

    const result = await learning.review({
      hostSessionId: "host-1",
      agent: "build",
      transcript: "I prefer short answers.",
      force: true,
    });

    expect(result.proposals).toHaveLength(1);
  });
});

describe("signal detection", () => {
  it("deduplicates and caps signals", () => {
    const signals = detectLearningSignals(
      Array.from({ length: 30 }, (_, index) => `Always do thing ${index}`).join("\n"),
    );
    expect(signals).toHaveLength(20);
  });
});
