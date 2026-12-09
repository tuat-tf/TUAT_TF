-- 結果に、駅伝の区間・距離とリレーのチーム名・走順を書けるようにする。
--   leg: 駅伝は「何区」、リレーは「何走」。
--   leg_distance_m: 駅伝の区間距離（m）。
--   team_name: チーム名（あれば）。
-- 再実行しても同じ状態になる（冪等）。

ALTER TABLE public.pb_records
  ADD COLUMN IF NOT EXISTS leg smallint,
  ADD COLUMN IF NOT EXISTS leg_distance_m integer,
  ADD COLUMN IF NOT EXISTS team_name text;

ALTER TABLE public.pb_records DROP CONSTRAINT IF EXISTS pb_records_leg_check;
ALTER TABLE public.pb_records ADD CONSTRAINT pb_records_leg_check CHECK (leg IS NULL OR leg BETWEEN 1 AND 30);
ALTER TABLE public.pb_records DROP CONSTRAINT IF EXISTS pb_records_leg_distance_m_check;
ALTER TABLE public.pb_records ADD CONSTRAINT pb_records_leg_distance_m_check CHECK (leg_distance_m IS NULL OR leg_distance_m BETWEEN 1 AND 100000);
ALTER TABLE public.pb_records DROP CONSTRAINT IF EXISTS pb_records_team_name_check;
ALTER TABLE public.pb_records ADD CONSTRAINT pb_records_team_name_check CHECK (team_name IS NULL OR length(team_name) BETWEEN 1 AND 50);
