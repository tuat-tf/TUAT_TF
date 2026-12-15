-- 種目マスタ・大会の並び替えと、未登録の種目名の統合を、それぞれ1つのトランザクションで行う（2026-12-16）。
-- これまでは画面から1行ずつ UPDATE を送っていたため、途中で失敗すると一部の行だけが変わったまま残った。
-- SECURITY INVOKER なので、書けるかどうかは今までどおり各表のRLS（competition_events は can_manage_system、
-- pb_records は pb_update）で決まる。何度流しても同じ結果になる（CREATE OR REPLACE）。

-- 渡された順に 10, 20, 30 … と振り直す。1件でも見つからない（他の管理者が消した・名前を変えた）なら全体を取り消す。
CREATE OR REPLACE FUNCTION public.reorder_competition_events(names_in text[])
RETURNS integer
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE
  changed integer;
BEGIN
  IF names_in IS NULL OR cardinality(names_in) = 0 THEN
    RAISE EXCEPTION 'names are required' USING ERRCODE = '22023';
  END IF;
  IF (SELECT count(DISTINCT n) FROM unnest(names_in) AS n) <> cardinality(names_in) THEN
    RAISE EXCEPTION 'names must be unique' USING ERRCODE = '22023';
  END IF;
  UPDATE public.competition_events e
  SET sort_order = o.position * 10
  FROM unnest(names_in) WITH ORDINALITY AS o(name, position)
  WHERE e.name = o.name;
  GET DIAGNOSTICS changed = ROW_COUNT;
  IF changed <> cardinality(names_in) THEN
    RAISE EXCEPTION 'competition events changed' USING ERRCODE = '40001';
  END IF;
  RETURN changed;
END;
$$;

-- 大会の並び順も同じく、すべて変えるか何も変えないかにする。権限は competitions のRLSで決まる。
CREATE OR REPLACE FUNCTION public.reorder_competitions(ids_in text[])
RETURNS integer
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE
  changed integer;
BEGIN
  IF ids_in IS NULL OR cardinality(ids_in) = 0 THEN
    RAISE EXCEPTION 'ids are required' USING ERRCODE = '22023';
  END IF;
  IF (SELECT count(DISTINCT i) FROM unnest(ids_in) AS i) <> cardinality(ids_in) THEN
    RAISE EXCEPTION 'ids must be unique' USING ERRCODE = '22023';
  END IF;
  UPDATE public.competitions c
  SET sort_order = o.position * 10
  FROM unnest(ids_in) WITH ORDINALITY AS o(id, position)
  WHERE c.id = o.id;
  GET DIAGNOSTICS changed = ROW_COUNT;
  IF changed <> cardinality(ids_in) THEN
    RAISE EXCEPTION 'competitions changed' USING ERRCODE = '40001';
  END IF;
  RETURN changed;
END;
$$;

-- 結果に入力された種目名 from_in を、登録済みの種目名 to_in へまとめる。
-- 件数を確かめてから書き換えるまでを同じトランザクションで行い、画面で見た件数（expected_in）と
-- 違えば何も変えずに今の件数を返す（その間に誰かが結果を足した・直した）。
CREATE OR REPLACE FUNCTION public.merge_competition_event_name(from_in text, to_in text, expected_in integer)
RETURNS TABLE(updated integer, current_count integer)
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE
  found integer;
  changed integer;
BEGIN
  IF from_in IS NULL OR to_in IS NULL OR from_in = to_in OR expected_in IS NULL OR expected_in < 1 THEN
    RAISE EXCEPTION 'invalid merge request' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.competition_events WHERE name = to_in) THEN
    RAISE EXCEPTION 'target event is not registered' USING ERRCODE = '22023';
  END IF;
  -- 対象の行を押さえてから数える（数えたあとに別の更新が割り込まないように）。
  PERFORM 1 FROM public.pb_records WHERE event_name = from_in FOR UPDATE;
  SELECT count(*) INTO found FROM public.pb_records WHERE event_name = from_in;
  IF found <> expected_in THEN
    RETURN QUERY SELECT 0, found;
    RETURN;
  END IF;
  UPDATE public.pb_records SET event_name = to_in WHERE event_name = from_in;
  GET DIAGNOSTICS changed = ROW_COUNT;
  IF changed <> expected_in THEN
    -- RLSで一部の行しか書けなかった。途中までの変更を残さない。
    RAISE EXCEPTION 'not every record could be updated' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY SELECT changed, found;
END;
$$;

REVOKE ALL ON FUNCTION public.reorder_competition_events(text[]) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.reorder_competitions(text[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.reorder_competitions(text[]) TO authenticated;
REVOKE ALL ON FUNCTION public.merge_competition_event_name(text, text, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.reorder_competition_events(text[]) TO authenticated;
GRANT EXECUTE ON FUNCTION public.merge_competition_event_name(text, text, integer) TO authenticated;
