"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { format } from "date-fns";
import { ja } from "date-fns/locale";
import { CheckCircle2 } from "lucide-react";
import { EmptyState } from "@/components/ui/empty-state";
import { ActionMenu } from "@/components/ui/action-menu";
import { Card } from "@/components/ui/card";
import { useToast } from "@/components/ui/toast";
import { NOTIFICATIONS_READ_EVENT } from "@/components/layout/NotificationBell";
import { markNotificationAsRead, markNotificationsReadThrough, deleteNotification } from "./actions";
import type { AppNotificationWithActor } from "@/types";

export function NotificationsList({
  initialNotifications,
  readThrough,
  onOpenNotice,
}: {
  initialNotifications: AppNotificationWithActor[];
  /** 画面を開いたときにDBで既読にできた範囲（その作成日時まで）。範囲内の通知はタップで改めて送らない。 */
  readThrough: string | null;
  /** お知らせ通知をタップしたとき、同じ画面の「お知らせ」タブで該当を開く */
  onOpenNotice?: (noticeId: string) => void;
}) {
  const router = useRouter();
  const { showToast } = useToast();
  const [notifications, setNotifications] = useState(initialNotifications);

  const getMessage = (n: AppNotificationWithActor) => {
    const actorName = n.actor?.display_name ?? "誰か";
    switch (n.type) {
      case "sheet_setup":
        return "10月以降のシート・入力方法・表示項目を確認してください";
      case "comment":
        return `${actorName}さんがあなたの投稿にコメントしました`;
      case "notice":
        return `${actorName}さんがお知らせを投稿しました`;
      case "schedule_update":
        return "予定が更新されました";
      case "sync_failure":
        return "スプレッドシートとの連携でエラーが続いています。設定を確認してください";
      case "thread_reply":
        return `${actorName}さんがスレッドにメッセージを送信しました`;
      case "mention":
        return `${actorName}さんがあなたをメンションしました`;
      default:
        return "新しい通知があります";
    }
  };

  const getHref = (n: AppNotificationWithActor) => {
    if (n.type === "sheet_setup") return "/mypage/settings#practice-record-settings";
    if (!n.reference_id) return null;
    switch (n.reference_type) {
      case "record":
      case "tweet":
        return `/timeline/${n.reference_type}/${n.reference_id}`;
      case "notice":
        return `/notices#notice-${n.reference_id}`;
      case "schedule":
        return "/schedule";
      case "thread":
        return `/notes/threads/${n.reference_id}`;
      default:
        return null;
    }
  };

  const setRead = (ids: Set<string>, isRead: boolean) =>
    setNotifications((prev) => prev.map((it) => (ids.has(it.id) ? { ...it, is_read: isRead } : it)));

  const handleTap = (n: AppNotificationWithActor) => {
    if (!n.is_read) {
      setRead(new Set([n.id]), true);
      // 開いたときの一括既読で済んでいる通知は、改めて送らない。
      if (!readThrough || n.created_at > readThrough) {
        void markNotificationAsRead(n.id).then(
          (result) => { if (result.ok) window.dispatchEvent(new Event(NOTIFICATIONS_READ_EVENT)); else setRead(new Set([n.id]), false); },
          () => setRead(new Set([n.id]), false),
        );
      }
    }
    // お知らせ通知は同じ画面の「お知らせ」タブで開く（ページ遷移しない）
    if (n.reference_type === "notice" && n.reference_id && onOpenNotice) {
      onOpenNotice(n.reference_id);
      return;
    }
    const href = getHref(n);
    if (href) {
      router.push(href);
    }
  };

  const handleDelete = async (id: string) => {
    const result = await deleteNotification(id).catch(() => ({ ok: false as const }));
    if (!result.ok) {
      showToast("remains" in result && result.remains ? "通知を削除できませんでした（通知は残っています）" : "通知を削除できたか確認できませんでした。もう一度お試しください");
      return false;
    }
    setNotifications((prev) => prev.filter((it) => it.id !== id));
    showToast(result.notFound ? "この通知は既に削除されていました" : "通知を削除しました");
  };

  const handleMarkAllRead = async () => {
    const newest = notifications[0]?.created_at;
    const unread = new Set(notifications.filter((it) => !it.is_read).map((it) => it.id));
    if (!newest || unread.size === 0) return;
    setRead(unread, true);
    const result = await markNotificationsReadThrough(newest).catch(() => ({ ok: false as const }));
    if (!result.ok) {
      setRead(unread, false);
      showToast("既読にできませんでした。もう一度お試しください");
      return;
    }
    window.dispatchEvent(new Event(NOTIFICATIONS_READ_EVENT));
    showToast("すべて既読にしました");
  };

  if (notifications.length === 0) {
    return <EmptyState title="まだ通知はありません" />;
  }

  const hasUnread = notifications.some((n) => !n.is_read);

  return (
    <div className="space-y-3">
      {hasUnread && (
        <div className="flex justify-end mb-2">
          <button
            data-ui-action
            type="button"
            onClick={handleMarkAllRead}
            className="flex items-center gap-1.5 text-sm text-accent pressable transition-opacity"
          >
            <CheckCircle2 size={16} />
            すべて既読にする
          </button>
        </div>
      )}

      {notifications.map((n) => (
        <Card
          data-ui-row
          key={n.id}
          className="relative flex items-center p-3 gap-3 overflow-hidden cursor-pointer active:bg-bg/50 transition-colors"
          onClick={() => handleTap(n)}
        >
          {/* Unread indicator */}
          <div className="w-2 flex justify-center shrink-0">
            {!n.is_read && (
              <div className="w-2 h-2 rounded-full bg-accent"><span className="sr-only">未読</span></div>
            )}
          </div>

          <div className="flex-1 min-w-0">
            <p className={`text-sm leading-snug ${!n.is_read ? 'font-bold' : ''}`}>
              {getMessage(n)}
            </p>
            <p className="text-micro text-muted2 mt-1">
              {format(new Date(n.created_at), "M/d HH:mm", { locale: ja })}
            </p>
          </div>

          <div onClick={(e) => e.stopPropagation()}>
            <ActionMenu
              onDelete={() => handleDelete(n.id)}
              deleteTitle="通知を削除しますか？"
              deleteDescription="この操作は元に戻せません。"
              deleteLabel="削除する"
            />
          </div>
        </Card>
      ))}
    </div>
  );
}
