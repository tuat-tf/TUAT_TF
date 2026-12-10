import { ChevronDown } from "lucide-react";
import { Card } from "@/components/ui/card";
import { RelayLegRunner } from "@/components/features/RelayLegRunner";
import { formatRelaySeconds } from "@/lib/competition-relay-teams";
import type { CompetitionRelayTeamRow } from "@/types";

function rank(value: number | null) {
  return value == null ? "" : `（${value}位）`;
}

/**
 * 駅伝のチーム結果。部門ごとに、チームの順位・総合タイムを並べ、
 * チームを押すと区間ごとの選手・区間タイム・通過タイムを開く（最初は閉じている）。
 * システム権限のある人は選手名を直せる（代わりに走った人がいるため）。
 */
export function CompetitionRelayTeams({ teams, canEdit = false }: { teams: CompetitionRelayTeamRow[]; canEdit?: boolean }) {
  const divisions = [...new Set(teams.map((team) => team.division))];
  return (
    <div className="space-y-4">
      {divisions.map((division) => (
        <section key={division} className="space-y-2">
          <p className="section-label">{division}</p>
          <Card className="divide-y divide-separator">
            {teams.filter((team) => team.division === division).map((team) => (
              <details key={team.id} className="group p-3.5">
                <summary data-ui-row className="flex cursor-pointer list-none items-baseline gap-2 pressable [&::-webkit-details-marker]:hidden">
                  <span className="min-w-0 flex-1 text-headline">
                    {team.place != null && <span className="mr-2 text-accent tabular-nums">{team.place}位</span>}
                    {team.team_name}
                  </span>
                  <span className="shrink-0 font-semibold tabular-nums">{formatRelaySeconds(team.total_s)}</span>
                  <ChevronDown size={16} className="shrink-0 self-center text-muted transition-transform group-open:rotate-180" />
                </summary>
                {team.legs.length > 0 && (
                  <ol className="mt-2 space-y-1.5">
                    {team.legs.map((leg) => (
                      <li key={leg.leg} className="grid grid-cols-[2.5rem_1fr_auto] items-baseline gap-x-2 rounded-xl bg-bg px-2.5 py-2 text-xs">
                        <span className="text-muted2">{leg.leg}区</span>
                        <RelayLegRunner teamId={team.id} leg={leg.leg} runner={leg.runner} officialRunner={leg.official_runner} canEdit={canEdit} />
                        <span className="text-right">
                          <span className="block font-semibold tabular-nums">区間 {formatRelaySeconds(leg.leg_s)}{rank(leg.leg_rank)}</span>
                          <span className="block text-micro text-muted2 tabular-nums">通過 {formatRelaySeconds(leg.split_s)}{rank(leg.split_rank)}</span>
                        </span>
                      </li>
                    ))}
                  </ol>
                )}
              </details>
            ))}
          </Card>
        </section>
      ))}
    </div>
  );
}
