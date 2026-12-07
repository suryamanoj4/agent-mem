import type { CairnConfig } from "../config.js";
import type { MemoryScope } from "../domain/memory.js";
import type { LearningProposal } from "../domain/proposal.js";
import type { PrivacyPolicy } from "../ports/privacy.js";
import type { ReviewExecutor } from "../ports/review.js";
import type { MemoryStore, ProposalStore } from "../ports/stores.js";
import type { Clock } from "../ports/system.js";
import { sha256 } from "./hash.js";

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
  readonly mode: CairnConfig["review"]["mode"];
  readonly signals: readonly LearningSignal[];
  readonly proposals: readonly LearningProposal[];
  readonly inputTokens: number;
  readonly outputTokens: number;
}

export interface LearningServiceDeps {
  readonly proposals: ProposalStore;
  readonly memories?: MemoryStore;
  readonly clock: Clock;
  readonly config: CairnConfig;
  readonly privacy?: PrivacyPolicy;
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
    const transcriptInspection = this.deps.privacy?.inspect(input.transcript);
    const memoryInspection =
      this.deps.privacy === undefined || input.memoryContext === undefined
        ? undefined
        : this.deps.privacy.inspect(input.memoryContext);
    const skillInspection =
      this.deps.privacy === undefined || input.skillContext === undefined
        ? undefined
        : this.deps.privacy.inspect(input.skillContext);
    const mode = this.deps.config.review.mode;

    // Everything sent to a review provider is untrusted model input. Never send
    // it when the privacy policy blocks any part, and only send redacted forms.
    if (
      transcriptInspection?.action === "block" ||
      memoryInspection?.action === "block" ||
      skillInspection?.action === "block"
    ) {
      return { mode, signals: [], proposals: [], inputTokens: 0, outputTokens: 0 };
    }
    const transcript = transcriptInspection?.text ?? input.transcript;
    const memoryContext = memoryInspection?.text ?? input.memoryContext;
    const skillContext = skillInspection?.text ?? input.skillContext;
    const signals = detectLearningSignals(transcript);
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
      transcript: truncate(transcript, this.deps.config.review.maxInputTokens * 4),
      ...(input.projectKey === undefined ? {} : { projectKey: input.projectKey }),
      ...(input.workstreamSessionId === undefined
        ? {}
        : { workstreamSessionId: input.workstreamSessionId }),
      ...(memoryContext === undefined ? {} : { memoryContext }),
      ...(skillContext === undefined ? {} : { skillContext }),
    });

    if (result === undefined) {
      return { mode, signals, proposals: [], inputTokens: 0, outputTokens: 0 };
    }

    const existing = await this.deps.proposals.list();
    const seen = new Set(
      existing
        .filter((proposal) => proposal.status !== "superseded")
        .map((proposal) => proposalFingerprint(proposal)),
    );
    const created: LearningProposal[] = [];
    for (const proposal of result.proposals) {
      const content = this.inspect(proposal.proposedContent);
      if (content === undefined) {
        continue;
      }
      const evidence = proposal.evidence
        .map((item) => this.inspect(item))
        .filter((item): item is string => item !== undefined);
      const metadata =
        proposal.metadata === undefined
          ? undefined
          : Object.fromEntries(
              Object.entries(proposal.metadata).map(([key, value]) => [
                key,
                typeof value === "string" ? (this.inspect(value) ?? "[redacted]") : value,
              ]),
            );
      const normalized: LearningProposal = {
        ...proposal,
        proposedContent: content,
        evidence,
        ...(metadata === undefined ? {} : { metadata }),
        status: "pending",
        source: "review",
        createdAt: proposal.createdAt || this.deps.clock.now().toISOString(),
      };
      const fingerprint = proposalFingerprint(normalized);
      if (seen.has(fingerprint)) {
        continue;
      }
      if (normalized.kind === "memory_add" && this.deps.memories !== undefined) {
        const current = await this.deps.memories.findActiveByHash(
          normalized.scope as MemoryScope,
          normalized.projectKey,
          normalized.sessionId,
          sha256(content),
        );
        if (current !== undefined) {
          continue;
        }
      }
      seen.add(fingerprint);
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

  private inspect(text: string): string | undefined {
    const trimmed = text.trim();
    if (trimmed.length === 0) {
      return undefined;
    }
    if (this.deps.privacy === undefined) {
      return trimmed;
    }
    const result = this.deps.privacy.inspect(trimmed);
    return result.action === "block" ? undefined : result.text.trim();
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

/** Stable identity for duplicate suppression across review runs. */
export function proposalFingerprint(proposal: LearningProposal): string {
  return [
    proposal.kind,
    proposal.scope,
    proposal.projectKey ?? "",
    proposal.sessionId ?? "",
    proposal.memoryKind ?? "",
    proposal.proposedContent.trim().replace(/\s+/gu, " ").toLowerCase(),
  ].join("\u0000");
}
