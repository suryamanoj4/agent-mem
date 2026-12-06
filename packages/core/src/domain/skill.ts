export type SkillScope = "global" | "project";

export type SkillStatus = "active" | "archived";

export type SkillSource = "user" | "agent" | "review" | "import";

export type SkillOverlayStatus = "active" | "ready" | "merged" | "rejected" | "expired";

export interface SkillOverlay {
  readonly id: string;
  readonly skillId: string;
  readonly version: number;
  readonly content: string;
  readonly contentHash: string;
  readonly status: SkillOverlayStatus;
  readonly source: SkillSource;
  readonly confidence: number;
  readonly evidence: readonly string[];
  readonly baseVersion: number;
  readonly baseHash: string;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly mergedAt?: string;
  readonly mergedRevisionId?: string;
}

export interface SkillRevision {
  readonly id: string;
  readonly skillId: string;
  readonly version: number;
  readonly content: string;
  readonly contentHash: string;
  readonly source: SkillSource;
  readonly reason?: string;
  readonly createdAt: string;
}

export interface Skill {
  readonly id: string;
  readonly managed: boolean;
  readonly scope: SkillScope;
  readonly projectKey?: string;
  readonly path: string;
  readonly archivedPath?: string;
  readonly name: string;
  readonly description: string;
  readonly version: number;
  readonly contentHash: string;
  readonly status: SkillStatus;
  readonly source: SkillSource;
  readonly locked: boolean;
  readonly lastUsedAt?: string;
  readonly successCount: number;
  readonly failureCount: number;
  readonly createdAt: string;
  readonly updatedAt: string;
}
