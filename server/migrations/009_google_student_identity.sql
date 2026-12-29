-- Google Workspace identity is linked by Google's stable subject identifier.
BEGIN;
ALTER TABLE public.users ADD COLUMN google_subject text;
ALTER TABLE public.users ALTER COLUMN password_hash DROP NOT NULL;
ALTER TABLE public.users ADD CONSTRAINT users_google_subject_unique UNIQUE (google_subject);
ALTER TABLE public.users ADD CONSTRAINT users_has_login_method
  CHECK (password_hash IS NOT NULL OR google_subject IS NOT NULL);
COMMIT;
