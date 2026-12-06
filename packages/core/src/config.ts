import type { ContextMode } from "./domain/context.js";
import type { LockMode } from "./domain/lock.js";
import { DEFAULT_MEMORY_BUDGETS, type MemoryBudget } from "./domain/memory.js";

export type ApprovalMode = "auto" | "always" | "explicit";
export type ReviewMode = "off" | "suggest" | "auto";
export type SkillOverlayMode = "off" | "auto";

export interface ApprovalConfig {
  /** `explicit` applies direct user writes immediately; `always` gates all writes. */
  readonly user: ApprovalMode;
  readonly agent: ApprovalMode;
  readonly project: ApprovalMode;
  readonly skills: ApprovalMode;
}

export interface SkillLearningConfig {
  /** Overlays are reversible, but can be disabled globally. */
  readonly overlay: SkillOverlayMode;
  readonly overlayMaxChars: number;
  /** Consolidation needs this many evidence entries unless forced by a user. */
  readonly consolidationMinEvidence: number;
  /** Minimum overlay age before a consolidation proposal is considered ready. */
  readonly consolidationMinAgeSeconds: number;
  /** Maximum overlay size that is eligible for automatic consolidation. */
  readonly consolidationMaxNewChars: number;
}

export interface ContextConfig {
  readonly mode: ContextMode;
  readonly totalBudget: number;
  readonly workstreamBudget: number;
  readonly lockBudget: number;
  readonly skillBudget: number;
}

export interface LockConfig {
  readonly mode: LockMode;
  readonly ttlSeconds: number;
}

export interface PrivacyConfig {
  readonly patterns: readonly string[];
  readonly redactSecrets: boolean;
  readonly blockPromptInjection: boolean;
}

export interface ReviewConfig {
  readonly mode: ReviewMode;
  readonly maxInputTokens: number;
  readonly everyTurns: number;
}

export interface AgentMemConfig {
  readonly home: string;
  readonly memory: MemoryBudget;
  readonly context: ContextConfig;
  readonly approval: ApprovalConfig;
  readonly skills: SkillLearningConfig;
  readonly locks: LockConfig;
  readonly privacy: PrivacyConfig;
  readonly review: ReviewConfig;
}

export const DEFAULT_AGENT_MEM_CONFIG: AgentMemConfig = {
  home: "~/.agent-mem",
  memory: DEFAULT_MEMORY_BUDGETS,
  context: {
    mode: "frozen",
    totalBudget: 8_000,
    workstreamBudget: 5_000,
    lockBudget: 500,
    skillBudget: 1_000,
  },
  approval: {
    user: "explicit",
    agent: "always",
    project: "always",
    skills: "always",
  },
  skills: {
    overlay: "auto",
    overlayMaxChars: 4_096,
    consolidationMinEvidence: 3,
    consolidationMinAgeSeconds: 86_400,
    consolidationMaxNewChars: 2_000,
  },
  locks: {
    mode: "advisory",
    ttlSeconds: 3_600,
  },
  privacy: {
    patterns: [],
    redactSecrets: true,
    blockPromptInjection: true,
  },
  review: {
    mode: "suggest",
    maxInputTokens: 12_000,
    everyTurns: 10,
  },
};

export type DeepPartial<T> = {
  readonly [K in keyof T]?: T[K] extends readonly unknown[]
    ? T[K]
    : T[K] extends object
      ? DeepPartial<T[K]>
      : T[K];
};

export function resolveConfig(partial: DeepPartial<AgentMemConfig> = {}): AgentMemConfig {
  const memory = { ...DEFAULT_AGENT_MEM_CONFIG.memory, ...partial.memory };
  return {
    home: partial.home ?? DEFAULT_AGENT_MEM_CONFIG.home,
    memory,
    context: { ...DEFAULT_AGENT_MEM_CONFIG.context, ...partial.context },
    approval: { ...DEFAULT_AGENT_MEM_CONFIG.approval, ...partial.approval },
    skills: { ...DEFAULT_AGENT_MEM_CONFIG.skills, ...partial.skills },
    locks: { ...DEFAULT_AGENT_MEM_CONFIG.locks, ...partial.locks },
    privacy: { ...DEFAULT_AGENT_MEM_CONFIG.privacy, ...partial.privacy },
    review: { ...DEFAULT_AGENT_MEM_CONFIG.review, ...partial.review },
  };
}
