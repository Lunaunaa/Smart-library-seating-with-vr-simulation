-- Prevent one student from holding multiple confirmed seats over overlapping
-- intervals. The half-open range keeps adjacent/back-to-back bookings valid.
BEGIN;

DO $migration$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM public.bookings a
    JOIN public.bookings b
      ON a.user_id = b.user_id
     AND a.id < b.id
     AND a.status = 'confirmed'
     AND b.status = 'confirmed'
     AND tstzrange(a.start_at, a.end_at, '[)') && tstzrange(b.start_at, b.end_at, '[)')
  ) THEN
    RAISE EXCEPTION 'Cannot add booking_user_no_overlap while confirmed student bookings overlap; resolve the conflicting reservations first.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conrelid = 'public.bookings'::regclass
      AND conname = 'booking_user_no_overlap'
  ) THEN
    ALTER TABLE public.bookings
      ADD CONSTRAINT booking_user_no_overlap
      EXCLUDE USING gist (
        user_id WITH =,
        tstzrange(start_at, end_at, '[)') WITH &&
      )
      WHERE (status = 'confirmed');
  END IF;
END
$migration$;

COMMIT;
