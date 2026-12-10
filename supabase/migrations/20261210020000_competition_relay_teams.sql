-- 駅伝のチーム結果（2026-12-10 オーナー依頼: 奥多摩渓谷駅伝の農工大チームを大会ページに出す）。
-- 1行が1チーム。区間ごとの選手名・通過・区間タイムは legs に区の順で入れる:
--   [{"leg":1,"runner":"氏名","split_s":1421,"split_rank":16,"leg_s":1421,"leg_rank":16}, ...]
-- 選手は部員でない人もいるので、名前は公式記録の表記のまま文字で持つ。
-- 公式の結果表から管理者がSQLで入れる（画面からの入力はない）。閲覧は部員全員。

CREATE TABLE IF NOT EXISTS public.competition_relay_teams (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  competition_id text NOT NULL REFERENCES public.competitions(id) ON DELETE CASCADE,
  division text NOT NULL CHECK (char_length(division) BETWEEN 1 AND 30),
  team_name text NOT NULL CHECK (char_length(team_name) BETWEEN 1 AND 60),
  bib text,
  place integer CHECK (place > 0),
  total_s integer CHECK (total_s > 0),
  legs jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(legs) = 'array'),
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (competition_id, division, team_name)
);

CREATE INDEX IF NOT EXISTS idx_competition_relay_teams_competition
  ON public.competition_relay_teams(competition_id, sort_order);

ALTER TABLE public.competition_relay_teams ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS competition_relay_teams_read ON public.competition_relay_teams;
CREATE POLICY competition_relay_teams_read ON public.competition_relay_teams
  FOR SELECT TO authenticated USING (true);

GRANT SELECT ON public.competition_relay_teams TO authenticated;

NOTIFY pgrst, 'reload schema';
