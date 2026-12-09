/**
 * PostgREST用の「練習記録に表示できる内容がある」OR条件。
 *
 * custom は NOT NULL DEFAULT '{}' のJSONB。固定項目がすべて空でも、
 * 「独り言」など利用者が追加したスプレッドシート列だけに値がある記録を
 * タイムラインとプロフィールから落とさない。
 */
// Computed in Postgres before LIMIT/cursors so empty rows cannot consume a page.
export const RECORD_NONEMPTY_OR = "record_has_content.eq.true";

/** Zero-only sheet placeholders are not a post; keep all meaningful custom text. */
export function hasCustomRecordContent(value: unknown): boolean {
  if (typeof value === "number") return Number.isFinite(value) && value !== 0;
  if (typeof value !== "string") return false;
  const text = value.trim();
  return text !== "" && !/^[+-]?0+(?:\.0+)?$/.test(text);
}

/**
 * A same-day record found only at save time was never shown in the form, so a
 * blank field means "not entered here", not "clear it". Keep the saved value.
 */
export function keepSavedWhereBlank<T extends Record<string, unknown>>(values: T, saved: Record<string, unknown>): T {
  const blank = (value: unknown) => value === null || value === undefined || value === 0 || value === "";
  const out: Record<string, unknown> = { ...values };
  for (const [key, value] of Object.entries(values)) {
    if (key === "custom") {
      const entered = Object.fromEntries(Object.entries((value ?? {}) as Record<string, unknown>).filter(([, item]) => !blank(item)));
      out.custom = { ...((saved.custom ?? {}) as Record<string, unknown>), ...entered };
    } else if (blank(value) && key in saved) out[key] = saved[key];
  }
  return out as T;
}
