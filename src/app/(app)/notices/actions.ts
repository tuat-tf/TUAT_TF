"use server";

import { createClient } from "@/lib/supabase/server";
import { getCurrentUserId } from "@/lib/supabase/auth";

/**
 * 通知の既読・削除。DBの結果を確かめて返す（拒否や通信失敗を成功として扱わない）。
 * - ok: 反映できた。既に既読・既に削除済みのような正当な0件もここに入る（notFound で区別）。
 * - failed: DBが拒否した、または結果を確かめられなかった。画面は元の状態に戻す。
 *   remains: 削除できず、通知がまだ残っていると確かめた。
 */
export type NotificationActionResult = { ok: true; notFound?: boolean } | { ok: false; remains?: boolean };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function isIsoTimestamp(value: unknown): value is string {
  return typeof value === "string" && value.length <= 40 && !Number.isNaN(Date.parse(value));
}

export async function markNotificationAsRead(id: string): Promise<NotificationActionResult> {
  if (typeof id !== "string" || !UUID.test(id)) return { ok: false };
  const [userId, supabase] = await Promise.all([getCurrentUserId(), createClient()]);
  const { data, error } = await supabase
    .from("notifications")
    .update({ is_read: true })
    .eq("id", id)
    .eq("user_id", userId)
    .select("id");
  if (error || !data) return { ok: false };
  return data.length ? { ok: true } : { ok: true, notFound: true };
}

/**
 * 画面に読み込んだ通知までを既読にする。`through` は読み込んだ中でいちばん新しい通知の作成日時。
 * 画面を開いたあとに届いた通知は既読にしない（ベルに残す）。
 */
export async function markNotificationsReadThrough(through: string): Promise<NotificationActionResult> {
  if (!isIsoTimestamp(through)) return { ok: false };
  const [userId, supabase] = await Promise.all([getCurrentUserId(), createClient()]);
  const { error } = await supabase
    .from("notifications")
    .update({ is_read: true })
    .eq("user_id", userId)
    .eq("is_read", false)
    .lte("created_at", through);
  return error ? { ok: false } : { ok: true };
}

export async function deleteNotification(id: string): Promise<NotificationActionResult> {
  if (typeof id !== "string" || !UUID.test(id)) return { ok: false };
  const [userId, supabase] = await Promise.all([getCurrentUserId(), createClient()]);
  const { data, error } = await supabase
    .from("notifications")
    .delete()
    .eq("id", id)
    .eq("user_id", userId)
    .select("id");
  if (error || !data) return { ok: false };
  if (data.length) return { ok: true };
  // 0件: 既に消えたのか、残っているのに消せなかったのかを、本人の通知を読み直して分ける。
  const check = await supabase.from("notifications").select("id").eq("id", id).eq("user_id", userId);
  if (check.error || !check.data) return { ok: false };
  return check.data.length ? { ok: false, remains: true } : { ok: true, notFound: true };
}
