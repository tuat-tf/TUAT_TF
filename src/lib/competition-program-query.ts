import type { SupabaseClient } from "@supabase/supabase-js";
import type { ProgramAthlete } from "@/lib/competition-program";
import type { Database } from "@/types/database";
import type { CompetitionProgramEntryRow } from "@/types";

type StoredProgramRow = Database["public"]["Tables"]["competition_program_entries"]["Row"];

/** 選手1人分はオブジェクトであることだけを確かめる（古い取り込みの行は項目が欠けていることがある）。 */
function isProgramAthlete(value: unknown): value is ProgramAthlete {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

/**
 * DBの行（tuat_entries はJSON）を画面と取り込み処理の型へ変える。JSONの中身は型どおりとは限らないので、
 * ブロックと選手の配列だけはここで確かめる（崩れた行は読み込み失敗として扱い、空の番組表にしない）。
 */
export function toProgramEntryRow(row: StoredProgramRow): CompetitionProgramEntryRow {
  if (row.block !== "track" && row.block !== "field") throw new Error(`Unknown program block: ${row.block}`);
  if (!Array.isArray(row.tuat_entries)) throw new Error("Invalid program entries");
  const athletes: ProgramAthlete[] = [];
  for (const entry of row.tuat_entries as unknown[]) {
    if (!isProgramAthlete(entry)) throw new Error("Invalid program entry");
    athletes.push(entry);
  }
  return { ...row, block: row.block, tuat_entries: athletes };
}

/** SSRと部分更新で同じ列・並び順・本人のRLSを使う。 */
export async function readCompetitionProgramEntries(
  supabase: SupabaseClient<Database>, competitionId: string, signal?: AbortSignal,
): Promise<CompetitionProgramEntryRow[]> {
  let query = supabase.from("competition_program_entries")
    .select("id,competition_id,event_date,block,sort_order,time_label,round_key,event_label,status,tuat_entries,created_at")
    .eq("competition_id", competitionId)
    .order("event_date").order("block").order("sort_order");
  if (signal) query = query.abortSignal(signal);
  const { data, error } = await query;
  if (error) throw error;
  return (data ?? []).map(toProgramEntryRow);
}
