-- recent_hashtags: #タグ候補をDBで数える。以前はアプリが直近1週間のつぶやき・返信・練習記録の本文を
-- 最大1500件取り寄せて数えていた。ここでは上位のタグだけ（既定50行）を返す。
--
-- 対象は「タイムライン・検索に出る投稿」と同じ条件に揃える（search_feed / getFeed と同じ）:
--   つぶやき: 期限切れでない（expires_at IS NULL OR expires_at > now()）
--   練習記録: record_has_content、記録日が今日（JST）以前、シート由来は前日まで かつ 2026-07-04 以降
--   返信: 上の条件で見えるつぶやき・練習記録に付いたものだけ
-- SECURITY INVOKER なので、RLSで本人が見られない行は数えない。本人の判定は auth.uid()。
-- タグの区切りは src/lib/hashtags.ts・search_feed と同じ（英数字・&・_ の直後の # はタグにしない。
-- 文字・数字・_ が続くところまで、最大50文字。数字だけはタグにしない）。
-- 重みは rankHashtags と同じ（7日で半分、自分の投稿は1.5倍）。同じ投稿内の同じタグは1回と数える。
-- 何度実行しても同じ結果になる。

CREATE OR REPLACE FUNCTION public.recent_hashtags(p_limit integer DEFAULT 50)
RETURNS TABLE(tag text, uses integer, score double precision)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path TO '' AS $$
  WITH visible_tweets AS NOT MATERIALIZED (
    SELECT t.id, t.user_id, t.created_at, t.content
    FROM public.tweets t
    WHERE t.expires_at IS NULL OR t.expires_at > now()
  ),
  visible_records AS NOT MATERIALIZED (
    SELECT r.id, r.user_id, r.created_at,
      concat_ws(' ', r.memo, r.menu_text, r.focus_text, r.result_text, r.strength_text) AS body
    FROM public.practice_records r
    WHERE public.record_has_content(r)
      AND r.recorded_date <= (now() AT TIME ZONE 'Asia/Tokyo')::date
      AND (NOT r.from_sheet OR (r.recorded_date < (now() AT TIME ZONE 'Asia/Tokyo')::date AND r.recorded_date >= DATE '2026-07-04'))
  ),
  posts AS (
    SELECT 't' || v.id::text AS post_key, v.user_id, v.created_at, v.content AS body
    FROM visible_tweets v WHERE v.created_at >= now() - interval '7 days'
    UNION ALL
    SELECT 'r' || v.id::text, v.user_id, v.created_at, v.body
    FROM visible_records v WHERE v.created_at >= now() - interval '7 days'
    UNION ALL
    SELECT 'c' || c.id::text, c.user_id, c.created_at, c.content
    FROM public.comments c
    WHERE c.created_at >= now() - interval '7 days'
      AND CASE c.target_type
        WHEN 'tweet' THEN EXISTS (SELECT 1 FROM visible_tweets v WHERE v.id = c.target_id)
        WHEN 'record' THEN EXISTS (SELECT 1 FROM visible_records v WHERE v.id = c.target_id)
        ELSE false END
  ),
  found AS (
    SELECT DISTINCT ON (p.post_key, lower(normalize(m.parts[1], NFKC)))
      p.post_key, p.created_at, coalesce(p.user_id = auth.uid(), false) AS mine,
      m.parts[1] AS tag, lower(normalize(m.parts[1], NFKC)) AS tag_key
    FROM posts p
    CROSS JOIN LATERAL regexp_matches(normalize(p.body, NFC), '(?<![0-9A-Za-z&_])[#＃]([[:alnum:]_]{1,50})', 'g')
      WITH ORDINALITY AS m(parts, n)
    WHERE p.body ~ '[#＃]'
      AND normalize(m.parts[1], NFKC) !~ '^[0-9]+$'
    ORDER BY p.post_key, lower(normalize(m.parts[1], NFKC)), m.n
  ),
  ranked AS (
    SELECT
      (array_agg(f.tag ORDER BY f.created_at DESC))[1] AS tag,
      count(*)::integer AS uses,
      sum(power(0.5, greatest(0, extract(epoch FROM (now() - f.created_at))) / 86400.0 / 7)
        * CASE WHEN f.mine THEN 1.5 ELSE 1 END)::double precision AS score,
      max(f.created_at) AS latest
    FROM found f
    GROUP BY f.tag_key
  )
  SELECT r.tag, r.uses, r.score FROM ranked r
  ORDER BY r.score DESC, r.latest DESC
  LIMIT least(greatest(coalesce(p_limit, 50), 1), 100);
$$;
REVOKE ALL ON FUNCTION public.recent_hashtags(integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.recent_hashtags(integer) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
