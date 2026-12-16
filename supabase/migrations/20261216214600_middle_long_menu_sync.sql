-- Each practice can use its own app menu instead of the shared date row.
CREATE TABLE IF NOT EXISTS public.middle_long_menu_sync (
  schedule_id uuid PRIMARY KEY REFERENCES public.practice_schedules(id) ON DELETE CASCADE,
  disabled boolean NOT NULL
);
ALTER TABLE public.middle_long_menu_sync ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.middle_long_menu_sync FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.middle_long_menu_sync TO authenticated;

DROP POLICY IF EXISTS sync_read ON public.middle_long_menu_sync;
CREATE POLICY sync_read ON public.middle_long_menu_sync FOR SELECT TO authenticated USING (true);
DROP POLICY IF EXISTS sync_manage ON public.middle_long_menu_sync;
CREATE POLICY sync_manage ON public.middle_long_menu_sync FOR ALL TO authenticated
USING (public.can_create_menu())
WITH CHECK (public.can_create_menu() AND EXISTS (
  SELECT 1 FROM public.practice_schedules s WHERE s.id = middle_long_menu_sync.schedule_id
    AND s.schedule_type = 'practice'
    AND (s.target_blocks = '{}' OR 'middle_long' = ANY(s.target_blocks))
));
NOTIFY pgrst, 'reload schema';
