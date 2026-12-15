// お知らせと個人通知の取得。

import { createClient } from "@/lib/supabase/server";
import { FIRST_NOTICE_PAGE, type NoticePage, type NoticeSearchParams } from "@/lib/notice-search";
import { normalizeNotificationRow } from "@/lib/query-normalize";
import type { Notice, NoticeWithReactions, AppNotificationWithActor } from "@/types";
import { isPresent, withNoticeReactions } from "./internal";

/**
 * お知らせ一覧の1ページ。検索・絞り込み・ページ送りはDB（search_notices）で行うので、
 * 古いお知らせも検索できる。最初のページ（cursorなし）だけ条件に合う件数も数える。
 * 取得に失敗したら投げる（0件として扱わない）。
 */
export async function searchNotices(userId: string, params: NoticeSearchParams): Promise<NoticePage> {
  const supabase = await createClient();
  const first = params.cursor === null;
  const { data, error, count } = await supabase
    .rpc("search_notices", {
      p_tokens: params.tokens,
      p_categories: params.filters.categories,
      p_deadline: params.filters.deadline,
      p_acknowledgement: params.filters.acknowledgement,
      p_before_created_at: params.cursor?.createdAt ?? null,
      p_before_id: params.cursor?.id ?? null,
    }, first ? { count: "exact" } : undefined)
    .limit(params.limit + 1);
  if (error) throw error;
  if (!data) throw new Error("お知らせを取得できませんでした");
  if (first && typeof count !== "number") throw new Error("お知らせの件数を取得できませんでした");
  const rows = data as Notice[];
  const page = rows.slice(0, params.limit);
  const last = page.at(-1);
  return {
    notices: await withNoticeReactions(supabase, page, userId),
    total: first ? count ?? null : null,
    nextCursor: rows.length > params.limit && last ? { createdAt: last.created_at, id: last.id } : null,
  };
}

/** お知らせ一覧の最初のページ（条件なし）。 */
export async function getNotices(userId: string): Promise<NoticePage> {
  return searchNotices(userId, FIRST_NOTICE_PAGE);
}

/**
 * 1件のお知らせ（通知からのリンク用）。削除済み・閲覧できないものは null。
 * 取得の失敗は null にせず投げる。
 */
export async function getNoticeById(userId: string, id: string): Promise<NoticeWithReactions | null> {
  const supabase = await createClient();
  const { data, error } = await supabase.from("notices").select("*").eq("id", id).maybeSingle();
  if (error) throw error;
  if (!data) return null;
  const [notice] = await withNoticeReactions(supabase, [data as Notice], userId);
  return notice ?? null;
}

/**
 * ホーム: 重要は全件、通常は直近3件、明日締切は件数外で表示。
 * 選び方（確認済み・非表示の除外を含む）は get_home_notices でDB側に寄せ、表示する行だけを読む。
 */
export async function getHomeNotices(userId: string): Promise<NoticeWithReactions[]> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("get_home_notices");
  if (error) throw error;
  if (!data) throw new Error("お知らせを取得できませんでした");
  return withNoticeReactions(supabase, data as Notice[], userId);
}
/** 直近50件（無期限の全件取得はしない）。 */
export async function getPersonalNotifications(userId: string): Promise<AppNotificationWithActor[]> {
  const supabase = await createClient();
  const query = supabase
    .from("notifications")
    .select(`
      *,
      actor:profiles!actor_id(id, display_name, avatar_url)
    `)
    .eq("user_id", userId);
  const { data, error } = await query.order("created_at", { ascending: false }).limit(50);
  if (error) throw error;
  return (data ?? []).map(normalizeNotificationRow).filter(isPresent);
}

export async function getUnreadNotificationCount(userId: string): Promise<number> {
  const supabase = await createClient();
  const query = supabase
    .from("notifications")
    .select("*", { count: "exact", head: true })
    .eq("user_id", userId)
    .eq("is_read", false);
  const { count, error } = await query;
  if (error) throw error;
  return count ?? 0;
}

