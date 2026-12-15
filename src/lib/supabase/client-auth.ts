import { createClient } from "@/lib/supabase/client";

/**
 * 端末内のセッションから読む本人ID。下書きの置き場所や画面の出し分けの目安にだけ使う。
 * 署名を検証していないので、権限の判定や、書き込む行の作者IDには使わない（getVerifiedUserId を使う）。
 */
export async function getCurrentUserId(supabase = createClient()): Promise<string | null> {
  const { data: { session }, error } = await supabase.auth.getSession();
  return error ? null : session?.user.id ?? null;
}

/**
 * 署名と期限を検証したトークンの本人ID。投稿者IDなど、書き込む値に使う。
 * 検証できなければ null（ログインし直してもらう）。最終的な可否はDBのRLSが決める。
 */
export async function getVerifiedUserId(supabase = createClient()): Promise<string | null> {
  try {
    const { data, error } = await supabase.auth.getClaims();
    const sub = data?.claims?.sub;
    return !error && typeof sub === "string" && sub ? sub : null;
  } catch {
    return null;
  }
}
