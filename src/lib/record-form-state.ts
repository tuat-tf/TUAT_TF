import type { IntensityValues } from "@/components/features/IntensityInput";
import type { Condition, PracticeRecord } from "@/types";

/** 練習記録フォームの、画面に依存しない処理（日付ごとの入力値・保存できるかの判定）。 */

export const EMPTY: IntensityValues = { low: "", mid: "", high: "", speed: "" };

const numStr = (n: number) => (n && n > 0 ? String(n) : "");
export type RecordDraftValues = {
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
export type RecordSaveValues = Pick<PracticeRecord, "recorded_date" | "dist_low" | "dist_mid" | "dist_high" | "dist_speed" | "dist_actual" | "strides" | "result_text" | "strength_text" | "menu_text" | "focus_text" | "memo" | "condition" | "custom">;

export function recordDraftValues(record: PracticeRecord | null | undefined, date: string): RecordDraftValues {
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

export function serializeRecordDraft(draft: RecordDraftValues): string {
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
 * 日付を切り替えたときに画面へ出す値。その日の下書きがあればその続き、なければ空欄から始める
 * （前の日の入力を残したまま次の日の記録として保存しない）。保存済みの記録は読み込めてから重ねる。
 */
export function valuesForDate(next: string, dayDraft: RecordDraftValues | null | undefined): { values: RecordDraftValues; fromDraft: boolean } {
  if (dayDraft && dayDraft.date === next) return { values: dayDraft, fromDraft: true };
  return { values: recordDraftValues(null, next), fromDraft: false };
}

/**
 * 保存してはいけない理由。表示中の日付の記録と項目設定を読み終え、前に送った保存の結果が
 * 別の日のものでないときだけ保存する。null なら保存してよい。
 */
export function recordSaveBlocker(input: { editing: boolean; date: string; loadedDate: string | null; fieldsFailed: boolean; pendingDate: string | null }): string | null {
  if (input.pendingDate && input.pendingDate !== input.date) return "前に保存した日の結果をまだ確認できていません。日付を戻して「保存結果を確認」を押してください";
  if (input.fieldsFailed) return "記録の項目を読み込めていません。再試行してから保存してください";
  if (!input.editing && input.loadedDate !== input.date) return "この日の記録をまだ読み込めていません。読み込んでから保存してください";
  return null;
}
