vi.mock("@/lib/queries/competition-meet", () => ({ getCompetitionMeet: vi.fn().mockResolvedValue(null) }));
import { Suspense, isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  profile: vi.fn(), notices: vi.fn(), competition: vi.fn(), schedules: vi.fn(),
  attendance: vi.fn(), summary: vi.fn(), notes: vi.fn(), feed: vi.fn(), program: vi.fn(),
}));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));
vi.mock("@/lib/supabase/auth", () => ({ getCurrentProfile: mocks.profile, getCurrentUserId: async () => "me" }));
vi.mock("@/lib/queries", () => ({
  getHomeNotices: mocks.notices, getHomeCompetition: mocks.competition,
  getAttendanceSchedules: mocks.schedules, getAttendancesForSchedules: mocks.attendance,
  getUserTrainingSummary: mocks.summary, getRecentSharedNotes: mocks.notes,
  getFeed: mocks.feed, getCompetitionProgramEntries: mocks.program,
}));
import HomePage from "./page";
import { HomeSectionBoundary } from "@/components/features/HomeSectionBoundary";
import { HomeSectionSkeleton } from "@/components/ui/page-skeletons";
import { CompetitionSection, FeedSection, NoticesSection, NotesSection, SchedulesSection, WeeklySummarySection } from "./sections";

type Props = { children?: ReactNode; fallback?: ReactNode; label?: string; section?: string; "data-home-section"?: string };
const el = (node: unknown) => node as ReactElement<Props>;
const call = (node: ReactElement<Props>) => (node.type as (props: Props) => unknown)(node.props);

/** The grid of home sections, keyed by data-home-section. */
function homeSections(): Map<string, ReactElement<Props>> {
  const page = el(HomePage());
  const suspense = el((page.props.children as ReactNode[])[1]);
  const content = el(el(suspense.props.children).props.children);
  const grid = el(call(content));
  const sections = new Map<string, ReactElement<Props>>();
  for (const child of grid.props.children as ReactNode[]) {
    if (isValidElement(child) && el(child).props["data-home-section"]) sections.set(el(child).props["data-home-section"]!, el(el(child).props.children));
  }
  return sections;
}

describe("home layout", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.profile.mockResolvedValue({ id: "me", blocks: ["middle_long"], roles: [], display_name: "テスト", sheet_name: null });
    mocks.competition.mockResolvedValue(null);
    mocks.schedules.mockResolvedValue([]);
    mocks.summary.mockResolvedValue({ distance: 0, count: 0 });
    mocks.notes.mockResolvedValue([]);
    mocks.feed.mockResolvedValue([]);
    mocks.notices.mockResolvedValue([]);
  });

  it("gives every section its own retryable error boundary", () => {
    const sections = homeSections();
    expect([...sections.keys()]).toEqual(["notices", "competition", "summary", "schedules", "notes", "feed"]);
    for (const boundary of sections.values()) {
      expect(boundary.type).toBe(HomeSectionBoundary);
      expect(boundary.props.label).toBeTruthy();
    }
  });

  it("shows notices, competition and schedules together, and streams notes and timeline behind fixed skeletons", () => {
    const sections = homeSections();
    for (const key of ["notices", "competition", "schedules"]) {
      expect(el(sections.get(key)!.props.children).type).not.toBe(Suspense);
    }
    for (const key of ["notes", "feed"]) {
      const suspense = el(sections.get(key)!.props.children);
      expect(suspense.type).toBe(Suspense);
      const fallback = el(suspense.props.fallback);
      expect(fallback.type).toBe(HomeSectionSkeleton);
      expect(fallback.props.section).toBe(key);
      expect(renderToStaticMarkup(fallback)).toContain('role="status"');
    }
    expect(el(el(sections.get("notes")!.props.children).props.children).type).toBe(NotesSection);
    expect(el(el(sections.get("feed")!.props.children).props.children).type).toBe(FeedSection);
    expect(el(sections.get("notices")!.props.children).type).toBe(NoticesSection);
    expect(el(sections.get("schedules")!.props.children).type).toBe(SchedulesSection);
  });

  it("reserves the weekly summary's space only for middle-distance members", async () => {
    const slot = el(homeSections().get("summary")!.props.children);
    const suspense = el(await call(slot));
    expect(suspense.type).toBe(Suspense);
    expect(el(suspense.props.fallback).props.section).toBe("summary");
    expect(el(suspense.props.children).type).toBe(WeeklySummarySection);

    mocks.profile.mockResolvedValue({ id: "me", blocks: ["short"], roles: [], display_name: "テスト", sheet_name: null });
    await expect(call(slot)).resolves.toBeNull();
    expect(mocks.summary).not.toHaveBeenCalled();
  });

  it("aggregates the weekly summary by the signed-in user's id without waiting for the profile", async () => {
    mocks.profile.mockReturnValue(new Promise(() => {}));
    await WeeklySummarySection({ nowJst: new Date("2026-12-16T09:00:00") });
    expect(mocks.summary).toHaveBeenCalledWith("me", "2026-12-10");
  });

  it("skips attendance when there are no schedules and passes errors to the section boundary", async () => {
    await expect(SchedulesSection()).resolves.toBeNull();
    expect(mocks.attendance).not.toHaveBeenCalled();
    mocks.notices.mockRejectedValue(new Error("offline"));
    await expect(NoticesSection()).rejects.toThrow("offline");
    mocks.notes.mockRejectedValue(new Error("offline"));
    await expect(NotesSection()).rejects.toThrow("offline");
  });

  it("starts the timeline with the user id only", async () => {
    await FeedSection();
    expect(mocks.feed).toHaveBeenCalledWith("me", 3);
  });
});

describe("finished competitions on home", () => {
  it("shows a finished imported-results competition the same way as the OB meet", async () => {
    mocks.competition.mockResolvedValue({ competition: null, goalCount: 0, finished: [
      { id: "riko", name: "理工系", starts_on: "2026-10-25", ends_on: null, program_source_url: "http://sairiku.net/result/x/", program_closed_at: "2026-10-26T06:22:38Z" },
      { id: "3e2a2b1e-21d1-49b0-a1e8-40bf595fb7e5", name: "OB戦", starts_on: "2026-10-11", ends_on: null, program_source_url: null },
    ] });
    const content = el(await CompetitionSection());
    const html = renderToStaticMarkup(el((content.props.children as ReactNode[])[1]));
    expect(html).toContain('href="/competitions/riko/program"');
    expect(html.match(/結果を見る/g)).toHaveLength(2);
    expect(html.match(/終了/g)).toHaveLength(2);
    expect(html).not.toContain("出場");
    expect(mocks.program).not.toHaveBeenCalled();
  });

  it("keeps only a compact results link", async () => {
    mocks.competition.mockResolvedValue({ competition: null, goalCount: 0, finished: [
      { id: "3e2a2b1e-21d1-49b0-a1e8-40bf595fb7e5", name: "OB戦", starts_on: "2026-10-11", ends_on: null, program_source_url: null },
    ] });
    const content = el(await CompetitionSection());
    const html = renderToStaticMarkup(el((content.props.children as ReactNode[])[1]));
    expect(html).toContain("OB戦");
    expect(html).toContain("終了");
    expect(html).toContain("結果を見る");
    expect(html).toContain('href="/competitions/3e2a2b1e-21d1-49b0-a1e8-40bf595fb7e5/program"');
    expect(html.match(/<a /g)).toHaveLength(1);
    for (const text of ["エントリーする", "登録を編集", "自分の出場", "自分の補助担当"]) expect(html).not.toContain(text);
  });
});
