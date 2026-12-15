"use client";
import { OCTOBER_START, type SheetTransition } from "@/lib/sheet-period";

import { useFocusAnchor } from "@/components/ui/use-focus-anchor";
import { forwardRef, useEffect, useImperativeHandle, useMemo, useState, useId, useRef } from "react";

import { useRouter } from "next/navigation";
import { LoaderCircle } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { atomicSave, atomicSaveMessage } from "@/lib/atomic-save";
import { jstToday } from "@/lib/date";
import { canSaveRecord, customRecordFields, recordFieldHidden, recordFieldLabel } from "@/lib/record-fields";
import { hasCustomRecordContent, keepSavedWhereBlank } from "@/lib/record-content";
import { IntensityInput, type IntensityValues } from "@/components/features/IntensityInput";
import { recordFieldsFromJson } from "@/lib/profile-normalize";
import { Textarea } from "@/components/ui/textarea";
import { HashtagField } from "@/components/post/HashtagTextarea";
import { DraftRestoredNotice } from "@/components/post/DraftRestoredNotice";
import { format, parseISO } from "date-fns";
import { usePostDraft } from "@/hooks/use-post-draft";
import { clearPostDraft, listPostDrafts, readPostDraft, type PostDraft } from "@/lib/post-drafts";
import { isRecordHashtagField } from "@/lib/hashtags";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { RefreshStatus } from "@/components/ui/refresh-status";
import { FormModalFooter, useFormDraft } from "@/components/ui/form-modal";
import { useToast } from "@/components/ui/toast";
import { CONDITIONS, CONDITION_ORDER } from "@/lib/constants";
import type { Condition, PracticeRecord, RecordFieldDef } from "@/types";

/** write-through: 記録のメインがスプシの部員の保存を、その場でスプシへ反映する（タスク16） */
async function pushRecordToSheet(recordId: string): Promise<{ ok: boolean; error?: string; unmapped?: string[] }> {
  try {
    const res = await fetch("/api/sheets/push-record", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ recordId }),
    });
    const json = await res.json();
    if (!res.ok || !json.ok) {
      return { ok: false, error: json.error ?? "スプレッドシートに書き込めませんでした" };
    }
    return { ok: true, unmapped: json.unmapped ?? [] };
  } catch {
    return { ok: false, error: "スプレッドシートに書き込めませんでした（通信エラー）" };
  }
}

const EMPTY: IntensityValues = { low: "", mid: "", high: "", speed: "" };

const numStr = (n: number) => (n && n > 0 ? String(n) : "");
type RecordDraftValues = {
  date: string;
  dist: IntensityValues;
  actualDistance: string;
  strides: string;
  resultText: string;
  strengthText: string;
  menuText: string;
  focusText: string;
  memo: string;
  condition: Condition | null;
  customValues: Record<string, string>;
};
type RecordSaveValues = Pick<PracticeRecord, "recorded_date" | "dist_low" | "dist_mid" | "dist_high" | "dist_speed" | "dist_actual" | "strides" | "result_text" | "strength_text" | "menu_text" | "focus_text" | "memo" | "condition" | "custom">;

function recordDraftValues(record: PracticeRecord | null | undefined, date: string): RecordDraftValues {
  const customValues: Record<string, string> = {};
  for (const [key, value] of Object.entries(record?.custom ?? {})) {
    customValues[key] = value == null ? "" : String(value);
  }
  return {
    date,
    dist: record
      ? {
          low: numStr(record.dist_low),
          mid: numStr(record.dist_mid),
          high: numStr(record.dist_high),
          speed: numStr(record.dist_speed),
        }
      : { ...EMPTY },
    actualDistance: numStr(record?.dist_actual ?? 0),
    strides: record?.strides ?? "",
    resultText: record?.result_text ?? "",
    strengthText: record?.strength_text ?? "",
    menuText: record?.menu_text ?? "",
    focusText: record?.focus_text ?? "",
    memo: record?.memo ?? "",
    condition: record?.condition ?? null,
    customValues,
  };
}

function serializeRecordDraft(draft: RecordDraftValues): string {
  return JSON.stringify({
    ...draft,
    dist: Object.fromEntries(Object.entries(draft.dist).map(([key, value]) => [key, value.trim()])),
    actualDistance: draft.actualDistance.trim(),
    strides: draft.strides.trim(),
    resultText: draft.resultText.trim(),
    strengthText: draft.strengthText.trim(),
    menuText: draft.menuText.trim(),
    focusText: draft.focusText.trim(),
    memo: draft.memo.trim(),
    customValues: Object.entries(draft.customValues)
      .map(([key, value]) => [key, value.trim()])
      .filter(([, value]) => value !== "")
      .sort(([a], [b]) => a.localeCompare(b)),
  });
}

