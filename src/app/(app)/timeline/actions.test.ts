import { beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ getFeed: vi.fn(async () => []), searchFeed: vi.fn(async () => ({ items: [], next: null })) }));
vi.mock("@/lib/queries", () => ({ getFeed: mocks.getFeed, searchFeed: mocks.searchFeed, getRecentHashtags: vi.fn() }));
vi.mock("@/lib/supabase/auth", () => ({ getCurrentProfile: async () => ({ id: "user-1" }), getCurrentUserId: async () => "user-1" }));

import { loadFeed, searchTimeline } from "./actions";

const id = "00000000-0000-4000-8000-000000000001";
beforeEach(() => { mocks.getFeed.mockClear(); mocks.searchFeed.mockClear(); });

it("passes well-formed cursors and clamps the page size", async () => {
  await loadFeed({ tweet: { createdAt: "2026-12-16T01:02:03.123456+00:00", id } }, 10_000);
  expect(mocks.getFeed).toHaveBeenCalledWith("user-1", 50, { record: undefined, tweet: { createdAt: "2026-12-16T01:02:03.123456+00:00", id } });
});

it("drops cursors that could add conditions to the database filter", async () => {
  await loadFeed({ record: { createdAt: "2026-12-16T00:00:00Z,author_id.eq.someone", id } }, 30);
  expect(mocks.getFeed).toHaveBeenCalledWith("user-1", 30, { record: undefined, tweet: undefined });
  await searchTimeline("走", { createdAt: "2026-12-16T00:00:00Z", id: "x),or(id.gt.0" });
  expect(mocks.searchFeed).toHaveBeenCalledWith("走", null);
});
