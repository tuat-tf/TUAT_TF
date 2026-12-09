import { redirect } from "next/navigation";
import { isObCompetition } from "@/lib/ob-meet";

/** 大会の運営・記録入力は2026-12に廃止した。古いリンクは結果のページへ送る。 */
export default async function MeetManagePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  redirect(isObCompetition(id) ? `/competitions/${id}/program` : `/competitions/${id}`);
}
