import { beforeEach, describe, expect, it, vi } from "vitest";
import { clearPostDraft, listPostDrafts, postDraftKey, readPostDraft, writePostDraft } from "./post-drafts";

const store = new Map<string, string>();

beforeEach(() => {
  store.clear();
  vi.stubGlobal("window", {
    localStorage: {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => { store.set(key, value); },
      removeItem: (key: string) => { store.delete(key); },
      get length() { return store.size; },
      key: (index: number) => [...store.keys()][index] ?? null,
    },
  });
});

describe("post drafts on this device", () => {
  it("keeps a draft per member and kind, and reads it back", () => {
    writePostDraft("tweet", "member-a", { content: "書きかけ" }, 1000);
    writePostDraft("record", "member-a", { memo: "記録" }, 1000);
    expect(readPostDraft("tweet", "member-a", 2000)).toEqual({ savedAt: 1000, values: { content: "書きかけ" } });
    expect(readPostDraft("record", "member-a", 2000)?.values).toEqual({ memo: "記録" });
    // Another member on the same device does not see it.
    expect(readPostDraft("tweet", "member-b", 2000)).toBeNull();
    expect(readPostDraft("story", "member-a", 2000)).toBeNull();
  });

  it("clears a draft and drops ones older than two weeks", () => {
    writePostDraft("tweet", "member-a", { content: "古い" }, 0);
    expect(readPostDraft("tweet", "member-a", 61 * 86_400_000)).toBeNull();
    expect(store.has(postDraftKey("tweet", "member-a"))).toBe(false);
    writePostDraft("tweet", "member-a", { content: "新しい" }, 0);
    clearPostDraft("tweet", "member-a");
    expect(readPostDraft("tweet", "member-a", 1)).toBeNull();
  });

  it("does nothing without a member or when storage is unusable", () => {
    writePostDraft("tweet", null, { content: "x" });
    expect(store.size).toBe(0);
    store.set(postDraftKey("tweet", "member-a"), "{broken");
    expect(readPostDraft("tweet", "member-a")).toBeNull();
    vi.stubGlobal("window", { localStorage: { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("full"); }, removeItem: () => { throw new Error("blocked"); } } });
    expect(() => writePostDraft("tweet", "member-a", { content: "x" })).not.toThrow();
    expect(readPostDraft("tweet", "member-a")).toBeNull();
    expect(() => clearPostDraft("tweet", "member-a")).not.toThrow();
  });

  it("keeps practice record drafts per day and lists them newest first", () => {
    const dateOf = (values: { date: string; memo: string }) => values.date;
    writePostDraft("record", "member-a", { date: "2026-12-08", memo: "8日" }, 1000, "2026-12-08");
    writePostDraft("record", "member-a", { date: "2026-12-09", memo: "9日" }, 2000, "2026-12-09");
    writePostDraft("record", "member-b", { date: "2026-12-09", memo: "別の人" }, 3000, "2026-12-09");
    expect(readPostDraft("record", "member-a", 2500, "2026-12-08")?.values).toEqual({ date: "2026-12-08", memo: "8日" });
    expect(listPostDrafts("record", "member-a", dateOf, 2500).map((draft) => [draft.slot, draft.values.memo]))
      .toEqual([["2026-12-09", "9日"], ["2026-12-08", "8日"]]);
    // Clearing one day leaves the others.
    clearPostDraft("record", "member-a", "2026-12-09");
    expect(listPostDrafts("record", "member-a", dateOf, 2500).map((draft) => draft.slot)).toEqual(["2026-12-08"]);
    // Old ones expire per day too.
    expect(listPostDrafts("record", "member-a", dateOf, 1000 + 61 * 86_400_000)).toEqual([]);
  });

  it("moves the earlier single record draft to its own day", () => {
    const dateOf = (values: { date: string; memo: string }) => values.date;
    writePostDraft("record", "member-a", { date: "2026-12-07", memo: "以前の下書き" }, 1000);
    writePostDraft("record", "member-a", { date: "2026-12-07", memo: "古い日別" }, 500, "2026-12-07");
    expect(listPostDrafts("record", "member-a", dateOf, 2000).map((draft) => [draft.slot, draft.values.memo]))
      .toEqual([["2026-12-07", "以前の下書き"]]);
    expect(store.has(postDraftKey("record", "member-a"))).toBe(false);
    // A newer per-day draft is not replaced by the older single one.
    writePostDraft("record", "member-a", { date: "2026-12-07", memo: "古い1件" }, 100);
    expect(listPostDrafts("record", "member-a", dateOf, 2000)[0].values.memo).toBe("以前の下書き");
  });
});
