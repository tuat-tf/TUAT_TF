// 駅伝のチーム結果（competition_relay_teams）の表示用。

/** 1区間ぶん。split_s は通過タイム（スタートからの累計）、leg_s は区間タイム。どちらも秒。 */
export interface RelayLeg {
  leg: number;
  runner: string;
  /** 代わりに走った人へ直したときの、公式記録上の名前。直していなければ null。 */
  official_runner: string | null;
  split_s: number | null;
  split_rank: number | null;
  leg_s: number | null;
  leg_rank: number | null;
}

/** 秒を "2:25:35" / "23:41" の形にする。 */
export function formatRelaySeconds(seconds: number | null | undefined) {
  if (seconds == null || !Number.isFinite(seconds) || seconds < 0) return "—";
  const total = Math.round(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = String(total % 60).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`;
}

/** DBのjsonbを、区の順に並んだ RelayLeg の配列として読む。形の違う要素は捨てる。 */
export function readRelayLegs(value: unknown): RelayLeg[] {
  if (!Array.isArray(value)) return [];
  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
  return value
    .filter((v): v is Record<string, unknown> => typeof v === "object" && v !== null && typeof (v as { leg?: unknown }).leg === "number")
    .map((v) => ({
      leg: v.leg as number,
      runner: typeof v.runner === "string" ? v.runner : "",
      official_runner: typeof v.official_runner === "string" ? v.official_runner : null,
      split_s: num(v.split_s),
      split_rank: num(v.split_rank),
      leg_s: num(v.leg_s),
      leg_rank: num(v.leg_rank),
    }))
    .sort((a, b) => a.leg - b.leg);
}

/** 選手名の入力を確かめる。空白を除いて1〜30文字。正しければ整えた名前、だめなら null。 */
export function normalizeRunnerName(text: string) {
  const name = text.replace(/\s+/g, " ").trim();
  return name.length >= 1 && name.length <= 30 ? name : null;
}
