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

export interface ManagedSkillTarget {
  readonly id: string;
  readonly scope: "global" | "project";
  readonly projectKey?: string;
  readonly path: string;
  readonly name: string;
  readonly description: string;
  readonly version: number;
  readonly contentHash: string;
}

export interface OpenCodeReviewExecutorOptions {
  /** Resolve a managed skill id to the metadata needed for a safe patch proposal. */
  readonly resolveManagedSkill?: (id: string) => Promise<ManagedSkillTarget | undefined>;
  /** Resolve the canonical path for a proposed managed skill create. */
  readonly resolveSkillPath?: (input: {
    readonly scope: "global" | "project";
    readonly name: string;
    readonly projectKey?: string;
  }) => string | undefined;
}

interface ReviewCandidate {
  readonly kind?: unknown;
  readonly scope?: unknown;
  readonly memoryKind?: unknown;
  readonly name?: unknown;
  readonly description?: unknown;
  readonly skillId?: unknown;
  readonly proposedContent?: unknown;
  readonly content?: unknown;
  readonly evidence?: unknown;
  readonly confidence?: unknown;
}

/**
 * A model-assisted review executor backed by OpenCode's stateless text
 * generation. The model receives only a bounded digest and returns proposals;
 * it never executes tools or writes memory directly.
 *
 * Skill proposals are deliberately narrow: a reviewer may create a managed
 * skill, append a learned overlay to a managed skill it was shown, or (for
 * compatibility) patch a managed skill. It can never patch an external skill,
 * archive a skill, or write files itself.
 */
