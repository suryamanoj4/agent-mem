export type CairnErrorCode =
  | "validation"
  | "privacy_blocked"
  | "budget_exceeded"
  | "not_found"
  | "conflict"
  | "locked"
  | "unsupported";

export class CairnError extends Error {
  constructor(
    readonly code: CairnErrorCode,
    message: string,
    readonly details: Readonly<Record<string, unknown>> = {},
  ) {
    super(message);
    this.name = "CairnError";
  }
}

export class ValidationError extends CairnError {
  constructor(message: string, details: Readonly<Record<string, unknown>> = {}) {
    super("validation", message, details);
    this.name = "ValidationError";
  }
}

export class PrivacyBlockedError extends CairnError {
  constructor(reasons: readonly string[]) {
    super("privacy_blocked", `Content is blocked by privacy policy: ${reasons.join(", ")}`, {
      reasons,
    });
    this.name = "PrivacyBlockedError";
  }
}

export class BudgetExceededError extends CairnError {
  constructor(
    readonly scope: string,
    readonly used: number,
    readonly limit: number,
    readonly incoming: number,
  ) {
    super(
      "budget_exceeded",
      `Memory budget exceeded for ${scope}: ${used}+${incoming} > ${limit} chars`,
      { scope, used, limit, incoming },
    );
    this.name = "BudgetExceededError";
  }
}

export class NotFoundError extends CairnError {
  constructor(entity: string, id: string) {
    super("not_found", `${entity} not found: ${id}`, { entity, id });
    this.name = "NotFoundError";
  }
}

export class ConflictError extends CairnError {
  constructor(message: string, details: Readonly<Record<string, unknown>> = {}) {
    super("conflict", message, details);
    this.name = "ConflictError";
  }
}

export class LockedError extends CairnError {
  constructor(scopeKey: string, path: string, owner: string) {
    super("locked", `Path is locked by ${owner}: ${scopeKey}/${path}`, {
      scopeKey,
      path,
      owner,
    });
    this.name = "LockedError";
  }
}
