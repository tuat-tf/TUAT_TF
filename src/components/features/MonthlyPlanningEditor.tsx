"use client";

import { forwardRef, useEffect, useImperativeHandle, useMemo, useState } from "react";
import { Check, ChevronDown, ChevronLeft, ChevronRight, ChevronUp, LoaderCircle, Save } from "lucide-react";
import { PersonPicker } from "@/components/features/PersonPicker";
import { MeetingTimeField, VenueField, venueDetails } from "@/components/post/ScheduleFields";
import { Button } from "@/components/ui/button";
import { FormModalFooter, useFormDraft } from "@/components/ui/form-modal";
import { RefreshStatus } from "@/components/ui/refresh-status";
import { SegmentedControl } from "@/components/ui/segmented";
import { Select } from "@/components/ui/select";
import { Toggle } from "@/components/ui/toggle";
import { Textarea } from "@/components/ui/textarea";
import { BLOCKS, EDITABLE_BLOCK_ORDER } from "@/lib/constants";
import { MENU_DRAFT_VISIBILITY_DESCRIPTION } from "@/lib/menu-copy";
import type { MiddleLongMenuSnapshot } from "@/lib/middle-long-menu-data";
import {
  baseOf, blocksOf, dbMenuDrafts, hasMenuValue, menuDraftOf, hasScheduleValue, isScheduleSavable, markRestored, monthRange, needsSave,
  persistDrafts, planningRows, readStoredDrafts, restoreDrafts, SCOPE_LABELS, scheduleDraftOf, schedulesForScope, scopeOf,
  sheetMenuDrafts, stateKey, withBase, type MenuDraft, type RowKind, type RowState, type ScheduleDraft, type ScheduleScope,
} from "@/lib/monthly-planning";
import { monthlyPlanningDraftKey } from "@/lib/monthly-planning-draft";
import { savePlanningBatch } from "@/lib/monthly-planning-save";
import { createClient } from "@/lib/supabase/client";
import { getCurrentUserId } from "@/lib/supabase/client-auth";
import type { AuthorMini, Block, PracticeMenu, PracticeSchedule, VenueRow } from "@/types";

const WEEKDAYS = ["日", "月", "火", "水", "木", "金", "土"];
const STATE_PRIORITY: RowState[] = ["error", "unknown", "saving", "dirty", "saved"];

type LoadStatus = "loading" | "ready" | "error";
/** 取得結果は、どの条件で取ったものかと一緒に持つ。条件が変わったら、結果が届くまで読み込み中として扱う。 */
type Loaded = { key: string; status: "ready" | "error" } | null;
function statusFor(loaded: Loaded, key: string | null): LoadStatus {
  return key && loaded?.key === key ? loaded.status : "loading";
}

export type MonthlyPlanningEditorHandle = { save: () => Promise<boolean> };
type Props = {
  canSchedule?: boolean;
  canMenu?: boolean;
  onDirtyChange?: (dirty: boolean) => void;
  onDraftChange?: (draft: Parameters<typeof useFormDraft>[0] | null) => void;
  onSaved?: () => void;
  onClose?: () => void;
};

/**
 * 1か月の練習予定とメニューをまとめて入力する。1日1行で並べ、行を開くとその日の予定とメニューを
 * 続けて編集できる。メニューの公開状態・個人指定などは「メニューの設定」に畳み、要約だけ常に見せる。
 *
 * 取得: 予定・部員・会場を読み、そのあと今の宛先のメニューを読む。読めなかったものは「未登録」と扱わず、
 * 入力欄を出さずに再試行を案内する（既存の予定やメニューを知らないまま新規作成・上書きしない）。
 * 下書き: 未保存・保存失敗・結果不明の行だけを、アカウント・月・対象・宛先ごとの鍵で端末に即時に残す。
 */
