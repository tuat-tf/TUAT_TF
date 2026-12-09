import { describe, expect, it } from "vitest";
import { hasCustomRecordContent, keepSavedWhereBlank } from "@/lib/record-content";

describe("hasCustomRecordContent", () => {
  it.each([null, undefined, "", " \n", 0, "0", " 0.00 ", "-0", "+00.0"])("ignores blank/zero placeholder %s", (value) => {
    expect(hasCustomRecordContent(value)).toBe(false);
  });
  it.each(["休養", "0から再開", "10", 0.01, -1, "独り言"])("keeps real content %s", (value) => {
    expect(hasCustomRecordContent(value)).toBe(true);
  });
});

describe("keepSavedWhereBlank", () => {
  it("keeps saved distances and custom values that the form left blank", () => {
    const saved = { dist_low: 12, memo: "old", condition: "good", custom: { a: "x", b: "y" } };
    expect(keepSavedWhereBlank({ dist_low: 0, memo: "new", condition: null, custom: { a: "", b: "z" } }, saved))
      .toEqual({ dist_low: 12, memo: "new", condition: "good", custom: { a: "x", b: "z" } });
  });
});
