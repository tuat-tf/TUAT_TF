ALTER TABLE public.profiles
  DROP CONSTRAINT IF EXISTS profiles_grade_check,
  ADD CONSTRAINT profiles_grade_check
    CHECK (grade IS NULL OR grade IN ('1','2','3','4','M1','M2','D1','D2','D3','OB・OG'));
