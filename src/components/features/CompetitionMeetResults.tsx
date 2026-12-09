import { CompetitionResults } from "./CompetitionResults";
import { ObLiveRefresh } from "./ObLiveRefresh";
import { meetResultRows } from "@/lib/competition-meet-results";
import type { CompetitionMeet } from "@/lib/competition-meet";
import { OB_MEET } from "@/lib/ob-meet";

export function CompetitionMeetResults({ meet, date, endsOn }: { meet: CompetitionMeet; date: string; endsOn?: string | null }) {
  return <div className="space-y-4 px-4 pb-8 pt-2">
    <h2 className="text-headline">結果</h2>
    <ObLiveRefresh readOnly startsOn={date} endsOn={endsOn} />
    <CompetitionResults rows={meetResultRows(meet, date)} showEntryPreview={meet.meetKey !== OB_MEET.meetKey} />
  </div>;
}
