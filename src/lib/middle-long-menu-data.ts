import type { PracticeMenu, ScheduleWithMenus } from "@/types";

export type MiddleLongSheetMenuRow = {
  exactDate: string | null;
  monthDay: string;
  sourceMonth: number;
  time: string;
  location: string;
  content: string;
  pace: string;
  remark: string;
  supplement: string;
};

export type MiddleLongMenuSnapshot = {
  rows: MiddleLongSheetMenuRow[];
  loadedMonths: number[];
  disabledScheduleIds?: string[];
};

/** Display and write-result checks must resolve the same workbook date row. */
export function findMiddleLongMenuRow(rows: MiddleLongSheetMenuRow[], date: string): MiddleLongSheetMenuRow | undefined {
  const month = Number(date.slice(5, 7));
  const candidates = rows.filter(row =>
    row.exactDate === date ||
    (row.exactDate === null && row.monthDay === date.slice(5) &&
      // This workbook covers the October 2026–March 2027 season.
      date >= "2026-10-01" && date < "2027-04-01"),
  );
  return candidates.find(row => row.sourceMonth === month) ?? candidates[0];
}

function isMiddleLongBlockMenu(menu: PracticeMenu): boolean {
  return menu.target_block === "middle_long" && (menu.targets?.length ?? 0) === 0;
}

function sheetMenu(schedule: ScheduleWithMenus, row: MiddleLongSheetMenuRow): PracticeMenu | null {
  if (!row.content && !row.pace && !row.remark && !row.supplement) return null;
  const timestamp = `${schedule.schedule_date}T00:00:00.000Z`;
  return {
    id: `sheet-middle-long:${schedule.schedule_date}`,
    schedule_id: schedule.id,
    author_id: "",
    group_name: null,
    content: row.content,
    pace: row.pace || null,
    remark: row.remark || null,
    supplement: row.supplement || null,
    target_block: "middle_long",
    status: "published",
    created_at: timestamp,
    updated_at: timestamp,
    author: { display_name: "スプレッドシート" },
    targets: [],
    source: "sheet",
  };
}

/**
 * 読み込み済みの月はCSVを正として、中長距離のブロック共通メニューだけを置換する。
 * 個人指定メニューと他ブロックのメニューは維持する。
 */
export function applyMiddleLongMenuSnapshot(
  schedules: ScheduleWithMenus[],
  snapshot: MiddleLongMenuSnapshot,
): ScheduleWithMenus[] {
  const loadedMonths = new Set(snapshot.loadedMonths);
  const disabled = new Set(snapshot.disabledScheduleIds);
  return schedules.map((schedule) => {
    if (disabled.has(schedule.id)) return schedule;
    if (schedule.schedule_type !== "practice") return schedule;
    if (schedule.target_blocks.length > 0 && !schedule.target_blocks.includes("middle_long")) return schedule;
    const month = Number(schedule.schedule_date.slice(5, 7));
    if (!loadedMonths.has(month)) return schedule;
    const row = findMiddleLongMenuRow(snapshot.rows, schedule.schedule_date);

    const menus = (schedule.menus ?? []).filter((menu) => !isMiddleLongBlockMenu(menu));
    const current = row ? sheetMenu(schedule, row) : null;
    return {
      ...schedule,
      ...(row && schedule.target_blocks.length === 1 && schedule.target_blocks[0] === "middle_long" ? {
        ...(/^([01]?\d|2[0-3]):[0-5]\d$/.test(row.time) ? { meeting_time: row.time } : {}),
        ...(row.location ? { venue_name: row.location } : {}),
      } : {}),
      menus: current ? [...menus, current] : menus,
    };
  });
}

export function middleLongMenuMonths(schedules: ScheduleWithMenus[]): number[] {
  const months = new Set<number>();
  for (const schedule of schedules) {
    if (schedule.schedule_type !== "practice") continue;
    if (schedule.target_blocks.length > 0 && !schedule.target_blocks.includes("middle_long")) continue;
    const month = Number(schedule.schedule_date.slice(5, 7));
    months.add(month);
  }
  return [...months].sort((a, b) => a - b);
}
