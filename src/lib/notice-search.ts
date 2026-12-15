// お知らせ一覧の検索・ページ送りの入力。サーバーアクションに届いた値はここで検証してからDBへ渡す。

import { NOTICE_CATEGORIES } from "@/lib/constants";
import {
  EMPTY_NOTICE_FILTERS,
  noticeSearchTokens,
  type NoticeAcknowledgementFilter,
  type NoticeDeadlineFilter,
  type NoticeFilters,
} from "@/lib/notice-filters";
import type { NoticeCategory, NoticeWithReactions } from "@/types";

/** 1回に読む件数。 */
export const NOTICE_PAGE_SIZE = 30;
export const NOTICE_PAGE_SIZE_MAX = 50;
export const NOTICE_QUERY_MAX_LENGTH = 100;
export const NOTICE_SEARCH_MAX_TOKENS = 8;

/** 前ページ最後の行（作成日時の新しい順、同時刻は id の降順）。 */
export interface NoticeCursor {
  createdAt: string;
  id: string;
}

export interface NoticePage {
  notices: NoticeWithReactions[];
  /** 条件に合う件数。続きのページ（cursorあり）では数えないので null。 */
  total: number | null;
  nextCursor: NoticeCursor | null;
}

export interface NoticeSearchParams {
  tokens: string[];
  filters: NoticeFilters;
  cursor: NoticeCursor | null;
  limit: number;
}

export const FIRST_NOTICE_PAGE: NoticeSearchParams = {
  tokens: [],
  filters: EMPTY_NOTICE_FILTERS,
  cursor: null,
  limit: NOTICE_PAGE_SIZE,
};

export const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DEADLINES: readonly NoticeDeadlineFilter[] = ["all", "open", "ended", "none"];
const ACKNOWLEDGEMENTS: readonly NoticeAcknowledgementFilter[] = ["all", "acknowledged", "unacknowledged"];

export function isNoticeId(value: unknown): value is string {
  return typeof value === "string" && UUID_PATTERN.test(value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseCursor(value: unknown): NoticeCursor | null | undefined {
  if (value === null || value === undefined) return null;
  if (!isRecord(value)) return undefined;
  const { createdAt, id } = value;
  if (typeof createdAt !== "string" || createdAt.length > 40 || Number.isNaN(Date.parse(createdAt))) return undefined;
  if (!isNoticeId(id)) return undefined;
  return { createdAt, id };
}

function parseFilters(value: unknown): NoticeFilters | undefined {
  if (value === undefined) return EMPTY_NOTICE_FILTERS;
  if (!isRecord(value)) return undefined;
  const { categories = [], deadline = "all", acknowledgement = "all" } = value;
  if (!Array.isArray(categories) || categories.length > Object.keys(NOTICE_CATEGORIES).length) return undefined;
  if (!categories.every((category) => typeof category === "string" && Object.hasOwn(NOTICE_CATEGORIES, category))) return undefined;
  if (!DEADLINES.includes(deadline as NoticeDeadlineFilter)) return undefined;
  if (!ACKNOWLEDGEMENTS.includes(acknowledgement as NoticeAcknowledgementFilter)) return undefined;
  return {
    categories: [...new Set(categories as NoticeCategory[])],
    deadline: deadline as NoticeDeadlineFilter,
    acknowledgement: acknowledgement as NoticeAcknowledgementFilter,
  };
}

/** 画面から届いた検索条件を検証する。不正なら null（DBへは渡さない）。 */
export function parseNoticeSearchInput(input: unknown): NoticeSearchParams | null {
  if (!isRecord(input)) return null;
  const { query = "", filters, cursor, limit = NOTICE_PAGE_SIZE } = input;
  if (typeof query !== "string" || query.length > NOTICE_QUERY_MAX_LENGTH) return null;
  const tokens = noticeSearchTokens(query);
  if (tokens.length > NOTICE_SEARCH_MAX_TOKENS) return null;
  if (typeof limit !== "number" || !Number.isInteger(limit) || limit < 1 || limit > NOTICE_PAGE_SIZE_MAX) return null;
  const parsedFilters = parseFilters(filters);
  const parsedCursor = parseCursor(cursor);
  if (!parsedFilters || parsedCursor === undefined) return null;
  return { tokens, filters: parsedFilters, cursor: parsedCursor, limit };
}

/**
 * 通知のリンク（#notice-<id>）で開くお知らせの扱い。
 * - loaded: 読み込んだ一覧にある。
 * - missing: id の形が不正（存在しえない）。消えたお知らせとして案内する。
 * - fetch: 一覧にない（古い・削除済み・閲覧不可）。個別に問い合わせて確かめる。
 */
export function noticeLinkTarget(id: string, loaded: readonly Pick<NoticeWithReactions, "id">[]): "loaded" | "missing" | "fetch" {
  if (loaded.some((notice) => notice.id === id)) return "loaded";
  return isNoticeId(id) ? "fetch" : "missing";
}
