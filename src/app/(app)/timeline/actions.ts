"use server";

import { getFeed, getRecentHashtags, searchFeed, type SearchCursor } from "@/lib/queries";
import { getCurrentProfile, getCurrentUserId } from "@/lib/supabase/auth";
import type { FeedItem } from "@/types";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ISO_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?(Z|[+-]\d{2}:?\d{2})$/;
const FEED_PAGE_MAX = 50;

/**
 * 画面から来たカーソルを確かめる。値はDB APIの検索条件の文字列に入るので、
 * 日時とIDの形をしたものだけを通す（区切り文字で条件を書き足されないように）。
 */
function feedCursor(value: unknown): { createdAt: string; id: string } | undefined {
  if (!value || typeof value !== "object") return undefined;
  const { createdAt, id } = value as Record<string, unknown>;
  return typeof createdAt === "string" && ISO_TIMESTAMP.test(createdAt) && typeof id === "string" && UUID.test(id)
    ? { createdAt, id }
    : undefined;
}

/** 「もっと見る」用：既取得分より古い投稿だけを追加取得する */
export async function loadFeed(
  cursors: {
    record?: { createdAt: string; id: string };
    tweet?: { createdAt: string; id: string };
  },
  limit = 30,
): Promise<FeedItem[]> {
  const profile = await getCurrentProfile();
  const safeLimit = Number.isInteger(limit) ? Math.min(Math.max(limit, 1), FEED_PAGE_MAX) : 30;
  const safeCursors = { record: feedCursor(cursors?.record), tweet: feedCursor(cursors?.tweet) };
  return getFeed(profile.id, safeLimit, safeCursors);
}

/** タイムラインの検索（続きは cursor で取得） */
export async function searchTimeline(query: string, cursor: SearchCursor = null) {
  await getCurrentUserId();
  // Server actions take any input from the client; only plain strings reach the query.
  if (typeof query !== "string") return { items: [], next: null };
  const safeCursor = feedCursor(cursor) ?? null;
  return searchFeed(query, safeCursor);
}

/** 投稿・返信の入力中に出す #タグ候補 */
export async function loadHashtagSuggestions() {
  return getRecentHashtags(await getCurrentUserId());
}
