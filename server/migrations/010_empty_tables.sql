-- A table may temporarily have no active seats while an administrator moves them.
BEGIN;
ALTER TABLE public.library_tables DROP CONSTRAINT library_tables_seat_count_check;
ALTER TABLE public.library_tables ADD CONSTRAINT library_tables_seat_count_check CHECK (seat_count >= 0);
COMMIT;
