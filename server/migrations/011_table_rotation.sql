-- Rotation uses Three.js Y-axis radians. Existing tables retain their orientation.
BEGIN;
ALTER TABLE public.library_tables ADD COLUMN rotation double precision NOT NULL DEFAULT 0
  CHECK (rotation >= -6.283185307179586 AND rotation <= 6.283185307179586);
COMMIT;
