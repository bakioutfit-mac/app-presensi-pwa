-- ============================================================================
-- MIGRASI TABEL ATTENDANCE_CORRECTIONS + PINDAH DATA LAMA DARI JSON
-- Jalankan 1x di Supabase Dashboard -> SQL Editor -> Run
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- 1. Buat tabel public.attendance_corrections
--    Menggunakan TEXT untuk id, attendance_id, dan employee_id agar seluruh data historis ('corr-...')
--    dan akun non-UUID tetap tersimpan tanpa error tipe/FK.
CREATE TABLE IF NOT EXISTS public.attendance_corrections (
    id TEXT PRIMARY KEY DEFAULT ('corr-' || extract(epoch from now())::bigint::text),
    attendance_id TEXT,
    employee_id TEXT,
    employee_name VARCHAR(150),
    branch VARCHAR(100) DEFAULT 'LazyBloom',
    attendance_date DATE NOT NULL,
    check_in_time TIMESTAMP WITH TIME ZONE,
    original_status VARCHAR(50),
    original_penalty NUMERIC DEFAULT 10000,
    target_shift VARCHAR(100) NOT NULL,
    reason TEXT NOT NULL,
    status VARCHAR(20) DEFAULT 'pending',
    reviewed_by VARCHAR(100),
    review_notes TEXT,
    reviewed_at TIMESTAMP WITH TIME ZONE,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL
);

ALTER TABLE public.attendance_corrections ADD COLUMN IF NOT EXISTS employee_name VARCHAR(150);

CREATE INDEX IF NOT EXISTS idx_att_corr_date ON public.attendance_corrections (attendance_date DESC);
CREATE INDEX IF NOT EXISTS idx_att_corr_created_at ON public.attendance_corrections (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_att_corr_employee_id ON public.attendance_corrections (employee_id);
CREATE INDEX IF NOT EXISTS idx_att_corr_status ON public.attendance_corrections (status);

-- 2. Aktifkan RLS & izinkan akses client
ALTER TABLE public.attendance_corrections ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Allow public all on attendance_corrections" ON public.attendance_corrections;
CREATE POLICY "Allow public all on attendance_corrections"
  ON public.attendance_corrections
  FOR ALL
  USING (true)
  WITH CHECK (true);

-- 3. Migrasi otomatis 278 data koreksi lama dari admin_settings (role = 'attendance_corrections')
INSERT INTO public.attendance_corrections (
    id,
    attendance_id,
    employee_id,
    employee_name,
    branch,
    attendance_date,
    check_in_time,
    original_status,
    original_penalty,
    target_shift,
    reason,
    status,
    reviewed_by,
    review_notes,
    reviewed_at,
    created_at
)
SELECT
    COALESCE(NULLIF(elem->>'id', ''), uuid_generate_v4()::text) AS id,
    NULLIF(elem->>'attendance_id', '') AS attendance_id,
    NULLIF(elem->>'employee_id', '') AS employee_id,
    elem->>'employee_name' AS employee_name,
    COALESCE(NULLIF(elem->>'branch', ''), 'LazyBloom') AS branch,
    COALESCE(NULLIF(LEFT(elem->>'attendance_date', 10), '')::date, CURRENT_DATE) AS attendance_date,
    CASE
      WHEN NULLIF(elem->>'check_in_time', '') IS NOT NULL THEN (elem->>'check_in_time')::timestamptz
      ELSE NULL
    END AS check_in_time,
    NULLIF(elem->>'original_status', '') AS original_status,
    COALESCE(NULLIF(elem->>'original_penalty', '')::numeric, 10000) AS original_penalty,
    COALESCE(NULLIF(elem->>'target_shift', ''), '-') AS target_shift,
    COALESCE(NULLIF(elem->>'reason', ''), '-') AS reason,
    COALESCE(NULLIF(elem->>'status', ''), 'pending') AS status,
    NULLIF(elem->>'reviewed_by', '') AS reviewed_by,
    NULLIF(elem->>'review_notes', '') AS review_notes,
    CASE
      WHEN NULLIF(elem->>'reviewed_at', '') IS NOT NULL THEN (elem->>'reviewed_at')::timestamptz
      ELSE NULL
    END AS reviewed_at,
    COALESCE(
      CASE
        WHEN NULLIF(elem->>'created_at', '') IS NOT NULL THEN (elem->>'created_at')::timestamptz
        ELSE NULL
      END,
      now()
    ) AS created_at
FROM public.admin_settings,
     LATERAL jsonb_array_elements(
       CASE
         WHEN description IS NOT NULL AND left(btrim(description), 1) = '['
         THEN description::jsonb
         ELSE '[]'::jsonb
       END
     ) AS elem
WHERE role = 'attendance_corrections'
ON CONFLICT (id) DO NOTHING;
