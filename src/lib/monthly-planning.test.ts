import { describe, expect, it, vi } from "vitest";
import { type ScheduleDraft, markRestored, persistDrafts, readStoredDrafts, restoreDrafts, schedulesForScope, sheetMenuDrafts } from "./monthly-planning";
import type { PracticeSchedule } from "@/types";

const schedule = (id: string, date: string, target_blocks: string[] = []) => ({ id, schedule_date: date, target_blocks }) as unknown as PracticeSchedule;

describe("monthly planning data", () => {
  it("prefers the block's own schedule over the all-members one on the same day", () => {
    const rows = [schedule("all", "2026-12-01"), schedule("ml", "2026-12-01", ["middle_long"]), schedule("short", "2026-12-02", ["short"])];
    expect(schedulesForScope(rows, "middle_long").map((row) => row.id)).toEqual(["ml"]);
    expect(schedulesForScope(rows, "all").map((row) => row.id)).toEqual(["all"]);
  });

  it("distinguishes an unread sheet month from a month without menus", () => {
    const rows = [schedule("s1", "2026-12-01")];
    expect(sheetMenuDrafts({ rows: [], loadedMonths: [] }, rows, 12)).toBeNull();
    expect(sheetMenuDrafts({ rows: [], loadedMonths: [12] }, rows, 12)).toEqual({});
  });

  it("drops device drafts that already match the saved value and keeps the saved id", () => {
    const server: Record<string, ScheduleDraft> = { "2026-12-01": { id: "s1", time: "17:00", venue: "", note: "" } };
    const local: Record<string, ScheduleDraft> = { "2026-12-01": { time: "17:00", venue: "", note: "" }, "2026-12-02": { time: "", venue: "", note: "new" } };
    const { drafts, restoredDates } = restoreDrafts(server, local);
    expect(restoredDates).toEqual(["2026-12-02"]);
    expect(drafts["2026-12-01"].id).toBe("s1");
    const edited = restoreDrafts(server, { "2026-12-01": { time: "18:00", venue: "", note: "" } });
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
    expect(readStoredDrafts({ getItem: () => "{broken" }, "key", "schedules")).toEqual({ drafts: {}, unknownDates: [] });
  });
});
