// タイムラインの検索と、#タグ候補の取得。

import { createClient } from "@/lib/supabase/server";
import { normalizeRecordWithAuthor, normalizeTweetWithAuthor } from "@/lib/profile-normalize";
import type { RankedHashtag } from "@/lib/hashtags";
import type { FeedItem } from "@/types";
import { RECORD_LIST_SELECT, RECORD_LIST_AUTHOR_SELECT, TWEET_AUTHOR_SELECT } from "./internal";
import { hydrateFeedRows } from "./feed";

export type SearchCursor = { createdAt: string; id: string } | null;
export const SEARCH_PAGE = 30;
const HASHTAG_SUGGESTION_LIMIT = 50;

/**
 * 本文・投稿者名・返信から投稿を探す（search_feed）。見つかった投稿はタイムラインと同じ形で返す。
 * 一致の判定とタイムラインに出す条件はDB関数側にあり、ここは取得と並べ替えだけ。
 */
export async function searchFeed(query: string, cursor: SearchCursor = null): Promise<{ items: FeedItem[]; next: SearchCursor }> {
  const q = query.trim().slice(0, 100);
  if (!q) return { items: [], next: null };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("search_feed", {
    p_query: q, p_before_at: cursor?.createdAt ?? null, p_before_id: cursor?.id ?? null, p_limit: SEARCH_PAGE,
  });
  if (error) throw new Error(`Failed to search posts: ${error.message}`);
  const hits = data ?? [];
  if (hits.length === 0) return { items: [], next: null };

  const recordIds = hits.filter((hit) => hit.kind === "record").map((hit) => hit.id);
  const tweetIds = hits.filter((hit) => hit.kind === "tweet").map((hit) => hit.id);
  const [recordsResult, tweetsResult] = await Promise.all([
    supabase.from("practice_records").select(`${RECORD_LIST_SELECT}, ${RECORD_LIST_AUTHOR_SELECT}`).in("id", recordIds),
    supabase.from("tweets").select(`*, ${TWEET_AUTHOR_SELECT}`).in("id", tweetIds),
  ]);
  if (recordsResult.error) throw new Error(`Failed to load found records: ${recordsResult.error.message}`);
  if (tweetsResult.error) throw new Error(`Failed to load found posts: ${tweetsResult.error.message}`);

  const items = await hydrateFeedRows(
    supabase,
    (recordsResult.data ?? []).map((row) => normalizeRecordWithAuthor({ ...row, record_fields_snapshot: null })),
    (tweetsResult.data ?? []).map(normalizeTweetWithAuthor),
  );
  const last = hits[hits.length - 1];
  return { items, next: hits.length === SEARCH_PAGE ? { createdAt: last.created_at, id: last.id } : null };
}

/**
 * 直近1週間のつぶやき・返信・練習記録に書かれた #タグ を、よく・最近使われた順に返す。
 * 数えるのはDB関数 recent_hashtags（タイムライン・検索に出る投稿だけ、RLSで見える行だけ）。
 * 本人の判定（自分のタグは少し上げる）はDB側で auth.uid() から行う。引数は呼び出し側の互換のため。
 */
export async function getRecentHashtags(currentUserId: string): Promise<RankedHashtag[]> {
  void currentUserId;
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("recent_hashtags", { p_limit: HASHTAG_SUGGESTION_LIMIT });
  if (error) throw new Error(`Failed to load hashtags: ${error.message}`);
  return (data ?? []).flatMap((row) =>
    typeof row.tag === "string" && row.tag && Number.isFinite(row.score)
      ? [{ tag: row.tag, count: Number(row.uses) || 0, score: Number(row.score) }]
      : []);
}
