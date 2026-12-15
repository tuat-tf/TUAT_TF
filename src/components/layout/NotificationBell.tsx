"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Bell } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { startVisiblePolling } from "@/lib/visible-poll";

/**
 * 本番PCの構成では Realtime を使わないので、未読数を定期的に見に行く。
 * アプリ全体で回数の多い呼び出しなので、お知らせに秒単位の即時性は求めず
 * 間隔を広めに取り、画面を見ていない間は止める（戻った瞬間に取り直す）。
 */
const PC_POLL_INTERVAL_MS = 120_000;
/** お知らせ画面が既読にしたことをベルへ知らせる。 */
export const NOTIFICATIONS_READ_EVENT = "track-app:notifications-read";

export function NotificationBell({
  userId,
  initialUnread,
}: {
  userId: string;
  initialUnread: number;
}) {
  const [unread, setUnread] = useState(initialUnread);

  useEffect(() => {
    const supabase = createClient();
    const load = async (signal?: AbortSignal) => {
      let query = supabase.from("notifications")
        .select("*", { count: "exact", head: true })
        .eq("user_id", userId).eq("is_read", false);
      if (signal) query = query.abortSignal(signal);
      const { count, error } = await query;
      if (error) throw error;
      return count;
    };
    const receive = (count: number | null) => { if (typeof count === "number") setUnread(count); };
    const stop = startVisiblePolling({ intervalMs: PC_POLL_INTERVAL_MS, load, receive });
    // お知らせ画面で既読にしたら、次の定期確認を待たずに赤い丸を更新する（失敗したら前の表示のまま）。
    const read = () => { void load().then(receive, () => {}); };
    window.addEventListener(NOTIFICATIONS_READ_EVENT, read);
    return () => {
      stop();
      window.removeEventListener(NOTIFICATIONS_READ_EVENT, read);
    };
  }, [userId]);

  return (
    <Link
      data-glass-control
      href="/notices"
      prefetch={false}
      aria-label={unread > 0 ? `お知らせ、未読${unread}件` : "お知らせ"}
      className="relative flex h-9 w-9 items-center justify-center text-accent pressable"
    >
      <Bell size={22} strokeWidth={2} />
      {unread > 0 && (
        <span className="absolute right-1.5 top-1.5 h-2.5 w-2.5 rounded-full border-2 border-bg bg-red-500" />
      )}
    </Link>
  );
}
