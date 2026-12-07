import {
  type LearningProposal,
  type ProposalScopeFilter,
  type ProposalStatus,
  proposalVisibleTo,
} from "../domain/proposal.js";
import type { ProposalStore } from "../ports/stores.js";
import type { Clock } from "../ports/system.js";
import { ConflictError, NotFoundError } from "./errors.js";

export interface ProposalServiceDeps {
  readonly store: ProposalStore;
  readonly clock: Clock;
}

export class ProposalService {
  constructor(private readonly deps: ProposalServiceDeps) {}

  async get(id: string): Promise<LearningProposal | undefined> {
    return this.deps.store.getById(id);
  }

  async list(status?: ProposalStatus): Promise<readonly LearningProposal[]> {
    return this.deps.store.list(status);
  }

  async listPending(): Promise<readonly LearningProposal[]> {
    return this.deps.store.list("pending");
  }

  async listScoped(
    status: ProposalStatus | undefined,
    filter: ProposalScopeFilter,
  ): Promise<readonly LearningProposal[]> {
    const proposals = await this.deps.store.list(status);
    return proposals.filter((proposal) => proposalVisibleTo(proposal, filter));
  }

  async listPendingScoped(filter: ProposalScopeFilter): Promise<readonly LearningProposal[]> {
    return this.listScoped("pending", filter);
  }

  async getScoped(id: string, filter: ProposalScopeFilter): Promise<LearningProposal | undefined> {
    const proposal = await this.deps.store.getById(id);
    return proposal !== undefined && proposalVisibleTo(proposal, filter) ? proposal : undefined;
  }

  async approveScoped(id: string, filter: ProposalScopeFilter): Promise<LearningProposal> {
    await this.requireVisible(id, filter);
    return this.resolve(id, "approved");
  }

  async rejectScoped(id: string, filter: ProposalScopeFilter): Promise<LearningProposal> {
    await this.requireVisible(id, filter);
    return this.resolve(id, "rejected");
  }

  async approve(id: string): Promise<LearningProposal> {
    return this.resolve(id, "approved");
  }

  async reject(id: string): Promise<LearningProposal> {
    return this.resolve(id, "rejected");
  }

  async reopen(id: string): Promise<LearningProposal> {
    const reopened = await this.deps.store.reopen(id);
    if (reopened === undefined) {
      throw new ConflictError(`Proposal ${id} is not approved and cannot be reopened.`);
    }
    return reopened;
  }

  async markApplied(id: string, appliedRevisionId?: string): Promise<LearningProposal> {
    const proposal = await this.deps.store.getById(id);
    if (proposal === undefined) {
      throw new NotFoundError("proposal", id);
    }
    const resolved = await this.deps.store.markApplied(
      id,
      this.deps.clock.now().toISOString(),
      appliedRevisionId,
    );
    if (resolved === undefined) {
      throw new NotFoundError("proposal", id);
    }
    return resolved;
  }

  private async requireVisible(id: string, filter: ProposalScopeFilter): Promise<LearningProposal> {
    const proposal = await this.getScoped(id, filter);
    if (proposal === undefined) {
      throw new NotFoundError("proposal", id);
    }
    return proposal;
  }

  private async resolve(id: string, status: "approved" | "rejected"): Promise<LearningProposal> {
    const proposal = await this.deps.store.getById(id);
    if (proposal === undefined) {
      throw new NotFoundError("proposal", id);
    }
    if (proposal.status !== "pending") {
      throw new ConflictError(`Proposal ${id} is already ${proposal.status}.`);
    }
    const updated = await this.deps.store.updateStatus(
      id,
      status,
      this.deps.clock.now().toISOString(),
    );
    if (updated === undefined) {
      throw new NotFoundError("proposal", id);
    }
    return updated;
  }
}
