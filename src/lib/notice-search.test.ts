import { describe, expect, it } from "vitest";
import { NOTICE_PAGE_SIZE, noticeLinkTarget, parseNoticeSearchInput } from "./notice-search";

const id = "00000000-0000-4000-8000-000000000001";
const cursor = { createdAt: "2026-01-02T03:04:05.123456+00:00", id };

describe("parseNoticeSearchInput", () => {
  it("normalizes the query and fills defaults", () => {
    expect(parseNoticeSearchInput({ query: " ＡＢＣ  abc 合宿 " })).toEqual({
      tokens: ["abc", "合宿"],
      filters: { categories: [], deadline: "all", acknowledgement: "all" },
      cursor: null,
      limit: NOTICE_PAGE_SIZE,
    });
  });

  it("keeps filters and a valid cursor", () => {
    expect(parseNoticeSearchInput({
      query: "",
      filters: { categories: ["fee", "fee", "entry"], deadline: "open", acknowledgement: "unacknowledged" },
      cursor,
      limit: 10,
    })).toEqual({
      tokens: [],
      filters: { categories: ["fee", "entry"], deadline: "open", acknowledgement: "unacknowledged" },
      cursor,
      limit: 10,
    });
  });

  it.each([
    ["non-object", "query"],
    ["too long query", { query: "a".repeat(101) }],
    ["too many words", { query: "a b c d e f g h i" }],
    ["query not a string", { query: 1 }],
    ["unknown category", { filters: { categories: ["important"] } }],
    ["prototype key as category", { filters: { categories: ["toString"] } }],
    ["unknown deadline", { filters: { deadline: "soon" } }],
    ["unknown acknowledgement", { filters: { acknowledgement: "maybe" } }],
    ["limit zero", { limit: 0 }],
    ["limit too large", { limit: 51 }],
    ["fractional limit", { limit: 1.5 }],
    ["cursor without id", { cursor: { createdAt: cursor.createdAt } }],
    ["cursor with bad id", { cursor: { createdAt: cursor.createdAt, id: "1; drop" } }],
    ["cursor with bad time", { cursor: { createdAt: "yesterday", id } }],
    ["cursor with long time", { cursor: { createdAt: `${cursor.createdAt}${" ".repeat(40)}`, id } }],
  ])("rejects %s", (_, input) => {
    expect(parseNoticeSearchInput(input)).toBeNull();
  });
});

describe("noticeLinkTarget", () => {
  it("uses the loaded notice when it is on the first page", () => {
    expect(noticeLinkTarget(id, [{ id }])).toBe("loaded");
  });
  it("asks the server for a notice older than the first page", () => {
    expect(noticeLinkTarget(id, [{ id: "00000000-0000-4000-8000-000000000002" }])).toBe("fetch");
  });
  it("reports a malformed link as missing without asking the server", () => {
    expect(noticeLinkTarget("not-a-notice", [])).toBe("missing");
  });
});
