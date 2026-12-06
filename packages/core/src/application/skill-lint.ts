export type SkillLintSeverity = "warning" | "error";

export interface SkillLintIssue {
  readonly code: string;
  readonly severity: SkillLintSeverity;
  readonly message: string;
}

export interface SkillLintResult {
  readonly issues: readonly SkillLintIssue[];
  readonly valid: boolean;
}

const FRONTMATTER = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/;
const DESCRIPTION_LINE = /^description:\s*(.+)$/m;
const NAME_LINE = /^name:\s*(.+)$/m;

export interface SkillFrontmatter {
  readonly name?: string;
  readonly description?: string;
}

function unquote(value: string | undefined): string | undefined {
  if (value === undefined) {
    return undefined;
  }
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    return undefined;
  }
  return trimmed.replace(/^["']|["']$/g, "");
}

/** Best-effort frontmatter reader for managed SKILL.md metadata. */
export function parseSkillFrontmatter(content: string): SkillFrontmatter {
  const frontmatter = content.match(FRONTMATTER);
  if (frontmatter === null) {
    return {};
  }
  const header = frontmatter[1] ?? "";
  const name = unquote(NAME_LINE.exec(header)?.[1]);
  const description = unquote(DESCRIPTION_LINE.exec(header)?.[1]);
  return {
    ...(name === undefined ? {} : { name }),
    ...(description === undefined ? {} : { description }),
  };
}

/**
 * Advisory lint for managed SKILL.md documents.
 *
 * This intentionally does not block writes for structural problems. A missing
 * frontmatter block or an unusual skill layout is a review warning, not a
 * correctness failure. Empty content is the only hard error, and the privacy
 * policy remains the authority for secrets and prompt injection.
 */
export function lintSkillContent(content: string): SkillLintResult {
  const issues: SkillLintIssue[] = [];
  if (content.trim().length === 0) {
    issues.push({
      code: "empty",
      severity: "error",
      message: "Skill content is empty.",
    });
    return { issues, valid: false };
  }

  const frontmatter = content.match(FRONTMATTER);
  if (frontmatter === null) {
    issues.push({
      code: "missing-frontmatter",
      severity: "warning",
      message: "Skill is missing the YAML frontmatter block.",
    });
  } else {
    const header = frontmatter[1] ?? "";
    if (!NAME_LINE.test(header)) {
      issues.push({
        code: "missing-name",
        severity: "warning",
        message: "Frontmatter should include a name field.",
      });
    }
    const description = DESCRIPTION_LINE.exec(header)?.[1]?.trim() ?? "";
    if (description.length === 0) {
      issues.push({
        code: "missing-description",
        severity: "warning",
        message: "Frontmatter should include a description field.",
      });
    } else if (description.length > 200) {
      issues.push({
        code: "long-description",
        severity: "warning",
        message: "Description is longer than 200 characters; keep it focused.",
      });
    }
  }

  const body = frontmatter === null ? content : content.slice(frontmatter[0].length);
  if (body.length > 20_000) {
    issues.push({
      code: "oversized-body",
      severity: "warning",
      message: "Skill body is larger than 20,000 characters; move detail into references.",
    });
  }
  if (!/^##\s+(when to use|procedure|verification|pitfalls)\b/im.test(body)) {
    issues.push({
      code: "missing-sections",
      severity: "warning",
      message: "Skill should include When to Use, Procedure, Pitfalls, or Verification sections.",
    });
  }
  if (/\b(TODO|TBD)\b/.test(body)) {
    issues.push({
      code: "unfinished-content",
      severity: "warning",
      message: "Skill contains TODO or TBD markers.",
    });
  }

  return {
    issues,
    valid: !issues.some((issue) => issue.severity === "error"),
  };
}