export function createOpenCodeReviewExecutor(
  context: OpenCodeContext,
  options: OpenCodeReviewExecutorOptions = {},
): ReviewExecutor {
  return {
    async review(input: ReviewInput): Promise<ReviewResult> {
      const prompt = buildPrompt(input);
      const result = await context.experimental.generate.text({ prompt });
      const proposals = await parseProposals(result.text, input, options);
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
    "Review the session transcript and propose durable memory or managed-skill changes only when there is clear evidence.",
    "",
    "Memory rules:",
    "- Propose only user preferences, durable facts, conventions, lessons, or constraints.",
    "- Do not save transient errors, missing credentials, one-off task narration, or guesses.",
    "- Do not save secrets, tokens, private keys, or personal data.",
    "- Prefer one concise bullet per memory. Maximum 5 proposals total.",
    "- `scope` must be `user` or `project`. Use `user` only for the human's durable preferences.",
    "- `memoryKind` must be one of: preference, fact, convention, lesson, constraint.",
    "- Evidence must quote or closely paraphrase the user's own statement.",
    "",
    "Skill rules:",
    "- Propose a skill_create only for a repeatable multi-step procedure that is worth reusing.",
    "- A skill_create must include the full SKILL.md content and a short name and description.",
    "- For an existing managed skill id listed under Managed skills, prefer skill_overlay_add.",
    "- A skill_overlay_add is a short additional lesson, checklist item, or pitfall. It must not contain frontmatter or replace the approved base.",
    "- Never patch an external skill. External skills are read-only.",
    "- Never propose deleting or archiving a skill; leave that to the user.",
    "- Do not turn one-off task narration into a skill.",
    "",
    "Return ONLY a JSON array. Each item must have one of these shapes:",
    '{"kind":"memory_add","scope":"user|project","memoryKind":"preference|fact|convention|lesson|constraint","proposedContent":"...","evidence":["..."],"confidence":0.0}',
    '{"kind":"skill_create","scope":"global|project","name":"...","description":"...","proposedContent":"full SKILL.md","evidence":["..."],"confidence":0.0}',
    '{"kind":"skill_overlay_add","skillId":"managed-skill-id","proposedContent":"short learned guidance without frontmatter","evidence":["..."],"confidence":0.0}',
    "",
    `Agent: ${input.agent}`,
    `Project: ${input.projectKey ?? "(none)"}`,
    `Existing memory:\n${input.memoryContext ?? "(none)"}`,
    `Managed skills (only these ids may be patched):\n${input.skillContext ?? "(none)"}`,
    `Signals:\n${input.signals.length === 0 ? "(none)" : input.signals.join("\n")}`,
    "",
    "Transcript:",
    input.transcript ?? "(none)",
  ].join("\n");
}

async function parseProposals(
  text: string,
  input: ReviewInput,
  options: OpenCodeReviewExecutorOptions,
): Promise<LearningProposal[]> {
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
    const kind = stringValue(candidate.kind) ?? "memory_add";
    const content = stringValue(candidate.proposedContent) ?? stringValue(candidate.content);
    if (content === undefined || content.trim().length === 0) {
      continue;
    }
    const evidence = stringArray(candidate.evidence);
    const confidence = clamp(Number(candidate.confidence ?? 0.6));

    if (kind === "memory_add") {
      const scope = stringValue(candidate.scope) ?? "user";
      const memoryKind = stringValue(candidate.memoryKind) as MemoryKind | undefined;
      if (scope !== "user" && scope !== "project") {
        continue;
      }
      if (scope === "project" && input.projectKey === undefined) {
        continue;
      }
      if (memoryKind === undefined || !MEMORY_KINDS.includes(memoryKind)) {
        continue;
      }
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
        confidence,
        status: "pending",
        source: "review",
        createdAt,
      });
      continue;
    }

    if (kind === "skill_create") {
      const name = stringValue(candidate.name);
      const description = stringValue(candidate.description);
      const scope = stringValue(candidate.scope);
      if (name === undefined || description === undefined) {
        continue;
      }
      if (scope !== "global" && scope !== "project") {
        continue;
      }
      const projectKey = scope === "project" ? input.projectKey : undefined;
      if (scope === "project" && projectKey === undefined) {
        continue;
      }
      const targetPath = options.resolveSkillPath?.({
        scope,
        name,
        ...(projectKey === undefined ? {} : { projectKey }),
      });
      if (targetPath === undefined) {
        continue;
      }
      proposals.push({
        id: randomUUID(),
        kind: "skill_create",
        scope,
        ...(projectKey === undefined ? {} : { projectKey }),
        targetType: "skill",
        targetId: randomUUID(),
        targetPath,
        proposedContent: content.trim(),
        diff: `skill_create: ${name}`,
        evidence,
        confidence,
        status: "pending",
        source: "review",
        createdAt,
        metadata: { name, description },
      });
      continue;
    }

    if (kind === "skill_overlay_add") {
      const skillId = stringValue(candidate.skillId);
      if (skillId === undefined || content.length > 2_000) {
        continue;
      }
      if (/^---\r?\n/.test(content) || content.includes("<!-- agent-mem:overlay:")) {
        continue;
      }
      const target = await options.resolveManagedSkill?.(skillId);
      if (target === undefined) {
        continue;
      }
      proposals.push({
        id: randomUUID(),
        kind: "skill_overlay_add",
        scope: target.scope,
        ...(target.projectKey === undefined ? {} : { projectKey: target.projectKey }),
        targetType: "skill",
        targetId: target.id,
        targetPath: target.path,
        baseVersion: target.version,
        baseHash: target.contentHash,
        proposedContent: content.trim(),
        diff: `skill_overlay_add: ${target.name}`,
        evidence,
        confidence,
        status: "pending",
        source: "review",
        createdAt,
        metadata: { name: target.name, description: target.description },
      });
      continue;
    }

    if (kind === "skill_patch") {
      const skillId = stringValue(candidate.skillId);
      if (skillId === undefined) {
        continue;
      }
      const target = await options.resolveManagedSkill?.(skillId);
      if (target === undefined) {
        continue;
      }
      proposals.push({
        id: randomUUID(),
        kind: "skill_patch",
        scope: target.scope,
        ...(target.projectKey === undefined ? {} : { projectKey: target.projectKey }),
        targetType: "skill",
        targetId: target.id,
        targetPath: target.path,
        baseVersion: target.version,
        baseHash: target.contentHash,
        proposedContent: content.trim(),
        diff: `skill_patch: ${target.name}`,
        evidence,
        confidence,
        status: "pending",
        source: "review",
        createdAt,
        metadata: { name: target.name, description: target.description },
      });
    }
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
