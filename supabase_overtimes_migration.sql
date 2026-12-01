-- ============================================================================
-- MIGRASI TABEL OVERTIMES (PENGAJUAN LEMBUR) + PINDAH DATA LAMA DARI JSON
-- Jalankan 1x di Supabase Dashboard -> SQL Editor -> Run
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- 1. Buat tabel public.overtimes (aman jika dijalankan ulang)
--    Menggunakan TEXT untuk id & employee_id agar seluruh data historis maupun akun non-UUID tetap tersimpan tanpa error FK.
CREATE TABLE IF NOT EXISTS public.overtimes (
    id TEXT PRIMARY KEY DEFAULT (uuid_generate_v4()::text),
    employee_id TEXT,
    employee_name VARCHAR(150),
    branch VARCHAR(100),
    position VARCHAR(100),
    date DATE NOT NULL DEFAULT CURRENT_DATE,
    hours NUMERIC NOT NULL DEFAULT 1,
    reason TEXT,
    nominal NUMERIC DEFAULT 0,
    status VARCHAR(50) DEFAULT 'Diajukan Leader',
    rejection_reason TEXT,
    approved_by VARCHAR(50),
    approved_at TIMESTAMP WITH TIME ZONE,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL
);

-- Pastikan kolom position ada jika tabel terlanjur dibuat sebelumnya tanpa kolom position
ALTER TABLE public.overtimes ADD COLUMN IF NOT EXISTS position VARCHAR(100);

-- Index agar query per tanggal / status / pegawai sangat cepat
CREATE INDEX IF NOT EXISTS idx_overtimes_date ON public.overtimes (date DESC);
CREATE INDEX IF NOT EXISTS idx_overtimes_created_at ON public.overtimes (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_overtimes_employee_id ON public.overtimes (employee_id);
CREATE INDEX IF NOT EXISTS idx_overtimes_status ON public.overtimes (status);

-- 2. Aktifkan RLS & izinkan akses client
ALTER TABLE public.overtimes ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Allow public all on overtimes" ON public.overtimes;
CREATE POLICY "Allow public all on overtimes"
  ON public.overtimes
  FOR ALL
  USING (true)
  WITH CHECK (true);

-- 3. Migrasi otomatis data lembur lama dari admin_settings (role = 'overtime_requests')
INSERT INTO public.overtimes (
    id,
    employee_id,
    employee_name,
    branch,
    position,
    date,
    hours,
    reason,
    nominal,
    status,
    rejection_reason,
    approved_by,
    approved_at,
    created_at
)
SELECT
    COALESCE(NULLIF(elem->>'id', ''), uuid_generate_v4()::text) AS id,
    NULLIF(elem->>'employee_id', '') AS employee_id,
    elem->>'employee_name' AS employee_name,
    elem->>'branch' AS branch,
    elem->>'position' AS position,
    COALESCE(NULLIF(LEFT(elem->>'date', 10), '')::date, CURRENT_DATE) AS date,
    COALESCE(NULLIF(elem->>'hours', '')::numeric, 1) AS hours,
    elem->>'reason' AS reason,
    COALESCE(NULLIF(elem->>'nominal', '')::numeric, 0) AS nominal,
    COALESCE(NULLIF(elem->>'status', ''), 'Diajukan Leader') AS status,
    NULLIF(elem->>'rejection_reason', '') AS rejection_reason,
    NULLIF(elem->>'approved_by', '') AS approved_by,
    CASE
      WHEN NULLIF(elem->>'approved_at', '') IS NOT NULL THEN (elem->>'approved_at')::timestamptz
      ELSE NULL
    END AS approved_at,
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
WHERE role = 'overtime_requests'
ON CONFLICT (id) DO NOTHING;
