import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { SHEET_TIMELINE_CUTOFF } from "./internal";

const mocks = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ rpc: mocks.rpc }) }));
import { getRecentHashtags } from "./search";

const migration = (name: string) =>
  readFileSync(new URL(`../../../supabase/migrations/${name}`, import.meta.url), "utf8").replace(/\s+/g, " ");
const hashtags = migration("20261216030000_recent_hashtags.sql");
const search = migration("20261026050000_search_feed_tag_boundary.sql");

describe("recent_hashtags visibility", () => {
  it("runs with the caller's RLS and is not callable anonymously", () => {
    expect(hashtags).toContain("LANGUAGE sql STABLE SECURITY INVOKER SET search_path TO ''");
    expect(hashtags).not.toContain("SECURITY DEFINER");
    expect(hashtags).toContain("REVOKE ALL ON FUNCTION public.recent_hashtags(integer) FROM PUBLIC, anon;");
  });

  it("counts only posts the timeline and search show", () => {
    // Same conditions as search_feed (and getFeed's PostgREST filters).
    for (const condition of [
      "t.expires_at IS NULL OR t.expires_at > now()",
      "public.record_has_content(r)",
    ]) {
      expect(search).toContain(condition);
      expect(hashtags).toContain(condition);
    }
    expect(search).toContain("r.recorded_date <= today.d");
    expect(hashtags).toContain("r.recorded_date <= (now() AT TIME ZONE 'Asia/Tokyo')::date");
    expect(search).toContain(`(NOT r.from_sheet OR (r.recorded_date < today.d AND r.recorded_date >= DATE '${SHEET_TIMELINE_CUTOFF}'))`);
    expect(hashtags).toContain(
      `(NOT r.from_sheet OR (r.recorded_date < (now() AT TIME ZONE 'Asia/Tokyo')::date AND r.recorded_date >= DATE '${SHEET_TIMELINE_CUTOFF}'))`,
    );
  });

  it("counts replies only under a visible post, and only the searched record fields", () => {
    expect(hashtags).toContain("WHEN 'tweet' THEN EXISTS (SELECT 1 FROM visible_tweets v WHERE v.id = c.target_id)");
    expect(hashtags).toContain("WHEN 'record' THEN EXISTS (SELECT 1 FROM visible_records v WHERE v.id = c.target_id)");
    expect(hashtags).toContain("ELSE false END");
    // Tweets and records reach the count only through the visible_* CTEs.
    expect(hashtags.match(/FROM public\.tweets/g)).toHaveLength(1);
    expect(hashtags.match(/FROM public\.practice_records/g)).toHaveLength(1);
    expect(hashtags).toContain("concat_ws(' ', r.memo, r.menu_text, r.focus_text, r.result_text, r.strength_text)");
  });
});

describe("getRecentHashtags", () => {
  beforeEach(() => mocks.rpc.mockReset());

  it("asks the database for the ranked tags and keeps only well-formed rows", async () => {
    mocks.rpc.mockResolvedValue({ data: [
      { tag: "朝練", uses: 3, score: 2.5 },
      { tag: "", uses: 1, score: 1 },
      { tag: "夕練", uses: 1, score: Number.NaN },
    ], error: null });
    await expect(getRecentHashtags("me")).resolves.toEqual([{ tag: "朝練", count: 3, score: 2.5 }]);
    expect(mocks.rpc).toHaveBeenCalledWith("recent_hashtags", { p_limit: 50 });
  });

  it("reports a failure instead of returning no tags", async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: { message: "boom" } });
    await expect(getRecentHashtags("me")).rejects.toThrow("Failed to load hashtags: boom");
  });
});
