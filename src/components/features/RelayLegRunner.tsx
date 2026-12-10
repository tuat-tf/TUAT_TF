"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Pencil } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useToast } from "@/components/ui/toast";
import { normalizeRunnerName } from "@/lib/competition-relay-teams";

/**
 * 区間の選手名。システム権限のある人は、代わりに走った人の名前へ直せる。
 * 直した区間には公式記録上の名前を小さく添える。
 */
export function RelayLegRunner({
  teamId,
  leg,
  runner,
  officialRunner,
  canEdit,
}: {
  teamId: string;
  leg: number;
  runner: string;
  officialRunner: string | null;
  canEdit: boolean;
}) {
  const router = useRouter();
  const { showToast } = useToast();
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(runner);
  const [saving, setSaving] = useState(false);

  async function save() {
    const name = normalizeRunnerName(text);
    if (!name) {
      showToast("選手名を1〜30文字で入れてください");
      return;
    }
    if (name === runner) {
      setEditing(false);
      return;
    }
    setSaving(true);
    const { data, error } = await createClient().rpc("set_relay_leg_runner", {
      team_id_in: teamId,
      leg_in: leg,
      runner_in: name,
    });
    setSaving(false);
    // 権限が無いと0件で返るので、1件変わったことを確かめる。
    if (error || data !== 1) {
      showToast("選手名を保存できませんでした");
      return;
    }
    setEditing(false);
    showToast(`${leg}区を「${name}」にしました`, "success");
    router.refresh();
  }

  if (editing) {
    // 入力欄はその区の下の行いっぱいに出す（区間・通過タイムの欄を押しつぶさない）。
    return (
      <>
      <span className="min-w-0 truncate">{runner || "—"}</span>
      <span className="col-span-3 row-start-2 mt-1.5 flex items-center gap-1.5">
        <Input
          value={text}
          onChange={(e) => setText(e.target.value)}
          maxLength={30}
          aria-label={`${leg}区の選手名`}
          className="h-9 min-w-0 flex-1 text-xs"
          autoFocus
        />
        <Button size="sm" onClick={save} disabled={saving}>保存</Button>
        <Button size="sm" variant="ghost" onClick={() => { setText(runner); setEditing(false); }} disabled={saving}>やめる</Button>
      </span>
      </>
    );
  }

  return (
    <span className="min-w-0">
      <span className="flex items-center gap-1">
        <span className="min-w-0 truncate">{runner || "—"}</span>
        {canEdit && (
          <button
            type="button"
            onClick={() => setEditing(true)}
            aria-label={`${leg}区の選手名を直す`}
            className="shrink-0 p-1 text-muted pressable"
          >
            <Pencil size={12} />
          </button>
        )}
      </span>
      {officialRunner && officialRunner !== runner && (
        <span className="block truncate text-micro text-muted2">記録上: {officialRunner}</span>
      )}
    </span>
  );
}
