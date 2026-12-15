import { beforeEach, describe, expect, it, vi } from "vitest";

type Response = { data: unknown; error: unknown; count?: number | null };
const db = vi.hoisted(() => ({
  responses: {} as Record<string, Response>,
  calls: [] as { target: string; method: string; args: unknown[] }[],
}));

function builder(target: string) {
  let range: [number, number] | null = null;
  let single = false;
  const chain: Record<string, unknown> = {};
  for (const method of ["select", "eq", "in", "order", "limit", "is", "or"]) {
    chain[method] = (...args: unknown[]) => { db.calls.push({ target, method, args }); return chain; };
  }
  chain.range = (from: number, to: number) => { db.calls.push({ target, method: "range", args: [from, to] }); range = [from, to]; return chain; };
  chain.maybeSingle = () => { single = true; return chain; };
  chain.then = (resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) => {
    const response = db.responses[target] ?? { data: single ? null : [], error: null };
    const data = range && Array.isArray(response.data) ? response.data.slice(range[0], range[1] + 1) : response.data;
    return Promise.resolve({ ...response, data }).then(resolve, reject);
  };
  return chain;
}

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: (table: string) => { db.calls.push({ target: table, method: "from", args: [] }); return builder(table); },
    rpc: (name: string, ...args: unknown[]) => { db.calls.push({ target: name, method: "rpc", args }); return builder(name); },
  }),
}));

import { getHomeNotices, getNoticeById, getNotices, searchNotices } from "./notices";
import { FIRST_NOTICE_PAGE } from "@/lib/notice-search";

const unavailable = { message: "unavailable" };
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const notice = (n: number) => ({ id: id(n), title: `t${n}`, content: "", created_at: `2026-01-01T00:00:${String(60 - n).padStart(2, "0")}.5+00:00` });

beforeEach(() => { db.responses = {}; db.calls = []; });

describe("searchNotices", () => {
  it("searches in the database with one extra row to know whether more pages exist", async () => {
    db.responses.search_notices = { data: [notice(1), notice(2), notice(3)], error: null, count: 250 };
    const page = await searchNotices("me", {
      tokens: ["合宿"],
      filters: { categories: ["fee"], deadline: "open", acknowledgement: "unacknowledged" },
      cursor: null,
      limit: 2,
    });
    const rpc = db.calls.find((call) => call.method === "rpc");
    expect(rpc?.args).toEqual([
      {
        p_tokens: ["合宿"], p_categories: ["fee"], p_deadline: "open", p_acknowledgement: "unacknowledged",
        p_before_created_at: null, p_before_id: null,
      },
      { count: "exact" },
    ]);
    expect(db.calls).toContainEqual({ target: "search_notices", method: "limit", args: [3] });
    expect(page.notices.map((item) => item.id)).toEqual([id(1), id(2)]);
    expect(page.total).toBe(250);
    expect(page.nextCursor).toEqual({ createdAt: notice(2).created_at, id: id(2) });
  });

  it("continues after the cursor without recounting and ends when no extra row comes back", async () => {
    db.responses.search_notices = { data: [notice(3)], error: null, count: null };
    const cursor = { createdAt: notice(2).created_at, id: id(2) };
    const page = await searchNotices("me", { ...FIRST_NOTICE_PAGE, cursor, limit: 2 });
    const rpc = db.calls.find((call) => call.method === "rpc");
    expect(rpc?.args).toEqual([expect.objectContaining({ p_before_created_at: cursor.createdAt, p_before_id: cursor.id }), undefined]);
    expect(page).toMatchObject({ total: null, nextCursor: null });
    expect(page.notices).toHaveLength(1);
  });

  it("does not turn a failed search or a missing count into an empty list", async () => {
    db.responses.search_notices = { data: null, error: unavailable };
    await expect(getNotices("me")).rejects.toEqual(unavailable);
    db.responses.search_notices = { data: [], error: null, count: null };
    await expect(getNotices("me")).rejects.toThrow("件数");
    db.responses.search_notices = { data: [], error: null, count: 0 };
    await expect(getNotices("me")).resolves.toEqual({ notices: [], total: 0, nextCursor: null });
  });

  it("reads reactions for every row even past the database row limit", async () => {
    db.responses.search_notices = { data: [notice(1)], error: null, count: 1 };
    const reactions = Array.from({ length: 1500 }, (_, index) => ({
      notice_id: id(1), user_id: index === 1400 ? "me" : `u${index}`, reaction: "ack",
    }));
    db.responses.notice_reactions = { data: reactions, error: null };
    const page = await getNotices("me");
    expect(page.notices[0].reaction_counts.ack).toBe(1500);
    expect(page.notices[0].my_reactions).toEqual(["ack"]);
    expect(db.calls.filter((call) => call.target === "notice_reactions" && call.method === "range")).toHaveLength(2);
    // 本人の確認は表示中のお知らせに絞って読む
    expect(db.calls).toContainEqual({ target: "notice_reactions", method: "in", args: ["notice_id", [id(1)]] });
  });
});

describe("getNoticeById", () => {
  it("returns an old notice that is not on the first page", async () => {
    db.responses.notices = { data: notice(99), error: null };
    await expect(getNoticeById("me", id(99))).resolves.toMatchObject({ id: id(99), my_reactions: [] });
  });
  it("keeps a deleted or hidden notice (null) distinct from a failure", async () => {
    db.responses.notices = { data: null, error: null };
    await expect(getNoticeById("me", id(99))).resolves.toBeNull();
    db.responses.notices = { data: null, error: unavailable };
    await expect(getNoticeById("me", id(99))).rejects.toEqual(unavailable);
  });
});

describe("getHomeNotices", () => {
  it("lets the database pick home notices instead of reading all history rows", async () => {
    db.responses.get_home_notices = { data: [notice(1)], error: null };
    const notices = await getHomeNotices("me");
    expect(notices.map((item) => item.id)).toEqual([id(1)]);
    const tables = db.calls.filter((call) => call.method === "from").map((call) => call.target);
    expect(tables).toEqual(["notice_reactions"]);
    expect(tables).not.toContain("notice_dismissals");
  });
  it("rejects a failed home query", async () => {
    db.responses.get_home_notices = { data: null, error: unavailable };
    await expect(getHomeNotices("me")).rejects.toEqual(unavailable);
  });
});
