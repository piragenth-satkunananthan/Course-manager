// Search rules (#56): words, escaping, where results open, and the Note snippet.
import { describe, expect, it } from "vitest";
import { likePattern, resultHref, searchWords, snippet } from "@/server/domain/search";

describe("search rules", () => {
  it("splits into at most 5 words and escapes %, _ and \\", () => {
    expect(searchWords("  data   structures a b c d e ")).toEqual(["data", "structures", "a", "b", "c"]);
    expect(likePattern("50%_a\\b")).toBe("%50\\%\\_a\\\\b%");
  });

  it("opens each result in the place it can be seen", () => {
    const base = { id: "i1", courseId: "c1", archived: false };
    expect(resultHref({ ...base, type: "assignment", status: "todo" })).toBe("/assignments?course=c1#assignment-i1");
    expect(resultHref({ ...base, type: "assignment", status: "in_progress" })).toBe("/assignments?course=c1#assignment-i1");
    expect(resultHref({ ...base, type: "assignment", status: "submitted" })).toBe("/assignments?status=submitted&course=c1#assignment-i1");
    expect(resultHref({ ...base, type: "exam" })).toBe("/exams?course=c1#exam-i1");
    expect(resultHref({ ...base, type: "exam", archived: true })).toBe("/courses/c1");
    expect(resultHref({ ...base, type: "assignment", status: "submitted", archived: true })).toBe("/courses/c1");
  });

  it("cuts about 120 characters around the first match", () => {
    const text = `${"a".repeat(200)} rotations ${"b".repeat(200)}`;
    const s = snippet(text, ["ROTATIONS"]);
    expect(s).toMatch(/^….*rotations.*…$/);
    expect(s.length).toBeLessThanOrEqual(122);
    expect(snippet("short text", ["text"])).toBe("short text");
  });
});
