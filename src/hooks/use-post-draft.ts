"use client";

import { useCallback, useEffect, useRef } from "react";
import { clearPostDraft, writePostDraft, type PostDraftKind } from "@/lib/post-drafts";

/**
 * 入力中の内容を端末の下書きへ書き続ける。入力が止まって少ししたら保存し、アプリを閉じたとき・
 * フォームを閉じたときもその場で保存する。空になったら下書きを消す。
 * userId が null のとき（編集・引用など下書きを持たない画面）は何もしない。
 * slot を渡すと枠ごとに分けて残し、枠が変わる直前の内容は元の枠へ残す（練習記録の日付）。
 * hold の間（その枠の内容を読み込み中など）は、書きも消しもしない。
 */
export function usePostDraft<T>(
  kind: PostDraftKind,
  userId: string | null,
  values: T,
  empty: boolean,
  { slot = null, hold = false }: { slot?: string | null; hold?: boolean } = {},
) {
  const latest = useRef({ values, empty, hold });
  const stopped = useRef(false);

  const flush = useCallback(() => {
    if (!userId || stopped.current) return;
    const current = latest.current;
    if (current.hold) return;
    if (current.empty) clearPostDraft(kind, userId, slot);
    else writePostDraft(kind, userId, current.values, Date.now(), slot);
  }, [kind, userId, slot]);

  useEffect(() => {
    latest.current = { values, empty, hold };
    if (!userId || stopped.current) return;
    const timer = window.setTimeout(flush, 400);
    return () => window.clearTimeout(timer);
  }, [values, empty, hold, userId, flush]);

  useEffect(() => {
    if (!userId) return;
    const onVisibility = () => { if (document.visibilityState === "hidden") flush(); };
    window.addEventListener("pagehide", flush);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("pagehide", flush);
      document.removeEventListener("visibilitychange", onVisibility);
      // フォームを閉じたとき・枠が変わるときも、待っている最後の入力まで元の枠へ残す。
      // （この時点の latest は、変わる前の描画の内容）
      flush();
    };
  }, [flush, userId]);

  /** 投稿できた・破棄して閉じるとき。以後このフォームでは下書きを書かない。今の枠の下書きだけ消す。 */
  const finish = useCallback(() => {
    stopped.current = true;
    clearPostDraft(kind, userId, slot);
  }, [kind, userId, slot]);

  /** 復元した下書きを捨てて書き直すとき。以後の入力はまた下書きに残る。 */
  const clear = useCallback(() => clearPostDraft(kind, userId, slot), [kind, userId, slot]);

  return { finish, clear };
}
