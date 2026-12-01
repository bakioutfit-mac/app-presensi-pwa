'use client';

import React, { useState, useEffect, useMemo } from 'react';
import {
  ArrowLeft,
  Camera,
  Database,
  Trash2,
  RefreshCw,
  AlertTriangle,
  CheckCircle2,
  Calendar,
  HardDrive,
  ShieldAlert,
} from 'lucide-react';
import { supabase } from '@/lib/supabase';

const BUCKET_NAME = 'attendance-photos';

const extractStoragePath = (photoUrl) => {
  if (!photoUrl || typeof photoUrl !== 'string') return null;
  if (photoUrl.startsWith('data:')) return null;
  const marker = `/${BUCKET_NAME}/`;
  const idx = photoUrl.indexOf(marker);
  if (idx === -1) return null;
  const raw = photoUrl.slice(idx + marker.length).split('?')[0];
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
};

const addDaysToDateStr = (dateStr, days) => {
  if (!dateStr) return '';
  const d = new Date(`${dateStr}T00:00:00`);
  if (isNaN(d.getTime())) return '';
  d.setDate(d.getDate() + days);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
};

const formatMB = (bytes) => `${(bytes / (1024 * 1024)).toFixed(2)} MB`;

export default function OwnerPhotoCleanupTab({ onBack, showToast }) {
  const [loading, setLoading] = useState(true);
  const [deleting, setDeleting] = useState(false);

  const [attPhotoRows, setAttPhotoRows] = useState([]);
  const [storageFilesMap, setStorageFilesMap] = useState({}); // path -> size bytes
  const [storageStats, setStorageStats] = useState({
    totalFiles: 0,
    totalBytes: 0,
    oldestDate: '',
    newestDate: '',
  });

  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [includeOrphans, setIncludeOrphans] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [progressText, setProgressText] = useState('');
  const [rlsBlockedWarning, setRlsBlockedWarning] = useState(false);

  const loadStorageAndAttendance = async () => {
    setLoading(true);
    setRlsBlockedWarning(false);
    try {
      // 1. Ambil seluruh baris attendance yang masih memiliki foto (check_in_photo / check_out_photo)
      let allRows = [];
      let from = 0;
      while (true) {
        const { data, error } = await supabase
          .from('attendance')
          .select('id, attendance_date, check_in_photo, check_out_photo')
          .or('check_in_photo.not.is.null,check_out_photo.not.is.null')
          .order('attendance_date', { ascending: true })
          .range(from, from + 999);
        if (error) throw error;
        if (!data || data.length === 0) break;
        allRows = allRows.concat(data);
        if (data.length < 1000) break;
        from += 1000;
      }

      // 2. Scan seluruh file di Supabase Storage bucket 'attendance-photos'
      const filesMap = {};
      let totalFiles = 0;
      let totalBytes = 0;

      const { data: rootEntries, error: rootErr } = await supabase.storage
        .from(BUCKET_NAME)
        .list('', { limit: 1000 });

      if (!rootErr && rootEntries) {
        const folderNames = [];
        for (const entry of rootEntries) {
          if (entry.id) {
            const size = Number(entry.metadata?.size || 0);
            filesMap[entry.name] = size;
            totalFiles++;
            totalBytes += size;
          } else if (entry.name) {
            folderNames.push(entry.name);
          }
        }

        // Batched listing per folder (10 paralel agar cepat)
        for (let i = 0; i < folderNames.length; i += 10) {
          const chunk = folderNames.slice(i, i + 10);
          await Promise.all(
            chunk.map(async (folder) => {
              let offset = 0;
              while (true) {
                const { data: subFiles } = await supabase.storage
                  .from(BUCKET_NAME)
                  .list(folder, { limit: 1000, offset });
                if (!subFiles || subFiles.length === 0) break;
                for (const f of subFiles) {
                  if (f.id) {
                    const fullPath = `${folder}/${f.name}`;
                    const size = Number(f.metadata?.size || 0);
                    filesMap[fullPath] = size;
                    totalFiles++;
                    totalBytes += size;
                  }
                }
                if (subFiles.length < 1000) break;
                offset += 1000;
              }
            })
          );
        }
      }

      const oldestDate = allRows.length > 0 ? allRows[0].attendance_date : '';
      const newestDate = allRows.length > 0 ? allRows[allRows.length - 1].attendance_date : '';

      setAttPhotoRows(allRows);
      setStorageFilesMap(filesMap);
      setStorageStats({
        totalFiles,
        totalBytes,
        oldestDate,
        newestDate,
      });

      // Isi rentang awal otomatis dari file terlama (45 hari pertama) bila belum diisi
      if (oldestDate) {
        setStartDate((prev) => prev || oldestDate);
        setEndDate((prev) => prev || addDaysToDateStr(oldestDate, 44));
      }
    } catch (err) {
      console.error('Load storage stats error:', err);
      showToast?.('error', `Gagal memuat data storage: ${err.message}`);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadStorageAndAttendance();
  }, []);

  // Hitung file yatim (ada di Storage tapi tidak direferensikan di tabel attendance)
  const orphanInfo = useMemo(() => {
    const referencedPaths = new Set();
    for (const r of attPhotoRows) {
      const p1 = extractStoragePath(r.check_in_photo);
      const p2 = extractStoragePath(r.check_out_photo);
      if (p1) referencedPaths.add(p1);
      if (p2) referencedPaths.add(p2);
    }

    const orphanPaths = [];
    let orphanBytes = 0;
    for (const [path, size] of Object.entries(storageFilesMap)) {
      if (!referencedPaths.has(path)) {
        orphanPaths.push(path);
        orphanBytes += size;
      }
    }
    return { orphanPaths, orphanBytes };
  }, [attPhotoRows, storageFilesMap]);

  // Hitung ringkasan foto yang berada dalam rentang tanggal yang dipilih Owner
  const preview = useMemo(() => {
    if (!startDate || !endDate || startDate > endDate) {
      return {
        validRange: false,
        rows: [],
        storagePaths: [],
        storageBytes: 0,
        base64Count: 0,
        base64Bytes: 0,
        totalStorageItems: 0,
        totalEstimatedBytes: 0,
      };
    }

    const matchingRows = attPhotoRows.filter(
      (r) => r.attendance_date >= startDate && r.attendance_date <= endDate
    );

    const pathSet = new Set();
    let storageBytes = 0;
    let base64Count = 0;
    let base64Bytes = 0;

    for (const r of matchingRows) {
      for (const photo of [r.check_in_photo, r.check_out_photo]) {
        if (!photo) continue;
        if (photo.startsWith('data:')) {
          base64Count++;
          base64Bytes += photo.length;
        } else {
          const path = extractStoragePath(photo);
          if (path && !pathSet.has(path)) {
            pathSet.add(path);
            if (storageFilesMap[path] !== undefined) {
              storageBytes += storageFilesMap[path];
            }
          }
        }
      }
    }

    const storagePaths = Array.from(pathSet);
    const extraOrphanCount = includeOrphans ? orphanInfo.orphanPaths.length : 0;
    const extraOrphanBytes = includeOrphans ? orphanInfo.orphanBytes : 0;

    return {
      validRange: true,
      rows: matchingRows,
      storagePaths,
      storageBytes,
      base64Count,
      base64Bytes,
      totalStorageItems: storagePaths.length + extraOrphanCount,
      totalEstimatedBytes: storageBytes + base64Bytes + extraOrphanBytes,
    };
  }, [attPhotoRows, storageFilesMap, startDate, endDate, includeOrphans, orphanInfo]);

  const handleExecuteDelete = async () => {
    if (!preview.validRange) return;
    if (preview.rows.length === 0 && (!includeOrphans || orphanInfo.orphanPaths.length === 0)) {
      showToast?.('error', 'Tidak ada foto yang perlu dihapus pada periode ini.');
      setConfirmOpen(false);
      return;
    }

    setDeleting(true);
    setRlsBlockedWarning(false);
    setProgressText('Menghapus file foto dari Supabase Storage...');

    try {
      const pathsToRemove = [
        ...preview.storagePaths,
        ...(includeOrphans ? orphanInfo.orphanPaths : []),
      ];

      // 1. Cek terlebih dahulu file mana saja yang memang benar-benar ada di Storage
      const existingTargets = pathsToRemove.filter((p) => storageFilesMap[p] !== undefined);
      let actuallyRemovedCount = 0;

      for (let i = 0; i < pathsToRemove.length; i += 100) {
        const batch = pathsToRemove.slice(i, i + 100);
        setProgressText(
          `Menghapus file Storage (${Math.min(i + batch.length, pathsToRemove.length)}/${pathsToRemove.length})...`
        );
        const { data: removedData, error: remErr } = await supabase.storage
          .from(BUCKET_NAME)
          .remove(batch);

        if (remErr) {
          throw new Error(`Storage error: ${remErr.message}`);
        }
        if (Array.isArray(removedData)) {
          actuallyRemovedCount += removedData.length;
        }
      }

      // Guard: jika ada file yang jelas ada di Storage tapi remove() mengembalikan 0, berarti policy DELETE belum diaktifkan
      if (existingTargets.length > 0 && actuallyRemovedCount === 0) {
        setRlsBlockedWarning(true);
        showToast?.(
          'error',
          'Supabase menolak penghapusan file Storage karena policy DELETE belum diaktifkan. Jalankan skrip SQL izin DELETE terlebih dahulu.'
        );
        setConfirmOpen(false);
        return;
      }

      // 2. Kosongkan (NULL) kolom check_in_photo & check_out_photo di tabel attendance (data absensi tetap utuh)
      const rowIds = preview.rows.map((r) => r.id);
      for (let i = 0; i < rowIds.length; i += 100) {
        const idBatch = rowIds.slice(i, i + 100);
        setProgressText(
          `Membersihkan referensi foto di database (${Math.min(i + idBatch.length, rowIds.length)}/${rowIds.length})...`
        );
        const { error: updErr } = await supabase
          .from('attendance')
          .update({
            check_in_photo: null,
            check_out_photo: null,
          })
          .in('id', idBatch);

        if (updErr) {
          throw new Error(`Database update error: ${updErr.message}`);
        }
      }

      setConfirmOpen(false);
      setStartDate('');
      setEndDate('');
      showToast?.(
        'success',
        `Berhasil menghapus ${actuallyRemovedCount} file foto Storage & membersihkan ${rowIds.length} baris foto presensi (~${formatMB(preview.totalEstimatedBytes)}). Data jam & gaji tetap utuh!`
      );
      await loadStorageAndAttendance();
    } catch (err) {
      console.error('Execute cleanup error:', err);
      showToast?.('error', `Gagal membersihkan foto: ${err.message}`);
    } finally {
      setDeleting(false);
      setProgressText('');
    }
  };

  return (
    <div className="space-y-4 animate-in fade-in duration-200 pb-12">
      {/* Header Bar */}
      <div className="bg-gradient-to-r from-slate-900 via-slate-800 to-slate-900 text-white rounded-3xl p-5 shadow-xl border border-slate-700/50 flex items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onBack}
            className="p-2.5 rounded-2xl bg-white/10 hover:bg-white/20 text-white shadow-xs transition active:scale-95 cursor-pointer"
            title="Kembali ke Beranda Owner"
          >
            <ArrowLeft className="w-4 h-4" />
          </button>
          <div>
            <h2 className="text-sm font-black tracking-wide uppercase flex items-center gap-2">
              <HardDrive className="w-4 h-4 text-amber-400" />
              <span>Pembersihan Foto Presensi</span>
            </h2>
            <p className="text-[11px] text-slate-300 mt-0.5">
              Khusus Owner • Hapus foto lama agar Storage Supabase Free Tier tetap lega
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={loadStorageAndAttendance}
          disabled={loading || deleting}
          className="p-2 rounded-xl bg-white/10 hover:bg-white/20 text-white transition cursor-pointer disabled:opacity-50"
          title="Muat ulang statistik storage"
        >
          <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
        </button>
      </div>

      {/* Ringkasan Pemakaian Storage Saat Ini */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
        <div className="bg-white rounded-2xl p-3.5 border border-slate-200 shadow-xs">
          <span className="text-[10px] font-bold text-slate-400 uppercase block">
            File di Storage
          </span>
          <span className="text-base font-black text-slate-900 block mt-0.5">
            {loading ? '...' : `${storageStats.totalFiles.toLocaleString('id-ID')} File`}
          </span>
        </div>

        <div className="bg-white rounded-2xl p-3.5 border border-slate-200 shadow-xs">
          <span className="text-[10px] font-bold text-slate-400 uppercase block">
            Ukuran Terpakai
          </span>
          <span className={`text-base font-black block mt-0.5 ${
            storageStats.totalBytes > 950 * 1024 * 1024 ? 'text-rose-600' : 'text-emerald-600'
          }`}>
            {loading ? '...' : formatMB(storageStats.totalBytes)}
          </span>
        </div>

        <div className="bg-white rounded-2xl p-3.5 border border-slate-200 shadow-xs">
          <span className="text-[10px] font-bold text-slate-400 uppercase block">
            Foto Terlama
          </span>
          <span className="text-sm font-black text-slate-800 block mt-1">
            {loading ? '...' : (storageStats.oldestDate || '-')}
          </span>
        </div>

        <div className="bg-white rounded-2xl p-3.5 border border-slate-200 shadow-xs">
          <span className="text-[10px] font-bold text-slate-400 uppercase block">
            File Yatim (Orphan)
          </span>
          <span className="text-sm font-black text-amber-700 block mt-1">
            {loading ? '...' : `${orphanInfo.orphanPaths.length} (${formatMB(orphanInfo.orphanBytes)})`}
          </span>
        </div>
      </div>

      {/* Peringatan jika RLS DELETE Storage belum aktif */}
      {rlsBlockedWarning && (
        <div className="bg-rose-50 border border-rose-200 rounded-2xl p-4 space-y-2 text-xs text-rose-900">
          <div className="flex items-center gap-2 font-black text-rose-800">
            <ShieldAlert className="w-4 h-4 shrink-0" />
            <span>Izin Hapus Storage Belum Aktif di Supabase</span>
          </div>
          <p className="text-[11px] leading-relaxed">
            Jalankan SQL berikut 1x di <strong>Supabase Dashboard &rarr; SQL Editor</strong> agar Owner bisa menghapus file di bucket <code className="bg-rose-100 px-1 rounded">attendance-photos</code>:
          </p>
          <pre className="bg-slate-900 text-emerald-300 p-3 rounded-xl text-[10px] overflow-x-auto font-mono">
{`DROP POLICY IF EXISTS "Public Delete Attendance Photos" ON storage.objects;
CREATE POLICY "Public Delete Attendance Photos"
  ON storage.objects FOR DELETE
  USING (bucket_id = 'attendance-photos');`}
          </pre>
        </div>
      )}

      {/* Card Pilih Rentang Tanggal Hapus (Manual) */}
      <div className="bg-white rounded-2xl p-4 border border-slate-200 shadow-xs space-y-4">
        <div className="flex items-start gap-2.5 pb-3 border-b border-slate-100">
          <div className="w-8 h-8 rounded-xl bg-amber-50 border border-amber-200 text-amber-600 flex items-center justify-center shrink-0">
            <Calendar className="w-4 h-4" />
          </div>
          <div>
            <h3 className="text-xs font-black text-slate-900">
              Pilih Periode Foto yang Akan Dihapus
            </h3>
            <p className="text-[10px] text-slate-500 mt-0.5">
              Hanya file foto presensi pada rentang tanggal ini yang dihapus. Catatan jam masuk/pulang, keterlambatan, denda, dan slip gaji tetap aman.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-[10px] font-bold text-slate-600 uppercase mb-1">
              Dari Tanggal
            </label>
            <input
              type="date"
              value={startDate}
              onChange={(e) => {
                setStartDate(e.target.value);
                setConfirmOpen(false);
              }}
              className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 text-xs font-bold text-slate-900 focus:outline-none focus:border-slate-900"
            />
          </div>

          <div>
            <label className="block text-[10px] font-bold text-slate-600 uppercase mb-1">
              Sampai Tanggal
            </label>
            <input
              type="date"
              value={endDate}
              onChange={(e) => {
                setEndDate(e.target.value);
                setConfirmOpen(false);
              }}
              className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 text-xs font-bold text-slate-900 focus:outline-none focus:border-slate-900"
            />
          </div>
        </div>

        {/* Opsi File Yatim */}
        <label className="flex items-start gap-2.5 p-3 rounded-xl bg-slate-50 border border-slate-200 cursor-pointer">
          <input
            type="checkbox"
            checked={includeOrphans}
            onChange={(e) => {
              setIncludeOrphans(e.target.checked);
              setConfirmOpen(false);
            }}
            className="w-4 h-4 mt-0.5 accent-slate-900 rounded cursor-pointer shrink-0"
          />
          <div className="text-[11px]">
            <span className="font-bold text-slate-800 block">
              Sekaligus bersihkan file yatim (orphan) di Storage ({orphanInfo.orphanPaths.length} file • {formatMB(orphanInfo.orphanBytes)})
            </span>
            <span className="text-[10px] text-slate-500">
              File lama yang ada di bucket Storage tetapi sudah tidak terhubung dengan catatan presensi mana pun.
            </span>
          </div>
        </label>

        {/* Pratinjau Dampak Penghapusan */}
        <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200/80 space-y-2">
          <span className="text-[10px] font-black uppercase tracking-wider text-slate-500 block">
            Ringkasan Periode Dipilih ({startDate || '-'} s.d. {endDate || '-'})
          </span>

          {!preview.validRange ? (
            <p className="text-xs text-rose-600 font-semibold">
              Pilih tanggal awal dan tanggal akhir yang valid.
            </p>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-xs">
              <div className="bg-white p-2.5 rounded-xl border border-slate-200">
                <span className="text-[9px] font-bold text-slate-400 block">Baris Absen Terkait</span>
                <span className="font-black text-slate-900">{preview.rows.length} Baris</span>
              </div>
              <div className="bg-white p-2.5 rounded-xl border border-slate-200">
                <span className="text-[9px] font-bold text-slate-400 block">Foto Storage + Base64 DB</span>
                <span className="font-black text-slate-900">
                  {preview.totalStorageItems} File + {preview.base64Count} Base64
                </span>
              </div>
              <div className="bg-white p-2.5 rounded-xl border border-emerald-200 col-span-2 sm:col-span-1">
                <span className="text-[9px] font-bold text-emerald-700 block">Estimasi Ruang Dibebaskan</span>
                <span className="font-black text-emerald-700">
                  {formatMB(preview.totalEstimatedBytes)}
                </span>
              </div>
            </div>
          )}
        </div>

        {/* Tombol Hapus / Konfirmasi */}
        {!confirmOpen ? (
          <button
            type="button"
            disabled={
              loading ||
              deleting ||
              !preview.validRange ||
              (preview.rows.length === 0 && (!includeOrphans || orphanInfo.orphanPaths.length === 0))
            }
            onClick={() => setConfirmOpen(true)}
            className="w-full py-3 bg-rose-600 hover:bg-rose-700 disabled:bg-slate-200 disabled:text-slate-400 text-white font-black text-xs rounded-2xl shadow-sm transition flex items-center justify-center gap-2 cursor-pointer disabled:cursor-not-allowed"
          >
            <Trash2 className="w-4 h-4" />
            <span>Hapus Foto Pada Periode Ini</span>
          </button>
        ) : (
          <div className="p-4 rounded-2xl bg-rose-50 border-2 border-rose-300 space-y-3 animate-in fade-in duration-150">
            <div className="flex items-start gap-2.5">
              <AlertTriangle className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
              <div className="space-y-1 text-xs text-rose-950">
                <p className="font-black">Konfirmasi Hapus Permanen Foto</p>
                <p className="text-[11px] leading-relaxed">
                  Anda akan menghapus <strong>{preview.totalStorageItems} file foto</strong> di Storage dan membersihkan <strong>{preview.base64Count} foto database</strong> untuk periode <strong>{startDate} s.d. {endDate}</strong> (~{formatMB(preview.totalEstimatedBytes)}). Tindakan ini tidak dapat dibatalkan. Data jam &amp; gaji tetap aman.
                </p>
              </div>
            </div>

            {deleting && progressText && (
              <div className="text-[11px] font-bold text-rose-700 flex items-center gap-2 bg-white/80 px-3 py-2 rounded-xl border border-rose-200">
                <RefreshCw className="w-3.5 h-3.5 animate-spin shrink-0" />
                <span>{progressText}</span>
              </div>
            )}

            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={deleting}
                onClick={() => setConfirmOpen(false)}
                className="flex-1 py-2.5 bg-white hover:bg-slate-100 text-slate-700 border border-slate-300 rounded-xl text-xs font-bold transition cursor-pointer disabled:opacity-50"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={handleExecuteDelete}
                className="flex-1 py-2.5 bg-rose-600 hover:bg-rose-700 text-white rounded-xl text-xs font-black shadow-sm transition flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                {deleting ? (
                  <>
                    <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                    <span>Menghapus...</span>
                  </>
                ) : (
                  <>
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Ya, Hapus Foto Permanen</span>
                  </>
                )}
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Info Kompresi Aktif */}
      <div className="bg-emerald-50/70 border border-emerald-200 rounded-2xl p-3.5 flex items-start gap-2.5 text-xs text-emerald-900">
        <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
        <div className="space-y-0.5 text-[11px]">
          <p className="font-bold">Kompresi Foto Presensi Baru Aktif (~120 KB / 800px)</p>
          <p className="text-emerald-800/90 text-[10px]">
            Setiap foto absensi baru otomatis dikompresi ke ukuran hemat agar penyimpanan gratis 1 GB Supabase bertahan lebih lama. Surat dokter / izin di bucket <code className="bg-emerald-100 px-1 rounded">leave-documents</code> tidak tersentuh oleh pembersihan ini.
          </p>
        </div>
      </div>
    </div>
  );
}
