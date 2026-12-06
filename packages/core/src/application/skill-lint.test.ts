import { describe, expect, it } from "vitest";
import { lintSkillContent } from "./skill-lint.js";

describe("skill lint", () => {
  it("accepts a focused skill with standard sections", () => {
    const result = lintSkillContent(
      [
        "---",
        "name: release",
        "description: Verify a release before publishing.",
        "---",
        "",
        "## When to Use",
        "",
        "Use this before publishing.",
        "",
        "## Procedure",
        "",
        "Run the checks.",
        "",
        "## Verification",
        "",
        "Confirm the publish succeeded.",
      ].join("\n"),
    );

    expect(result.valid).toBe(true);
    expect(result.issues).toEqual([]);
  });

  it("warns about missing frontmatter and sections without blocking the write", () => {
    const result = lintSkillContent("# Quick note\n\nJust do the thing.");

    expect(result.valid).toBe(true);
    expect(result.issues.map((issue) => issue.code)).toEqual(
      expect.arrayContaining(["missing-frontmatter", "missing-sections"]),
    );
  });

  it("warns about unfinished and oversized skills", () => {
    const body = `## Procedure\n\n${"x".repeat(20_100)}\n\nTODO: add verification`;
    const result = lintSkillContent(body);

    expect(result.valid).toBe(true);
    expect(result.issues.map((issue) => issue.code)).toEqual(
      expect.arrayContaining(["oversized-body", "unfinished-content"]),
    );
  });

  it("treats empty content as an error", () => {
    const result = lintSkillContent("   ");

    expect(result.valid).toBe(false);
    expect(result.issues[0]?.code).toBe("empty");
  });

  it("warns about a long description", () => {
    const result = lintSkillContent(
      ["---", "name: verbose", `description: ${"x".repeat(201)}`, "---"].join("\n"),
    );

    expect(result.issues.map((issue) => issue.code)).toContain("long-description");
  });
});
