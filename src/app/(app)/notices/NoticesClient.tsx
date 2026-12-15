"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Search, X } from "lucide-react";
import { NoticeCard } from "@/components/cards/NoticeCard";
import { NoticeFilterButton } from "@/components/features/NoticeFilterButton";
import { SegmentedControl } from "@/components/ui/segmented";
import { EmptyState } from "@/components/ui/empty-state";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { NOTICE_CATEGORIES } from "@/lib/constants";
import {
  EMPTY_NOTICE_FILTERS,
  noticeContentSnippet,
  noticeFilterCount,
  noticeSearchTokens,
  type NoticeFilters,
} from "@/lib/notice-filters";
import { NotificationsList } from "./NotificationsList";
import { NOTIFICATIONS_READ_EVENT } from "@/components/layout/NotificationBell";
import { markNotificationsReadThrough } from "./actions";
import { getLinkedNoticeAction, searchNoticesAction } from "./search-actions";
import { noticeLinkTarget, type NoticeCursor, type NoticePage } from "@/lib/notice-search";
import type { NoticeCategory, NoticeWithReactions, AppNotificationWithActor, Profile } from "@/types";

/** 表示中の一覧。source は元になった最初のページ（再読み込みで変わったら読み直す）。 */
type NoticeListState = {
  key: string;
  source: NoticePage;
  notices: NoticeWithReactions[];
  total: number | null;
  nextCursor: NoticeCursor | null;
};
type NoticeRequestState = { key: string; status: "loading" | "error"; more: boolean };
/** 通知のリンク先が最初のページにないときに個別に読むお知らせ。 */
type LinkedNoticeState =
  | { id: string; status: "loading" | "missing" | "error" }
  | { id: string; status: "ready"; notice: NoticeWithReactions };

