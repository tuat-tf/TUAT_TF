-- お知らせ一覧の検索・ページ送りと、ホームのお知らせ選びをDB側で行う。
-- これまでは一覧が直近200件だけを読んで画面内で検索し、ホームは未アーカイブの全件と
-- 本人の非表示・確認の全件を読んで画面側で絞っていた（行数上限を超えると履歴が欠ける）。
-- どちらも SECURITY INVOKER なので、notices / notice_reactions / notice_dismissals の
-- RLS（system_only の制限を含む）はそのまま効く。何度実行しても同じ結果になる。

-- 本人の「確認」を引く絞り込み用。主キー (notice_id, user_id, reaction) は notice_id 起点なので別に用意する。
CREATE INDEX IF NOT EXISTS idx_notice_reactions_user_reaction
  ON public.notice_reactions(user_id, reaction, notice_id);

-- 一覧の検索。並びは作成日時の新しい順（同時刻は id の降順）。
-- p_tokens: 正規化済みの検索語（NFKC・小文字）。すべてを件名か本文に含むものだけ返す。
-- p_categories: 空なら全カテゴリ。
-- p_deadline: all / open（今日以降が締切）/ ended（昨日以前が締切）/ none（締切なし）。今日はJST。
-- p_acknowledgement: all / acknowledged / unacknowledged（本人の「確認」の有無）。
-- p_before_created_at / p_before_id: 前ページ最後の行。両方NULLなら先頭から。
-- 件数の上限は呼び出し側の limit で付ける（PostgRESTの件数取得と組み合わせるため）。
CREATE OR REPLACE FUNCTION public.search_notices(
  p_tokens text[],
  p_categories text[],
  p_deadline text,
  p_acknowledgement text,
  p_before_created_at timestamptz,
  p_before_id uuid
)
RETURNS SETOF public.notices
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  viewer_id uuid := auth.uid();
  today date := (now() AT TIME ZONE 'Asia/Tokyo')::date;
BEGIN
  IF viewer_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;
  IF p_deadline IS NULL OR p_deadline NOT IN ('all', 'open', 'ended', 'none') THEN
    RAISE EXCEPTION 'Invalid deadline filter' USING ERRCODE = '22023';
  END IF;
  IF p_acknowledgement IS NULL OR p_acknowledgement NOT IN ('all', 'acknowledged', 'unacknowledged') THEN
    RAISE EXCEPTION 'Invalid acknowledgement filter' USING ERRCODE = '22023';
  END IF;
  IF cardinality(coalesce(p_tokens, '{}')) > 8 OR cardinality(coalesce(p_categories, '{}')) > 8 THEN
    RAISE EXCEPTION 'Too many search conditions' USING ERRCODE = '22023';
  END IF;
  IF (p_before_created_at IS NULL) <> (p_before_id IS NULL) THEN
    RAISE EXCEPTION 'Invalid cursor' USING ERRCODE = '22023';
  END IF;

  RETURN QUERY
  SELECT n.*
  FROM public.notices n
  WHERE (cardinality(coalesce(p_categories, '{}')) = 0 OR n.category = ANY (p_categories))
    AND (
      p_deadline = 'all'
      OR (p_deadline = 'open' AND n.deadline >= today)
      OR (p_deadline = 'ended' AND n.deadline < today)
      OR (p_deadline = 'none' AND n.deadline IS NULL)
    )
    AND (
      p_acknowledgement = 'all'
      OR EXISTS (
        SELECT 1 FROM public.notice_reactions r
        WHERE r.notice_id = n.id AND r.user_id = viewer_id AND r.reaction = 'ack'
      ) = (p_acknowledgement = 'acknowledged')
    )
    AND NOT EXISTS (
      SELECT 1 FROM unnest(coalesce(p_tokens, '{}')) AS token
      WHERE strpos(lower(normalize(n.title || E'\n' || n.content, NFKC)), token) = 0
    )
    AND (p_before_created_at IS NULL OR (n.created_at, n.id) < (p_before_created_at, p_before_id))
  ORDER BY n.created_at DESC, n.id DESC;
END;
$$;

-- ホームに出すお知らせ。従来の画面側の選び方と同じ:
-- 未アーカイブで締切が今日以降（または締切なし）、本人が「確認」していないもの。
-- 本人が非表示にしたものは除く（重要指定は非表示にしても残す）。
-- その中から 重要指定すべて＋明日締切すべて＋重要以外の直近3件 を作成日時の新しい順で返す。
CREATE OR REPLACE FUNCTION public.get_home_notices()
RETURNS SETOF public.notices
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  viewer_id uuid := auth.uid();
  today date := (now() AT TIME ZONE 'Asia/Tokyo')::date;
BEGIN
  IF viewer_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  WITH visible AS (
    SELECT n.id, n.created_at, n.pin_home, n.deadline
    FROM public.notices n
    WHERE n.archived_at IS NULL
      AND (n.deadline IS NULL OR n.deadline >= today)
      AND NOT EXISTS (
        SELECT 1 FROM public.notice_reactions r
        WHERE r.notice_id = n.id AND r.user_id = viewer_id AND r.reaction = 'ack'
      )
      AND (n.pin_home OR NOT EXISTS (
        SELECT 1 FROM public.notice_dismissals d
        WHERE d.notice_id = n.id AND d.user_id = viewer_id
      ))
  ), selected AS (
    SELECT v.id FROM visible v WHERE v.pin_home OR v.deadline = today + 1
    UNION
    SELECT recent.id FROM (
      SELECT v.id FROM visible v
      WHERE NOT v.pin_home
      ORDER BY v.created_at DESC, v.id DESC
      LIMIT 3
    ) AS recent
  )
  SELECT n.*
  FROM public.notices n
  WHERE n.id IN (SELECT s.id FROM selected s)
  ORDER BY n.created_at DESC, n.id DESC;
END;
$$;

REVOKE ALL ON FUNCTION public.search_notices(text[], text[], text, text, timestamptz, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.search_notices(text[], text[], text, text, timestamptz, uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.get_home_notices() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_home_notices() TO authenticated;
