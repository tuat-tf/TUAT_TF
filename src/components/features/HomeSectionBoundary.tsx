"use client";

import { catchError, type ErrorInfo } from "next/error";
import { Card } from "@/components/ui/card";

/**
 * ホームの欄ごとのエラー境界。1つの欄の取得に失敗しても、ほかの欄はそのまま表示する。
 * 失敗した欄は「0件」に見せず、読み込めなかったことと再読み込みのボタンを出す。
 */
function HomeSectionFailed({ label }: { label: string }, { retry }: ErrorInfo) {
  return (
    <Card role="alert" className="flex min-h-14 items-center justify-between gap-3 px-4 py-3">
      <p className="min-w-0 text-body text-muted2">{label}を読み込めませんでした。</p>
      <button data-ui-disclosure type="button" className="shrink-0 text-body text-accent" onClick={() => retry()}>
        再読み込み
      </button>
    </Card>
  );
}

export const HomeSectionBoundary = catchError(HomeSectionFailed);
