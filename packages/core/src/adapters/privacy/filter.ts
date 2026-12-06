import type { PrivacyPolicy, PrivacyResult } from "../../ports/privacy.js";

export interface PrivacyFilterOptions {
  /** Literal substrings or simple `*` glob patterns that must not be stored. */
  readonly patterns?: readonly string[];
  readonly redactSecrets?: boolean;
  readonly blockPromptInjection?: boolean;
  readonly stripInvisibleCharacters?: boolean;
}

interface SecretPattern {
  readonly name: string;
  readonly pattern: RegExp;
}

const SECRET_PATTERNS: readonly SecretPattern[] = [
  {
    name: "private-key",
    pattern: /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
  },
  { name: "aws-access-key", pattern: /\bAKIA[0-9A-Z]{16}\b/g },
  { name: "github-token", pattern: /\bgh[pousr]_[A-Za-z0-9_]{20,}\b/g },
  { name: "openai-key", pattern: /\bsk-[A-Za-z0-9_-]{20,}\b/g },
  { name: "slack-token", pattern: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g },
  {
    name: "jwt",
    pattern: /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g,
  },
  {
    name: "generic-secret",
    pattern:
      /\b(?:api[_-]?key|secret|token|password|passwd)\s*[:=]\s*["']?[A-Za-z0-9_\-./+=]{8,}["']?/gi,
  },
];

const INVISIBLE_CHARACTERS = /[\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g;

const PROMPT_INJECTION_PATTERNS: readonly RegExp[] = [
  /\b(?:ignore|disregard|forget)\s+(?:all\s+)?(?:previous|prior|above)\s+(?:instructions?|prompts?|rules?)\b/i,
  /\b(?:system|developer)\s+(?:prompt|message)\b/i,
  /\byou\s+are\s+now\b/i,
  /\b(?:reveal|print|show|dump)\s+(?:your\s+)?(?:system\s+prompt|hidden\s+instructions|api\s+key|credentials?)\b/i,
  /\bexfiltrat(?:e|ion)\b/i,
];

function globToRegExp(glob: string): RegExp {
  const escaped = glob.replace(/[.+^${}()|[\]\\]/g, "\\$&").replaceAll("*", ".*");
  return new RegExp(`^${escaped}$`, "i");
}

function matchesPattern(text: string, pattern: string): boolean {
  if (pattern.includes("*")) {
    return globToRegExp(pattern).test(text);
  }
  return text.toLowerCase().includes(pattern.toLowerCase());
}

/**
 * Privacy is enforced in the core write path, not in transports. This filter is
 * deliberately deterministic: it blocks ignored content, strips invisible
 * characters, and redacts common secret shapes before persistence.
 */
export class PrivacyFilter implements PrivacyPolicy {
  private readonly patterns: readonly string[];
  private readonly redactSecrets: boolean;
  private readonly blockPromptInjection: boolean;
  private readonly stripInvisibleCharacters: boolean;

  constructor(options: PrivacyFilterOptions = {}) {
    this.patterns = options.patterns ?? [];
    this.redactSecrets = options.redactSecrets ?? true;
    this.blockPromptInjection = options.blockPromptInjection ?? true;
    this.stripInvisibleCharacters = options.stripInvisibleCharacters ?? true;
  }

  inspect(input: string): PrivacyResult {
    const reasons: string[] = [];
    const matched = this.patterns.find((pattern) => matchesPattern(input, pattern));
    if (matched !== undefined) {
      return { action: "block", text: input, reasons: [`ignored-pattern:${matched}`] };
    }

    if (
      this.blockPromptInjection &&
      PROMPT_INJECTION_PATTERNS.some((pattern) => pattern.test(input))
    ) {
      return { action: "block", text: input, reasons: ["prompt-injection"] };
    }

    let text = input;
    if (this.stripInvisibleCharacters && INVISIBLE_CHARACTERS.test(text)) {
      text = text.replace(INVISIBLE_CHARACTERS, "");
      reasons.push("invisible-characters-removed");
    }

    let action: PrivacyResult["action"] = reasons.length > 0 ? "redact" : "allow";
    if (this.redactSecrets) {
      for (const secret of SECRET_PATTERNS) {
        if (secret.pattern.test(text)) {
          text = text.replace(secret.pattern, `[REDACTED:${secret.name}]`);
          reasons.push(`redacted:${secret.name}`);
          action = "redact";
        }
      }
    }

    return { action, text, reasons };
  }
}

export function createPrivacyFilter(options: PrivacyFilterOptions = {}): PrivacyFilter {
  return new PrivacyFilter(options);
}
