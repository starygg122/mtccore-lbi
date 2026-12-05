-- ============================================================================
-- MTCCore LBI — FASE 1B: Sinkronisasi Atur Shift MTC Global (Database)
-- Menambahkan kolom connected_modules & trigger auto-hitung deadline_time
-- Rumus: deadline_time = end_time + edit_window_minutes (di UI + Extend harian)
-- Idempoten & aman dijalankan berulang di Supabase SQL Editor.
-- ============================================================================

BEGIN;

ALTER TABLE public.shift_schedules
  ADD COLUMN IF NOT EXISTS connected_modules jsonb NOT NULL DEFAULT '{"wo":true,"activity":true,"pm":true,"suhu":true}'::jsonb;

CREATE OR REPLACE FUNCTION public.fn_shift_schedule_auto_deadline()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_end_time time;
  v_edit_min integer;
BEGIN
  v_edit_min := GREATEST(0, LEAST(240, COALESCE(NEW.edit_window_minutes, 15)));
  NEW.edit_window_minutes := v_edit_min;

  BEGIN
    v_end_time := NEW.end_time::time;
    NEW.deadline_time := to_char(v_end_time + make_interval(mins => v_edit_min), 'HH24:MI');
  EXCEPTION WHEN OTHERS THEN
    -- Pertahankan nilai deadline_time yang dikirim jika end_time bukan format HH:MI standar
    NULL;
  END;

  IF NEW.connected_modules IS NULL THEN
    NEW.connected_modules := '{"wo":true,"activity":true,"pm":true,"suhu":true}'::jsonb;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_shift_schedules_auto_deadline ON public.shift_schedules;
CREATE TRIGGER trg_shift_schedules_auto_deadline
  BEFORE INSERT OR UPDATE ON public.shift_schedules
  FOR EACH ROW EXECUTE FUNCTION public.fn_shift_schedule_auto_deadline();

-- Sinkronkan deadline_time seluruh baris yang sudah ada agar sesuai rumus (end_time + edit_window_minutes)
UPDATE public.shift_schedules
SET updated_at = now();

COMMIT;
