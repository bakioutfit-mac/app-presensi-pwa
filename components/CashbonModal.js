'use client';

import React, { useState, useEffect } from 'react';
import {
  X,
  CreditCard,
  Clock,
  CheckCircle2,
  XCircle,
  AlertCircle,
  Calendar,
  Sparkles,
  History,
  Loader2,
  DollarSign,
  HelpCircle,
  FileText,
} from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { formatRupiah, CurrencyInput } from '@/lib/currency';
import { formatIndonesianDate, getLocalDateString } from '@/lib/date';

const MONTHS = [
  'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
  'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'
];

export default function CashbonModal({ isOpen, onClose, user, onSuccess }) {
  const [activeTab, setActiveTab] = useState('form'); // 'form' | 'history'
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isLoadingHistory, setIsLoadingHistory] = useState(false);
  const [myCashbons, setMyCashbons] = useState([]);
  const [errorMsg, setErrorMsg] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  // Form States
  const currentMonthIdx = new Date().getMonth();
  const currentYear = new Date().getFullYear();
  const defaultPeriod = `${MONTHS[currentMonthIdx]} ${currentYear}`;

  const [nominal, setNominal] = useState(0);
  const [date, setDate] = useState(() => getLocalDateString());
  const [targetPeriod, setTargetPeriod] = useState(defaultPeriod);
  const [reason, setReason] = useState('');

  // Options Periode (Bulan ini, bulan depan, 2 bulan lagi)
  const periodOptions = [
    defaultPeriod,
    `${MONTHS[(currentMonthIdx + 1) % 12]} ${currentMonthIdx + 1 > 11 ? currentYear + 1 : currentYear}`,
    `${MONTHS[(currentMonthIdx + 2) % 12]} ${currentMonthIdx + 2 > 11 ? currentYear + 1 : currentYear}`,
  ];

  // Fetch riwayat kasbon saya
  const fetchMyCashbons = async () => {
    if (!user) return;
    setIsLoadingHistory(true);
    try {
      let remoteData = [];
      const { data, error } = await supabase
        .from('cashbons')
        .select('*')
        .or(`employee_id.eq.${user.id},employee_name.eq.${user.full_name || user.name}`)
        .order('created_at', { ascending: false });

      if (!error && data) {
        remoteData = data;
      }

      // Ambil juga dari local backup
      let localData = [];
      if (typeof window !== 'undefined') {
        try {
          localData = JSON.parse(localStorage.getItem('pwa_cashbons_local') || '[]');
          localData = localData.filter(
            (c) => c.employee_id === user.id || c.employee_name === (user.full_name || user.name)
          );
        } catch (e) {}
      }

      // Gabungkan & deduplikasi by id
      const combined = [...remoteData];
      for (const loc of localData) {
        if (!combined.some((r) => r.id === loc.id)) {
          combined.push(loc);
        }
      }
      combined.sort((a, b) => new Date(b.created_at || b.date) - new Date(a.created_at || a.date));

      setMyCashbons(combined);
    } catch (err) {
      console.warn('Fetch cashbons error:', err);
    } finally {
      setIsLoadingHistory(false);
    }
  };

  useEffect(() => {
    if (isOpen && user) {
      fetchMyCashbons();
      setErrorMsg('');
      setSuccessMsg('');
    }

    const handleCashbonUpdate = () => {
      if (isOpen && user) {
        fetchMyCashbons();
      }
    };
    if (typeof window !== 'undefined') {
      window.addEventListener('pwa_cashbons_updated', handleCashbonUpdate);
    }
    return () => {
      if (typeof window !== 'undefined') {
        window.removeEventListener('pwa_cashbons_updated', handleCashbonUpdate);
      }
    };
  }, [isOpen, user]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setErrorMsg('');
    setSuccessMsg('');

    if (!nominal || Number(nominal) <= 0) {
      setErrorMsg('Masukkan nominal kasbon yang valid!');
      return;
    }

    if (Number(nominal) < 50000) {
      setErrorMsg('Minimal pengajuan kasbon adalah Rp 50.000');
      return;
    }

    if (!reason.trim()) {
      setErrorMsg('Harap isi alasan atau keperluan pengajuan kasbon!');
      return;
    }

    setIsSubmitting(true);

    const payload = {
      employee_id: user.id,
      employee_name: user.full_name || user.name || 'Staf',
      branch: user.branch || 'LazyBloom',
      nominal: Number(nominal),
      reason: reason.trim(),
      date: date || getLocalDateString(),
      target_period: targetPeriod,
      status: 'Menunggu',
      created_at: new Date().toISOString(),
    };

    try {
      let savedId = null;
      const { data: inserted, error: insErr } = await supabase
        .from('cashbons')
        .insert(payload)
        .select()
        .single();

      if (!insErr && inserted) {
        savedId = inserted.id;
      } else {
        savedId = `cb-local-${Date.now()}`;
        console.warn('Supabase cashbon insert notice:', insErr);
      }

      const finalItem = { ...payload, id: savedId };

      // Simpan backup ke localStorage
      if (typeof window !== 'undefined') {
        try {
          const localList = JSON.parse(localStorage.getItem('pwa_cashbons_local') || '[]');
          localList.unshift(finalItem);
          localStorage.setItem('pwa_cashbons_local', JSON.stringify(localList));
          window.dispatchEvent(new Event('pwa_cashbons_updated'));
        } catch (e) {}
      }

      setSuccessMsg('Pengajuan kasbon berhasil dikirim ke Finance!');
      setNominal(0);
      setReason('');

      // Refresh list
      fetchMyCashbons();
      if (onSuccess) onSuccess(finalItem);

      // Pindah ke tab riwayat setelah 1.5 detik
      setTimeout(() => {
        setActiveTab('history');
        setSuccessMsg('');
      }, 1200);
    } catch (err) {
      console.error('Submit cashbon error:', err);
      setErrorMsg(`Gagal mengirim pengajuan kasbon: ${err.message}`);
    } finally {
      setIsSubmitting(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/50 backdrop-blur-xs animate-in fade-in duration-200">
      <div className="relative w-full max-w-[420px] bg-white rounded-3xl shadow-2xl border-2 border-indigo-500 overflow-hidden flex flex-col max-h-[90vh]">
        
        {/* Header Modal */}
        <div className="px-5 py-3.5 flex items-center justify-between border-b border-indigo-150 bg-gradient-to-r from-indigo-500/10 via-purple-500/10 to-transparent shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-indigo-600/10 text-indigo-600 flex items-center justify-center font-bold">
              <CreditCard className="w-4 h-4" />
            </div>
            <div>
              <h3 className="font-extrabold text-sm tracking-wide text-slate-800">
                PENGAJUAN KASBON
              </h3>
              <p className="text-[10px] font-semibold text-indigo-600">
                Potong Slip Gaji Bulanan Staf
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-full text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Tab Navigasi: Form vs Riwayat */}
        <div className="grid grid-cols-2 bg-slate-100 p-1 m-4 mb-2 rounded-xl text-xs font-bold shrink-0">
          <button
            type="button"
            onClick={() => setActiveTab('form')}
            className={`py-2 rounded-lg transition flex items-center justify-center gap-1.5 cursor-pointer ${
              activeTab === 'form'
                ? 'bg-white text-indigo-700 shadow-xs'
                : 'text-slate-500 hover:text-slate-800'
            }`}
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>Form Kasbon</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('history')}
            className={`py-2 rounded-lg transition flex items-center justify-center gap-1.5 cursor-pointer ${
              activeTab === 'history'
                ? 'bg-white text-indigo-700 shadow-xs'
                : 'text-slate-500 hover:text-slate-800'
            }`}
          >
            <History className="w-3.5 h-3.5" />
            <span>Riwayat Saya ({myCashbons.length})</span>
          </button>
        </div>

        {/* Body Content */}
        <div className="px-4 pb-4 overflow-y-auto flex-1">
          {activeTab === 'form' ? (
            /* TAB 1: FORM PENGAJUAN KASBON */
            <form onSubmit={handleSubmit} className="space-y-3.5 py-1">
              
              {/* Alert Feedback Message */}
              {errorMsg && (
                <div className="p-2.5 bg-rose-50 border border-rose-200 text-rose-700 rounded-xl text-xs flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 text-rose-600" />
                  <span>{errorMsg}</span>
                </div>
              )}
              {successMsg && (
                <div className="p-2.5 bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-xl text-xs flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />
                  <span>{successMsg}</span>
                </div>
              )}

              {/* Info Banner */}
              <div className="p-3 bg-indigo-50/80 border border-indigo-200 rounded-2xl text-[11px] text-indigo-900 flex items-start gap-2">
                <HelpCircle className="w-4 h-4 text-indigo-600 shrink-0 mt-0.5" />
                <p className="leading-relaxed">
                  Kasbon yang <strong>Disetujui</strong> oleh Finance akan otomatis memotong Take Home Pay (gaji bersih) pada periode slip gaji yang Anda pilih.
                </p>
              </div>

              {/* 1. Input Nominal Kasbon */}
              <div className="space-y-1">
                <label className="block text-xs font-bold text-slate-700">
                  Nominal Kasbon (Rp) <span className="text-rose-500">*</span>
                </label>
                <div className="relative">
                  <CurrencyInput
                    value={nominal}
                    onChange={(val) => setNominal(val)}
                    placeholder="Rp 0"
                    className="w-full bg-slate-50 border border-slate-300 focus:bg-white focus:border-indigo-500 focus:ring-1 focus:ring-indigo-400 rounded-2xl px-3 py-2.5 text-sm font-black text-slate-900 transition"
                  />
                </div>
                {Number(nominal) > 0 && (
                  <p className="text-[10px] text-indigo-600 font-bold px-1">
                    Terbilang: {formatRupiah(nominal)}
                  </p>
                )}
              </div>

              {/* 2. Pilihan Cepat Nominal */}
              <div className="flex items-center gap-1.5 flex-wrap">
                {[100000, 200000, 300000, 500000, 1000000].map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setNominal(preset)}
                    className={`px-2 py-1 rounded-lg text-[10px] font-bold border transition cursor-pointer ${
                      Number(nominal) === preset
                        ? 'bg-indigo-600 text-white border-indigo-600'
                        : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    {formatRupiah(preset)}
                  </button>
                ))}
              </div>

              {/* 3. Target Periode Pemotongan Gaji */}
              <div className="space-y-1">
                <label className="block text-xs font-bold text-slate-700">
                  Target Potong Slip Gaji Bulan <span className="text-rose-500">*</span>
                </label>
                <select
                  value={targetPeriod}
                  onChange={(e) => setTargetPeriod(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-300 focus:bg-white focus:border-indigo-500 rounded-2xl px-3 py-2 text-xs font-bold text-slate-800 transition cursor-pointer"
                >
                  {periodOptions.map((p) => (
                    <option key={p} value={p}>
                      Slip Gaji: {p}
                    </option>
                  ))}
                </select>
              </div>

              {/* 4. Tanggal Pengajuan */}
              <div className="space-y-1">
                <label className="block text-xs font-bold text-slate-700">
                  Tanggal Pengajuan
                </label>
                <input
                  type="date"
                  value={date}
                  onChange={(e) => setDate(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-300 focus:bg-white focus:border-indigo-500 rounded-2xl px-3 py-2 text-xs font-bold text-slate-800 transition cursor-pointer"
                />
              </div>

              {/* 5. Alasan / Keperluan */}
              <div className="space-y-1">
                <label className="block text-xs font-bold text-slate-700">
                  Keperluan / Alasan Kasbon <span className="text-rose-500">*</span>
                </label>
                <textarea
                  rows="3"
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="Contoh: Kebutuhan keluarga mendesak, biaya berobat, dll."
                  className="w-full bg-slate-50 border border-slate-300 focus:bg-white focus:border-indigo-500 rounded-2xl p-3 text-xs text-slate-800 placeholder-slate-400 transition resize-none"
                />
              </div>

              {/* Tombol Submit */}
              <div className="pt-2 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2.5 rounded-2xl border border-slate-200 text-slate-600 text-xs font-bold hover:bg-slate-50 transition cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting || Number(nominal) <= 0}
                  className="flex-1 py-2.5 bg-gradient-to-r from-indigo-600 to-purple-600 hover:from-indigo-700 hover:to-purple-700 active:scale-98 text-white rounded-2xl text-xs font-black shadow-md shadow-indigo-500/20 transition flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  {isSubmitting ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Mengirim...</span>
                    </>
                  ) : (
                    <>
                      <CreditCard className="w-4 h-4" />
                      <span>Ajukan Kasbon</span>
                    </>
                  )}
                </button>
              </div>
            </form>
          ) : (
            /* TAB 2: RIWAYAT KASBON SAYA */
            <div className="py-1 space-y-2.5">
              <div className="flex items-center justify-between mb-1">
                <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">
                  Daftar Pengajuan Kasbon Anda
                </p>
                <button
                  type="button"
                  onClick={fetchMyCashbons}
                  className="text-[10px] font-bold text-indigo-600 hover:underline cursor-pointer"
                >
                  Segarkan
                </button>
              </div>

              {isLoadingHistory ? (
                <div className="py-8 text-center text-xs text-slate-400 flex items-center justify-center gap-2">
                  <Loader2 className="w-4 h-4 animate-spin text-indigo-600" />
                  <span>Memuat riwayat kasbon...</span>
                </div>
              ) : myCashbons.length === 0 ? (
                <div className="py-8 text-center space-y-2 bg-slate-50 border border-slate-200/80 rounded-2xl p-4">
                  <div className="w-10 h-10 rounded-full bg-slate-200 flex items-center justify-center mx-auto text-slate-500">
                    <CreditCard className="w-5 h-5" />
                  </div>
                  <p className="text-xs font-bold text-slate-700">Belum Ada Pengajuan Kasbon</p>
                  <p className="text-[11px] text-slate-400 max-w-xs mx-auto">
                    Gunakan tab <strong>Form Kasbon</strong> di atas jika Anda ingin mengajukan pinjaman kasbon.
                  </p>
                </div>
              ) : (
                myCashbons.map((cb) => {
                  const lowerStatus = (cb.status || '').toLowerCase();
                  const isPaid = lowerStatus.includes('lunas') || lowerStatus === 'paid';
                  const isApproved =
                    !isPaid && (lowerStatus.includes('setuju') || lowerStatus === 'approved');
                  const isRejected =
                    lowerStatus.includes('tolak') || lowerStatus === 'rejected';
                  const isPending =
                    lowerStatus.includes('menunggu') ||
                    lowerStatus.includes('pending') ||
                    (!isPaid && !isApproved && !isRejected);

                  return (
                    <div
                      key={cb.id}
                      className={`p-3 rounded-2xl border transition space-y-2 ${
                        isPaid
                          ? 'bg-teal-50/40 border-teal-200'
                          : isApproved
                          ? 'bg-emerald-50/40 border-emerald-200'
                          : isRejected
                          ? 'bg-rose-50/40 border-rose-200'
                          : 'bg-amber-50/30 border-amber-200'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="text-xs font-black text-slate-900">
                              {formatRupiah(cb.nominal)}
                            </span>
                            {(cb.original_nominal && Number(cb.original_nominal) !== Number(cb.nominal)) && (
                              <span className="text-[10px] font-bold text-amber-700 bg-amber-50 px-1.5 py-0.5 rounded border border-amber-200">
                                Koreksi dari {formatRupiah(cb.original_nominal)}
                              </span>
                            )}
                            <span className="text-[10px] font-bold text-slate-500">
                              · {formatIndonesianDate(cb.date)}
                            </span>
                          </div>
                          <span className="text-[10px] text-indigo-700 font-bold block mt-0.5">
                            Target Potong: {cb.target_period || 'Periode Ini'}
                          </span>
                          <p className="text-[11px] text-slate-600 mt-1 line-clamp-2">
                            {cb.reason || 'Tidak ada uraian alasan'}
                          </p>
                        </div>

                        {/* Status Badge */}
                        <div className="shrink-0 text-right">
                          {isPaid && (
                            <span className="inline-flex items-center gap-1 text-[9px] font-black px-2 py-0.5 rounded-full bg-teal-100 text-teal-800 border border-teal-300">
                              <CheckCircle2 className="w-3 h-3 text-teal-600" />
                              <span>Lunas</span>
                            </span>
                          )}
                          {isApproved && (
                            <span className="inline-flex items-center gap-1 text-[9px] font-black px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 border border-emerald-300">
                              <CheckCircle2 className="w-3 h-3 text-emerald-600" />
                              <span>Disetujui</span>
                            </span>
                          )}
                          {isPending && (
                            <span className="inline-flex items-center gap-1 text-[9px] font-bold px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 border border-amber-300">
                              <Clock className="w-3 h-3 text-amber-600 animate-pulse" />
                              <span>Menunggu</span>
                            </span>
                          )}
                          {isRejected && (
                            <span className="inline-flex items-center gap-1 text-[9px] font-bold px-2 py-0.5 rounded-full bg-rose-100 text-rose-800 border border-rose-300">
                              <XCircle className="w-3 h-3 text-rose-600" />
                              <span>Ditolak</span>
                            </span>
                          )}
                        </div>
                      </div>

                      {/* Info Tambahan Sesuai Status */}
                      {isPaid && (
                        <div className="text-[10px] text-teal-800 bg-teal-100/60 p-2 rounded-xl border border-teal-200">
                          ✓ Kasbon sebesar <strong>{formatRupiah(cb.nominal)}</strong> (periode <strong>{cb.target_period}</strong>) telah ditandai <strong>LUNAS</strong> oleh Finance.
                        </div>
                      )}

                      {isApproved && (
                        <div className="text-[10px] text-emerald-800 bg-emerald-100/60 p-2 rounded-xl border border-emerald-200">
                          ✓ Kasbon telah disetujui Finance sebesar <strong>{formatRupiah(cb.nominal)}</strong>
                          {(cb.original_nominal && Number(cb.original_nominal) !== Number(cb.nominal)) ? ` (dikoreksi dari pengajuan awal ${formatRupiah(cb.original_nominal)})` : ''}.
                          Akan dipotong otomatis di slip gaji <strong>{cb.target_period}</strong>.
                        </div>
                      )}

                      {isRejected && (
                        <div className="text-[10px] text-rose-800 bg-rose-100/60 p-2 rounded-xl border border-rose-200">
                          <strong>Alasan Ditolak:</strong> &ldquo;{cb.rejection_reason || 'Pengajuan tidak dapat disetujui saat ini'}&rdquo;
                          <span className="block text-[9px] text-rose-600 mt-0.5">
                            *Gaji Anda tidak dipotong untuk pengajuan ini.
                          </span>
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          )}
        </div>

      </div>
    </div>
  );
}
