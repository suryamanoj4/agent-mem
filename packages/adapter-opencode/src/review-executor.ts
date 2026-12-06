import { randomUUID } from "node:crypto";
import type {
  LearningProposal,
  MemoryKind,
  ReviewExecutor,
  ReviewInput,
  ReviewResult,
} from "@agent-mem/core";
import type { OpenCodeContext } from "./types.js";

const MEMORY_KINDS: readonly MemoryKind[] = [
  "preference",
  "fact",
  "convention",
  "lesson",
  "constraint",
];

interface ReviewCandidate {
  readonly kind?: unknown;
  readonly scope?: unknown;
  readonly memoryKind?: unknown;
  readonly proposedContent?: unknown;
  readonly content?: unknown;
  readonly evidence?: unknown;
  readonly confidence?: unknown;
}

/**
 * A model-assisted review executor backed by OpenCode's stateless text
 * generation. The model receives only a bounded digest and returns proposals;
 * it never executes tools or writes memory directly.
 */
export function createOpenCodeReviewExecutor(context: OpenCodeContext): ReviewExecutor {
  return {
    async review(input: ReviewInput): Promise<ReviewResult> {
      const prompt = buildPrompt(input);
      const result = await context.experimental.generate.text({ prompt });
      const proposals = parseProposals(result.text, input);
      return {
        proposals,
        inputTokens: estimateTokens(prompt),
        outputTokens: estimateTokens(result.text),
      };
    },
  };
}

function buildPrompt(input: ReviewInput): string {
  return [
    "You are the background reviewer for agent-mem, a persistent memory system.",
    "Review the session transcript and propose durable memory only when there is clear evidence.",
    "",
    "Rules:",
    "- Propose only user preferences, durable facts, conventions, lessons, or constraints.",
    "- Do not save transient errors, missing credentials, one-off task narration, or guesses.",
    "- Do not save secrets, tokens, private keys, or personal data.",
    "- Prefer one concise bullet per memory. Maximum 5 proposals.",
    "- `scope` must be `user` or `project`. Use `user` only for the human's durable preferences.",
    "- `memoryKind` must be one of: preference, fact, convention, lesson, constraint.",
    "- Evidence must quote or closely paraphrase the user's own statement.",
    "",
    "Return ONLY a JSON array. Each item must have this shape:",
    '{"kind":"memory_add","scope":"user|project","memoryKind":"preference|fact|convention|lesson|constraint","proposedContent":"...","evidence":["..."],"confidence":0.0}',
    "",
    `Agent: ${input.agent}`,
    `Project: ${input.projectKey ?? "(none)"}`,
    `Existing memory:\n${input.memoryContext ?? "(none)"}`,
    `Managed skills:\n${input.skillContext ?? "(none)"}`,
    `Signals:\n${input.signals.length === 0 ? "(none)" : input.signals.join("\n")}`,
    "",
    "Transcript:",
    input.transcript ?? "(none)",
  ].join("\n");
}

function parseProposals(text: string, input: ReviewInput): LearningProposal[] {
  const json = extractJsonArray(text);
  if (json === undefined) {
    return [];
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) {
    return [];
  }

  const createdAt = new Date().toISOString();
  const proposals: LearningProposal[] = [];
  for (const raw of parsed.slice(0, 5)) {
    if (typeof raw !== "object" || raw === null) {
      continue;
    }
    const candidate = raw as ReviewCandidate;
    const content = stringValue(candidate.proposedContent) ?? stringValue(candidate.content);
    const kind = stringValue(candidate.kind) ?? "memory_add";
    const scope = stringValue(candidate.scope) ?? "user";
    const memoryKind = stringValue(candidate.memoryKind) as MemoryKind | undefined;
    if (content === undefined || content.trim().length === 0) {
      continue;
    }
    if (kind !== "memory_add") {
      continue;
    }
    if (scope !== "user" && scope !== "project") {
      continue;
    }
    if (scope === "project" && input.projectKey === undefined) {
      continue;
    }
    if (memoryKind === undefined || !MEMORY_KINDS.includes(memoryKind)) {
      continue;
    }

    const evidence = stringArray(candidate.evidence);
    proposals.push({
      id: randomUUID(),
      kind: "memory_add",
      scope,
      ...(scope === "project" && input.projectKey !== undefined
        ? { projectKey: input.projectKey }
        : {}),
      memoryKind,
      targetType: "memory",
      proposedContent: content.trim(),
      diff: `memory_add: ${content.trim().slice(0, 120)}`,
      evidence,
      confidence: clamp(Number(candidate.confidence ?? 0.6)),
      status: "pending",
      source: "review",
      createdAt,
    });
  }
  return proposals;
}

function extractJsonArray(text: string): string | undefined {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const body = fenced?.[1] ?? text;
  const start = body.indexOf("[");
  const end = body.lastIndexOf("]");
  if (start === -1 || end <= start) {
    return undefined;
  }
  return body.slice(start, end + 1);
}

function stringValue(value: unknown): string | undefined {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}

function stringArray(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.filter((item): item is string => typeof item === "string" && item.length > 0);
}

function clamp(value: number): number {
  if (Number.isNaN(value)) {
    return 0.6;
  }
  return Math.max(0, Math.min(1, value));
}

function estimateTokens(value: string): number {
  return Math.ceil(value.length / 4);
}
