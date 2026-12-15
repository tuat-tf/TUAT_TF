// お知らせの締切表示。日付はすべてJSTの YYYY-MM-DD（今日は jstToday() で得る）。

export type NoticeDeadlineTone = "today" | "tomorrow" | "overdue" | "upcoming";

export interface NoticeDeadlineStatus {
  tone: NoticeDeadlineTone;
  /** 色に頼らず状態が分かる文言。 */
  label: string;
}

function addDays(date: string, days: number): string {
  const [year, month, day] = date.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10);
}

/** 締切日と今日（どちらもJSTの日付）から、一覧に出す締切の状態を返す。締切なしは null。 */
export function noticeDeadlineStatus(deadline: string | null | undefined, today: string): NoticeDeadlineStatus | null {
  if (!deadline) return null;
  if (deadline < today) return { tone: "overdue", label: "期限切れ" };
  if (deadline === today) return { tone: "today", label: "本日締切" };
  if (deadline === addDays(today, 1)) return { tone: "tomorrow", label: "明日締切" };
  const [, month, day] = deadline.split("-").map(Number);
  return { tone: "upcoming", label: `${month}/${day}締切` };
}
