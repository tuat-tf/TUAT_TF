-- 駅伝の区間の選手名を、システム権限のある人が直せるようにする（2026-12-10 オーナー依頼）。
-- 公式記録の表記と違う人が代わりに走ることがあるため。
-- 1区間だけを書き換える関数にして、同時に別の区を直しても上書きし合わないようにする。
-- 最初に直したときの元の名前を official_runner に残す（元に戻すと消す）。
-- SECURITY INVOKER なので、書けるかどうかは下の UPDATE ポリシー（can_manage_system）で決まる。

DROP POLICY IF EXISTS competition_relay_teams_update ON public.competition_relay_teams;
CREATE POLICY competition_relay_teams_update ON public.competition_relay_teams
  FOR UPDATE TO authenticated
  USING (public.can_manage_system()) WITH CHECK (public.can_manage_system());

GRANT UPDATE ON public.competition_relay_teams TO authenticated;

CREATE OR REPLACE FUNCTION public.set_relay_leg_runner(team_id_in uuid, leg_in integer, runner_in text)
RETURNS integer
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE
  name text := btrim(runner_in);
  changed integer;
BEGIN
  IF name IS NULL OR char_length(name) NOT BETWEEN 1 AND 30 THEN
    RAISE EXCEPTION 'runner name must be 1-30 characters' USING ERRCODE = '22023';
  END IF;
  UPDATE public.competition_relay_teams t
  SET legs = (
    SELECT jsonb_agg(
      CASE WHEN (e->>'leg')::int = leg_in THEN
        CASE WHEN name = coalesce(e->>'official_runner', e->>'runner')
          THEN (e - 'official_runner') || jsonb_build_object('runner', name)
          ELSE e || jsonb_build_object('runner', name, 'official_runner', coalesce(e->>'official_runner', e->>'runner'))
        END
      ELSE e END
      ORDER BY ord)
    FROM jsonb_array_elements(t.legs) WITH ORDINALITY AS x(e, ord)
  )
  WHERE t.id = team_id_in
    AND t.legs @> jsonb_build_array(jsonb_build_object('leg', leg_in));
  GET DIAGNOSTICS changed = ROW_COUNT;
  RETURN changed;
END;
$$;

REVOKE ALL ON FUNCTION public.set_relay_leg_runner(uuid, integer, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_relay_leg_runner(uuid, integer, text) TO authenticated;

NOTIFY pgrst, 'reload schema';
