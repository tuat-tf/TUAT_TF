import type { MiddleLongMenuSnapshot } from "@/lib/middle-long-menu-data";
import { pendingPlanningDrafts } from "@/lib/monthly-planning-draft";
import type { Block, PracticeMenu, PracticeSchedule } from "@/types";

/** 月間予定入力の、画面に依存しない処理。取得・下書き・保存対象の判定をここにまとめる。 */

export type ScheduleScope = "all" | "middle_long" | "short";
export type ScheduleDraft = {
  id?: string;
  time: string;
  venue: string;
  note: string;
  /** この予定を出す対象。取り違えたときはここで全体・中長距離・短距離を付け替える */
  scope?: ScheduleScope;
};
export type MenuDraft = { id?: string; content: string; pace: string; remark: string; supplement: string };
/** unknown: 送ったが結果を確かめられなかった行。再送も下書き保存もしない。 */
export type RowState = "dirty" | "saving" | "saved" | "error" | "unknown";
export type RowKind = "schedule" | "menu";

export const SCOPE_LABELS: Record<ScheduleScope, string> = { all: "全体", middle_long: "中長距離", short: "短距離" };

export function stateKey(kind: RowKind, date: string) { return `${kind}:${date}`; }
export function hasScheduleValue(draft?: ScheduleDraft) { return !!draft && !!(draft.time || draft.venue || draft.note); }
/** 保存対象かどうか。既に保存済みの予定は、対象ブロックだけ変えた場合も保存する。 */
export function isScheduleSavable(draft?: ScheduleDraft) { return hasScheduleValue(draft) || !!draft?.id; }
export function hasMenuValue(draft?: MenuDraft) {
  return !!draft && [draft.content, draft.pace, draft.remark, draft.supplement].some((value) => value.trim());
}
/** DBの target_blocks と、画面の「全体・中長距離・短距離」の相互変換 */
export function scopeOf(targetBlocks: Block[]): ScheduleScope {
  if (targetBlocks.length === 1 && (targetBlocks[0] === "middle_long" || targetBlocks[0] === "short")) return targetBlocks[0];
  return "all";
}
export function blocksOf(scope: ScheduleScope): Block[] { return scope === "all" ? [] : [scope]; }

export function monthRange(year: number, month: number) {
  const start = `${year}-${String(month).padStart(2, "0")}-01`;
  const end = month === 12 ? `${year + 1}-01-01` : `${year}-${String(month + 1).padStart(2, "0")}-01`;
  return { start, end };
}

/** 一覧の対象に出す予定。中長距離・短距離では、その対象の予定を全員向けより優先して1日1件にする。 */
export function schedulesForScope(rows: PracticeSchedule[], scope: ScheduleScope): PracticeSchedule[] {
  if (scope === "all") return rows.filter((row) => row.target_blocks.length === 0);
  return [...new Map(
    rows
      .filter((row) => row.target_blocks.length === 0 || (row.target_blocks.length === 1 && row.target_blocks[0] === scope))
      .sort((a, b) => a.target_blocks.length - b.target_blocks.length)
      .map((row) => [row.schedule_date, row]),
  ).values()];
}

export function scheduleDraftOf(row: PracticeSchedule): ScheduleDraft {
  return { id: row.id, time: row.meeting_time?.slice(0, 5) ?? "", venue: row.venue_name ?? row.location ?? "", note: row.note ?? "", scope: scopeOf(row.target_blocks) };
}

/** 月別スプレッドシートの行を予定の日付に当てる。対象月が読めていなければ null（メニューなしと区別する）。 */
export function sheetMenuDrafts(snapshot: MiddleLongMenuSnapshot, schedules: PracticeSchedule[], month: number): Record<string, MenuDraft> | null {
  if (!snapshot.loadedMonths.includes(month)) return null;
  const drafts: Record<string, MenuDraft> = {};
  for (const schedule of schedules) {
    const row = snapshot.rows.find((item) =>
      item.sourceMonth === month &&
      (item.exactDate === schedule.schedule_date || (item.exactDate === null && item.monthDay === schedule.schedule_date.slice(5))),
    );
    if (row) drafts[schedule.schedule_date] = { content: row.content, pace: row.pace, remark: row.remark, supplement: row.supplement };
  }
  return drafts;
}

