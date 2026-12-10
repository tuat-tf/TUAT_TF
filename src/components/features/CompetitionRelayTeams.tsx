import { Card } from "@/components/ui/card";
import { formatRelaySeconds } from "@/lib/competition-relay-teams";
import type { CompetitionRelayTeamRow } from "@/types";

function rank(value: number | null) {
  return value == null ? "" : `（${value}位）`;
}

/** 駅伝のチーム結果。部門ごとに、チームの順位・総合タイムと、区間ごとの選手・区間タイム・通過タイムを出す。 */
export function CompetitionRelayTeams({ teams }: { teams: CompetitionRelayTeamRow[] }) {
  const divisions = [...new Set(teams.map((team) => team.division))];
  return (
    <div className="space-y-4">
      {divisions.map((division) => (
        <section key={division} className="space-y-2">
          <p className="section-label">{division}</p>
          {teams.filter((team) => team.division === division).map((team) => (
            <Card key={team.id} className="p-3.5">
              <div className="flex items-baseline justify-between gap-2">
                <p className="min-w-0 text-headline">
                  {team.place != null && <span className="mr-2 text-accent tabular-nums">{team.place}位</span>}
                  {team.team_name}
                </p>
                <span className="shrink-0 font-semibold tabular-nums">{formatRelaySeconds(team.total_s)}</span>
              </div>
              {team.legs.length > 0 && (
                <ol className="mt-2 space-y-1.5">
                  {team.legs.map((leg) => (
                    <li key={leg.leg} className="grid grid-cols-[2.5rem_1fr_auto] items-baseline gap-x-2 rounded-xl bg-bg px-2.5 py-2 text-xs">
                      <span className="text-muted2">{leg.leg}区</span>
                      <span className="min-w-0 truncate">{leg.runner || "—"}</span>
                      <span className="text-right">
                        <span className="block font-semibold tabular-nums">区間 {formatRelaySeconds(leg.leg_s)}{rank(leg.leg_rank)}</span>
                        <span className="block text-micro text-muted2 tabular-nums">通過 {formatRelaySeconds(leg.split_s)}{rank(leg.split_rank)}</span>
                      </span>
                    </li>
                  ))}
                </ol>
              )}
            </Card>
          ))}
        </section>
      ))}
    </div>
  );
}