export const MonthlyPlanningEditor = forwardRef<MonthlyPlanningEditorHandle, Props>(function MonthlyPlanningEditor({ canSchedule = true, canMenu = true, onDirtyChange, onDraftChange, onSaved, onClose }, ref) {
  const now = new Date();
  const [openDates, setOpenDates] = useState<string[]>([]);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [year, setYear] = useState(now.getFullYear());
  const [month, setMonth] = useState(now.getMonth() + 1);
  const [block, setBlock] = useState<Block>("middle_long");
  const [scheduleScope, setScheduleScope] = useState<ScheduleScope>("all");
  const [targetIds, setTargetIds] = useState<string[]>([]);
  const [status, setStatus] = useState<"draft" | "published">("published");
  const [members, setMembers] = useState<AuthorMini[]>([]);
  const [venues, setVenues] = useState<VenueRow[]>([]);
  /** 読み込んだ時点の予定。メニューはこれを基準に読む（保存で増えた予定のたびに読み直さない）。 */
  const [sheetUnavailable, setSheetUnavailable] = useState(false);
  const [originalMenus, setOriginalMenus] = useState<Record<string, MenuDraft>>({});
  const [loadedSchedules, setLoadedSchedules] = useState<PracticeSchedule[]>([]);
  const [schedules, setSchedules] = useState<Record<string, PracticeSchedule>>({});
  const [scheduleDrafts, setScheduleDrafts] = useState<Record<string, ScheduleDraft>>({});
  const [menuDrafts, setMenuDrafts] = useState<Record<string, MenuDraft>>({});
  const [rowStates, setRowStates] = useState<Record<string, RowState>>({});
  /** 読み込んだ値と食い違って反映しなかった端末の入力。本人が「置き換える」か「破棄」を選ぶまで保存しない。 */
  const [scheduleConflicts, setScheduleConflicts] = useState<Record<string, ScheduleDraft>>({});
  const [menuConflicts, setMenuConflicts] = useState<Record<string, MenuDraft>>({});
  const [savingAll, setSavingAll] = useState(false);
  const [uncertainSave, setUncertainSave] = useState(false);
  const [showActiveOnly, setShowActiveOnly] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [storageFailed, setStorageFailed] = useState(false);
  const [expandedDates, setExpandedDates] = useState<string[]>([]);
  const [account, setAccount] = useState<{ attempt: number; id: string | null }>({ attempt: -1, id: null });
  const [accountAttempt, setAccountAttempt] = useState(0);
  // 月・対象・宛先を切り替えるたびに増やす。同じ条件へ戻っても、前回の取得結果を今の画面の結果と取り違えない。
  const [scheduleSeq, setScheduleSeq] = useState(0);
  const [menuSeq, setMenuSeq] = useState(0);
  const [scheduleLoaded, setScheduleLoaded] = useState<Loaded>(null);
  const [menuLoaded, setMenuLoaded] = useState<Loaded>(null);

  const monthKey = `${year}-${String(month).padStart(2, "0")}`;
  const accountStatus: LoadStatus = account.attempt !== accountAttempt ? "loading" : account.id ? "ready" : "error";
  const draftUserId = accountStatus === "ready" ? account.id : null;
  // 下書きはアカウントと宛先ごとに分ける。メニューはブロックと個人指定も鍵に含め、
  // 別の部員宛てに切り替えたとき前の宛先の下書き（メニューID込み）を持ち込まない。
  const scheduleDraftKey = draftUserId ? monthlyPlanningDraftKey(draftUserId, monthKey, `schedule:${scheduleScope}`, []) : null;
  const menuDraftKey = draftUserId ? monthlyPlanningDraftKey(draftUserId, monthKey, `menu:${scheduleScope}:${block}`, targetIds) : null;
  const scheduleRequest = scheduleDraftKey ? `${scheduleDraftKey}#${scheduleSeq}` : null;
  const scheduleStatus = accountStatus === "ready" ? statusFor(scheduleLoaded, scheduleRequest) : accountStatus;
  const menuRequest = scheduleStatus === "ready" && menuDraftKey ? `${menuDraftKey}#${scheduleRequest}#${menuSeq}` : null;
  const menuStatus: LoadStatus = !canMenu ? "ready" : statusFor(menuLoaded, menuRequest);
  const days = useMemo(() => Array.from({ length: new Date(year, month, 0).getDate() }, (_, index) => {
    const date = `${monthKey}-${String(index + 1).padStart(2, "0")}`;
    return { date, day: index + 1, weekday: WEEKDAYS[new Date(year, month - 1, index + 1).getDay()] };
  }), [month, monthKey, year]);
  const sheetBackedCommonMenu = block === "middle_long" && targetIds.length === 0;

  useEffect(() => {
    let active = true;
    // 下書きの置き場所を分けるためだけに使う（権限の判定には使わない）。
    void getCurrentUserId().then(
      (id) => { if (active) setAccount({ attempt: accountAttempt, id }); },
      () => { if (active) setAccount({ attempt: accountAttempt, id: null }); },
    );
    return () => { active = false; };
  }, [accountAttempt]);

  useEffect(() => {
    if (!scheduleRequest || !scheduleDraftKey) return;
    const request = scheduleRequest;
    const storedKey = scheduleDraftKey;
    let active = true;
    const supabase = createClient();
    const { start, end } = monthRange(year, month);
    void Promise.all([
      supabase.from("practice_schedules").select("*").gte("schedule_date", start).lt("schedule_date", end).eq("schedule_type", "practice").order("created_at").order("id"),
      supabase.from("profiles").select("id, display_name, avatar_url, blocks, grade").eq("status", "active").order("display_name"),
      supabase.from("venues").select("*").order("pinned", { ascending: false }).order("sort"),
    ]).then(([scheduleResult, memberResult, venueResult]) => {
      if (!active) return;
      // 会場が読めないまま保存すると会場の詳細が消えるので、3つとも読めたときだけ入力させる。
      if (scheduleResult.error || memberResult.error || venueResult.error || !scheduleResult.data || !memberResult.data || !venueResult.data) {
        setScheduleLoaded({ key: request, status: "error" });
        return;
      }
      const rows = schedulesForScope(scheduleResult.data as PracticeSchedule[], scheduleScope);
      const entries = planningRows(rows);
      const server = Object.fromEntries(entries.map(({ key, row }) => [key, scheduleDraftOf(row)]));
      const stored = readStoredDrafts<ScheduleDraft>(localStorage, storedKey, "schedules");
      const { drafts, restoredDates, conflicts } = restoreDrafts(server, stored.drafts, stored.conflicts);
      setLoadedSchedules(rows);
      setScheduleConflicts(conflicts);
      setSchedules(Object.fromEntries(entries.map(({ key, row }) => [key, row])));
      setScheduleDrafts(drafts);
      setRowStates(markRestored("schedule", restoredDates, stored.unknownDates));
      setMembers(memberResult.data as AuthorMini[]);
      setVenues(venueResult.data as VenueRow[]);
      setScheduleLoaded({ key: request, status: "ready" });
    }, () => { if (active) setScheduleLoaded({ key: request, status: "error" }); });
    return () => { active = false; };
  }, [month, scheduleDraftKey, scheduleRequest, scheduleScope, year]);

  useEffect(() => {
    if (!canMenu || !menuRequest || !menuDraftKey) return;
    const request = menuRequest;
    const storedKey = menuDraftKey;
    let active = true;

    let unavailable = false;
    async function loadMenus(): Promise<Record<string, MenuDraft> | null> {
      if (!loadedSchedules.length) return {};
      const client = createClient();
      const ids = loadedSchedules.map((schedule) => schedule.id);
      const [menus, snapshot] = await Promise.all([
        client.from("practice_menus").select("*, targets:practice_menu_targets(user_id)")
          .in("schedule_id", ids).eq("target_block", block),
        sheetBackedCommonMenu
          ? fetch(`/api/middle-long-menus?months=${month}`, { cache: "no-store" })
            .then(async (response) => response.ok ? await response.json() as MiddleLongMenuSnapshot : null).catch(() => null)
          : null,
      ]);
      if (menus.error || !menus.data) return null;
      const db = dbMenuDrafts(menus.data as PracticeMenu[], loadedSchedules, targetIds);
      if (!sheetBackedCommonMenu) return db;
      const sheet = snapshot && sheetMenuDrafts(snapshot, loadedSchedules, month);
      unavailable = !sheet;
      let disabled = snapshot?.disabledScheduleIds;
      if (!disabled) {
        const result = await client.from("middle_long_menu_sync").select("schedule_id").in("schedule_id", ids).eq("disabled", true);
        if (result.error || !result.data) return null;
        disabled = result.data.map((row) => row.schedule_id);
      }
      const drafts = sheet ?? {};
      for (const { key, row } of planningRows(loadedSchedules)) {
        const syncDisabled = disabled.includes(row.id);
        const local = db[key] ?? { content: "", pace: "", remark: "", supplement: "" };
        drafts["local:" + key] = withBase({ ...local, scheduleId: row.id, syncDisabled });
      }
      return drafts;
    }

    void loadMenus().catch(() => null).then((server) => {
      if (!active) return;
      if (!server) { setMenuLoaded({ key: request, status: "error" }); return; }
      const stored = readStoredDrafts<MenuDraft>(localStorage, storedKey, "menus");
      const { drafts, restoredDates, conflicts } = restoreDrafts(server, stored.drafts, stored.conflicts);
      setOriginalMenus(server);
      setSheetUnavailable(unavailable);
      setMenuDrafts(drafts);
      setMenuConflicts(conflicts);
      setRowStates(markRestored("menu", restoredDates, stored.unknownDates));
      if (sheetBackedCommonMenu) {
        setExpandedDates(Object.entries(server).filter(([, draft]) => !!(draft.pace || draft.remark || draft.supplement)).map(([date]) => date));
      }
      setMenuLoaded({ key: request, status: "ready" });
    });
    return () => { active = false; };
  }, [block, canMenu, loadedSchedules, menuDraftKey, menuRequest, month, sheetBackedCommonMenu, targetIds]);

  // 入力のたびにすぐ端末へ残す（遅らせると、直後の月移動や画面を閉じたときに消える）。
  // 読み込みが済んだ宛先の分だけ書く。読み込み前に書くと、まだ画面にない下書きを消してしまう。
  useEffect(() => {
    let ok = true;
    if (scheduleStatus === "ready" && scheduleDraftKey) ok = persistDrafts(localStorage, scheduleDraftKey, "schedule", scheduleDrafts, rowStates, scheduleConflicts) && ok;
    if (canMenu && menuStatus === "ready" && menuDraftKey) ok = persistDrafts(localStorage, menuDraftKey, "menu", menuDrafts, rowStates, menuConflicts) && ok;
    // 端末（外部）へ書いた結果を画面へ反映する。結果が変わったときだけ更新するので連鎖しない。
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (ok === storageFailed) setStorageFailed(!ok);
  }, [canMenu, menuConflicts, menuDraftKey, menuDrafts, menuStatus, rowStates, scheduleConflicts, scheduleDraftKey, scheduleDrafts, scheduleStatus, storageFailed]);

  function removeStoredDrafts() {
    try {
      if (scheduleDraftKey) localStorage.removeItem(scheduleDraftKey);
      if (menuDraftKey) localStorage.removeItem(menuDraftKey);
    } catch { /* 端末に残せないだけで、画面の状態は変えない */ }
  }
  /** メニューの宛先（ブロック・個人指定）を変える。今の宛先の下書きは入力のたびに残してあるので、画面から外すだけ。 */
  function switchMenuTarget(apply: () => void) {
    setMenuDrafts({}); setMenuConflicts({});
    setRowStates((current) => Object.fromEntries(Object.entries(current).filter(([key]) => !key.startsWith("menu:"))));
    setMenuSeq((seq) => seq + 1);
    apply();
  }
  function resetList() {
    setSchedules({}); setLoadedSchedules([]); setScheduleDrafts({}); setMenuDrafts({}); setRowStates({}); setError(null);
    setScheduleConflicts({}); setMenuConflicts({});
    setScheduleSeq((seq) => seq + 1);
  }
  function moveMonth(delta: number) {
    const next = new Date(year, month - 1 + delta, 1);
    resetList();
    setYear(next.getFullYear()); setMonth(next.getMonth() + 1);
  }
  function changeScope(next: ScheduleScope) {
    resetList();
    setScheduleScope(next);
    // 中長距離・短距離の一覧では、そのブロックのメニューを書く。全体の一覧だけ設定で選ぶ。
    if (next !== "all") setBlock(next);
  }
  function retryLoad() {
    if (accountStatus === "error") { setAccountAttempt((attempt) => attempt + 1); return; }
    if (scheduleStatus === "error") { resetList(); return; }
    setMenuSeq((seq) => seq + 1);
  }
  function setRowState(kind: RowKind, date: string, state: RowState) { setRowStates((current) => ({ ...current, [stateKey(kind, date)]: state })); }
  function updateSchedule(date: string, patch: Partial<ScheduleDraft>) {
    const draft = { ...(scheduleDrafts[date] ?? { base: "", time: "", venue: "", note: "" }), ...patch };
    setScheduleDrafts((current) => ({ ...current, [date]: draft }));
    if (patch.scope && !isScheduleSavable(draft)) return;
    setRowState("schedule", date, "dirty");
  }
  function updateMenu(date: string, patch: Partial<MenuDraft>) { setMenuDrafts((current) => ({ ...current, [date]: { scheduleId: current[date]?.scheduleId, syncDisabled: current[date]?.syncDisabled, id: current[date]?.id, base: current[date]?.base ?? "", content: current[date]?.content ?? "", pace: current[date]?.pace ?? "", remark: current[date]?.remark ?? "", supplement: current[date]?.supplement ?? "", ...patch } })); setRowState("menu", date, "dirty"); }

  async function saveSchedule(date: string, userId: string): Promise<PracticeSchedule | null> {
    const draft = scheduleDrafts[date]; if (!isScheduleSavable(draft)) return schedules[date] ?? null;
    if (!canSchedule) return null;
    setRowState("schedule", date, "saving");
    const supabase = createClient();
    const scope = draft.scope ?? scheduleScope;
    const loaded = draft.id ? schedules[date] : undefined;
    const [calendarDate, extraId] = date.split("#");
    // 空だった日に別の人が先に作成した場合だけ保留。明示的な追加は別の予定として保存する。
    if (!draft.id && !extraId) {
      const check = await supabase.from("practice_schedules").select("*")
        .eq("schedule_date", calendarDate).eq("schedule_type", "practice")
        .then((result) => result, () => ({ data: null, error: true }));
      if (check.error || !check.data) {
        setError("その日の予定を確認できませんでした。もう一度お試しください");
        setRowState("schedule", date, "error");
        return null;
      }
      const existing = (check.data as PracticeSchedule[]).find((row) => row.schedule_date === calendarDate && scopeOf(row.target_blocks) === scope);
      if (existing) { holdScheduleConflict(date, draft, schedulesForScope([existing], scheduleScope)[0]); return null; }
    }
    const payload = { schedule_date: calendarDate, meeting_time: draft.time || null, venue_name: draft.venue || null, ...venueDetails(venues, draft.venue || null), note: draft.note || null, target_blocks: blocksOf(scope) };
    // 読み込んだ予定が手元にない既存IDは、新規作成にも更新にも進めない。
    if (draft.id && loaded?.id !== draft.id) { holdScheduleConflict(date, draft, null); return null; }
    let result;
    if (draft.id && loaded) {
      // 読み込んだときの値のままの場合だけ更新する（他の人が先に直した予定を上書きしない）。
      let update = supabase.from("practice_schedules").update(payload).eq("id", draft.id).eq("schedule_date", calendarDate).eq("schedule_type", "practice").filter("target_blocks", "eq", `{${loaded.target_blocks.join(",")}}`);
      for (const column of ["meeting_time", "venue_name", "location", "note"] as const) {
        const value = loaded[column];
        update = value === null ? update.is(column, null) : update.eq(column, value);
      }
      result = await update.select("*").maybeSingle();
    } else {
      result = await supabase.from("practice_schedules").insert({ ...payload, id: extraId, schedule_type: "practice", created_by: userId }).select("*").maybeSingle();
    }
    if (result.error && !result.error.code) throw new Error("Schedule save result unknown");
    if (result.error) { setRowState("schedule", date, "error"); return null; }
    if (!result.data) {
      if (!draft.id) throw new Error("Schedule save result unknown");
      // 0件: 更新されていない。今の予定を読み直し、他の人の更新・削除か、権限で拒否されたかを分ける。
      const fresh = await supabase.from("practice_schedules").select("*").eq("id", draft.id).maybeSingle().then((value) => value, () => ({ data: null, error: true }));
      if (fresh.error) { setError("保存できませんでした。予定の今の状態を確認できません。もう一度お試しください"); setRowState("schedule", date, "error"); return null; }
      const row = fresh.data as PracticeSchedule | null;
      if (row && baseOf(scheduleDraftOf(row)) === baseOf(scheduleDraftOf(loaded ?? row))) { setRowState("schedule", date, "error"); return null; }
      holdScheduleConflict(date, draft, row && schedulesForScope([row], scheduleScope)[0]);
      return null;
    }
    const saved = result.data as PracticeSchedule;
    setSchedules((current) => ({ ...current, [date]: saved }));
    setScheduleDrafts((current) => ({ ...current, [date]: { ...current[date], id: saved.id, scope: scopeOf(saved.target_blocks), base: baseOf(scheduleDraftOf(saved)) } }));
    setRowState("schedule", date, "saved");
    return saved;
  }

  /** 保存しようとした入力が、今の予定と食い違った。入力は保留して残し、画面は今の予定に合わせる。 */
  function holdScheduleConflict(date: string, draft: ScheduleDraft, current: PracticeSchedule | null | undefined) {
    setScheduleConflicts((conflicts) => ({ ...conflicts, [date]: draft }));
    setSchedules((rows) => { const next = { ...rows }; if (current) next[date] = current; else delete next[date]; return next; });
    setScheduleDrafts((drafts) => { const next = { ...drafts }; if (current) next[date] = scheduleDraftOf(current); else delete next[date]; return next; });
    setRowStates((states) => { const next = { ...states }; delete next[stateKey("schedule", date)]; return next; });
    setError("他の人が先に変更した予定があります。「要確認」の行を確かめてください。");
  }
  function holdMenuConflict(date: string, draft: MenuDraft, current: MenuDraft | null) {
    setMenuConflicts((conflicts) => ({ ...conflicts, [date]: draft }));
    setMenuDrafts((drafts) => { const next = { ...drafts }; if (current) next[date] = current; else delete next[date]; return next; });
    setRowStates((states) => { const next = { ...states }; delete next[stateKey("menu", date)]; return next; });
    setError("他の人が先に変更したメニューがあります。「要確認」の行を確かめてください。");
  }
  /** 保留した入力を、今の値の上に未保存として載せる（本人が選んだときだけ）。 */
  function adoptConflict(kind: RowKind, date: string) {
    if (kind === "schedule") {
      const draft = scheduleConflicts[date];
      setScheduleDrafts((current) => ({ ...current, [date]: { ...draft, id: current[date]?.id, base: current[date]?.base ?? "" } }));
    } else {
      const draft = menuConflicts[date];
      setMenuDrafts((current) => ({ ...current, [date]: { ...draft, scheduleId: current[date]?.scheduleId, id: current[date]?.id, base: current[date]?.base ?? "" } }));
    }
    discardConflict(kind, date);
    setRowState(kind, date, "dirty");
  }
  function discardConflict(kind: RowKind, date: string) {
    const drop = <T,>(current: Record<string, T>) => { const next = { ...current }; delete next[date]; return next; };
    if (kind === "schedule") setScheduleConflicts(drop); else setMenuConflicts(drop);
  }

  function syncedKey(day: string) {
    return rowKeys.find((key) => key.split("#")[0] === day && isScheduleSavable(scheduleDrafts[key])
      && (scheduleDrafts[key].scope ?? scheduleScope) !== "short" && !menuDrafts["local:" + key]?.syncDisabled);
  }

  function menuScheduleKey(key: string) {
    if (!sheetBackedCommonMenu) return key;
    return key.startsWith("local:") ? key.slice(6) : syncedKey(key) ?? key;
  }

  async function saveMenu(date: string, savedSchedule?: PracticeSchedule) {
    const draft = menuDrafts[date];
    const local = date.startsWith("local:");
    const writeSheet = sheetBackedCommonMenu && !local;
    setRowState("menu", date, "saving");
    const schedule = savedSchedule ?? schedules[menuScheduleKey(date)];
    if (!schedule || !draft || (local && draft.scheduleId && draft.scheduleId !== schedule.id) || (writeSheet && (!syncedKey(date) || sheetUnavailable))) {
      setRowState("menu", date, "error");
      return false;
    }
    if (local) {
      const original = originalMenus[date];
      const changedText = (["content", "pace", "remark", "supplement"] as const)
        .some((field) => draft[field] !== (original?.[field] ?? ""));
      if (changedText && (!draft.syncDisabled || !hasMenuValue(draft))) {
        setRowState("menu", date, "error");
        return false;
      }
      if (!!draft.syncDisabled !== !!original?.syncDisabled) {
        const { data, error } = await createClient().from("middle_long_menu_sync")
          .upsert({ schedule_id: schedule.id, disabled: !!draft.syncDisabled }).select("schedule_id,disabled").maybeSingle();
        if ((error && !error.code) || (!error && !data)) throw new Error("Sync setting save result unknown");
        if (error || data?.schedule_id !== schedule.id || data.disabled !== draft.syncDisabled) {
          setRowState("menu", date, "error");
          return false;
        }
        const confirmed = withBase({ ...(original ?? { content: "", pace: "", remark: "", supplement: "" }), scheduleId: schedule.id, syncDisabled: draft.syncDisabled });
        setOriginalMenus((current) => ({ ...current, [date]: confirmed }));
        setMenuDrafts((current) => ({ ...current, [date]: { ...draft, base: confirmed.base } }));
      }
      if (!changedText) { setRowState("menu", date, "saved"); return true; }
    }

    if (draft.id && !writeSheet) {
      // 読み込んだときから他の人が直した・消したメニューは上書きしない。
      const fresh = await createClient().from("practice_menus").select("id, content, pace, remark, supplement").eq("id", draft.id).maybeSingle().then((value) => value, () => ({ data: null, error: true }));
      if (fresh.error) { setRowState("menu", date, "error"); return false; }
      const current = fresh.data ? withBase({ ...menuDraftOf(fresh.data as PracticeMenu),
        ...(local ? { scheduleId: schedule.id, syncDisabled: originalMenus[date]?.syncDisabled } : {}) }) : null;
      if (current?.base !== (local ? originalMenus[date]?.base : draft.base)) { holdMenuConflict(date, draft, current); return false; }
    }

    if (writeSheet) {
      const response = await fetch("/api/middle-long-menus", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ scheduleId: schedule.id, content: draft.content, pace: draft.pace, remark: draft.remark, supplement: draft.supplement }),
      });
      if (!response.ok) {
        if (response.status >= 500) throw new Error("Menu save result unknown");
        setRowState("menu", date, "error");
        return false;
      }
      setMenuDrafts((current) => ({ ...current, [date]: withBase({ ...draft, base: undefined }) }));
      setRowState("menu", date, "saved");
      return true;
    }

    const { data, error: saveError } = await createClient().rpc("save_practice_menu", {
      target_schedule_id: schedule.id,
      menu_content: draft.content.trim(),
      menu_status: local ? "published" : status,
      menu_target_block: block,
      target_user_ids: targetIds,
      target_menu_id: draft.id ?? undefined,
      menu_pace: draft.pace.trim() || undefined,
      menu_remark: draft.remark.trim() || undefined,
      menu_supplement: targetIds.length === 0 ? draft.supplement.trim() || undefined : undefined,
    });
    if ((saveError && !saveError.code) || (!saveError && typeof data !== "string")) throw new Error("Menu save result unknown");
    if (saveError) { setRowState("menu", date, "error"); return false; }
    const supplement = targetIds.length === 0 ? draft.supplement.trim() : "";
    const saved = withBase({ ...menuDraftOf({ id: data, content: draft.content.trim(), pace: draft.pace.trim(), remark: draft.remark.trim(), supplement }), ...(local ? { scheduleId: schedule.id, syncDisabled: draft.syncDisabled } : {}) });
    setMenuDrafts((current) => ({ ...current, [date]: saved }));
    setOriginalMenus((current) => ({ ...current, [date]: saved }));
    setRowState("menu", date, "saved");
    return true;
  }

  async function saveAll(): Promise<boolean> {
    if (savingAll || uncertainSave || scheduleStatus !== "ready") return false;
    setSavingAll(true); setError(null);
    try {
      // 本人IDは保存のたびに検証済みのものを1回だけ取る（行ごとに取り直さない）。
      let userId: string | null;
      try {
        const { data: { user }, error: authError } = await createClient().auth.getUser();
        userId = authError ? null : user?.id ?? null;
      } catch { userId = null; }
      if (!userId) { setError("ログインを確認できませんでした。もう一度お試しください"); return false; }
      const verifiedUserId = userId;
      const scheduleDates = rowKeys.filter((date) => needsSave(rowStates[stateKey("schedule", date)]) && isScheduleSavable(scheduleDrafts[date]));
      const menuKeys = sheetBackedCommonMenu ? [...rowKeys.map((key) => "local:" + key), ...days.map((day) => day.date)] : rowKeys;
      const menuDates = menuStatus !== "ready" ? [] : menuKeys.filter((date) => needsSave(rowStates[stateKey("menu", date)]) && (sheetBackedCommonMenu || hasMenuValue(menuDrafts[date])));
      const selectedKeys = new Set([...scheduleDates.map((date) => stateKey("schedule", date)), ...menuDates.map((date) => stateKey("menu", date))]);
      const excludedKeys = Object.keys(rowStates).filter((key) => needsSave(rowStates[key]) && !selectedKeys.has(key));
      if (excludedKeys.length) setRowStates((current) => ({ ...current, ...Object.fromEntries(excludedKeys.map((key) => [key, "error" as const])) }));
      const failed = excludedKeys.length + await savePlanningBatch({
        scheduleDates,
        menuDates,
        saveSchedule: (date) => saveSchedule(date, verifiedUserId),
        // 同じ一括保存内で予定保存が失敗した行をもう一度送らない。
        menuScheduleKey, saveMenu,
        markMenuFailed: (date) => setRowState("menu", date, "error"),
      });
      if (failed) setError(`${failed}件を保存できませんでした。赤い行を確認してください。`);
      return failed === 0;
    } catch {
      // 送った行の結果が分からない。再送せず、結果不明として下書きに残す（読み込み直したとき保存済みなら消える）。
      setUncertainSave(true);
      setRowStates((current) => Object.fromEntries(Object.entries(current).map(([key, state]) => [key, state === "saving" ? "unknown" : state])));
      return false;
    } finally {
      setSavingAll(false);
    }
  }

  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  // 予定を作れない人（メニューだけ書く人）には、予定がある日だけを出す。
  const extraKeys = [...new Set([...Object.keys(schedules), ...Object.keys(scheduleDrafts), ...Object.keys(scheduleConflicts), ...Object.keys(menuConflicts)])]
    .filter((key) => key.includes("#"));
  const rows = days.flatMap((day) => {
    const keys = [day.date, ...extraKeys.filter((key) => key.startsWith(day.date + "#"))];
    return keys.map((date, index) => ({ ...day, date, calendarDate: day.date, last: index === keys.length - 1 }));
  });
  const rowKeys = rows.map(({ date }) => date);
  const visibleDays = (!canSchedule
    ? rows.filter(({ date }) => !!schedules[date])
    : showActiveOnly
      ? rows.filter(({ date }) => schedules[date] || scheduleDrafts[date] || scheduleConflicts[date])
      : rows
  ).toSorted((a, b) => {
    const aPast = a.date < today;
    const bPast = b.date < today;
    return aPast === bPast ? a.calendarDate.localeCompare(b.calendarDate) : aPast ? 1 : -1;
  });
  const dirtyCount = Object.values(rowStates).filter(needsSave).length;
  // 結果不明の行も、画面を閉じる前の確認の対象にする（保存の対象にはしない）。
  const conflictCount = Object.keys(scheduleConflicts).length + Object.keys(menuConflicts).length;
  const hasDirtyChanges = dirtyCount > 0 || conflictCount > 0 || Object.values(rowStates).includes("unknown");
  useEffect(() => { onDirtyChange?.(hasDirtyChanges); }, [hasDirtyChanges, onDirtyChange]);
  useImperativeHandle(ref, () => ({ save: saveAll }));
  const saveBatch = saveAll;
  const busy = savingAll || uncertainSave;
  useFormDraft({ dirty: hasDirtyChanges, busy, onSave: async () => { if (await saveBatch()) onSaved?.(); } });
  useEffect(() => {
    onDraftChange?.({ dirty: hasDirtyChanges, busy, onSave: async () => { if (await saveBatch()) onSaved?.(); } });
  }, [onDraftChange, hasDirtyChanges, busy, saveBatch, onSaved]);
  useEffect(() => () => onDraftChange?.(null), [onDraftChange]);
  function isExpanded(date: string) { return expandedDates.includes(date); }
  function toggleExpanded(date: string) { setExpandedDates((current) => current.includes(date) ? current.filter((item) => item !== date) : [...current, date]); }
  function isOpen(date: string) { return openDates.includes(date); }
  function toggleOpen(date: string) { setOpenDates((current) => current.includes(date) ? current.filter((item) => item !== date) : [...current, date]); }
  /** 予定とメニューのうち、いちばん注意が要る状態を行に出す。 */
  function dayState(date: string): RowState | undefined {
    const states = [rowStates[stateKey("schedule", date)], rowStates[stateKey("menu", date)], rowStates[stateKey("menu", "local:" + date)]];
    return STATE_PRIORITY.find((state) => states.includes(state));
  }
  const menuSaveLabel = sheetBackedCommonMenu ? "練習ごとに同期を設定" : status === "published" ? "公開" : "下書き";
  const menuSettingsSummary = `${BLOCKS[block].label}・${targetIds.length ? `${targetIds.length}人を個人指定` : "ブロック全体"}・${menuSaveLabel}`;
  const menuLabel = `メニュー（${BLOCKS[block].label}${targetIds.length ? "・個人指定" : ""}）`;
  const listLabel = accountStatus === "error" ? "ログイン状態" : "予定";

  return <div className="space-y-4"><fieldset disabled={busy} className="min-w-0 space-y-4">
    <div>
      <p className="section-label mb-1.5">表示する練習</p>
      <SegmentedControl items={(Object.keys(SCOPE_LABELS) as ScheduleScope[]).map((key) => ({ key, label: SCOPE_LABELS[key] }))} value={scheduleScope} onChange={(value) => changeScope(value as ScheduleScope)} />
      <p className="mt-1.5 text-xs text-muted">
        {scheduleScope === "all" ? "全員向けの予定が出ます。" : `${SCOPE_LABELS[scheduleScope]}向けと全員向けの予定が出ます。`}
        {canSchedule && "時間・場所・詳細のいずれかを入力すると、同じ日に練習を追加できます。"}
      </p>
    </div>
    <div className="flex items-center justify-between rounded-xl bg-bg px-2 py-1">
      <button data-ui-action="icon" type="button" aria-label="前の月" onClick={() => moveMonth(-1)} className="flex h-11 w-11 items-center justify-center rounded-full pressable focus-visible:outline-2 focus-visible:outline-accent"><ChevronLeft aria-hidden="true" /></button>
      <strong>{year}年{month}月</strong>
      <button data-ui-action="icon" type="button" aria-label="次の月" onClick={() => moveMonth(1)} className="flex h-11 w-11 items-center justify-center rounded-full pressable focus-visible:outline-2 focus-visible:outline-accent"><ChevronRight aria-hidden="true" /></button>
    </div>
    {canMenu && <div className={`rounded-xl border bg-card ${!sheetBackedCommonMenu && status === "draft" ? "border-warning/50" : "border-separator"}`}>
      <button data-ui-disclosure type="button" aria-expanded={settingsOpen} onClick={() => setSettingsOpen((open) => !open)} className="flex min-h-11 w-full items-center gap-2 px-3 py-2 text-left">
        <span className="min-w-0 flex-1">
          <span className="block text-xs font-semibold">メニューの設定</span>
          <span className={`block text-xs ${!sheetBackedCommonMenu && status === "draft" ? "font-semibold text-warning" : "text-muted"}`}>{menuSettingsSummary}</span>
        </span>
        <ChevronDown size={16} aria-hidden="true" className={`shrink-0 text-muted transition-transform ${settingsOpen ? "rotate-180" : ""}`} />
      </button>
      {settingsOpen && <div className="space-y-3 border-t border-separator p-3">
        {scheduleScope === "all" && <Select value={block} onValueChange={(value) => switchMenuTarget(() => setBlock(value as Block))} ariaLabel="メニューのブロック" options={EDITABLE_BLOCK_ORDER.map((item) => ({ value: item, label: BLOCKS[item].label }))} />}
        <PersonPicker people={members} value={targetIds} onChange={(next) => switchMenuTarget(() => setTargetIds(next))} label="個人指定（空ならブロック全体）" />
        {sheetBackedCommonMenu ? (
          <p className="rounded-xl bg-accent/5 px-3 py-2 text-xs text-muted">
            中長距離の共通メニューは同じ日の練習で共有します。同期を外すと、その練習だけアプリ内でメニューを公開できます。
          </p>
        ) : (
          <div className={`rounded-xl border p-3 ${status === "published" ? "border-accent/30 bg-accent/5" : "border-warning/30 bg-warning/5"}`}>
            <p className="section-label mb-2">保存後の状態</p>
            <SegmentedControl items={[{ key: "published", label: "公開" }, { key: "draft", label: "下書き" }]} value={status} onChange={(value) => setStatus(value as "draft" | "published")} />
            <p className="mt-2 text-xs text-muted">{status === "published" ? "保存するとすぐに部員へ公開されます" : MENU_DRAFT_VISIBILITY_DESCRIPTION}</p>
          </div>
        )}
      </div>}
    </div>}
    {scheduleStatus !== "ready" ? (
      scheduleStatus === "loading"
        ? <p role="status" className="flex min-h-32 items-center justify-center gap-2 text-caption text-muted"><LoaderCircle size={16} className="animate-spin" aria-hidden="true" />読み込み中…</p>
        : <RefreshStatus failed busy={false} hasData={false} label={listLabel} retry={retryLoad} />
    ) : <>
      <div className="flex items-center justify-between gap-3">{canSchedule ? <SegmentedControl className="w-52" items={[{ key: "all", label: "すべての日" }, { key: "active", label: "予定あり" }]} value={showActiveOnly ? "active" : "all"} onChange={(value) => setShowActiveOnly(value === "active")} /> : <span className="text-xs text-muted">予定がある日のみ表示</span>}<span className="shrink-0 text-xs text-muted">変更 {dirtyCount}件</span></div>
      {canMenu && (menuStatus === "error" || (menuStatus === "ready" && sheetUnavailable)) && <RefreshStatus failed busy={false} hasData={false} label="メニュー" retry={retryLoad} />}
      <div className="space-y-2">{visibleDays.map(({ date, calendarDate, last, day, weekday }) => {
        const draft = scheduleDrafts[date];
        const state = dayState(date);
        const open = isOpen(date);
        // メニューは予定に付く。予定がない日は、集合時間・場所・詳細のいずれかを入れると書けるようになる。
        const menuReady = !!schedules[date] || hasScheduleValue(draft);
        const localKey = "local:" + date;
        const eligible = sheetBackedCommonMenu && (draft?.scope ?? scheduleScope) !== "short";
        const disabled = eligible && !!menuDrafts[localKey]?.syncDisabled;
        const sharedMenu = eligible && !disabled && syncedKey(calendarDate) !== date;
        const menuKey = !sheetBackedCommonMenu ? date : disabled ? localKey : calendarDate;
        const editingSheet = needsSave(rowStates[stateKey("menu", calendarDate)]);
        const editingApp = (["content", "pace", "remark", "supplement"] as const)
          .some((field) => (menuDrafts[localKey]?.[field] ?? "") !== (originalMenus[localKey]?.[field] ?? ""));
        const venueLabel = draft?.venue ? venues.find((venue) => venue.name === draft.venue)?.short || draft.venue : "";
        const summary = [menuReady && SCOPE_LABELS[draft.scope ?? scheduleScope], draft?.time, venueLabel, draft?.note].filter(Boolean).join("・");
        const conflicts = [
          scheduleConflicts[date] && { kind: "schedule" as const, label: "予定", text: [scheduleConflicts[date].time, scheduleConflicts[date].venue, scheduleConflicts[date].note].filter(Boolean).join("・") },
          menuConflicts[localKey] && { kind: "menu" as const, key: localKey, label: "アプリのメニュー", text: [menuConflicts[localKey].syncDisabled ? "同期しない" : "同期する", menuConflicts[localKey].content, menuConflicts[localKey].pace, menuConflicts[localKey].remark, menuConflicts[localKey].supplement].filter(Boolean).join("・") },
          menuConflicts[date] && { kind: "menu" as const, label: "メニュー", text: [menuConflicts[date].content, menuConflicts[date].pace, menuConflicts[date].remark, menuConflicts[date].supplement].filter((value) => value.trim()).join("・") },
        ].filter((item) => !!item);
        return <section key={date} data-planning-day={calendarDate} className={`rounded-xl border bg-card ${state === "error" || state === "unknown" ? "border-danger" : conflicts.length ? "border-warning" : "border-separator"}`}>
          <button type="button" data-ui-disclosure aria-expanded={open} onClick={() => toggleOpen(date)} className="flex min-h-12 w-full items-center gap-2 px-3 py-2 text-left">
            <strong className={`min-w-[5.75rem] shrink-0 whitespace-nowrap text-sm tabular-nums ${calendarDate === today ? "text-accent" : ""}`}>{month}/{day}（{weekday}）</strong>
            <span className={`min-w-0 flex-1 truncate text-xs ${summary ? "text-ink" : "text-muted"}`}>{summary || (menuReady ? "予定あり" : "予定なし")}</span>
            {canMenu && menuStatus === "ready" && (disabled || hasMenuValue(menuDrafts[menuKey])) && <span className="shrink-0 rounded-full bg-accent/10 px-2 py-0.5 text-2xs font-semibold text-accent">{disabled ? "同期なし" : "メニュー"}</span>}
            {state ? <RowStatus state={state} /> : conflicts.length ? <span className="ml-auto text-xs font-semibold text-warning">要確認</span> : null}
            <ChevronDown size={16} aria-hidden="true" className={`shrink-0 text-muted transition-transform ${open ? "rotate-180" : ""}`} />
          </button>
          {open && <div className="space-y-4 border-t border-separator p-3">
            {conflicts.map((item) => <div key={item.key ?? item.kind} className="space-y-2 rounded-xl border border-warning/40 bg-warning/5 p-3 text-xs">
              <p>この端末に残っていた{item.label}の入力は、今の{item.label}と食い違うため反映していません（他の人の変更・削除、または別の{item.label}の入力です）。</p>
              <p className="whitespace-pre-wrap break-words text-muted">{item.text || "（空欄）"}</p>
              <div className="flex gap-2">
                <Button type="button" size="sm" variant="outline" onClick={() => adoptConflict(item.kind, item.key ?? date)}>この入力で書き直す</Button>
                <Button type="button" size="sm" variant="ghost" onClick={() => discardConflict(item.kind, item.key ?? date)}>破棄</Button>
              </div>
            </div>)}
            {canSchedule ? (
              <div className="space-y-2">
                <div className="grid grid-cols-2 gap-2">
                  <MeetingTimeField value={draft?.time ?? ""} onChange={(time) => updateSchedule(date, { time })} />
                  <VenueField label="練習場所" venues={venues} value={draft?.venue ?? ""} onChange={(venue) => updateSchedule(date, { venue })} />
                </div>
                <div>
                  <p className="section-label mb-1.5">この練習の対象</p>
                  <SegmentedControl
                    items={(Object.keys(SCOPE_LABELS) as ScheduleScope[]).map((key) => ({ key, label: SCOPE_LABELS[key] }))}
                    value={draft?.scope ?? scheduleScope}
                    onChange={(value) => updateSchedule(date, { scope: value as ScheduleScope })}
                  />
                  {schedules[date] && draft?.scope !== scopeOf(schedules[date].target_blocks) && (
                    <p className="mt-1 text-xs text-warning">
                      保存すると、この予定は「{SCOPE_LABELS[draft?.scope ?? scheduleScope]}」へ移ります。
                    </p>
                  )}
                </div>
                <div>
                  <p className="section-label mb-1.5">詳細</p>
                  <Textarea autoGrow rows={2} className="min-h-16" aria-label={`${month}/${day}の詳細`} placeholder="例: 集合方法、持ち物" value={draft?.note ?? ""} onChange={(event) => updateSchedule(date, { note: event.target.value })} />
                </div>
              </div>
            ) : draft?.note ? <p className="whitespace-pre-wrap text-xs text-muted">{draft.note}</p> : null}
            {canSchedule && last && menuReady && <Button type="button" variant="outline" className="w-full" onClick={() => {
              const key = calendarDate + "#" + crypto.randomUUID();
              setScheduleDrafts((current) => ({ ...current, [key]: { base: "", time: "", venue: "", note: "", scope: scheduleScope === "all" ? draft?.scope ?? "all" : scheduleScope } }));
              setOpenDates((current) => [...current.filter((item) => item !== date), key]);
            }}>同じ日に練習を追加</Button>}
            {canMenu && eligible && menuReady && menuStatus === "ready" && (
              <Toggle label="スプレッドシートと同期しない" checked={disabled}
                disabled={disabled ? editingApp : editingSheet}
                description={(disabled ? editingApp : editingSheet) ? "入力中のメニューを保存すると切り替えられます。" :
                  disabled ? "この練習のメニューはアプリ内だけで公開します。" : "同じ日の中長距離の共通メニューを使います。"}
                onChange={() => updateMenu(localKey, { syncDisabled: !disabled })} />
            )}
            {canMenu && (!sheetBackedCommonMenu || eligible) && (sharedMenu && menuReady
              ? <p className="text-xs text-muted">同期中の練習で同じメニューを共有しています。</p>
              : eligible && !disabled && sheetUnavailable && menuReady
              ? <p className="text-xs text-danger">スプレッドシートを読み込めませんでした。同期を外すとアプリ内で入力できます。</p>
              : !menuReady
              ? <p className="border-t border-separator pt-3 text-xs text-muted">時間・場所・詳細のいずれかを入れると、メニューを書けます。</p>
              : menuStatus !== "ready"
                ? <p className="border-t border-separator pt-3 text-xs text-muted">{menuStatus === "loading" ? "メニューを読み込み中…" : "メニューを取得できませんでした。上の「再試行」から読み込み直してください。"}</p>
                : menuFields({
                    label: menuLabel,
                    dateLabel: `${month}/${day}`,
                    block,
                    individual: targetIds.length > 0,
                    draft: menuDrafts[menuKey],
                    expanded: isExpanded(date),
                    onToggle: () => toggleExpanded(date),
                    onChange: (patch) => updateMenu(menuKey, patch),
                  }))}
          </div>}
        </section>;
      })}</div>
    </>}
    {storageFailed && <p className="text-center text-caption text-warning">この端末に下書きを残せませんでした。保存するまで画面を閉じないでください。</p>}
    {error && <p role="alert" className="text-center text-caption text-danger">{error}</p>}
    <FormModalFooter><Button size="lg" className={`w-full ${savingAll ? "opacity-100" : ""}`} disabled={busy || dirtyCount === 0 || scheduleStatus !== "ready"} onClick={() => { void saveAll().then((ok) => { if (ok) onSaved?.(); }); }}>{savingAll ? <><LoaderCircle size={18} className="animate-spin" />保存中…</> : <><Save size={17} />変更をまとめて保存（{dirtyCount}件）</>}</Button></FormModalFooter>
  </fieldset>
    {uncertainSave && <div role="alert" className="space-y-2 text-caption text-danger">
      <p>保存結果を確認できませんでした。予定一覧の予定とメニューを確認してください</p>
      <Button type="button" variant="outline" asChild><a href="/schedule" target="_blank" rel="noreferrer">予定一覧を確認</a></Button>
      <Button type="button" variant="outline" onClick={() => {
        removeStoredDrafts(); setRowStates({}); setUncertainSave(false); onClose?.();
      }}>結果を確認して、今回の入力を終了</Button>
    </div>}
  </div>;
});