/** DBのメニューのうち、宛先（個人指定）がちょうど一致するものを日付ごとに並べる。 */
export function dbMenuDrafts(menus: PracticeMenu[], schedules: PracticeSchedule[], targetIds: string[]): Record<string, MenuDraft> {
  const wanted = [...targetIds].sort().join(",");
  const dateById = new Map(schedules.map((schedule) => [schedule.id, schedule.schedule_date]));
  const drafts: Record<string, MenuDraft> = {};
  for (const menu of menus) {
    const targets = menu.targets?.map((target) => target.user_id) ?? [];
    if ([...targets].sort().join(",") !== wanted) continue;
    const date = dateById.get(menu.schedule_id);
    if (!date) continue;
    drafts[date] = { id: menu.id, content: menu.content ?? "", pace: menu.pace ?? "", remark: menu.remark ?? "", supplement: menu.supplement ?? "" };
  }
  return drafts;
}

function sameDraft(a: object | undefined, b: object): boolean {
  if (!a) return false;
  const keys = new Set([...Object.keys(a), ...Object.keys(b)].filter((key) => key !== "id"));
  return [...keys].every((key) => (a as Record<string, unknown>)[key] === (b as Record<string, unknown>)[key]);
}

/**
 * 端末に残った未保存の入力を、読み込んだ値に重ねる。読み込んだ値と同じ入力は未保存として扱わない
 * （他の人が同じ内容に直した、または保存済みだった）。保存済みのIDは読み込んだ値を使う。
 */
export function restoreDrafts<T extends { id?: string }>(server: Record<string, T>, local: Record<string, T>) {
  const restored: Record<string, T> = {};
  for (const [date, draft] of Object.entries(local)) {
    if (!draft || typeof draft !== "object" || sameDraft(server[date], draft)) continue;
    restored[date] = { ...draft, id: server[date]?.id ?? draft.id };
  }
  return { drafts: { ...server, ...restored }, restoredDates: Object.keys(restored) };
}

export function readStoredDrafts<T>(storage: Pick<Storage, "getItem">, key: string, field: "schedules" | "menus"): { drafts: Record<string, T>; unknownDates: string[] } {
  try {
    const value = JSON.parse(storage.getItem(key) ?? "null") as Record<string, unknown> | null;
    const drafts = value?.[field];
    const unknown = value?.unknown;
    return {
      drafts: drafts && typeof drafts === "object" ? drafts as Record<string, T> : {},
      unknownDates: Array.isArray(unknown) ? unknown.filter((date): date is string => typeof date === "string") : [],
    };
  } catch {
    return { drafts: {}, unknownDates: [] };
  }
}

/**
 * 未保存・保存失敗・結果不明の行だけを端末に残す。残す行がなければ消す（保存済みの古い下書きを復活させない）。
 * 結果不明の行は印を付けて残し、開き直したとき自動では保存対象にしない。書けなかった（容量不足など）ときは false。
 */
export function persistDrafts<T>(
  storage: Pick<Storage, "getItem" | "setItem" | "removeItem">,
  key: string,
  kind: RowKind,
  drafts: Record<string, T>,
  states: Record<string, RowState>,
): boolean {
  const pending = pendingPlanningDrafts(drafts, states, kind);
  const unknown = Object.keys(pending).filter((date) => states[stateKey(kind, date)] === "unknown");
  try {
    if (Object.keys(pending).length) storage.setItem(key, JSON.stringify({ [kind === "schedule" ? "schedules" : "menus"]: pending, ...(unknown.length ? { unknown } : {}) }));
    else if (storage.getItem(key) !== null) storage.removeItem(key);
    return true;
  } catch {
    return false;
  }
}

/**
 * 端末に残した下書きは未保存の行として扱う（保存対象に入れる）。結果不明だった行は結果不明のまま出し、
 * 書き直すまで保存対象にしない。保存中・保存済みの行はそのまま。
 */
export function markRestored(kind: RowKind, dates: string[], unknownDates: string[] = []) {
  const unknown = new Set(unknownDates);
  return (current: Record<string, RowState>): Record<string, RowState> => ({
    ...current,
    ...Object.fromEntries(dates.map((date) => [stateKey(kind, date), current[stateKey(kind, date)] ?? (unknown.has(date) ? "unknown" : "dirty")])),
  });
}

export function needsSave(state: RowState | undefined) { return state === "dirty" || state === "error"; }
