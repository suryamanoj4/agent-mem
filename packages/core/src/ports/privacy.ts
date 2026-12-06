export type PrivacyAction = "allow" | "redact" | "block";

export interface PrivacyResult {
  readonly action: PrivacyAction;
  readonly text: string;
  readonly reasons: readonly string[];
}

export interface PrivacyPolicy {
  inspect(input: string): PrivacyResult;
}