/** 1日分のメニュー入力欄（ブロックごとに詳細欄が違う）。 */
function menuFields({ label, dateLabel, block, individual, draft, expanded, onToggle, onChange }: {
  label: string;
  dateLabel: string;
  block: Block;
  individual: boolean;
  draft?: MenuDraft;
  expanded: boolean;
  onToggle: () => void;
  onChange: (patch: Partial<MenuDraft>) => void;
}) {
  const field = (name: "pace" | "remark" | "supplement", title: string, placeholder: string) => <div>
    <p className="section-label mb-1.5">{title}</p>
    <Textarea autoGrow rows={2} className="min-h-16" aria-label={`${dateLabel}の${title}`} placeholder={placeholder} value={draft?.[name] ?? ""} onChange={(event) => onChange({ [name]: event.target.value })} />
  </div>;
  return <div className="space-y-3 border-t border-separator pt-3">
    <div>
      <p className="section-label mb-1.5">{label}</p>
      <Textarea autoGrow rows={3} className="min-h-20" aria-label={`${dateLabel}の${label}`} placeholder="例: 400m×10（つなぎ200m）" value={draft?.content ?? ""} onChange={(event) => onChange({ content: event.target.value })} />
    </div>
    {(block === "middle_long" || block === "short") && <button data-ui-disclosure aria-expanded={expanded} type="button" onClick={onToggle} className="inline-flex min-h-11 items-center gap-1 text-xs font-semibold text-accent">
      {expanded ? <ChevronUp size={14} aria-hidden="true" /> : <ChevronDown size={14} aria-hidden="true" />}
      {expanded ? "詳細を閉じる" : block === "middle_long" ? "ペース・補足・補強を入力" : "説明を入力"}
    </button>}
    {block === "middle_long" && expanded && <>
      {field("pace", "ペース", "例: 距離ごとの設定ペース")}
      {field("remark", "補足", "例: 変更条件、注意点")}
      {!individual && field("supplement", "補強", "補強内容を入力")}
    </>}
    {block === "short" && expanded && field("remark", "説明", "例: 目的、走り方、注意点")}
  </div>;
}

function RowStatus({ state }: { state?: RowState }) {
  if (state === "saving") return <span className="ml-auto inline-flex items-center gap-1 text-xs text-muted"><LoaderCircle size={13} className="animate-spin" aria-hidden="true" />保存中</span>;
  if (state === "saved") return <span className="ml-auto inline-flex items-center gap-1 text-xs font-semibold text-success"><Check size={13} aria-hidden="true" />保存済み</span>;
  if (state === "error") return <span className="ml-auto text-xs font-semibold text-danger">保存失敗</span>;
  if (state === "unknown") return <span className="ml-auto text-xs font-semibold text-danger">結果不明</span>;
  if (state === "dirty") return <span className="ml-auto text-xs text-warning">未保存</span>;
  return null;
}
