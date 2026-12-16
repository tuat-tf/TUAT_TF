import type { MiddleLongMenuSnapshot } from "@/lib/middle-long-menu-data";
import { pendingPlanningDrafts } from "@/lib/monthly-planning-draft";
import type { Block, PracticeMenu, PracticeSchedule } from "@/types";

/** 月間予定入力の、画面に依存しない処理。取得・下書き・保存対象の判定をここにまとめる。 */

export type ScheduleScope = "all" | "middle_long" | "short";
export type ScheduleDraft = {
  id?: string;
  /** 書き始めた時点の読み込み値（baseOf）。空文字は新規。別の予定・他人の更新に入力を載せないために使う。 */
  base?: string;
  time: string;
  venue: string;
  note: string;
  /** この予定を出す対象。取り違えたときはここで全体・中長距離・短距離を付け替える */
  scope?: ScheduleScope;
};
export type MenuDraft = { scheduleId?: string; syncDisabled?: boolean; id?: string; base?: string; content: string; pace: string; remark: string; supplement: string };
/** unknown: 送ったが結果を確かめられなかった行。端末には残すが、書き直すまで再送しない。 */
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

/** ブロック表示でも全体練習を残す。先頭は従来の日付キーを使うためブロックを優先。 */
export function schedulesForScope(rows: PracticeSchedule[], scope: ScheduleScope): PracticeSchedule[] {
  return rows.filter((row) => row.target_blocks.length === 0 ||
    (row.target_blocks.length === 1 && row.target_blocks[0] === scope))
    .sort((a, b) => b.target_blocks.length - a.target_blocks.length);
}

/** 2件目以降は予定IDで下書き・メニュー・保存結果を分ける。シートの共通メニューだけは日単位。 */
export function planningRows(rows: PracticeSchedule[]) {
  const seen = new Set<string>();
  return rows.map((row) => {
    const date = row.schedule_date;
    const key = seen.has(date) ? date + "#" + row.id : date;
    seen.add(date);
    return { key, row };
  });
}

export function scheduleDraftOf(row: PracticeSchedule): ScheduleDraft {
  return withBase({ id: row.id, time: row.meeting_time?.slice(0, 5) ?? "", venue: row.venue_name ?? row.location ?? "", note: row.note ?? "", scope: scopeOf(row.target_blocks) });
}

export function menuDraftOf(menu: Pick<PracticeMenu, "id" | "content" | "pace" | "remark" | "supplement">): MenuDraft {
  return withBase({ id: menu.id, content: menu.content ?? "", pace: menu.pace ?? "", remark: menu.remark ?? "", supplement: menu.supplement ?? "" });
}

/** 読み込んだ値（IDと内容）の指紋。なければ空文字（新規）。 */
export function baseOf(draft?: { id?: string }): string {
  if (!draft) return "";
  const values = Object.entries(draft).filter(([key, value]) => key !== "id" && key !== "base" && value !== undefined).sort(([a], [b]) => a.localeCompare(b));
  return JSON.stringify([draft.id ?? null, values]);
}
export function withBase<T extends { id?: string; base?: string }>(draft: T): T { return { ...draft, base: baseOf(draft) }; }

/** 月別スプレッドシートの行を予定の日付に当てる。対象月が読めていなければ null（メニューなしと区別する）。 */
export function sheetMenuDrafts(snapshot: MiddleLongMenuSnapshot, schedules: PracticeSchedule[], month: number): Record<string, MenuDraft> | null {
  if (!snapshot.loadedMonths.includes(month)) return null;
  const drafts: Record<string, MenuDraft> = {};
  for (const schedule of schedules) {
    const row = snapshot.rows.find((item) =>
      item.sourceMonth === month &&
      (item.exactDate === schedule.schedule_date || (item.exactDate === null && item.monthDay === schedule.schedule_date.slice(5))),
    );
    if (row) drafts[schedule.schedule_date] = withBase<MenuDraft>({ content: row.content, pace: row.pace, remark: row.remark, supplement: row.supplement });
  }
  return drafts;
}