/**
 * 練習記録フォーム。新規投稿と編集の両対応。
 * record を渡すと編集モード（その記録を更新）になる。
 */
export type RecordFormHandle = { save: () => void; discardDraft: () => void };
export const RecordForm = forwardRef<RecordFormHandle, { userId: string; isMiddleLong: boolean; record?: PracticeRecord; recordSource?: "app" | "sheet"; recordFields?: RecordFieldDef[]; sheetTransition?: SheetTransition | null; systemRecordForm?: boolean; onDone: () => void; onDirtyChange?: (dirty: boolean) => void }>(function RecordForm({ userId, isMiddleLong, record, recordFields, sheetTransition, systemRecordForm = false, onDone, onDirtyChange }, ref) {
  const router = useRouter();
  const formId = useId();
  const { showToast } = useToast();
  const editing = !!record;

  // 新規作成では、閉じる前の書きかけ（端末の下書き）があれば続きから開く。記録カードからの編集は対象外。
  // 下書きは日付ごとに残る。開いたときは今日の分（今日の下書きがあればその続き）。ほかの日の下書きは日付の下から開く。
  // 最後に書いた日を開くと、日付に気づかず今日の練習を前の日へ保存してしまうため（2026-12-11 所有者指示）。
  const [restored, setRestored] = useState<PostDraft<RecordDraftValues> | null>(() => {
    if (editing) return null;
    const today = jstToday();
    return listPostDrafts<RecordDraftValues>("record", userId, (values) => values.date).find((draft) => draft.slot === today) ?? null;
  });
  /** ほかに下書きが残っている日（今の日付を除く）。 */
  const [draftDates, setDraftDates] = useState<string[]>([]);
  /** 下書きと保存済みの記録を読み終えた日付。読み終えるまでは、その日の下書きを書きも消しもしない。 */
  const [loadedDate, setLoadedDate] = useState<string | null>(null);
  const [initial] = useState(() => restored?.values ?? recordDraftValues(record, record?.recorded_date ?? jstToday()));
  const [date, setDate] = useState(initial.date);
  const [dist, setDist] = useState<IntensityValues>(initial.dist);
  const [actualDistance, setActualDistance] = useState(initial.actualDistance);
  const [strides, setStrides] = useState(initial.strides);
  const [resultText, setResultText] = useState(initial.resultText);
  const [strengthText, setStrengthText] = useState(initial.strengthText);
  const [menuText, setMenuText] = useState(initial.menuText);
  const [focusText, setFocusText] = useState(initial.focusText);
  const [memo, setMemo] = useState(initial.memo);
  const [condition, setCondition] = useState<Condition | null>(initial.condition);
  /** 下書きの続きを開いた日。その日の保存済み記録は、上書きに使わず比較の基準にだけ使う。 */
  const restoredDateRef = useRef(restored?.values.date ?? null);
  /** その下書きを残した時刻。これより後に保存された記録があれば、下書きのほうが古い。 */
  const restoredSavedAtRef = useRef(restored?.savedAt ?? 0);
  const [reloadKey, setReloadKey] = useState(0);
  const [loadFailed, setLoadFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [unconfirmed, setUnconfirmed] = useState(false);
  const [draftId] = useState(() => record?.id ?? crypto.randomUUID());
  const saveState = useRef({ uncertain: false });
  // 同じ日の記録のうち、値をこのフォームに読み込んだもの（空欄＝消す、と扱ってよい記録）
  const formRecordIdRef = useRef<string | null>(null);
  const pendingSave = useRef<{ id: string; updating: boolean; values: RecordSaveValues } | null>(null);
  const [error, setError] = useState<string | null>(null);
  useImperativeHandle(ref, () => ({ save: () => { void submit(); }, discardDraft: () => postDraft.finish() }));
  // 新規作成モードでその日の記録が既にあるか（1日1記録ルール。見つかったら編集扱いでフォームへ読み込む）
  const [hasExistingSameDay, setHasExistingSameDay] = useState(false);
  // 保存済みの記録が遅れて届き上の欄が伸びても、選んだ欄を画面上の同じ位置に保つ。
  const keepFocusedInPlace = useFocusAnchor();

  // カスタム項目（プロフィールで設定したもの）。フォームに動的に追加する。
  // 呼び出し側が取得済みプロフィールから渡していれば、それを使い再フェッチしない。
  const historicalFields = systemRecordForm && record?.record_fields_version != null ? (record.record_fields_snapshot ?? []) : null;
  const [configuredFields, setConfiguredFields] = useState<RecordFieldDef[]>(historicalFields ?? (sheetTransition && sheetTransition.mode !== "off" && date < OCTOBER_START ? sheetTransition.legacy.record_fields : recordFields) ?? []);
  const fieldEnabled = (key: Parameters<typeof recordFieldHidden>[1]) => {
    if (isMiddleLong && key === "dist_actual") return false;
    return systemRecordForm
      ? configuredFields.some((field) => field.key === key && !field.hidden)
      : !recordFieldHidden(configuredFields, key);
  };
  const customFields = useMemo(() => customRecordFields(configuredFields), [configuredFields]);
  const visibleIntensities = systemRecordForm
    ? (["low", "mid", "high", "speed"] as const).filter((key) => fieldEnabled(`dist_${key}` as Parameters<typeof recordFieldHidden>[1]))
    : undefined;
  const [customValues, setCustomValues] = useState<Record<string, string>>(initial.customValues);
  const [baselineSnapshot, setBaselineSnapshot] = useState(() =>
    serializeRecordDraft(recordDraftValues(record, record?.recorded_date ?? jstToday())),
  );
  const currentSnapshot = useMemo(() => serializeRecordDraft({
    date,
    dist,
    actualDistance,
    strides,
    resultText,
    strengthText,
    menuText,
    focusText,
    memo,
    condition,
    customValues,
  }), [actualDistance, condition, customValues, date, dist, focusText, memo, menuText, resultText, strengthText, strides]);
  const hasMeaningfulContent =
    Object.values(dist).some((value) => value.trim() !== "") ||
    actualDistance.trim() !== "" ||
    strides.trim() !== "" ||
    resultText.trim() !== "" ||
    strengthText.trim() !== "" ||
    menuText.trim() !== "" ||
    focusText.trim() !== "" ||
    memo.trim() !== "" ||
    condition !== null ||
    Object.values(customValues).some((value) => value.trim() !== "");
  // 非同期の読み込みが、入力中の内容を上書きしないための参照
  const snapshotRef = useRef(currentSnapshot);
  const baselineRef = useRef(baselineSnapshot);
  const appliedDateRef = useRef<string | null>(null);
  useEffect(() => { snapshotRef.current = currentSnapshot; baselineRef.current = baselineSnapshot; });
  const dirty = hasMeaningfulContent || record || hasExistingSameDay ? currentSnapshot !== baselineSnapshot : false;
  useEffect(() => { onDirtyChange?.(dirty); }, [dirty, onDirtyChange]);
  const draftValues = useMemo<RecordDraftValues>(() => ({
    date, dist, actualDistance, strides, resultText, strengthText, menuText, focusText, memo, condition, customValues,
  }), [actualDistance, condition, customValues, date, dist, focusText, memo, menuText, resultText, strengthText, strides]);
  // 保存済みの記録と同じ内容なら下書きは要らない（開き直せば記録から読み込まれる）。
  const postDraft = usePostDraft("record", editing ? null : userId, draftValues, !dirty, { slot: date, hold: loadedDate !== date });
  function applyValues(values: RecordDraftValues) {
    setDist(values.dist); setActualDistance(values.actualDistance); setStrides(values.strides);
    setResultText(values.resultText); setStrengthText(values.strengthText); setMenuText(values.menuText);
    setFocusText(values.focusText); setMemo(values.memo); setCondition(values.condition); setCustomValues(values.customValues);
  }
  /**
   * 日付を切り替える。切り替える前の日の書きかけは、その日の下書きに残る（usePostDraft）。
   * 切り替えた先の日に下書きがあれば、端末にあるのですぐその続きを開く。保存済みの記録は比較の基準にだけ使う。
   */
  function changeDate(next: string) {
    const dayDraft = editing ? null : readPostDraft<RecordDraftValues>("record", userId, Date.now(), next);
    setDate(next);
    if (dayDraft && dayDraft.values.date === next) {
      applyValues(dayDraft.values);
      setRestored(dayDraft);
      restoredDateRef.current = next;
      restoredSavedAtRef.current = dayDraft.savedAt;
    } else {
      setRestored(null);
      restoredDateRef.current = null;
    }
  }
  /** 復元した下書きを捨て、その日の保存済みの記録（なければ空）から書き直す。 */
  function discardRestored() {
    postDraft.clear();
    setRestored(null);
    setLoadedDate(null);
    restoredDateRef.current = null;
    appliedDateRef.current = null;
    applyValues(recordDraftValues(null, date));
    setReloadKey((key) => key + 1);
  }
  useFormDraft({ dirty: false, busy: saving, onSave: submit });

  useEffect(() => {
    if (recordFields) return;
    const supabase = createClient();
    supabase
      .from("profiles")
      .select("record_fields")
      .eq("id", userId)
      .maybeSingle()
      .then(({ data, error: fieldsError }) => {
        // 読めなかったときに項目を空にすると、入力欄が消えたように見える。失敗として案内する。
        if (fieldsError) { setLoadFailed(true); return; }
        setConfiguredFields(recordFieldsFromJson(data?.record_fields ?? null));
      }, () => setLoadFailed(true));
  }, [userId, recordFields, reloadKey]);

  // 練習記録は1日1件（1日1記録ルール）。新規作成モードで日付を選ぶたび、その日の記録が
  // 既にあれば「新規作成」ではなく実質的な編集としてフォームへ読み込む（未入力に見える状態で
  // 保存し既存の内容を消してしまう事故を防ぐ）。DBをSupabase単独に統合した際は見直す可能性があるが、
  // 'sheet'メインの部員はシート行と1:1対応のため当面はこのルールを維持する。
  useEffect(() => {
    if (editing) return; // 記録カードからの編集は渡された record をそのまま使う（対象外）
    let active = true;
    const requestSnapshot = snapshotRef.current;
    const supabase = createClient();
    supabase
      .from("practice_records")
      .select("*")
      .eq("user_id", userId)
      .eq("recorded_date", date)
      .order("created_at", { ascending: true })
      .limit(1)
      .maybeSingle()
      .then(({ data, error: readError }) => {
        if (!active) return;
        // 取得できなかった日を「記録なし」として新規入力の画面にしない。
        if (readError) { setLoadFailed(true); return; }
        setLoadFailed(false);
        const found = data as PracticeRecord | null;
        keepFocusedInPlace();
        setLoadedDate(date);
        setDraftDates(listPostDrafts<RecordDraftValues>("record", userId, (values) => values.date)
          .map((draft) => draft.slot).filter((slot) => slot !== date && slot <= jstToday()).sort());
        setHasExistingSameDay(!!found);
        const nextDraft = recordDraftValues(found, date);
        const applyFieldSet = () => {
          if (systemRecordForm && found?.record_fields_version != null) setConfiguredFields(found.record_fields_snapshot ?? []);
          else if (recordFields) setConfiguredFields(sheetTransition && sheetTransition.mode !== "off" && date < OCTOBER_START ? sheetTransition.legacy.record_fields : recordFields);
        };
        // 下書きの続きを開いた日は、保存済みの記録で上書きせず、変更の比較にだけ使う。
        formRecordIdRef.current = null;
        if (restoredDateRef.current === date) {
          restoredDateRef.current = null;
          const savedAfterDraft = !!found?.updated_at && Date.parse(found.updated_at) > restoredSavedAtRef.current;
          if (!savedAfterDraft || snapshotRef.current !== requestSnapshot) {
            appliedDateRef.current = date;
            applyFieldSet();
            setBaselineSnapshot(serializeRecordDraft(nextDraft));
            return;
          }
          // 下書きを残した後に、この日の記録が保存されている（記録カード・別の端末・シート）。
          // 古い下書きで新しい記録を上書きしないよう、下書きは捨てて保存済みの記録を開く。
          clearPostDraft("record", userId, date);
          setRestored(null);
          appliedDateRef.current = null;
        }
        // 読み込み中、または同じ日の再取得中に入力が進んでいたら、打っている内容を消さない。
        const edited = snapshotRef.current !== requestSnapshot ||
          (appliedDateRef.current === date && snapshotRef.current !== baselineRef.current);
        if (edited) return;
        appliedDateRef.current = date;
        setDist(nextDraft.dist);
        setActualDistance(nextDraft.actualDistance);
        setStrides(nextDraft.strides);
        setResultText(nextDraft.resultText);
        setStrengthText(nextDraft.strengthText);
        setMenuText(nextDraft.menuText);
        setFocusText(nextDraft.focusText);
        setMemo(nextDraft.memo);
        setCondition(nextDraft.condition);
        setCustomValues(nextDraft.customValues);
        applyFieldSet();
        formRecordIdRef.current = found?.id ?? null;
        setBaselineSnapshot(serializeRecordDraft(nextDraft));
      }, () => { if (active) setLoadFailed(true); });
    return () => {
      active = false;
    };
  }, [date, editing, systemRecordForm, userId, recordFields, sheetTransition, reloadKey, keepFocusedInPlace]);

  function buildCustom(): Record<string, string | number | null> {
    const out: Record<string, string | number | null> = { ...(record?.custom ?? {}) };
    for (const f of customFields) {
      const raw = (customValues[f.key] ?? "").trim();
      if (!raw) out[f.key] = null;
      else out[f.key] = f.type === "number" ? parseFloat(raw) || 0 : raw;
    }
    return out;
  }

  async function submit() {
    if (saving) return;
    if (date > jstToday()) {
      setError("未来の日付は選べません");
      return;
    }
    const distTotal =
      (parseFloat(dist.low) || 0) +
      (parseFloat(dist.mid) || 0) +
      (parseFloat(dist.high) || 0) +
      (parseFloat(dist.speed) || 0);
    const actualHasContent = fieldEnabled("dist_actual") && (parseFloat(actualDistance) || 0) > 0;
    const customHasContent = customFields.some((field) => hasCustomRecordContent(customValues[field.key]));
    const hasContent = isMiddleLong
      ? distTotal > 0 || actualHasContent ||
        (fieldEnabled("strides") && !!strides.trim()) ||
        (fieldEnabled("result_text") && !!resultText.trim()) ||
        (fieldEnabled("strength_text") && !!strengthText.trim()) ||
        (fieldEnabled("memo") && !!memo.trim()) ||
        (fieldEnabled("condition") && !!condition) ||
        customHasContent
      : (fieldEnabled("menu_text") && !!menuText.trim()) ||
        (fieldEnabled("focus_text") && !!focusText.trim()) ||
        (fieldEnabled("result_text") && !!resultText.trim()) ||
        (fieldEnabled("memo") && !!memo.trim()) ||
        (fieldEnabled("condition") && !!condition) ||
        customHasContent;
    const updatingExisting = editing || hasExistingSameDay;
    if (!canSaveRecord(hasContent, updatingExisting)) {
      setError(
        isMiddleLong
          ? "距離または表示中の項目を入力してください"
          : "表示中の項目を入力してください",
      );
      return;
    }

    setSaving(true);
    setError(null);
    try {
      const supabase = createClient();

      const custom = buildCustom();

      // 中長距離は距離系、それ以外はメニュー/目的系。使わない側は null/0 にする。
      const payload = isMiddleLong
        ? {
            recorded_date: date,
            dist_low: parseFloat(dist.low) || 0,
            dist_mid: parseFloat(dist.mid) || 0,
            dist_high: parseFloat(dist.high) || 0,
            dist_speed: parseFloat(dist.speed) || 0,
            dist_actual: parseFloat(actualDistance) || 0,
            strides: strides.trim() || null,
            result_text: resultText.trim() || null,
            strength_text: strengthText.trim() || null,
            menu_text: null,
            focus_text: null,
            memo: memo.trim() || null,
            condition,
            custom,
          }
        : {
            recorded_date: date,
            dist_low: 0,
            dist_mid: 0,
            dist_high: 0,
            dist_speed: 0,
            dist_actual: 0,
            strides: null,
            result_text: resultText.trim() || null,
            strength_text: null,
            menu_text: menuText.trim() || null,
            focus_text: focusText.trim() || null,
            memo: memo.trim() || null,
            condition,
            custom,
          };

      if (!pendingSave.current && !editing) {
        // 同じ日の記録が既にあれば新規ではなく更新する（1日1件に保つ＝重複防止。
        // 'sheet'メインの部員はシート行と1:1対応のため特に重要）
        const { data: sameDay, error: readError } = await supabase
          .from("practice_records")
          .select("*")
          .eq("user_id", userId)
          .eq("recorded_date", date)
          .order("created_at", { ascending: true })
          .limit(1)
          .maybeSingle();
        if (readError) {
          setError("この日の記録を確認できませんでした。入力は残っています");
          return;
        }
        // フォームに読み込んでいない記録（下書きの続き・読込前の入力・後から同期された行）は、
        // 空欄の項目を消さずに保存済みの値を残す。
        const values = sameDay && sameDay.id !== formRecordIdRef.current
          ? keepSavedWhereBlank(payload, sameDay as unknown as Record<string, unknown>)
          : payload;
        pendingSave.current = { id: sameDay?.id ?? draftId, updating: !!sameDay, values };
      }
      const attempt = pendingSave.current ?? { id: draftId, updating: editing, values: payload };
      pendingSave.current = attempt;
      const result = await atomicSave(saveState.current, async () => {
        const run = () => attempt.updating
          ? supabase.from("practice_records").update(attempt.values).eq("id", attempt.id).select().maybeSingle()
          // from_sheet はinsert時のみ設定する。既存記録の更新では変更しない。
          : supabase.from("practice_records").insert({ id: attempt.id, user_id: userId, from_sheet: false, ...attempt.values }).select().single();
        let response = await run();
        if (attempt.updating && !response.error && !response.data) {
          await supabase.auth.refreshSession();
          response = await run();
        }
        return { data: response.data, error: response.error ?? (!response.data ? { code: "42501" } : null) };
      }, async () => {
        const { data, error: readError } = await supabase.from("practice_records").select().eq("id", attempt.id).single();
        if (readError || !data || data.user_id !== userId) return null;
        const saved = data as unknown as Record<string, unknown>;
        return Object.entries(attempt.values).every(([key, value]) => key === "custom"
          ? JSON.stringify(Object.entries((saved.custom ?? {}) as object).sort()) === JSON.stringify(Object.entries(value ?? {}).sort())
          : saved[key] === value) ? data : null;
      });
      if (!result.ok) {
        setUnconfirmed(result.reason === "unknown");
        if (result.reason !== "unknown") pendingSave.current = null;
        setError(atomicSaveMessage(result.reason));
        return;
      }
      setUnconfirmed(false);
      const savedId = attempt.id;

      // DBへの保存はここで完了しているので、先にフォームを閉じる。下書きはもう要らない。
      postDraft.finish();
      router.refresh();
      onDone();

      // write-through: 連携シートがある場合は、閉じた後に裏でGASへ1回だけ反映する（応答を待たない）。
      // 保存の時点でDBトリガーが pending_sheet_push を立てており、取り込み側はその日を上書きしない。
      // 結果不明・部分成功は送信を保留する。未連携ならAPI側がskippedで返す。
      void pushRecordToSheet(savedId).then((pushResult) => {
        if (!pushResult.ok) {
          showToast(
            `記録は保存できました。${pushResult.error}`,
            "error",
          );
        } else if (pushResult.unmapped && pushResult.unmapped.length > 0) {
          showToast(
            `スプレッドシートに次の項目の欄がなかったので、その項目だけ書き込めませんでした: ${pushResult.unmapped.join("・")}`,
            "error",
          );
        }
      });
    } catch {
      setError("保存できませんでした。もう一度お試しください");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div data-ui-record-form className="min-w-0 space-y-4 pb-4">
    <fieldset disabled={saving || unconfirmed} className="min-w-0 space-y-4">
      {restored && <DraftRestoredNotice savedAt={restored.savedAt} onDiscard={discardRestored} />}
      {/* 日付 */}
      <div data-ui-record-field>
        <label htmlFor={`${formId}-date`} className="section-label mb-1.5 block">日付</label>
        <Input
          id={`${formId}-date`}
          type="date"
          value={date}
          max={jstToday()}
          onChange={(event) => changeDate(event.target.value)}
        />
        {!editing && draftDates.some((draftDate) => draftDate !== date) && (
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-caption text-muted2">
            <span>ほかの日の下書き</span>
            {draftDates.filter((draftDate) => draftDate !== date).map((draftDate) => (
              <button key={draftDate} type="button" data-ui-action="text" onClick={() => changeDate(draftDate)}
                className="min-h-8 rounded-full border border-separator px-2.5 font-semibold text-accent">
                {format(parseISO(draftDate), "M/d")}
              </button>
            ))}
          </div>
        )}
        {loadFailed && (
          <div className="mt-2">
            <RefreshStatus failed busy={false} hasData={false} label="この日の記録" retry={() => { setLoadFailed(false); setReloadKey((key) => key + 1); }} />
          </div>
        )}
        {!editing && hasExistingSameDay && (
          <p className="text-caption text-muted2 mt-1">
            この日の記録は既にあります。内容を読み込みました（保存すると更新されます）
          </p>
        )}
      </div>

      {/* 強度別距離（中長距離のみ） */}
      {isMiddleLong && (!systemRecordForm || (visibleIntensities?.length ?? 0) > 0 || fieldEnabled("strides")) && (
        <div data-ui-record-field>
          {(!systemRecordForm || (visibleIntensities?.length ?? 0) > 0) && <p className="section-label mb-1.5">強度別距離</p>}
          {(!systemRecordForm || (visibleIntensities?.length ?? 0) > 0) && <IntensityInput values={dist} onChange={setDist} visible={visibleIntensities} />}
          {systemRecordForm && fieldEnabled("dist_actual") && <div className="mt-2">
            <label htmlFor={`${formId}-dist_actual`} className="section-label mb-1.5 block">{recordFieldLabel(configuredFields, "dist_actual", "実際の距離")}</label>
            <div className="flex items-center gap-2"><Input id={`${formId}-dist_actual`} type="number" inputMode="decimal" min={0} step="0.1" placeholder="0" value={actualDistance} onChange={(event) => setActualDistance(event.target.value)} className="text-right" /><span className="text-caption">km</span></div>
          </div>}
          {fieldEnabled("strides") && <div className="mt-2 flex items-center gap-2">
            <label htmlFor={`${formId}-strides`} className="text-xs font-medium">{recordFieldLabel(configuredFields, "strides", "流し")}</label>
            {/* 本数だけでなく「100m×3」のような書き方もできる1行の自由入力 */}
            <Input
              id={`${formId}-strides`}
              placeholder="例: 100m×3"
              value={strides}
              onChange={(e) => setStrides(e.target.value)}
              className="h-9 min-w-0 flex-1"
            />
          </div>}
        </div>
      )}

      {systemRecordForm && configuredFields.filter((field) => !field.hidden).map((field) => {
        if (["dist_low", "dist_mid", "dist_high", "dist_speed", "dist_actual", "strides", "condition"].includes(field.key)) return null;
        const value = field.key === "menu_text" ? menuText
          : field.key === "focus_text" ? focusText
          : field.key === "result_text" ? resultText
          : field.key === "strength_text" ? strengthText
          : field.key === "memo" ? memo
          : customValues[field.key] ?? "";
        const setValue = (next: string) => {
          if (field.key === "menu_text") setMenuText(next);
          else if (field.key === "focus_text") setFocusText(next);
          else if (field.key === "result_text") setResultText(next);
          else if (field.key === "strength_text") setStrengthText(next);
          else if (field.key === "memo") setMemo(next);
          else setCustomValues((current) => ({ ...current, [field.key]: next }));
        };
        return <div key={field.key} data-ui-record-field>
          <label htmlFor={`${formId}-${field.key}`} className="section-label mb-1.5 block">{field.label}</label>
          {field.type === "number" ? <Input id={`${formId}-${field.key}`} type="number" inputMode="decimal" placeholder="0" value={value} onChange={(event) => setValue(event.target.value)} /> : isRecordHashtagField(field.key)
            ? <HashtagField id={`${formId}-${field.key}`} autoGrow={true} rows={field.key === "memo" ? 3 : 2} value={value} onValueChange={setValue} />
            : <Textarea id={`${formId}-${field.key}`} autoGrow={true} rows={2} value={value} onChange={(event) => setValue(event.target.value)} />}
        </div>;
      })}
      {/* メニュー（短距離・跳躍・投擲） */}
      {!systemRecordForm && !isMiddleLong && fieldEnabled("menu_text") && (
        <div data-ui-record-field>
          <label htmlFor={`${formId}-menu_text`} className="section-label mb-1.5 block">{recordFieldLabel(configuredFields, "menu_text", "メニュー")}</label>
          <HashtagField id={`${formId}-menu_text`} autoGrow={true}
            rows={2}
            placeholder="メニューを入力"
            value={menuText}
            onValueChange={setMenuText}
          />
        </div>
      )}

      {/* 目的・意識すること（短距離・跳躍・投擲） */}
      {!systemRecordForm && !isMiddleLong && fieldEnabled("focus_text") && (
        <div data-ui-record-field>
          <label htmlFor={`${formId}-focus_text`} className="section-label mb-1.5 block">{recordFieldLabel(configuredFields, "focus_text", "目的・意識すること")}</label>
          <HashtagField id={`${formId}-focus_text`} autoGrow={true}
            rows={2}
            placeholder="例: このメニューの狙い、意識したポイント"
            value={focusText}
            onValueChange={setFocusText}
          />
        </div>
      )}

      {/* 結果 */}
      {!systemRecordForm && fieldEnabled("result_text") && <div data-ui-record-field>
        <label htmlFor={`${formId}-result_text`} className="section-label mb-1.5 block">{recordFieldLabel(configuredFields, "result_text", isMiddleLong ? "結果" : "タイム")}</label>
        <HashtagField id={`${formId}-result_text`} autoGrow={true}
          rows={2}
          placeholder={isMiddleLong ? "例: 5000m 16'20\"" : "例: 100m 11.2 (+1.5)"}
          value={resultText}
          onValueChange={setResultText}
        />
      </div>}

      {/* 補強（中長距離のみ） */}
      {!systemRecordForm && isMiddleLong && fieldEnabled("strength_text") && (
        <div data-ui-record-field>
          <label htmlFor={`${formId}-strength_text`} className="section-label mb-1.5 block">{recordFieldLabel(configuredFields, "strength_text", "補強")}</label>
          <HashtagField id={`${formId}-strength_text`} autoGrow={true}
            rows={2}
            placeholder="例: 腹筋・背筋・体幹"
            value={strengthText}
            onValueChange={setStrengthText}
          />
        </div>
      )}

      {/* 感想 */}
      {!systemRecordForm && fieldEnabled("memo") && <div data-ui-record-field>
        <label htmlFor={`${formId}-memo`} className="section-label mb-1.5 block">{recordFieldLabel(configuredFields, "memo", "感想・振り返り")}</label>
        <HashtagField id={`${formId}-memo`} autoGrow={true}
          rows={3}
          placeholder="今日の練習を記録"
          value={memo}
          onValueChange={setMemo}
        />
      </div>}

      {/* カスタム項目（プロフィールで追加したもの） */}
      {!systemRecordForm && customFields.map((f) => (
        <div key={f.key} data-ui-record-field>
          <label htmlFor={`${formId}-${f.key}`} className="section-label mb-1.5 block">{f.label}</label>
          {f.type === "number" ? (
            <Input id={`${formId}-${f.key}`}
              type="number"
              inputMode="decimal"
              placeholder="0"
              value={customValues[f.key] ?? ""}
              onChange={(e) =>
                setCustomValues((v) => ({ ...v, [f.key]: e.target.value }))
              }
            />
          ) : (
            <Textarea id={`${formId}-${f.key}`} autoGrow={true}
              rows={2}
              value={customValues[f.key] ?? ""}
              onChange={(e) =>
                setCustomValues((v) => ({ ...v, [f.key]: e.target.value }))
              }
            />
          )}
        </div>
      ))}

      {/* コンディション */}
      {!systemRecordForm && fieldEnabled("condition") && <div data-ui-record-field>
        <p className="section-label mb-1.5">{recordFieldLabel(configuredFields, "condition", "コンディション")}</p>
        <div data-ui-group className="grid grid-cols-3 gap-2">
          {CONDITION_ORDER.map((c) => {
            const meta = CONDITIONS[c];
            const active = condition === c;
            return (
              <button
                data-ui-action="tile"
                key={c}
                type="button"
                aria-pressed={active}
                onClick={() => setCondition(active ? null : c)}
                className="h-14 rounded-xl border flex flex-col items-center justify-center gap-0.5 pressable"
                style={{
                  borderColor: active ? meta.color : "#e5e5ea",
                  backgroundColor: active ? meta.color + "14" : "#fff",
                }}
              >
                <span
                  className="text-xl leading-none font-semibold"
                  style={{ color: active ? meta.color : "#c7c7cc" }}
                >
                  {meta.symbol}
                </span>
                <span
                  className="text-2xs font-semibold"
                  style={{ color: active ? meta.color : "#8e8e93" }}
                >
                  {meta.label}
                </span>
              </button>
            );
          })}
        </div>
      </div>}

      </fieldset>
      {error && <p role="alert" className="text-caption text-danger text-center">{error}</p>}
      <FormModalFooter>
        <Button size="lg" onClick={submit} disabled={saving}>
          {saving ? <><LoaderCircle size={18} className="animate-spin" />保存中…</> : unconfirmed ? "保存結果を確認" : editing || hasExistingSameDay ? "更新する" : "投稿する"}
        </Button>
      </FormModalFooter>
    </div>
  );
});

