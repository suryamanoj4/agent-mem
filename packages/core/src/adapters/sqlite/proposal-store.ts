import type {
  LearningProposal,
  ProposalKind,
  ProposalSource,
  ProposalStatus,
} from "../../domain/proposal.js";
import type { ProposalStore } from "../../ports/stores.js";
import type { SqliteDatabase } from "./driver.js";
import {
  asNumber,
  asObject,
  asOptionalNumber,
  asOptionalString,
  asString,
  asStringArray,
  optional,
  type SqliteRow,
  toJson,
} from "./row-helpers.js";

function mapProposal(row: SqliteRow | undefined): LearningProposal | undefined {
  if (row === undefined) {
    return undefined;
  }
  return {
    id: asString(row.id),
    kind: asString(row.kind, "memory_add") as ProposalKind,
    scope: asString(row.scope),
    ...optional(asOptionalString(row.project_key), "projectKey"),
    ...optional(asOptionalString(row.session_id), "sessionId"),
    ...optional(asOptionalString(row.memory_kind), "memoryKind"),
    targetType: asString(row.target_type),
    ...optional(asOptionalString(row.target_id), "targetId"),
    ...optional(asOptionalString(row.target_path), "targetPath"),
    ...optional(asOptionalNumber(row.base_version), "baseVersion"),
    ...optional(asOptionalString(row.base_hash), "baseHash"),
    proposedContent: asString(row.proposed_content),
    ...optional(asOptionalString(row.diff), "diff"),
    ...optional(asObject(row.metadata), "metadata"),
    evidence: asStringArray(row.evidence),
    confidence: asNumber(row.confidence, 0.5),
    status: asString(row.status, "pending") as ProposalStatus,
    source: asString(row.source, "agent") as ProposalSource,
    ...optional(asOptionalString(row.review_run_id), "reviewRunId"),
    createdAt: asString(row.created_at),
    ...optional(asOptionalString(row.resolved_at), "resolvedAt"),
    ...optional(asOptionalString(row.applied_revision_id), "appliedRevisionId"),
  };
}

export class SqliteProposalStore implements ProposalStore {
  constructor(private readonly database: SqliteDatabase) {}

  async create(proposal: LearningProposal): Promise<LearningProposal> {
    this.database
      .prepare(
        `INSERT INTO learning_proposals (
          id, kind, scope, project_key, session_id, memory_kind, target_type,
          target_id, target_path, base_version, base_hash, proposed_content,
          diff, metadata, evidence, confidence, status, source, review_run_id,
          created_at, resolved_at, applied_revision_id
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        proposal.id,
        proposal.kind,
        proposal.scope,
        proposal.projectKey ?? null,
        proposal.sessionId ?? null,
        proposal.memoryKind ?? null,
        proposal.targetType,
        proposal.targetId ?? null,
        proposal.targetPath ?? null,
        proposal.baseVersion ?? null,
        proposal.baseHash ?? null,
        proposal.proposedContent,
        proposal.diff ?? null,
        proposal.metadata === undefined ? null : toJson(proposal.metadata),
        toJson(proposal.evidence),
        proposal.confidence,
        proposal.status,
        proposal.source,
        proposal.reviewRunId ?? null,
        proposal.createdAt,
        proposal.resolvedAt ?? null,
        proposal.appliedRevisionId ?? null,
      );
    return proposal;
  }

  async getById(id: string): Promise<LearningProposal | undefined> {
    const row = this.database
      .prepare("SELECT * FROM learning_proposals WHERE id = ?")
      .get<SqliteRow>(id);
    return mapProposal(row);
  }

  async list(status?: ProposalStatus): Promise<readonly LearningProposal[]> {
    const rows =
      status === undefined
        ? this.database
            .prepare("SELECT * FROM learning_proposals ORDER BY created_at DESC")
            .all<SqliteRow>()
        : this.database
            .prepare("SELECT * FROM learning_proposals WHERE status = ? ORDER BY created_at DESC")
            .all<SqliteRow>(status);
    return rows
      .map(mapProposal)
      .filter((proposal): proposal is LearningProposal => proposal !== undefined);
  }

  async updateStatus(
    id: string,
    status: ProposalStatus,
    resolvedAt: string,
  ): Promise<LearningProposal | undefined> {
    const result = this.database
      .prepare(
        "UPDATE learning_proposals SET status = ?, resolved_at = ? WHERE id = ? AND status = 'pending'",
      )
      .run(status, resolvedAt, id);
    return result.changes === 0 ? undefined : this.getById(id);
  }

  async markApplied(
    id: string,
    resolvedAt: string,
    appliedRevisionId?: string,
  ): Promise<LearningProposal | undefined> {
    const result = this.database
      .prepare(
        `UPDATE learning_proposals
         SET status = 'applied', resolved_at = ?, applied_revision_id = ?
         WHERE id = ? AND status = 'approved'`,
      )
      .run(resolvedAt, appliedRevisionId ?? null, id);
    return result.changes === 0 ? undefined : this.getById(id);
  }

  async reopen(id: string): Promise<LearningProposal | undefined> {
    const result = this.database
      .prepare(
        `UPDATE learning_proposals
         SET status = 'pending', resolved_at = NULL, applied_revision_id = NULL
         WHERE id = ? AND status = 'approved'`,
      )
      .run(id);
    return result.changes === 0 ? undefined : this.getById(id);
  }
}