/** DBのメニューのうち、宛先（個人指定）がちょうど一致するものを予定ごとに並べる。 */
export function dbMenuDrafts(menus: PracticeMenu[], schedules: PracticeSchedule[], targetIds: string[]): Record<string, MenuDraft> {
  const wanted = [...targetIds].sort().join(",");
  const dateById = new Map(planningRows(schedules).map(({ key, row }) => [row.id, key]));
  const drafts: Record<string, MenuDraft> = {};
  for (const menu of menus) {
    const targets = menu.targets?.map((target) => target.user_id) ?? [];
    if ([...targets].sort().join(",") !== wanted) continue;
    const date = dateById.get(menu.schedule_id);
    if (!date) continue;
    drafts[date] = menuDraftOf(menu);
  }
  return drafts;
}

function sameDraft(a: object | undefined, b: object): boolean {
  if (!a) return false;
  const keys = new Set([...Object.keys(a), ...Object.keys(b)].filter((key) => key !== "id" && key !== "base"));
  return [...keys].every((key) => (a as Record<string, unknown>)[key] === (b as Record<string, unknown>)[key]);
}

/**
 * 端末に残った未保存の入力を、読み込んだ値に重ねる。読み込んだ値と同じ入力は未保存として扱わない
 * （他の人が同じ内容に直した、または保存済みだった）。
 * 書き始めた元の値（IDと内容）が今の値と違う入力は重ねない: 削除・再作成された別の予定、他の人の更新、
 * 元の値が分からない旧形式の下書き。これらは conflicts として残し、本人が選ぶまで保存対象にしない。
 */
export function restoreDrafts<T extends { id?: string; base?: string }>(server: Record<string, T>, local: Record<string, T>, storedConflicts: Record<string, T> = {}) {
  const restored: Record<string, T> = {};
  const conflicts: Record<string, T> = {};
  for (const [date, draft] of Object.entries(local)) {
    if (!draft || typeof draft !== "object" || sameDraft(server[date], draft)) continue;
    const current = baseOf(server[date]);
    // 旧形式（base なし）は、新規入力で今も予定がない場合だけ元の値が分かる。
    const base = draft.base ?? (!draft.id && !server[date] ? "" : undefined);
    if (base === current) restored[date] = { ...draft, base: current };
    else conflicts[date] = draft;
  }
  for (const [date, draft] of Object.entries(storedConflicts)) {
    if (draft && typeof draft === "object" && !conflicts[date] && !sameDraft(server[date], draft)) conflicts[date] = draft;
  }
  return { drafts: { ...server, ...restored }, restoredDates: Object.keys(restored), conflicts };
}

export function readStoredDrafts<T>(storage: Pick<Storage, "getItem">, key: string, field: "schedules" | "menus"): { drafts: Record<string, T>; unknownDates: string[]; conflicts: Record<string, T> } {
  try {
    const value = JSON.parse(storage.getItem(key) ?? "null") as Record<string, unknown> | null;
    const drafts = value?.[field];
    const unknown = value?.unknown;
    const conflicts = value?.conflicts;
    return {
      drafts: drafts && typeof drafts === "object" ? drafts as Record<string, T> : {},
      unknownDates: Array.isArray(unknown) ? unknown.filter((date): date is string => typeof date === "string") : [],
      conflicts: conflicts && typeof conflicts === "object" ? conflicts as Record<string, T> : {},
    };
  } catch {
    return { drafts: {}, unknownDates: [], conflicts: {} };
  }
}

/**
 * 未保存・送信中・保存失敗・結果不明の行と、食い違って保留した入力を端末に残す。残すものがなければ消す
 * （保存済みの古い下書きを復活させない）。送信中・結果不明の行は印を付け、開き直したとき結果不明として出す
 * （送信後にアプリを閉じても、自動では再送しない）。書けなかった（容量不足など）ときは false。
 */
export function persistDrafts<T>(
  storage: Pick<Storage, "getItem" | "setItem" | "removeItem">,
  key: string,
  kind: RowKind,
  drafts: Record<string, T>,
  states: Record<string, RowState>,
  conflicts: Record<string, T> = {},
): boolean {
  const pending = pendingPlanningDrafts(drafts, states, kind);
  const unknown = Object.keys(pending).filter((date) => ["saving", "unknown"].includes(states[stateKey(kind, date)] ?? ""));
  const hasConflicts = Object.keys(conflicts).length > 0;
  try {
    if (Object.keys(pending).length || hasConflicts) {
      storage.setItem(key, JSON.stringify({ [kind === "schedule" ? "schedules" : "menus"]: pending, ...(unknown.length ? { unknown } : {}), ...(hasConflicts ? { conflicts } : {}) }));
    } else if (storage.getItem(key) !== null) storage.removeItem(key);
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
