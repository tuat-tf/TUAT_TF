import { describe, expect, it } from "vitest";
import { recordDraftValues, recordSaveBlocker, valuesForDate } from "./record-form-state";

describe("record form date switching", () => {
  it("starts a day without a draft empty instead of carrying the previous day's input", () => {
    const dayA = { ...recordDraftValues(null, "2026-12-01"), memo: "A日の練習" };
    const { values, fromDraft } = valuesForDate("2026-12-02", null);
    expect(fromDraft).toBe(false);
    expect(values).toEqual(recordDraftValues(null, "2026-12-02"));
    expect(values.memo).not.toBe(dayA.memo);
  });

  it("opens the day's own draft, and ignores a draft that belongs to another day", () => {
    const draftB = { ...recordDraftValues(null, "2026-12-02"), memo: "B日の下書き" };
    expect(valuesForDate("2026-12-02", draftB)).toEqual({ values: draftB, fromDraft: true });
    expect(valuesForDate("2026-12-03", draftB).fromDraft).toBe(false);
  });

  it("does not save until the shown day's record and the field settings are loaded", () => {
    const base = { editing: false, date: "2026-12-02", loadedDate: "2026-12-02", fieldsFailed: false, pendingDate: null };
    expect(recordSaveBlocker(base)).toBeNull();
    // A日を読み込んだ後にB日へ切り替え、B日の取得に失敗した（通信が戻っても読み直すまで保存しない）
    expect(recordSaveBlocker({ ...base, loadedDate: "2026-12-01" })).toMatch("読み込めていません");
    expect(recordSaveBlocker({ ...base, loadedDate: null })).not.toBeNull();
    expect(recordSaveBlocker({ ...base, fieldsFailed: true })).toMatch("項目");
    // 結果不明のA日の保存を、B日を表示したまま再送しない
    expect(recordSaveBlocker({ ...base, pendingDate: "2026-12-01" })).toMatch("結果");
    expect(recordSaveBlocker({ ...base, pendingDate: "2026-12-02" })).toBeNull();
    // 記録カードからの編集は、渡された記録を使う
    expect(recordSaveBlocker({ ...base, editing: true, loadedDate: null })).toBeNull();
  });
});
