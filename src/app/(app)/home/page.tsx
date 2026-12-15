import { Suspense } from "react";
import { format } from "date-fns";
import { ja } from "date-fns/locale";
import { Header } from "@/components/layout/Header";
import { HomeSectionSkeleton, HomeSkeleton } from "@/components/ui/page-skeletons";
import { HomeSectionBoundary } from "@/components/features/HomeSectionBoundary";
import { InstallPrompt } from "@/components/features/InstallPrompt";
import { jstNow, jstToday } from "@/lib/date";
import {
  CompetitionSection,
  FeedSection,
  NoticesSection,
  NotesSection,
  SchedulesSection,
  WeeklySummarySection,
  showsWeeklySummary,
} from "./sections";

/**
 * 見出しは先に表示する。お知らせ・大会・予定（出欠・遅刻連絡）はそろってから一度に出し、
 * 互いに割り込ませない。集計・ノート・タイムラインは同じ大きさの枠を先に置いて、届いた欄から出す。
 * どの欄も同時に取得を始める。1つの欄が失敗しても、その欄だけ「読み込めませんでした」と再読み込みを出す。
 * 外部シートは予定を開いたときに取得するため、この待ち時間には含めない。
 */
export default function HomePage() {
  const nowJst = jstNow();
  return (
    <>
      <Header title="ホーム" large besideTitle={<time dateTime={jstToday()} className="truncate text-xs text-muted">{format(nowJst, "M月d日 (E)", { locale: ja })}</time>} />
      <Suspense fallback={<HomeSkeleton withHeader={false} />}>
        <div className="content-in"><HomeContent nowJst={nowJst} /></div>
      </Suspense>
    </>
  );
}

function HomeContent({ nowJst }: { nowJst: Date }) {
  return (
    <div data-home-grid className="grid grid-cols-1 items-start gap-5 px-4 pt-1 md:px-6 lg:grid-cols-2 lg:gap-6">
      <div data-home-section="notices" className="min-w-0 empty:hidden lg:col-span-2">
        <HomeSectionBoundary label="お知らせ"><NoticesSection /></HomeSectionBoundary>
      </div>
      <div data-home-section="competition" className="min-w-0 empty:hidden lg:col-span-2">
        <HomeSectionBoundary label="大会"><CompetitionSection /></HomeSectionBoundary>
      </div>
      <div data-home-section="summary" className="min-w-0 empty:hidden">
        <HomeSectionBoundary label="練習の集計"><SummarySlot nowJst={nowJst} /></HomeSectionBoundary>
      </div>
      <div data-home-section="schedules" className="min-w-0 empty:hidden">
        <HomeSectionBoundary label="予定"><SchedulesSection /></HomeSectionBoundary>
      </div>
      <div data-home-section="notes" className="min-w-0 empty:hidden">
        <HomeSectionBoundary label="ノート">
          <Suspense fallback={<HomeSectionSkeleton section="notes" />}><NotesSection /></Suspense>
        </HomeSectionBoundary>
      </div>
      <div data-home-section="feed" className="min-w-0 empty:hidden">
        <HomeSectionBoundary label="タイムライン">
          <Suspense fallback={<HomeSectionSkeleton section="feed" />}><FeedSection /></Suspense>
        </HomeSectionBoundary>
      </div>
      <div className="min-w-0 empty:hidden lg:col-span-2"><InstallPrompt /></div>
    </div>
  );
}

/**
 * 集計を出すかはプロフィール（予定の欄でも使う）で決まるので、予定と一緒に確定させる。
 * 出す人には同じ大きさの枠を置き、数字だけ後から入れる（予定の位置は動かない）。
 */
async function SummarySlot({ nowJst }: { nowJst: Date }) {
  if (!(await showsWeeklySummary())) return null;
  return (
    <Suspense fallback={<HomeSectionSkeleton section="summary" />}>
      <WeeklySummarySection nowJst={nowJst} />
    </Suspense>
  );
}
