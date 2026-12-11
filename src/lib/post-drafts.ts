// 書きかけの練習記録・つぶやきを、この端末に下書きとして残す（2026-10-27 所有者指示）。
// 投稿・送信待ちではない。サーバーへは何も送らず、投稿するまでは本人の端末の中だけにある。
// 保存先は localStorage で、使えない端末（プライベートブラウズ等）では黙って何もしない。

export type PostDraftKind = "tweet" | "story" | "record";
export type PostDraft<T> = { savedAt: number; values: T };

const PREFIX = "track-app:post-draft:v1";
/** 古い下書きはいつまでも残さない。大会などで間が空いても消えないよう60日（2026-12-11 所有者指示）。 */
const MAX_AGE_MS = 60 * 86_400_000;

/**
 * 同じ端末を別の部員が使っても混ざらないよう、本人のIDごとに分ける。
 * slot を渡すと、同じ種類でも別々に残す（練習記録は日付ごとに1件。2026-12-10 所有者指示）。
 */
export function postDraftKey(kind: PostDraftKind, userId: string, slot?: string | null): string {
  return slot ? `${PREFIX}:${kind}:${userId}:${slot}` : `${PREFIX}:${kind}:${userId}`;
}

export function readPostDraft<T>(kind: PostDraftKind, userId: string | null | undefined, now = Date.now(), slot?: string | null): PostDraft<T> | null {
  if (!userId || typeof window === "undefined") return null;
  try {
    return readKey<T>(postDraftKey(kind, userId, slot), now);
  } catch {
    return null;
  }
}

function readKey<T>(key: string, now: number): PostDraft<T> | null {
  const raw = window.localStorage.getItem(key);
  if (!raw) return null;
  const draft = JSON.parse(raw) as PostDraft<T>;
  if (!draft || typeof draft.savedAt !== "number" || !draft.values || now - draft.savedAt > MAX_AGE_MS) {
    window.localStorage.removeItem(key);
    return null;
  }
  return draft;
}

/**
 * 日付などで分けて残した下書きを、新しく保存したものから順に返す。
 * 分ける前の1件だけの下書きは、slotOf で決めた枠へ移してから返す。
 */
export function listPostDrafts<T>(
  kind: PostDraftKind,
  userId: string | null | undefined,
  slotOf: (values: T) => string,
  now = Date.now(),
): Array<PostDraft<T> & { slot: string }> {
  if (!userId || typeof window === "undefined") return [];
  try {
    const storage = window.localStorage;
    const base = postDraftKey(kind, userId);
    const legacy = readKey<T>(base, now);
    if (legacy) {
      const slotKey = postDraftKey(kind, userId, slotOf(legacy.values));
      const current = readKey<T>(slotKey, now);
      if (!current || current.savedAt < legacy.savedAt) storage.setItem(slotKey, JSON.stringify(legacy));
      storage.removeItem(base);
    }
    const keys: string[] = [];
    for (let index = 0; index < storage.length; index++) {
      const key = storage.key(index);
      if (key?.startsWith(`${base}:`)) keys.push(key);
    }
    return keys
      .flatMap((key) => {
        const draft = readKey<T>(key, now);
        return draft ? [{ ...draft, slot: key.slice(base.length + 1) }] : [];
      })
      .sort((a, b) => b.savedAt - a.savedAt);
  } catch {
    return [];
  }
}

export function writePostDraft<T>(kind: PostDraftKind, userId: string | null | undefined, values: T, now = Date.now(), slot?: string | null): void {
  if (!userId || typeof window === "undefined") return;
  try {
    window.localStorage.setItem(postDraftKey(kind, userId, slot), JSON.stringify({ savedAt: now, values } satisfies PostDraft<T>));
  } catch {
    // 容量不足・保存不可の端末では下書きを残せないだけで、入力は続けられる。
  }
}

export function clearPostDraft(kind: PostDraftKind, userId: string | null | undefined, slot?: string | null): void {
  if (!userId || typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(postDraftKey(kind, userId, slot));
  } catch {
    // 消せなくても、次に開いたときに破棄できる。
  }
}
