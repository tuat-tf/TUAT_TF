"use server";

import { getCurrentUserId } from "@/lib/supabase/auth";
import { getNoticeById, searchNotices } from "@/lib/queries/notices";
import { isNoticeId, parseNoticeSearchInput, type NoticePage } from "@/lib/notice-search";
import type { NoticeWithReactions } from "@/types";

/**
 * お知らせ一覧の検索・続きの読み込み。
 * - invalid: 入力が不正（DBへは問い合わせない）。
 * - failed: 取得できなかった。画面は「0件」ではなく読み込み失敗として表示する。
 */
export type NoticeSearchResult = { ok: true; page: NoticePage } | { ok: false; reason: "invalid" | "failed" };

export async function searchNoticesAction(input: unknown): Promise<NoticeSearchResult> {
  const params = parseNoticeSearchInput(input);
  if (!params) return { ok: false, reason: "invalid" };
  // 未ログイン時のリダイレクトは握りつぶさない（try の外で待つ）。
  const userId = await getCurrentUserId();
  try {
    return { ok: true, page: await searchNotices(userId, params) };
  } catch (error) {
    console.error("[notices] search failed", error);
    return { ok: false, reason: "failed" };
  }
}

/** 通知のリンク先のお知らせ。notice が null なら削除済みか閲覧できない。 */
export type LinkedNoticeResult =
  | { ok: true; notice: NoticeWithReactions | null }
  | { ok: false; reason: "invalid" | "failed" };

export async function getLinkedNoticeAction(id: unknown): Promise<LinkedNoticeResult> {
  if (!isNoticeId(id)) return { ok: false, reason: "invalid" };
  const userId = await getCurrentUserId();
  try {
    return { ok: true, notice: await getNoticeById(userId, id) };
  } catch (error) {
    console.error("[notices] linked notice failed", error);
    return { ok: false, reason: "failed" };
  }
}
