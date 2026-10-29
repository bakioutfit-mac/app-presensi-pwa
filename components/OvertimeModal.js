'use client';

import React, { useState } from 'react';
import {
  X,
  Clock,
  Calendar,
  AlertCircle,
  CheckCircle2,
  ChevronRight,
  History,
  Sparkles,
  Loader2,
  XCircle,
} from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { getLocalDateString, formatIndonesianDate } from '@/lib/date';

const formatHariTanggalBulanTahun = (dateStr) => {
  if (!dateStr) return '';
  return formatIndonesianDate(dateStr, {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
};

export default function OvertimeModal({ isOpen, onClose }) {
  const {
    user,
    userOutlet,
    currentOutlet,
    outlets,
    submitOvertimeRequest,
    overtimeRequests,
    loadOvertimeRequests,
  } = useAuth();

  const outlet = userOutlet || currentOutlet || outlets?.[0];

  const [date, setDate] = useState(getLocalDateString());
  const [hours, setHours] = useState('2');
  const [reason, setReason] = useState('');
  const [activeTab, setActiveTab] = useState('form'); // 'form' | 'history'
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitSuccess, setSubmitSuccess] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  if (!isOpen) return null;

  // Filter riwayat lembur untuk user saat ini
  const myOvertimes = (overtimeRequests || [])
    .filter((ot) => {
      if (ot.employee_id && user?.id && ot.employee_id === user.id) return true;
      if (
        ot.employee_name &&
        user?.full_name &&
        ot.employee_name.trim().toLowerCase() === user.full_name.trim().toLowerCase()
      )
        return true;
      if (
        ot.employee_name &&
        user?.name &&
        ot.employee_name.trim().toLowerCase() === user.name.trim().toLowerCase()
      )
        return true;
      return false;
    })
    .sort((a, b) => new Date(b.date || 0).getTime() - new Date(a.date || 0).getTime());

  const handleSubmit = async (e) => {
    e.preventDefault();
    const numHours = Number(hours);
    if (!numHours || numHours <= 0) {
      setErrorMsg('Durasi jam lembur harus lebih dari 0 jam.');
      return;
    }
    if (!reason.trim()) {
      setErrorMsg('Mohon isi alasan / rincian tugas lembur.');
      return;
    }

    setIsSubmitting(true);
    setErrorMsg('');

    try {
      const branchName = outlet?.name || user?.branch || 'LazyBloom';
      const employeeName = user?.full_name || user?.name || 'Staff';
      const positionName = user?.role || user?.position || 'Staff';

      if (submitOvertimeRequest) {
        await submitOvertimeRequest({
          employee_id: user?.id,
          employee_name: employeeName,
          branch: branchName,
          position: positionName,
          date: date,
          hours: numHours,
          reason: reason.trim(),
          status: user?.role === 'Leader' ? 'Diajukan Leader' : 'Diajukan',
        });
      }

      setSubmitSuccess(true);
      window.dispatchEvent(new Event('pwa_overtime_updated'));

      setTimeout(() => {
        setSubmitSuccess(false);
        setReason('');
        setActiveTab('history');
      }, 1500);
    } catch (err) {
      console.error('Error submitting overtime:', err);
      setErrorMsg('Gagal mengirimkan pengajuan lembur. Silakan coba lagi.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const presetHours = ['1', '2', '3', '4', '5'];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-xs animate-in fade-in duration-200">
      <div className="relative w-full max-w-[420px] bg-white rounded-3xl shadow-2xl border-2 border-[#F97316] overflow-hidden">
        {/* Header */}
        <div className="px-5 py-3.5 flex items-center justify-between border-b border-[#F97316]/30 bg-gradient-to-r from-amber-500/10 via-orange-500/10 to-transparent">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-[#F97316]/10 text-[#F97316] flex items-center justify-center font-bold">
              <Clock className="w-4 h-4" />
            </div>
            <div>
              <h3 className="font-extrabold text-sm tracking-wide text-slate-800">
                PENGAJUAN LEMBUR
              </h3>
              <p className="text-[10px] font-semibold text-[#F97316]">
                Role Staf &amp; Leader
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-full text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Tab Navigasi: Form Pengajuan vs Riwayat */}
        <div className="grid grid-cols-2 bg-slate-100 p-1 m-4 mb-2 rounded-xl text-xs font-bold">
          <button
            type="button"
            onClick={() => setActiveTab('form')}
            className={`py-2 rounded-lg transition flex items-center justify-center gap-1.5 ${
              activeTab === 'form'
                ? 'bg-white text-[#F97316] shadow-xs'
                : 'text-slate-500 hover:text-slate-800'
            }`}
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>Form Lembur</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('history')}
            className={`py-2 rounded-lg transition flex items-center justify-center gap-1.5 ${
              activeTab === 'history'
                ? 'bg-white text-[#F97316] shadow-xs'
                : 'text-slate-500 hover:text-slate-800'
            }`}
          >
            <History className="w-3.5 h-3.5" />
            <span>Riwayat Saya ({myOvertimes.length})</span>
          </button>
        </div>

        {/* Body Content */}
        <div className="px-4 pb-4 max-h-[75vh] overflow-y-auto">
          {activeTab === 'form' ? (
            submitSuccess ? (
              <div className="py-10 text-center space-y-3">
                <div className="w-14 h-14 bg-emerald-100 text-emerald-600 rounded-full flex items-center justify-center mx-auto shadow-inner animate-in zoom-in-50 duration-200">
                  <CheckCircle2 className="w-8 h-8" />
                </div>
                <h4 className="font-black text-sm text-slate-800">
                  Pengajuan Lembur Terkirim!
                </h4>
                <p className="text-xs text-slate-500 max-w-[280px] mx-auto leading-relaxed">
                  Pengajuan lembur Anda untuk tanggal{' '}
                  <span className="font-semibold text-slate-700">{date}</span> ({hours} jam)
                  berhasil dikirim ke Finance.
                </p>
                <div className="text-[11px] text-emerald-700 bg-emerald-50 p-2 rounded-xl border border-emerald-200">
                  Status dapat dipantau di <strong>Daftar Hadir</strong> &amp; tab <strong>Riwayat Saya</strong>.
                </div>
              </div>
            ) : (
              <form onSubmit={handleSubmit} className="space-y-3.5 pt-1">
                {/* Info Karyawan */}
                <div className="p-3 bg-slate-50 rounded-2xl border border-slate-200/80 flex items-center justify-between">
                  <div>
                    <p className="text-[10px] uppercase font-bold text-slate-400 tracking-wider">
                      Nama Pemohon
                    </p>
                    <p className="text-xs font-extrabold text-slate-800">
                      {user?.full_name || user?.name || 'Staf 3 Pillar'}
                    </p>
                    <p className="text-[11px] text-slate-500">
                      {user?.role || 'Staff'} &bull; {outlet?.name || user?.branch || 'LazyBloom'}
                    </p>
                  </div>
                  <span className="text-[10px] font-bold px-2.5 py-1 bg-[#F97316]/10 text-[#F97316] rounded-full border border-[#F97316]/20">
                    Aktif
                  </span>
                </div>

                {errorMsg && (
                  <div className="p-2.5 bg-rose-50 border border-rose-200 rounded-xl text-rose-700 text-xs flex items-center gap-2">
                    <AlertCircle className="w-4 h-4 shrink-0" />
                    <span>{errorMsg}</span>
                  </div>
                )}

                {/* Tanggal Lembur */}
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1 ml-1">
                    Tanggal Pelaksanaan Lembur
                  </label>
                  <div className="relative">
                    <input
                      type="date"
                      value={date}
                      onChange={(e) => setDate(e.target.value)}
                      required
                      className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-xs font-semibold text-slate-800 focus:outline-none focus:ring-2 focus:ring-[#F97316]/40 focus:border-[#F97316]"
                    />
                  </div>
                </div>

                {/* Durasi Jam Lembur */}
                <div>
                  <div className="flex items-center justify-between mb-1 ml-1">
                    <label className="text-xs font-bold text-slate-700">
                      Durasi Lembur (Jam)
                    </label>
                    <span className="text-[11px] font-extrabold text-[#F97316]">
                      {hours || 0} Jam Kerja
                    </span>
                  </div>

                  {/* Preset Buttons */}
                  <div className="grid grid-cols-5 gap-1.5 mb-2">
                    {presetHours.map((h) => (
                      <button
                        key={h}
                        type="button"
                        onClick={() => setHours(h)}
                        className={`py-1.5 rounded-xl text-xs font-extrabold transition border ${
                          hours === h
                            ? 'bg-[#F97316] text-white border-[#F97316] shadow-sm'
                            : 'bg-slate-50 hover:bg-slate-100 text-slate-700 border-slate-200'
                        }`}
                      >
                        {h} Jam
                      </button>
                    ))}
                  </div>

                  {/* Custom Number Input */}
                  <div className="relative">
                    <input
                      type="number"
                      min="0.5"
                      max="12"
                      step="0.5"
                      value={hours}
                      onChange={(e) => setHours(e.target.value)}
                      placeholder="Atau ketik durasi jam (misal 2.5)"
                      className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2 text-xs font-semibold text-slate-800 focus:outline-none focus:ring-2 focus:ring-[#F97316]/40 focus:border-[#F97316]"
                    />
                  </div>
                </div>

                {/* Alasan / Uraian Tugas */}
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1 ml-1">
                    Alasan / Uraian Tugas Lembur
                  </label>
                  <textarea
                    rows={3}
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    required
                    placeholder="Contoh: Bongkar muat barang masuk dari gudang, stok opname mingguan, atau backup kasir saat promo toko..."
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl p-3 text-xs font-medium text-slate-800 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-[#F97316]/40 focus:border-[#F97316] resize-none"
                  />
                </div>

                {/* Catatan Info */}
                <div className="p-3 bg-amber-50 rounded-xl border border-amber-200/80 text-[11px] text-amber-800 flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                  <p className="leading-relaxed">
                    Pengajuan lembur akan ditinjau langsung oleh <strong>Finance</strong>. Jika disetujui, informasi lembur akan otomatis muncul di <strong>Daftar Hadir</strong> dan nominal lembur akan masuk pada slip gaji bulanan Anda.
                  </p>
                </div>

                {/* Action Buttons */}
                <div className="pt-2 flex items-center gap-2">
                  <button
                    type="button"
                    onClick={onClose}
                    className="w-1/3 py-3 border border-slate-200 text-slate-600 rounded-2xl text-xs font-bold hover:bg-slate-50 active:scale-98 transition"
                  >
                    Batal
                  </button>
                  <button
                    type="submit"
                    disabled={isSubmitting}
                    className="w-2/3 py-3 bg-gradient-to-r from-[#F97316] to-amber-600 hover:from-orange-600 hover:to-amber-700 active:scale-98 text-white rounded-2xl text-xs font-extrabold shadow-md shadow-orange-500/20 transition flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                  >
                    {isSubmitting ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <Clock className="w-4 h-4" />
                    )}
                    <span>{isSubmitting ? 'Mengirim...' : 'Ajukan Lembur'}</span>
                  </button>
                </div>
              </form>
            )
          ) : (
            /* TAB RIWAYAT SAYA */
            <div className="py-2 space-y-2.5">
              <div className="flex items-center justify-between mb-2">
                <p className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">
                  Daftar Pengajuan Lembur Anda
                </p>
                <button
                  type="button"
                  onClick={() => loadOvertimeRequests && loadOvertimeRequests()}
                  className="text-[10px] font-bold text-[#F97316] hover:underline"
                >
                  Segarkan
                </button>
              </div>

              {myOvertimes.length === 0 ? (
                <div className="py-10 text-center space-y-2 bg-slate-50 border border-slate-200/80 rounded-2xl p-4">
                  <div className="w-10 h-10 rounded-full bg-slate-200 flex items-center justify-center mx-auto text-slate-500">
                    <Clock className="w-5 h-5" />
                  </div>
                  <p className="text-xs font-bold text-slate-700">Belum Ada Pengajuan Lembur</p>
                  <p className="text-[11px] text-slate-400 max-w-xs mx-auto">
                    Gunakan tab <strong>Form Lembur</strong> di atas untuk mengajukan jam kerja tambahan.
                  </p>
                </div>
              ) : (
                myOvertimes.map((ot) => {
                  const isApproved =
                    (ot.status || '').toLowerCase().includes('setuju') ||
                    ot.status === 'approved';
                  const isRejected =
                    (ot.status || '').toLowerCase().includes('tolak') ||
                    ot.status === 'rejected';
                  const isPending = !isApproved && !isRejected;

                  return (
                    <div
                      key={ot.id}
                      className={`p-3 rounded-2xl border transition space-y-2 ${
                        isApproved
                          ? 'bg-emerald-50/40 border-emerald-200'
                          : isRejected
                          ? 'bg-rose-50/40 border-rose-200'
                          : 'bg-slate-50 border-slate-200'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="text-xs font-extrabold text-slate-800">
                              {formatHariTanggalBulanTahun(ot.date)}
                            </span>
                            <span className="text-xs font-black text-[#F97316]">
                              +{ot.hours} Jam
                            </span>
                          </div>
                          <p className="text-[11px] text-slate-600 mt-0.5 line-clamp-2">
                            {ot.reason || 'Tidak ada uraian tugas'}
                          </p>
                        </div>

                        {/* Status Badge */}
                        <div className="shrink-0 text-right">
                          {isApproved && (
                            <span className="inline-flex items-center gap-1 text-[10px] font-black px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 border border-emerald-300">
                              <CheckCircle2 className="w-3 h-3 text-emerald-600" />
                              <span>Disetujui (+Rp {Number(ot.nominal || 0).toLocaleString('id-ID')})</span>
                            </span>
                          )}
                          {isPending && (
                            <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 border border-amber-300">
                              <Clock className="w-3 h-3 text-amber-600 animate-pulse" />
                              <span>Menunggu Finance</span>
                            </span>
                          )}
                          {isRejected && (
                            <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full bg-rose-100 text-rose-800 border border-rose-300">
                              <XCircle className="w-3 h-3 text-rose-600" />
                              <span>Ditolak Finance</span>
                            </span>
                          )}
                        </div>
                      </div>

                      {isRejected && ot.rejection_reason && (
                        <div className="text-[10px] text-rose-700 bg-rose-100/60 p-2 rounded-xl border border-rose-200">
                          <strong>Alasan Ditolak:</strong> &ldquo;{ot.rejection_reason}&rdquo;
                        </div>
                      )}
                    </div>
                  );
                })
              )}

              <p className="text-[10px] text-center text-slate-400 pt-3">
                Lembur yang disetujui Finance otomatis tampil di <strong>Daftar Hadir</strong> dan direkap pada slip gaji.
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
