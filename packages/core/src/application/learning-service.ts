import type { AgentMemConfig } from "../config.js";
import type { LearningProposal } from "../domain/proposal.js";
import type { ReviewExecutor } from "../ports/review.js";
import type { ProposalStore } from "../ports/stores.js";
import type { Clock } from "../ports/system.js";

export type LearningSignalKind = "preference" | "correction" | "workflow" | "skill";

export interface LearningSignal {
  readonly kind: LearningSignalKind;
  readonly text: string;
  readonly confidence: number;
}

export interface LearningReviewInput {
  readonly hostSessionId: string;
  readonly agent: string;
  readonly transcript: string;
  readonly projectKey?: string;
  readonly workstreamSessionId?: string;
  readonly memoryContext?: string;
  readonly skillContext?: string;
  /** Run the model-assisted review even when the configured mode is `suggest`. */
  readonly force?: boolean;
}

export interface LearningReviewResult {
  readonly mode: AgentMemConfig["review"]["mode"];
  readonly signals: readonly LearningSignal[];
  readonly proposals: readonly LearningProposal[];
  readonly inputTokens: number;
  readonly outputTokens: number;
}

export interface LearningServiceDeps {
  readonly proposals: ProposalStore;
  readonly clock: Clock;
  readonly config: AgentMemConfig;
  readonly executor?: ReviewExecutor;
}

/**
 * The Hermes-style learning loop, split into detection and review.
 *
 * `suggest` mode is deterministic and free: it returns signals that the host
 * can surface as a nudge. A model-assisted review only runs in `auto` mode or
 * when a user explicitly forces it with `/memory review`.
 */
export class LearningService {
  constructor(private readonly deps: LearningServiceDeps) {}

  async review(input: LearningReviewInput): Promise<LearningReviewResult> {
    const signals = detectLearningSignals(input.transcript);
    const mode = this.deps.config.review.mode;
    const shouldAskModel =
      this.deps.executor !== undefined && (input.force === true || mode === "auto");

    if (!shouldAskModel) {
      return { mode, signals, proposals: [], inputTokens: 0, outputTokens: 0 };
    }

    const result = await this.deps.executor?.review({
      hostSessionId: input.hostSessionId,
      agent: input.agent,
      signals: signals.map((signal) => signal.text),
      maxInputTokens: this.deps.config.review.maxInputTokens,
      transcript: truncate(input.transcript, this.deps.config.review.maxInputTokens * 4),
      ...(input.projectKey === undefined ? {} : { projectKey: input.projectKey }),
      ...(input.workstreamSessionId === undefined
        ? {}
        : { workstreamSessionId: input.workstreamSessionId }),
      ...(input.memoryContext === undefined ? {} : { memoryContext: input.memoryContext }),
      ...(input.skillContext === undefined ? {} : { skillContext: input.skillContext }),
    });

    if (result === undefined) {
      return { mode, signals, proposals: [], inputTokens: 0, outputTokens: 0 };
    }

    const created: LearningProposal[] = [];
    for (const proposal of result.proposals) {
      const normalized: LearningProposal = {
        ...proposal,
        status: "pending",
        source: "review",
        createdAt: proposal.createdAt || this.deps.clock.now().toISOString(),
      };
      created.push(await this.deps.proposals.create(normalized));
    }

    return {
      mode,
      signals,
      proposals: created,
      inputTokens: result.inputTokens,
      outputTokens: result.outputTokens,
    };
  }
}

const SIGNAL_PATTERNS: readonly {
  readonly kind: LearningSignalKind;
  readonly pattern: RegExp;
  readonly confidence: number;
}[] = [
  {
    kind: "preference",
    pattern:
      /\b(i prefer|i like|i want|i hate|always|never|from now on|please use|don't use|do not use)\b/i,
    confidence: 0.8,
  },
  {
    kind: "correction",
    pattern: /\b(no,|actually|instead|that's wrong|not like that|you should have)\b/i,
    confidence: 0.7,
  },
  {
    kind: "workflow",
    pattern: /\b(next time|workflow|steps|run this|process|checklist)\b/i,
    confidence: 0.5,
  },
  {
    kind: "skill",
    pattern: /\b(skill|how to|procedure|playbook|reusable)\b/i,
    confidence: 0.5,
  },
];

export function detectLearningSignals(transcript: string): readonly LearningSignal[] {
  const seen = new Set<string>();
  const signals: LearningSignal[] = [];
  for (const line of transcript.split(/\r?\n/)) {
    const text = line.trim();
    if (text.length === 0 || text.length > 500 || seen.has(text)) {
      continue;
    }
    for (const candidate of SIGNAL_PATTERNS) {
      if (candidate.pattern.test(text)) {
        seen.add(text);
        signals.push({ kind: candidate.kind, text, confidence: candidate.confidence });
        break;
      }
    }
    if (signals.length >= 20) {
      break;
    }
  }
  return signals;
}

function truncate(input: string, maxChars: number): string {
  return input.length <= maxChars ? input : `${input.slice(0, Math.max(0, maxChars - 3))}...`;
}
