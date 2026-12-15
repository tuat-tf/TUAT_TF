import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({ result: { data: [] as unknown, error: null as unknown }, queue: [] as { data: unknown; error: unknown }[], calls: [] as unknown[][] }));
vi.mock("@/lib/supabase/auth", () => ({ getCurrentUserId: async () => "user-1" }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: () => {
      const chain: Record<string, unknown> = {};
      for (const method of ["update", "delete", "eq", "lte", "select"]) {
        chain[method] = (...args: unknown[]) => { db.calls.push([method, ...args]); return chain; };
      }
      chain.then = (resolve: (value: unknown) => unknown) => Promise.resolve(db.queue.shift() ?? db.result).then(resolve);
      return chain;
    },
  }),
}));

import { deleteNotification, markNotificationAsRead, markNotificationsReadThrough } from "./actions";

const id = "00000000-0000-4000-8000-000000000001";
beforeEach(() => { db.calls = []; db.queue = []; db.result = { data: [{ id }], error: null }; });

describe("notification actions", () => {
  it("reports a rejected delete instead of claiming success", async () => {
    db.result = { data: null, error: { code: "42501" } };
    await expect(deleteNotification(id)).resolves.toEqual({ ok: false });
  });

  it("distinguishes an already removed notification from a deleted one", async () => {
    await expect(deleteNotification(id)).resolves.toEqual({ ok: true });
    db.result = { data: [], error: null };
    await expect(deleteNotification(id)).resolves.toEqual({ ok: true, notFound: true });
  });

  it("does not report success when nothing was deleted but the notification remains or cannot be checked", async () => {
    // 削除は0件、読み直すと残っている
    db.queue = [{ data: [], error: null }, { data: [{ id }], error: null }];
    await expect(deleteNotification(id)).resolves.toEqual({ ok: false, remains: true });
    // 削除は0件、読み直しも失敗
    db.queue = [{ data: [], error: null }, { data: null, error: { message: "timeout" } }];
    await expect(deleteNotification(id)).resolves.toEqual({ ok: false });
  });

  it("limits every change to the signed-in user's own rows", async () => {
    await markNotificationAsRead(id);
    expect(db.calls).toContainEqual(["eq", "user_id", "user-1"]);
  });

  it("marks only notifications created up to the newest one on screen", async () => {
    await expect(markNotificationsReadThrough("2026-12-16T10:00:00+09:00")).resolves.toEqual({ ok: true });
    expect(db.calls).toContainEqual(["lte", "created_at", "2026-12-16T10:00:00+09:00"]);
    db.result = { data: null, error: { message: "timeout" } };
    await expect(markNotificationsReadThrough("2026-12-16T10:00:00+09:00")).resolves.toEqual({ ok: false });
  });

  it("rejects malformed input before touching the database", async () => {
    await expect(deleteNotification("1 or 1=1")).resolves.toEqual({ ok: false });
    await expect(markNotificationsReadThrough("not a date")).resolves.toEqual({ ok: false });
    expect(db.calls).toEqual([]);
  });
});
