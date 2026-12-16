import { describe, expect, it, vi } from "vitest";
import { type ScheduleDraft, baseOf, dbMenuDrafts, markRestored, persistDrafts, readStoredDrafts, restoreDrafts, schedulesForScope, sheetMenuDrafts } from "./monthly-planning";
import type { PracticeSchedule } from "@/types";

const schedule = (id: string, date: string, target_blocks: string[] = []) => ({ id, schedule_date: date, target_blocks }) as unknown as PracticeSchedule;

describe("monthly planning data", () => {
  it("keeps both block practices and the all-members practice with separate menus", () => {
    const rows = [schedule("all", "2026-12-01"), schedule("ml", "2026-12-01", ["middle_long"]), schedule("ml2", "2026-12-01", ["middle_long"]), schedule("short", "2026-12-02", ["short"])];
    expect(schedulesForScope(rows, "middle_long").map((row) => row.id)).toEqual(["ml", "ml2", "all"]);
    const menus = ["ml", "ml2", "all"].map((schedule_id) => ({ schedule_id, content: schedule_id })) as Parameters<typeof dbMenuDrafts>[0];
    expect(dbMenuDrafts(menus, schedulesForScope(rows, "middle_long"), [])).toMatchObject({
      "2026-12-01": { content: "ml" },
      "2026-12-01#ml2": { content: "ml2" },
      "2026-12-01#all": { content: "all" },
    });
    expect(schedulesForScope(rows, "all").map((row) => row.id)).toEqual(["all"]);
  });

  it("distinguishes an unread sheet month from a month without menus", () => {
    const rows = [schedule("s1", "2026-12-01")];
    expect(sheetMenuDrafts({ rows: [], loadedMonths: [] }, rows, 12)).toBeNull();
    expect(sheetMenuDrafts({ rows: [], loadedMonths: [12] }, rows, 12)).toEqual({});
  });

  it("drops device drafts that already match the saved value and keeps the saved id", () => {
    const loaded = { id: "s1", time: "17:00", venue: "", note: "" };
    const server: Record<string, ScheduleDraft> = { "2026-12-01": { ...loaded, base: baseOf(loaded) } };
    const local: Record<string, ScheduleDraft> = { "2026-12-01": { time: "17:00", venue: "", note: "" }, "2026-12-02": { base: "", time: "", venue: "", note: "new" } };
    const { drafts, restoredDates } = restoreDrafts(server, local);
    expect(restoredDates).toEqual(["2026-12-02"]);
    expect(drafts["2026-12-01"].id).toBe("s1");
    const edited = restoreDrafts(server, { "2026-12-01": { id: "s1", base: baseOf(loaded), time: "18:00", venue: "", note: "" } });
    expect(edited.drafts["2026-12-01"]).toMatchObject({ id: "s1", time: "18:00" });
  });

  it("removes the stored draft once nothing is pending and reports a full device", () => {
    const store = new Map<string, string>([["key", "old"]]);
    const storage = { getItem: (key: string) => store.get(key) ?? null, setItem: vi.fn((key: string, value: string) => { store.set(key, value); }), removeItem: vi.fn((key: string) => { store.delete(key); }) };
    expect(persistDrafts(storage, "key", "schedule", { "2026-12-01": { note: "a" } }, { "schedule:2026-12-01": "saved" })).toBe(true);
    expect(store.has("key")).toBe(false);
    storage.setItem.mockImplementationOnce(() => { throw new DOMException("full", "QuotaExceededError"); });
    expect(persistDrafts(storage, "key", "schedule", { "2026-12-01": { note: "a" } }, { "schedule:2026-12-01": "dirty" })).toBe(false);
  });

  it("restores unknown results as unknown, not as rows to save", () => {
    const stored = readStoredDrafts<{ note: string }>({ getItem: () => JSON.stringify({ schedules: { "2026-12-01": { note: "x" } }, unknown: ["2026-12-01"] }) }, "key", "schedules");
    expect(markRestored("schedule", Object.keys(stored.drafts), stored.unknownDates)({})).toEqual({ "schedule:2026-12-01": "unknown" });
    expect(readStoredDrafts({ getItem: () => "{broken" }, "key", "schedules")).toEqual({ drafts: {}, unknownDates: [], conflicts: {} });
  });

  it("keeps rows being sent on the device until confirmed, and brings them back as unknown", () => {
    const store = new Map<string, string>();
    const storage = { getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => { store.set(key, value); }, removeItem: (key: string) => { store.delete(key); } };
    const drafts = { "2026-12-01": { note: "saved" }, "2026-12-02": { note: "sending" }, "2026-12-03": { note: "not sent" } };
    const states = { "schedule:2026-12-01": "saved", "schedule:2026-12-02": "saving", "schedule:2026-12-03": "dirty" } as const;
    persistDrafts(storage, "key", "schedule", drafts, states);
    // アプリを閉じて開き直した
    const stored = readStoredDrafts<{ note: string }>(storage, "key", "schedules");
    expect(stored.drafts).toEqual({ "2026-12-02": { note: "sending" }, "2026-12-03": { note: "not sent" } });
    expect(markRestored("schedule", Object.keys(stored.drafts), stored.unknownDates)({})).toEqual({ "schedule:2026-12-02": "unknown", "schedule:2026-12-03": "dirty" });
    // 送信中の行が成功と確定したら、その行だけ端末から消える
    persistDrafts(storage, "key", "schedule", drafts, { ...states, "schedule:2026-12-02": "saved" });
    expect(readStoredDrafts<{ note: string }>(storage, "key", "schedules").drafts).toEqual({ "2026-12-03": { note: "not sent" } });
  });

  it("never moves a draft onto a different schedule or over someone else's update", () => {
    const a = { id: "a", time: "17:00", venue: "", note: "" };
    const b = { id: "b", time: "17:00", venue: "", note: "" };
    const draftForA: ScheduleDraft = { id: "a", base: baseOf(a), time: "18:00", venue: "", note: "" };
    // 予定Aが削除され、同じ日に予定Bが作られた
    const recreated = restoreDrafts({ "2026-12-01": { ...b, base: baseOf(b) } }, { "2026-12-01": draftForA });
    expect(recreated.drafts["2026-12-01"]).toMatchObject({ id: "b", time: "17:00" });
    expect(recreated.restoredDates).toEqual([]);
    expect(recreated.conflicts).toEqual({ "2026-12-01": draftForA });
    // 同じIDでも、他の人が内容を直した
    const changed = { ...a, note: "他の人の変更" };
    expect(restoreDrafts({ "2026-12-01": { ...changed, base: baseOf(changed) } }, { "2026-12-01": draftForA }).conflicts).toHaveProperty("2026-12-01");
    // 新規の下書きの日に、他の人が予定を作った
    const newDraft: ScheduleDraft = { base: "", time: "19:00", venue: "", note: "" };
    expect(restoreDrafts({ "2026-12-01": { ...b, base: baseOf(b) } }, { "2026-12-01": newDraft }).conflicts).toEqual({ "2026-12-01": newDraft });
    // 削除された
    expect(restoreDrafts({}, { "2026-12-01": draftForA }).conflicts).toHaveProperty("2026-12-01");
  });

  it("treats old drafts without a base as unconfirmed unless they are new input on an empty day", () => {
    const b = { id: "b", time: "17:00", venue: "", note: "" };
    const oldWithId: ScheduleDraft = { id: "a", time: "18:00", venue: "", note: "" };
    const oldNew: ScheduleDraft = { time: "18:00", venue: "", note: "" };
    expect(restoreDrafts({ "2026-12-01": { ...b, base: baseOf(b) } }, { "2026-12-01": oldNew }).conflicts).toHaveProperty("2026-12-01");
    expect(restoreDrafts({}, { "2026-12-01": oldWithId }).conflicts).toHaveProperty("2026-12-01");
    expect(restoreDrafts({}, { "2026-12-02": oldNew }).restoredDates).toEqual(["2026-12-02"]);
  });

  it("keeps held conflicts on the device until the person chooses", () => {
    const store = new Map<string, string>();
    const storage = { getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => { store.set(key, value); }, removeItem: (key: string) => { store.delete(key); } };
    const held = { "2026-12-01": { note: "held" } };
    persistDrafts(storage, "key", "schedule", {}, {}, held);
    const stored = readStoredDrafts<{ id?: string; note: string }>(storage, "key", "schedules");
    expect(restoreDrafts({}, stored.drafts, stored.conflicts).conflicts).toEqual(held);
    persistDrafts(storage, "key", "schedule", {}, {}, {});
    expect(store.has("key")).toBe(false);
  });
});
