"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { Avatar } from "@/components/common/Avatar";
import { CommentLikeButton } from "@/components/cards/CommentLikeButton";
import { MentionText } from "@/components/common/MentionText";
import { Textarea } from "@/components/ui/textarea";
import { useFocusAnchor } from "@/components/ui/use-focus-anchor";
import { Button } from "@/components/ui/button";
import { ActionMenu } from "@/components/ui/action-menu";
import { EmptyState } from "@/components/ui/empty-state";
import { Skeleton } from "@/components/ui/skeleton";
import { HashtagSuggestions } from "@/components/post/HashtagSuggestions";
import { HashtagTextarea, useHashtagCompletion } from "@/components/post/HashtagTextarea";
import { completeMention, matchesMention, mentionQueryAt, resolveMentions } from "@/lib/mentions";
import type { CommentAuthor, CommentWithAuthor, TargetType } from "@/types";

type CommentLike = { liked: boolean; count: number };

export function CommentSection({
  targetType,
  targetId,
  currentUser,
  onCountChange,
}: {
  targetType: TargetType;
  targetId: string;
  currentUser: CommentAuthor;
  onCountChange: (count: number) => void;
}) {
  const [comments, setComments] = useState<CommentWithAuthor[]>([]);
  // コメントごとのいいね。件数と自分の状態を1回のRPCでまとめて読む。
  const [likeState, setLikeState] = useState<Record<string, CommentLike>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [text, setText] = useState("");
  const [saving, setSaving] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editText, setEditText] = useState("");
  // @mentions: members are read once, the first time "@" is typed in the reply box.
  const [members, setMembers] = useState<Array<{ id: string; display_name: string; mention_reading: string | null }> | null>(null);
  const [mentionIds, setMentionIds] = useState<string[]>([]);
  const { ref: hashtagRef, ...hashtag } = useHashtagCompletion(text, setText);
  // カーソルの位置で書きかけの @名前（全角の＠も）。本文の先頭や途中にも足せる。
  const mentionQuery = mentionQueryAt(text, hashtag.caret);
  const membersRequested = useRef(false);
  const endRef = useRef<HTMLDivElement>(null);
  const countChange = useRef(onCountChange);
  useEffect(() => { countChange.current = onCountChange; }, [onCountChange]);

  useEffect(() => {
    let active = true;

    async function load() {
      const supabase = createClient();
      const commentsResult = await supabase
        .from("comments")
        .select("*, author:profiles!user_id(id, display_name, avatar_url), comment_mentions(profile_id, label, profile:profiles(display_name))")
        .eq("target_type", targetType)
        .eq("target_id", targetId)
        .order("created_at", { ascending: true });

      if (!active) return;
      if (commentsResult.error) {
        setError("コメントを読み込めませんでした");
        setLoading(false);
        return;
      }

      const rows: CommentWithAuthor[] = (commentsResult.data ?? []).flatMap((row) => {
        if (row.target_type !== "record" && row.target_type !== "tweet") return [];
        const { comment_mentions: mentionRows, ...rest } = row as typeof row & { comment_mentions?: { profile_id: string; label: string | null; profile: { display_name: string } | null }[] };
        return [{
          ...rest,
          target_type: row.target_type as TargetType,
          // The name as written links, so a later rename keeps the link.
          mentions: (mentionRows ?? []).map(m => ({ profile_id: m.profile_id, display_name: m.label ?? m.profile?.display_name ?? "" })),
        }];
      });
      setComments(rows);
      countChange.current(rows.length);
      setLoading(false);

      // いいねはコメント本文より後でよいので、表示を待たせない。
      if (rows.length > 0) {
        const { data: likeRows } = await supabase.rpc("get_comment_like_state", {
          comment_ids: rows.map((row) => row.id),
        });
        if (!active) return;
        const next: Record<string, CommentLike> = {};
        for (const row of likeRows ?? [])
          next[row.comment_id] = {
            liked: row.liked_by_me,
            count: Number(row.likes_count),
          };
        setLikeState(next);
      }
    }

    load();
    return () => {
      active = false;
    };
  }, [targetId, targetType]);

  // 入力欄の上に候補が出る・絞られる・閉じるとき、入力欄を画面上の同じ位置に保つ。
  const keepInputInPlace = useFocusAnchor();
  const [membersFailed, setMembersFailed] = useState(false);
  const loadMembers = useCallback(() => {
    if (membersRequested.current) return;
    membersRequested.current = true;
    setMembersFailed(false);
    const failed = () => { keepInputInPlace(); membersRequested.current = false; setMembersFailed(true); };
    void Promise.resolve(createClient().from("profiles").select("id, display_name, mention_reading").eq("status", "active").order("display_name"))
      .then(({ data, error: readError }) => { if (readError) failed(); else { keepInputInPlace(); setMembers(data ?? []); } })
      .catch(failed);
  }, [keepInputInPlace]);
  useEffect(() => {
    if (mentionQuery !== null) loadMembers();
  }, [mentionQuery, loadMembers]);
  const suggestions = mentionQuery === null || !members ? [] : members.filter(member => member.id !== currentUser.id && matchesMention(member, mentionQuery)).slice(0, 6);
  function selectMention(member: { id: string; display_name: string }) {
    keepInputInPlace();
    hashtag.replace(completeMention(text, hashtag.caret, member.display_name));
    setMentionIds(ids => ids.includes(member.id) ? ids : [...ids, member.id]);
  }

  /** 自分以外の部員。まだ読んでいなければ、本文に @ があるときだけ読む。 */
  async function otherMembers(content: string) {
    let memberList = members;
    if (!memberList && /[@＠]/.test(content)) {
      const { data } = await createClient().from("profiles").select("id, display_name, mention_reading").eq("status", "active").order("display_name");
      memberList = data ?? null;
      if (memberList) setMembers(memberList);
    }
    return (memberList ?? []).filter(member => member.id !== currentUser.id).map(member => ({ id: member.id, display_name: member.display_name }));
  }

  async function add() {
    const content = text.trim();
    if (!content || saving) return;

    setSaving(true);
    setError("");
    const supabase = createClient();
    // 候補から選んだ人に加え、名前を最後まで打った「@名前」もメンションにする。消した名前は通知しない。
    const mentioned = resolveMentions(content, await otherMembers(content), mentionIds);
    const { data, error: insertError } = await supabase.rpc("add_comment", {
      p_target_type: targetType, p_target_id: targetId, p_content: content, p_mention_ids: mentioned.map(member => member.id),
    });

    if (insertError || !data) {
      setError("コメントを送信できませんでした");
      setSaving(false);
      return;
    }

    const added: CommentWithAuthor = {
      ...data,
      target_type: targetType,
      author: currentUser,
      mentions: mentioned.map(member => ({ profile_id: member.id, display_name: member.display_name })),
    };
    setComments((items) => {
      const next = [...items, added];
      onCountChange(next.length);
      return next;
    });
    setText("");
    setMentionIds([]);
    setSaving(false);
    requestAnimationFrame(() => endRef.current?.scrollIntoView({ behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "nearest" }));
  }

  function beginEdit(comment: CommentWithAuthor) {
    setEditingId(comment.id);
    setEditText(comment.content);
    setError("");
  }

  async function saveEdit(comment: CommentWithAuthor) {
    const content = editText.trim();
    if (!content || saving) return;

    setSaving(true);
    setError("");
    const supabase = createClient();
    // すでに付いているメンションは名前が残っているかぎり保ち、書き足した「@名前」は新しく付ける（通知は新しい人だけ）。
    const existing = (comment.mentions ?? []).map(mention => ({ id: mention.profile_id, display_name: mention.display_name }));
    const mentioned = resolveMentions(content, [...existing, ...await otherMembers(content)], existing.map(mention => mention.id));
    const { data, error: updateError } = await supabase.rpc("edit_comment", {
      p_id: comment.id, p_content: content, p_mention_ids: mentioned.map(member => member.id),
    });

    if (updateError || !data) {
      setError("コメントを更新できませんでした");
      setSaving(false);
      return;
    }

    setComments((items) =>
      items.map((item) =>
        item.id === comment.id ? { ...item, content: data.content, updated_at: data.updated_at,
          mentions: mentioned.map(member => ({ profile_id: member.id, display_name: member.display_name })) } : item,
      ),
    );
    setEditingId(null);
    setEditText("");
    setSaving(false);
  }

  async function remove(comment: CommentWithAuthor) {
    if (!currentUser.canModerateComments && comment.user_id !== currentUser.id) return false;
    setError("");
    try {
      const response = await fetch("/api/comments/delete", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: comment.id, kind: "app" }) });
      const result = await response.json();
      if (!response.ok || !result.ok) { setError("コメントを削除できませんでした。画面を再読み込みして状態を確認してください"); return false; }
      setComments((items) => {
        const next = items.filter((item) => item.id !== comment.id);
        onCountChange(next.length);
        return next;
      });
      return true;
    } catch { setError("削除結果を確認できませんでした。画面を再読み込みして確認してください"); return false; }
  }

  return (
    <div
      data-ui-comments
      className="mt-3 min-w-0 max-w-full overflow-hidden border-t border-separator/70 pt-3"
      onClick={(event) => event.stopPropagation()}
      onKeyDown={(event) => event.stopPropagation()}
    >
      <div className="max-h-[40vh] max-w-full touch-pan-y overflow-x-hidden overflow-y-auto overscroll-x-none space-y-3 pr-0.5">
        {loading ? (
          <div className="space-y-3 py-2">
            {[0, 1].map((item) => (
              <div key={item} className="flex items-center gap-2.5">
                <Skeleton className="h-8 w-8 rounded-full" />
                <div className="flex-1 space-y-1.5">
                  <Skeleton className="h-3 w-20" />
                  <Skeleton className="h-3.5 w-3/4" />
                </div>
              </div>
            ))}
          </div>
        ) : comments.length === 0 ? (
          <EmptyState title="まだコメントはありません" className="min-h-20 py-4" />
        ) : (
          comments.map((comment) => {
            const editing = editingId === comment.id;
            const edited = new Date(comment.updated_at).getTime() > new Date(comment.created_at).getTime() + 1000;

            return (
              <div key={comment.id} className="flex gap-2.5">
                <Avatar
                  name={comment.author.display_name}
                  avatarUrl={comment.author.avatar_url}
                  size="sm"
                />
                <div className="min-w-0 flex-1">
                  <div className="flex min-h-7 items-center gap-2">
                    <p className="min-w-0 flex-1 truncate text-xs font-semibold">
                      {comment.author.display_name || "名無し"}
                    </p>
                    {(comment.user_id === currentUser.id || currentUser.canModerateComments) && !editing && (
                      <ActionMenu
                        onEdit={comment.user_id === currentUser.id ? () => beginEdit(comment) : undefined}
                        onDelete={() => remove(comment)}
                        deleteTitle="コメントを削除しますか？"
                        deleteDescription="元に戻せません。"
                        triggerLabel="コメントのメニュー"
                        className="-mr-1"
                      />
                    )}
                  </div>

                  {editing ? (
                    <div className="space-y-2">
                      <Textarea
                        aria-label="コメントを編集"
                        rows={2}
                        maxLength={500}
                        value={editText}
                        onChange={(event) => setEditText(event.target.value)}
                        className="max-w-full"
                        autoFocus
                      />
                      <div className="flex justify-end gap-2">
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          disabled={saving}
                          onClick={() => {
                            setEditingId(null);
                            setEditText("");
                          }}
                        >
                          キャンセル
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          disabled={saving || !editText.trim()}
                          onClick={() => saveEdit(comment)}
                        >
                          {saving ? "保存中…" : "保存する"}
                        </Button>
                      </div>
                    </div>
                  ) : (
                    <>
                      <p className="text-sm whitespace-pre-wrap break-words">
                        <MentionText text={comment.content} mentions={comment.mentions} />
                      </p>
                      {edited && <p className="text-micro mt-0.5">編集済み</p>}
                      <CommentLikeButton
                        commentId={comment.id}
                        liked={likeState[comment.id]?.liked ?? false}
                        count={likeState[comment.id]?.count ?? 0}
                        onChange={(next) =>
                          setLikeState((state) => ({ ...state, [comment.id]: next }))
                        }
                      />
                    </>
                  )}
                </div>
              </div>
            );
          })
        )}
        <div ref={endRef} />
      </div>

      {error && <p className="mt-2 text-xs text-danger">{error}</p>}

      {mentionQuery !== null && (
        <div className="mt-2 max-h-40 overflow-y-auto rounded-xl border border-separator bg-bg p-1" role="listbox" aria-label="メンションする人">
          {suggestions.map(member => (
            <button data-ui-action key={member.id} type="button" role="option" aria-selected={false}
              className="flex min-h-11 w-full items-center rounded-xl px-2 text-left text-sm active:bg-card"
              // Keep the textarea focused (and the phone keyboard open) while choosing.
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => selectMention(member)}>
              <span className="min-w-0 flex-1 truncate">@{member.display_name}</span>
            </button>
          ))}
          {/* 候補を出せないときも理由を見せる（黙って何も出さないと、壊れているのか区別できない）。 */}
          {suggestions.length === 0 && (
            <p className="flex min-h-11 items-center gap-2 px-2 text-xs text-muted">
              {membersFailed ? "メンションする人を読み込めませんでした" : !members ? "メンションする人を読み込み中…" : "条件に合う人はいません"}
              {membersFailed && <button type="button" className="font-semibold text-accent pressable" onMouseDown={(event) => event.preventDefault()} onClick={loadMembers}>再試行</button>}
            </p>
          )}
        </div>
      )}

      <HashtagSuggestions items={hashtag.suggestions} onSelect={(tag) => { keepInputInPlace(); hashtag.select(tag); }} className="mt-2" />

      <div className="mt-3 flex min-w-0 items-end gap-2">
        <HashtagTextarea
          ref={hashtagRef}
          aria-label="コメントを入力"
          rows={1}
          autoGrow
          maxLength={500}
          placeholder="コメントを入力"
          value={text}
          onChange={(event) => { keepInputInPlace(); setText(event.target.value); hashtag.track(event); }}
          onSelect={(event) => { keepInputInPlace(); hashtag.track(event); }}
          wrapperClassName="flex-1"
          className="min-h-11 py-2.5"
        />
        <Button
          type="button"
          size="sm"
          onClick={add}
          disabled={saving || !text.trim()}
          className="h-11 px-4"
        >
          {saving ? "送信中…" : "送信"}
        </Button>
      </div>

    </div>
  );
}
