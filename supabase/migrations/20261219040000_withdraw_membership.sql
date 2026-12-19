ALTER TABLE public.profiles DROP CONSTRAINT IF EXISTS profiles_status_check,
  ADD CONSTRAINT profiles_status_check CHECK (status IN ('active', 'graduated', 'withdrawn'));

CREATE OR REPLACE FUNCTION public.login_access_allowed()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT auth.uid() IS NOT NULL AND public.login_email_is_allowed(auth.jwt() ->> 'email')
    AND NOT EXISTS (SELECT FROM public.profiles WHERE id = auth.uid() AND status = 'withdrawn');
$$;

-- Preserve the existing registration and identity guards. Only the self-service RPC can withdraw.
CREATE OR REPLACE FUNCTION public.guard_profile_privileged_columns()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  claim_role text := COALESCE(auth.jwt() ->> 'role', '');
  claim_email text := auth.jwt() ->> 'email';
BEGIN
  IF public.is_mirror_write() OR claim_role = 'service_role' THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' THEN
    IF (
      (auth.uid() = NEW.id AND claim_email IS NOT NULL AND NEW.email = claim_email)
      OR (claim_role = '' AND session_user IN ('postgres', 'supabase_auth_admin') AND EXISTS (
        SELECT 1 FROM auth.users u WHERE u.id = NEW.id AND u.email = NEW.email
      ))
    ) IS NOT TRUE THEN
      RAISE EXCEPTION 'profile identity must match the authenticated account' USING ERRCODE = '42501';
    END IF;
    IF NEW.role IS DISTINCT FROM 'member' OR NEW.approved IS DISTINCT FROM TRUE
       OR NEW.status IS DISTINCT FROM 'active' OR NEW.mention_reading IS NOT NULL
       OR NEW.created_at IS DISTINCT FROM transaction_timestamp() THEN
      RAISE EXCEPTION 'new profiles must use the normal registration defaults' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.role IS DISTINCT FROM OLD.role
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'profile identity fields require service management' USING ERRCODE = '42501';
  END IF;
  IF NEW.email IS DISTINCT FROM OLD.email AND (
    auth.uid() = OLD.id AND claim_email IS NOT NULL AND NEW.email = claim_email
  ) IS NOT TRUE THEN
    RAISE EXCEPTION 'profile email must match the authenticated account' USING ERRCODE = '42501';
  END IF;
  IF OLD.status = 'withdrawn' OR NEW.status = 'withdrawn' THEN
    IF (OLD.status <> 'withdrawn' AND NEW.status = 'withdrawn'
        AND NEW.id = auth.uid() AND NEW.approved = false
        AND current_setting('app.withdrawing', true) = NEW.id::text) IS NOT TRUE THEN
      RAISE EXCEPTION 'use withdraw_membership' USING ERRCODE = '42501';
    END IF;
  ELSIF (NEW.approved IS DISTINCT FROM OLD.approved OR NEW.status IS DISTINCT FROM OLD.status)
     AND NOT public.can_manage_members() THEN
    RAISE EXCEPTION 'member management permission required' USING ERRCODE = '42501';
  END IF;
  IF NEW.mention_reading IS DISTINCT FROM OLD.mention_reading AND NOT public.can_manage_system() THEN
    RAISE EXCEPTION 'system management permission required' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.withdraw_membership(expected_id uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  me uuid := auth.uid();
BEGIN
  IF me IS NULL OR me IS DISTINCT FROM expected_id OR NOT public.login_access_allowed() THEN
    RAISE insufficient_privilege;
  END IF;
  -- Serialize with set_profile_roles and set_role_members.
  PERFORM pg_advisory_xact_lock(74291, 1);
  IF EXISTS (
    SELECT FROM public.profile_roles pr JOIN public.roles r ON r.id = pr.role_id
    WHERE pr.profile_id = me AND (
      (r.can_manage_system AND NOT EXISTS (
        SELECT FROM public.profile_roles a JOIN public.roles b ON a.role_id = b.id
        JOIN public.profiles p ON p.id = a.profile_id
        WHERE p.id <> me AND p.status = 'active' AND p.approved AND b.can_manage_system
          AND public.login_email_is_allowed(p.email)))
      OR (r.can_manage_members AND NOT EXISTS (
        SELECT FROM public.profile_roles a JOIN public.roles b ON a.role_id = b.id
        JOIN public.profiles p ON p.id = a.profile_id
        WHERE p.id <> me AND p.status = 'active' AND p.approved AND b.can_manage_members
          AND public.login_email_is_allowed(p.email)))
    )
  ) THEN
    RAISE EXCEPTION 'transfer management first' USING ERRCODE = 'PT409';
  END IF;
  PERFORM set_config('app.withdrawing', me::text, true);
  UPDATE public.profiles SET status = 'withdrawn', approved = false
    WHERE id = me AND status <> 'withdrawn';
  IF NOT FOUND THEN RAISE EXCEPTION 'profile unavailable'; END IF;
  DELETE FROM public.profile_roles WHERE profile_id = me;
  DELETE FROM public.push_subscriptions WHERE user_id = me;
  RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.withdraw_membership(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.withdraw_membership(uuid) TO authenticated;
