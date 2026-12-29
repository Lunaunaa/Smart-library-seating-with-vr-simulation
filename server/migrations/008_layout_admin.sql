-- Add versioned, auditable layout administration without deleting existing
-- tables, seats, users, bookings, or maintenance history.
BEGIN;

ALTER TABLE public.library_floors
  ADD COLUMN IF NOT EXISTS layout_version bigint NOT NULL DEFAULT 1;

ALTER TABLE public.library_tables
  ADD COLUMN IF NOT EXISTS is_active boolean NOT NULL DEFAULT true;

ALTER TABLE public.seats
  ADD COLUMN IF NOT EXISTS is_active boolean NOT NULL DEFAULT true;

-- Freeze the current table/floor association for future booking history. The
-- backfill records the current known association; older historical locations
-- cannot be reconstructed because no prior layout revision history existed.
ALTER TABLE public.bookings
  ADD COLUMN IF NOT EXISTS booked_floor_number smallint,
  ADD COLUMN IF NOT EXISTS booked_table_id text,
  ADD COLUMN IF NOT EXISTS booked_table_label text;

UPDATE public.bookings b
SET booked_floor_number = t.floor_number,
    booked_table_id = t.id,
    booked_table_label = t.label
FROM public.seats s
JOIN public.library_tables t ON t.id = s.table_id
WHERE b.seat_id = s.id
  AND (b.booked_floor_number IS NULL OR b.booked_table_id IS NULL OR b.booked_table_label IS NULL);

ALTER TABLE public.bookings
  ALTER COLUMN booked_floor_number SET NOT NULL,
  ALTER COLUMN booked_table_id SET NOT NULL,
  ALTER COLUMN booked_table_label SET NOT NULL;

CREATE FUNCTION public.seatspace_capture_booking_location()
RETURNS trigger
LANGUAGE plpgsql
AS $function$
BEGIN
  IF NEW.booked_floor_number IS NULL OR NEW.booked_table_id IS NULL OR NEW.booked_table_label IS NULL THEN
    SELECT t.floor_number, t.id, t.label
      INTO NEW.booked_floor_number, NEW.booked_table_id, NEW.booked_table_label
    FROM public.seats s
    JOIN public.library_tables t ON t.id = s.table_id
    WHERE s.id = NEW.seat_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Cannot snapshot location for unknown seat %', NEW.seat_id
        USING ERRCODE = '23503';
    END IF;
  END IF;
  RETURN NEW;
END
$function$;

CREATE TRIGGER bookings_capture_location
BEFORE INSERT ON public.bookings
FOR EACH ROW EXECUTE FUNCTION public.seatspace_capture_booking_location();

CREATE TABLE IF NOT EXISTS public.layout_audit_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id uuid NOT NULL REFERENCES public.users(id),
  action text NOT NULL CHECK (length(action) BETWEEN 1 AND 80),
  entity_type text NOT NULL CHECK (entity_type IN ('floor', 'table', 'seat')),
  entity_id text NOT NULL CHECK (length(entity_id) BETWEEN 1 AND 120),
  floor_number smallint NOT NULL REFERENCES public.library_floors(floor_number),
  related_floor_number smallint REFERENCES public.library_floors(floor_number),
  versions_before jsonb NOT NULL,
  versions_after jsonb NOT NULL,
  old_values jsonb,
  new_values jsonb,
  occurred_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS layout_audit_floor_time_idx
  ON public.layout_audit_events (floor_number, occurred_at DESC);
CREATE INDEX IF NOT EXISTS layout_audit_entity_time_idx
  ON public.layout_audit_events (entity_type, entity_id, occurred_at DESC);

CREATE FUNCTION public.seatspace_protect_layout_audit()
RETURNS trigger
LANGUAGE plpgsql
AS $function$
BEGIN
  RAISE EXCEPTION 'Layout audit history is append-only';
END
$function$;

CREATE TRIGGER layout_audit_no_mutation
BEFORE UPDATE OR DELETE ON public.layout_audit_events
FOR EACH ROW EXECUTE FUNCTION public.seatspace_protect_layout_audit();

COMMIT;