export function NoticesClient({
  profile,
  initialPage,
  notifications,
  canCreateNotice,
}: {
  profile: Pick<Profile, "id" | "roles">;
  initialPage: NoticePage;
  notifications: AppNotificationWithActor[];
  canCreateNotice: boolean;
}) {
  const [tab, setTab] = useState<"notice" | "for_you">("notice");
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [query, setQuery] = useState("");
  const [filters, setFilters] = useState<NoticeFilters>(EMPTY_NOTICE_FILTERS);
  const pendingScroll = useRef<string | null>(null);
  // お知らせ画面を開いた時点で通知を既読にする。ベルの赤い丸は「前回見たあとに
  // 届いたものがあるか」だけを表すようにして、既存の未確認と混ざらないようにする。
  // 一覧内の未読強調はサーバーから受け取った初期状態のまま残すので、
  // どれが新着だったかはこの画面を開いているあいだ分かる。
  // 既読にするのは読み込んだ通知まで。開いたあとに届いた通知はベルに残す。
  // 読み込んだ分（最新50件）が全部既読でも、それより古い未読がベルに残っていることがあるので毎回送る。
  const newestNotificationAt = notifications[0]?.created_at ?? null;
  const [readThrough, setReadThrough] = useState<string | null>(null);
  useEffect(() => {
    if (!newestNotificationAt) return;
    let active = true;
    void markNotificationsReadThrough(newestNotificationAt).then((result) => {
      if (!active || !result.ok) return;
      setReadThrough(newestNotificationAt);
      window.dispatchEvent(new Event(NOTIFICATIONS_READ_EVENT));
    }, () => {});
    return () => { active = false; };
  }, [newestNotificationAt]);
  const tokens = useMemo(() => noticeSearchTokens(query), [query]);
  const activeFilterCount = noticeFilterCount(filters);
  const hasConditions = tokens.length > 0 || activeFilterCount > 0;
  // 検索・絞り込みはサーバーで行う（読み込んだ分だけでなく古いお知らせも対象）。
  // 検索語は正規化した語で比べ、空白の違いだけでは読み直さない。
  const searchInput = useMemo(() => ({ query: tokens.join(" "), filters }), [tokens, filters]);
  const searchKey = useMemo(() => JSON.stringify(searchInput), [searchInput]);
  const [list, setList] = useState<NoticeListState | null>(null);
  const [request, setRequest] = useState<NoticeRequestState | null>(null);
  const [retryCount, setRetryCount] = useState(0);
  const requestSeq = useRef(0);
  /** 追加読み込みの応答が届いたときの条件。条件が変わっていたら、その応答は使わない。 */
  const searchKeyRef = useRef(searchKey);
  useEffect(() => { searchKeyRef.current = searchKey; }, [searchKey]);
  // 条件なしはサーバーで読んだ最初のページを使う。再読み込みで最初のページが変わったら、
  // 読み込んだ続きや検索結果は捨てて読み直す。
  const current: NoticeListState | null =
    list && list.key === searchKey && list.source === initialPage
      ? list
      : hasConditions
        ? null
        : { key: searchKey, source: initialPage, ...initialPage };
  const currentRequest = request?.key === searchKey ? request : null;
  const needsSearch = hasConditions && current === null;
  const shownNotices = current?.notices ?? initialPage.notices;

  useEffect(() => {
    if (!needsSearch) return;
    const seq = ++requestSeq.current;
    const timer = window.setTimeout(() => {
      setRequest({ key: searchKey, status: "loading", more: false });
      const fail = () => {
        if (seq === requestSeq.current) setRequest({ key: searchKey, status: "error", more: false });
      };
      searchNoticesAction({ ...searchInput, cursor: null }).then((result) => {
        if (seq !== requestSeq.current) return;
        if (!result.ok) return fail();
        setList({ key: searchKey, source: initialPage, ...result.page });
        setRequest(null);
      }, fail);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [needsSearch, searchKey, searchInput, initialPage, retryCount]);

  function loadMore() {
    if (!current?.nextCursor || currentRequest?.status === "loading") return;
    const base = current;
    const cursor = current.nextCursor;
    const fail = () => setRequest((prev) => (prev?.key === base.key ? { key: base.key, status: "error", more: true } : prev));
    setRequest({ key: base.key, status: "loading", more: true });
    searchNoticesAction({ ...searchInput, cursor }).then((result) => {
      if (searchKeyRef.current !== base.key) return;
      if (!result.ok) return fail();
      setList((prev) => {
        const from = prev && prev.key === base.key && prev.source === base.source ? prev : base;
        if (from.nextCursor?.id !== cursor.id) return prev;
        const seen = new Set(from.notices.map((notice) => notice.id));
        return {
          ...from,
          notices: [...from.notices, ...result.page.notices.filter((notice) => !seen.has(notice.id))],
          nextCursor: result.page.nextCursor,
        };
      });
      setRequest((prev) => (prev?.key === base.key ? null : prev));
    }, fail);
  }

  const [linked, setLinked] = useState<LinkedNoticeState | null>(null);
  const loadLinkedNotice = useCallback((id: string) => {
    setLinked({ id, status: "loading" });
    getLinkedNoticeAction(id).then((result) => {
      setLinked((prev) => {
        if (prev?.id !== id) return prev;
        if (!result.ok) return { id, status: "error" };
        return result.notice ? { id, status: "ready", notice: result.notice } : { id, status: "missing" };
      });
    }, () => setLinked((prev) => (prev?.id === id ? { id, status: "error" } : prev)));
  }, []);

  /** 指定のお知らせを開く。最初のページにない古いもの・消えたものは個別に確かめる。 */
  const focusNotice = useCallback((id: string) => {
    setTab("notice");
    setExpanded((current) => new Set(current).add(id));
    pendingScroll.current = id;
    const target = noticeLinkTarget(id, initialPage.notices);
    if (target === "loaded") setLinked(null);
    else if (target === "missing") setLinked({ id, status: "missing" });
    else loadLinkedNotice(id);
  }, [initialPage, loadLinkedNotice]);

  function resetConditions() {
    setQuery("");
    setFilters(EMPTY_NOTICE_FILTERS);
  }

  function toggleExpand(id: string) {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  /** 通知から特定のお知らせを開く: お知らせタブへ切替＋展開＋スクロール */
  function openNotice(id: string) {
    resetConditions();
    focusNotice(id);
  }

  // URLの #notice-<id> は開いたときに1回だけ読む（再読み込みで開き直さない）。
  const hashHandled = useRef(false);
  useEffect(() => {
    if (hashHandled.current) return;
    if (window.location.hash === "#notifications") {
      const id = window.setTimeout(() => { hashHandled.current = true; setTab("for_you"); }, 0);
      return () => window.clearTimeout(id);
    }
    const match = window.location.hash.match(/^#notice-(.+)$/);
    if (!match) return;
    const noticeId = match[1];
    const id = window.setTimeout(() => { hashHandled.current = true; focusNotice(noticeId); }, 0);
    return () => window.clearTimeout(id);
  }, [focusNotice]);
  // タブ切替・展開反映後に対象カードへスクロール
  useEffect(() => {
    if (tab !== "notice" || !pendingScroll.current) return;
    const target = document.getElementById(`notice-${pendingScroll.current}`);
    // 古いお知らせを読み込み中なら、表示されたときにもう一度試す。
    if (!target) return;
    pendingScroll.current = null;
    requestAnimationFrame(() => {
      target.scrollIntoView({ behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" });
    });
  }, [tab, expanded, linked, shownNotices]);

  return (
    <div className="space-y-4">
      <div className="px-4 mt-2">
        <SegmentedControl
          value={tab}
          onChange={setTab}
          items={[
            { key: "notice", label: "お知らせ" },
            { key: "for_you", label: "あなたへ" },
          ]}
        />
      </div>

      {tab === "notice" && (
        <div className="space-y-2 px-4">
          <div data-ui-toolbar="search" className="flex gap-2">
            <div className="relative min-w-0 flex-1">
              <Search size={17} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
              <Input
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                className="pl-9 pr-10 [&::-webkit-search-cancel-button]:appearance-none"
                placeholder="検索"
                aria-label="お知らせを検索"
              />
              {query && (
                <button
                  data-ui-action="clear"
                  type="button"
                  onClick={() => setQuery("")}
                  aria-label="検索語を消去"
                  className="absolute right-1.5 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-full text-muted active:bg-bg"
                >
                  <X size={17} />
                </button>
              )}
            </div>
            <NoticeFilterButton
              filters={filters}
              onChange={setFilters}
              onReset={() => setFilters(EMPTY_NOTICE_FILTERS)}
            />
          </div>

          {activeFilterCount > 0 && (
            <ActiveFilterChips filters={filters} onChange={setFilters} />
          )}

          <div className="flex min-h-7 items-center justify-between gap-3 px-1" aria-live="polite">
            <p className="text-micro text-muted">
              {current === null
                ? (currentRequest?.status === "error" ? "読み込めませんでした" : "検索中…")
                : hasConditions
                  ? `${current.total ?? current.notices.length}件 / 全${initialPage.total ?? 0}件`
                  : `全${initialPage.total ?? current.notices.length}件`}
            </p>
            {hasConditions && (
              <button data-ui-action type="button" onClick={resetConditions} className="text-xs font-semibold text-accent pressable">
                すべて解除
              </button>
            )}
          </div>
        </div>
      )}

      <div className="px-4 space-y-3 pb-8">
        {/* 通知から開いたお知らせは、検索・絞り込みをしていないときだけ出す（条件外のカードと0件表示を並べない）。 */}
        {tab === "notice" && !hasConditions && linked && !shownNotices.some((notice) => notice.id === linked.id) && (
          linked.status === "ready" ? (
            <NoticeCard
              notice={linked.notice}
              userId={profile.id}
              canManage={canCreateNotice}
              expanded={expanded.has(linked.id)}
              onToggle={() => toggleExpand(linked.id)}
            />
          ) : (
            <Card id={`notice-${linked.id}`} className="scroll-mt-16 p-4" aria-live="polite">
              {linked.status === "loading" ? (
                <p className="text-sm text-muted">お知らせを読み込み中…</p>
              ) : linked.status === "missing" ? (
                <EmptyState
                  title="このお知らせは表示できません"
                  description="削除されたか、閲覧できないお知らせです。"
                  action={<Button type="button" variant="outline" onClick={() => setLinked(null)}>閉じる</Button>}
                  className="min-h-0"
                />
              ) : (
                <EmptyState
                  title="お知らせを読み込めませんでした"
                  description="もう一度お試しください。"
                  action={<Button type="button" variant="outline" onClick={() => loadLinkedNotice(linked.id)}>再試行</Button>}
                  className="min-h-0"
                />
              )}
            </Card>
          )
        )}

        {tab === "notice" &&
          (current === null ? (
            currentRequest?.status === "error" ? (
              <EmptyState
                title="お知らせを読み込めませんでした"
                description="もう一度お試しください。"
                action={<Button type="button" variant="outline" onClick={() => setRetryCount((count) => count + 1)}>再試行</Button>}
              />
            ) : (
              <p className="py-8 text-center text-sm text-muted" aria-live="polite">検索中…</p>
            )
          ) : current.notices.length === 0 ? (
            <EmptyState
              title={hasConditions ? "条件に合うお知らせはありません" : "まだお知らせはありません"}
              description={hasConditions ? "条件を変えてみてください。" : undefined}
              action={hasConditions ? (
                <Button type="button" variant="outline" onClick={resetConditions}>条件をすべて解除</Button>
              ) : undefined}
            />
          ) : (
            <>
              {current.notices.map((n) => (
                <NoticeCard
                  key={n.id}
                  notice={n}
                  userId={profile.id}
                  canManage={canCreateNotice}
                  expanded={expanded.has(n.id)}
                  onToggle={() => toggleExpand(n.id)}
                  searchTokens={tokens}
                  searchSnippet={noticeContentSnippet(n, tokens)}
                />
              ))}
              {current.nextCursor && (
                <Button
                  type="button"
                  variant="outline"
                  className="w-full"
                  onClick={loadMore}
                  disabled={currentRequest?.more === true && currentRequest.status === "loading"}
                >
                  {currentRequest?.more && currentRequest.status === "loading"
                    ? "読み込み中…"
                    : currentRequest?.more && currentRequest.status === "error"
                      ? "再試行"
                      : "もっと見る"}
                </Button>
              )}
            </>
          ))}

        {tab === "for_you" && (
          <NotificationsList
            initialNotifications={notifications}
            readThrough={readThrough}
            onOpenNotice={openNotice}
          />
        )}
      </div>
    </div>
  );
}

function ActiveFilterChips({
  filters,
  onChange,
}: {
  filters: NoticeFilters;
  onChange: (filters: NoticeFilters) => void;
}) {
  const deadlineLabels = { open: "受付中", ended: "終了", none: "期限なし" } as const;
  const acknowledgementLabels = { unacknowledged: "未確認", acknowledged: "確認済み" } as const;

  return (
    <div className="flex flex-wrap gap-1.5">
      {filters.categories.map((category: NoticeCategory) => (
        <FilterChip
          key={category}
          label={NOTICE_CATEGORIES[category].label}
          onRemove={() => onChange({
            ...filters,
            categories: filters.categories.filter((item) => item !== category),
          })}
        />
      ))}
      {filters.deadline !== "all" && (
        <FilterChip
          label={deadlineLabels[filters.deadline]}
          onRemove={() => onChange({ ...filters, deadline: "all" })}
        />
      )}
      {filters.acknowledgement !== "all" && (
        <FilterChip
          label={acknowledgementLabels[filters.acknowledgement]}
          onRemove={() => onChange({ ...filters, acknowledgement: "all" })}
        />
      )}
    </div>
  );
}

function FilterChip({ label, onRemove }: { label: string; onRemove: () => void }) {
  return (
    <button
      data-ui-action
      type="button"
      onClick={onRemove}
      aria-label={`${label}の絞り込みを外す`}
      className="inline-flex h-7 items-center gap-1 rounded-full bg-accent/10 px-2.5 text-xs font-semibold text-accent pressable"
    >
      {label}
      <X size={12} />
    </button>
  );
}
