-- ============================================================================
-- IZIN HAPUS FOTO PRESENSI (BUCKET attendance-photos) UNTUK OWNER DASHBOARD
-- Jalankan 1x di Supabase Dashboard -> SQL Editor -> Run
-- ============================================================================

DROP POLICY IF EXISTS "Public Delete Attendance Photos" ON storage.objects;
CREATE POLICY "Public Delete Attendance Photos"
  ON storage.objects
  FOR DELETE
  USING (bucket_id = 'attendance-photos');
