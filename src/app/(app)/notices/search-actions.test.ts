import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ searchNotices: vi.fn(), getNoticeById: vi.fn() }));
vi.mock("@/lib/supabase/auth", () => ({ getCurrentUserId: async () => "user-1" }));
vi.mock("@/lib/queries/notices", () => mocks);

import { getLinkedNoticeAction, searchNoticesAction } from "./search-actions";

const id = "00000000-0000-4000-8000-000000000001";
beforeEach(() => { vi.spyOn(console, "error").mockImplementation(() => {}); });

describe("searchNoticesAction", () => {
  it("rejects invalid input without querying", async () => {
    await expect(searchNoticesAction({ query: "x".repeat(101) })).resolves.toEqual({ ok: false, reason: "invalid" });
    await expect(searchNoticesAction({ cursor: { createdAt: "now", id } })).resolves.toEqual({ ok: false, reason: "invalid" });
    expect(mocks.searchNotices).not.toHaveBeenCalled();
  });

  it("passes validated conditions and reports failures instead of an empty page", async () => {
    mocks.searchNotices.mockResolvedValueOnce({ notices: [], total: 0, nextCursor: null });
    await expect(searchNoticesAction({ query: "合宿", filters: { deadline: "ended" } })).resolves.toEqual({
      ok: true, page: { notices: [], total: 0, nextCursor: null },
    });
    expect(mocks.searchNotices).toHaveBeenCalledWith("user-1", expect.objectContaining({ tokens: ["合宿"] }));
    mocks.searchNotices.mockRejectedValueOnce(new Error("down"));
    await expect(searchNoticesAction({ query: "合宿" })).resolves.toEqual({ ok: false, reason: "failed" });
  });
});

describe("getLinkedNoticeAction", () => {
  it("opens an older notice, says when it is gone, and reports failures", async () => {
    mocks.getNoticeById.mockResolvedValueOnce({ id });
    await expect(getLinkedNoticeAction(id)).resolves.toEqual({ ok: true, notice: { id } });
    mocks.getNoticeById.mockResolvedValueOnce(null);
    await expect(getLinkedNoticeAction(id)).resolves.toEqual({ ok: true, notice: null });
    mocks.getNoticeById.mockRejectedValueOnce(new Error("down"));
    await expect(getLinkedNoticeAction(id)).resolves.toEqual({ ok: false, reason: "failed" });
    await expect(getLinkedNoticeAction("../etc")).resolves.toEqual({ ok: false, reason: "invalid" });
  });
});
