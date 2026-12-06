import { describe, expect, it } from "vitest";
import { MEMORY_SCOPE_PRECEDENCE, memoryScopeRank } from "./domain/memory.js";

describe("memory scope precedence", () => {
  it("orders user memory ahead of project and global memory", () => {
    expect(memoryScopeRank("user")).toBeLessThan(memoryScopeRank("project"));
    expect(memoryScopeRank("project")).toBeLessThan(memoryScopeRank("global"));
    expect(memoryScopeRank("global")).toBeLessThan(memoryScopeRank("workstream"));
  });

  it("keeps every scope in the precedence list", () => {
    expect(MEMORY_SCOPE_PRECEDENCE).toHaveLength(4);
  });
});
