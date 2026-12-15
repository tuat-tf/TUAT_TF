import type { createClient } from "@/lib/supabase/client";

type BrowserClient = ReturnType<typeof createClient>;

/**
 * 並び順だけを変える（一覧の古い行で、ほかの人が直した項目を上書きしない）。
 * DB側の関数が1つのトランザクションで全件を振り直すので、一部だけ変わったまま残ることはない。
 * 結果を確かめられなかったときも false（呼び出し側は一覧を読み直す。自動で送り直さない）。
 */
export async function saveCompetitionOrder(
  client: BrowserClient,
  table: "competitions" | "competition_events",
  keys: string[],
): Promise<boolean> {
  if (keys.length === 0 || new Set(keys).size !== keys.length || keys.some((key) => !key)) return false;
  try {
    const { data, error } = table === "competitions"
      ? await client.rpc("reorder_competitions", { ids_in: keys })
      : await client.rpc("reorder_competition_events", { names_in: keys });
    return !error && data === keys.length;
  } catch {
    return false;
  }
}
