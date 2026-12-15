import { afterEach, describe, expect, it, vi } from "vitest";
import { jstToday } from "@/lib/date";
import { noticeDeadlineStatus } from "./notice-deadline";

afterEach(() => { vi.useRealTimers(); });

function statusAt(utc: string, deadline: string | null) {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(utc));
  return noticeDeadlineStatus(deadline, jstToday());
}

describe("noticeDeadlineStatus", () => {
  it("labels today, tomorrow, overdue and later deadlines in words", () => {
    expect(noticeDeadlineStatus("2026-12-16", "2026-12-16")).toEqual({ tone: "today", label: "本日締切" });
    expect(noticeDeadlineStatus("2026-12-17", "2026-12-16")).toEqual({ tone: "tomorrow", label: "明日締切" });
    expect(noticeDeadlineStatus("2026-12-15", "2026-12-16")).toEqual({ tone: "overdue", label: "期限切れ" });
    expect(noticeDeadlineStatus("2027-01-05", "2026-12-16")).toEqual({ tone: "upcoming", label: "1/5締切" });
    expect(noticeDeadlineStatus(null, "2026-12-16")).toBeNull();
  });

  it("treats tomorrow across month and year ends", () => {
    expect(noticeDeadlineStatus("2027-01-01", "2026-12-31")?.label).toBe("明日締切");
    expect(noticeDeadlineStatus("2027-03-01", "2027-02-28")?.label).toBe("明日締切");
  });

  it("switches at JST midnight, not UTC midnight", () => {
    // 23:59 JST（= 14:59 UTC）はまだ当日
    expect(statusAt("2026-12-16T14:59:00Z", "2026-12-16")?.label).toBe("本日締切");
    expect(statusAt("2026-12-16T14:59:00Z", "2026-12-17")?.label).toBe("明日締切");
    // 00:00 JST（= 15:00 UTC）で翌日に切り替わる
    expect(statusAt("2026-12-16T15:00:00Z", "2026-12-16")?.label).toBe("期限切れ");
    expect(statusAt("2026-12-16T15:00:00Z", "2026-12-17")?.label).toBe("本日締切");
    expect(statusAt("2026-12-16T15:00:00Z", "2026-12-18")?.label).toBe("明日締切");
    // UTCでは同じ日付でも、JST 9時前後で判定が変わらない
    expect(statusAt("2026-12-16T00:30:00Z", "2026-12-16")?.label).toBe("本日締切");
  });
});
