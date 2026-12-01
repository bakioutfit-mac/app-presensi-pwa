'use client';

import React from 'react';
import {
  X,
  FileSpreadsheet,
  CheckCircle2,
  AlertTriangle,
  Upload,
  RefreshCw,
  Info,
  Building2,
  Calendar,
} from 'lucide-react';
import { formatRupiah } from '@/lib/currency';

export default function ImportSalaryCSVModal({
  isOpen,
  onClose,
  fileName,
  previewRows,
  onConfirmSave,
  isSaving,
}) {
  if (!isOpen) return null;

  const validRows = previewRows.filter((r) => r.isValid);
  const invalidRows = previewRows.filter((r) => !r.isValid);
  const totalNet = validRows.reduce((sum, r) => sum + (Number(r.net_salary) || 0), 0);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4 bg-slate-900/60 backdrop-blur-xs animate-in fade-in">
      <div className="bg-white border border-slate-200 rounded-2xl sm:rounded-3xl shadow-2xl w-full max-w-4xl max-h-[92vh] flex flex-col overflow-hidden">
        
        {/* Header Modal */}
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between bg-slate-50/80">
          <div className="flex items-center gap-2.5">
            <div className="p-2 bg-emerald-100 text-emerald-700 rounded-xl">
              <FileSpreadsheet className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-sm sm:text-base font-black text-slate-900">
                Pratinjau Import Data Gaji (CSV)
              </h3>
              <p className="text-[11px] text-slate-500 flex items-center gap-1 mt-0.5">
                <span>File:</span>
                <span className="font-semibold text-slate-700 truncate max-w-xs">{fileName}</span>
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isSaving}
            className="p-1.5 text-slate-400 hover:text-slate-600 rounded-lg hover:bg-slate-200/60 transition cursor-pointer disabled:opacity-40"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Ringkasan & Statistik */}
        <div className="p-4 sm:p-5 border-b border-slate-100 bg-slate-50/30">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            <div className="bg-white p-2.5 sm:p-3 rounded-xl border border-slate-200 shadow-2xs">
              <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">
                Total Baris CSV
              </span>
              <span className="text-base sm:text-lg font-black text-slate-800">
                {previewRows.length} Baris
              </span>
            </div>

            <div className="bg-emerald-50/70 p-2.5 sm:p-3 rounded-xl border border-emerald-200 shadow-2xs">
              <span className="text-[10px] font-bold text-emerald-700 uppercase tracking-wider block">
                Siap Di-import (Valid)
              </span>
              <span className="text-base sm:text-lg font-black text-emerald-800">
                {validRows.length} Staf
              </span>
            </div>

            <div className="bg-amber-50/70 p-2.5 sm:p-3 rounded-xl border border-amber-200 shadow-2xs">
              <span className="text-[10px] font-bold text-amber-700 uppercase tracking-wider block">
                Perlu Perhatian / Gagal
              </span>
              <span className="text-base sm:text-lg font-black text-amber-800">
                {invalidRows.length} Data
              </span>
            </div>

            <div className="bg-blue-50/70 p-2.5 sm:p-3 rounded-xl border border-blue-200 shadow-2xs">
              <span className="text-[10px] font-bold text-blue-700 uppercase tracking-wider block">
                Total THP Dihitung
              </span>
              <span className="text-xs sm:text-sm font-black text-blue-900 truncate block mt-0.5">
                {formatRupiah(totalNet)}
              </span>
            </div>
          </div>

          {/* Banner Informasi Aturan */}
          <div className="mt-3 p-2.5 bg-blue-50 border border-blue-200 rounded-xl text-[11px] text-blue-900 flex items-start gap-2">
            <Info className="w-4 h-4 text-blue-600 shrink-0 mt-0.5" />
            <div className="space-y-0.5">
              <p>
                <strong>Aturan Gaji Pokok &amp; Hari Hadir:</strong> Jika kolom <em>Gaji Pokok Diterima</em> diisi, nilai tersebut dipakai langsung. Jika dikosongkan dan hadir &ne; 26 hari, Gaji Pokok otomatis dihitung <code className="font-mono bg-blue-100 px-1 rounded text-[10px]">(Gaji Pokok Penuh / 26 × Hari Hadir)</code>.
              </p>
              <p className="text-blue-700">
                <strong>Pembaruan Otomatis:</strong> Staf yang sudah memiliki slip gaji di periode yang sama akan otomatis diperbarui dengan data baru dari spreadsheet ini.
              </p>
            </div>
          </div>
        </div>

        {/* Tabel Data Pratinjau */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5">
          <div className="border border-slate-200 rounded-xl overflow-hidden shadow-2xs bg-white">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-100/90 text-slate-700 border-b border-slate-200 text-[10px] font-extrabold uppercase">
                    <th className="py-2.5 px-3">Status</th>
                    <th className="py-2.5 px-3">Periode</th>
                    <th className="py-2.5 px-3">Nama Pegawai & Outlet</th>
                    <th className="py-2.5 px-3 text-center">Hari Hadir</th>
                    <th className="py-2.5 px-3 text-right">Gaji Pokok</th>
                    <th className="py-2.5 px-3 text-right">Tunjangan</th>
                    <th className="py-2.5 px-3 text-right">Potongan</th>
                    <th className="py-2.5 px-3 text-right">Take Home Pay</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-150">
                  {previewRows.map((row, idx) => {
                    const isExisting = row.isExisting;
                    const isValid = row.isValid;

                    return (
                      <tr
                        key={idx}
                        className={`hover:bg-slate-50/80 transition ${
                          !isValid ? 'bg-rose-50/40' : ''
                        }`}
                      >
                        {/* Status */}
                        <td className="py-2 px-3 whitespace-nowrap">
                          {!isValid ? (
                            <span className="inline-flex items-center gap-1 text-[9px] font-extrabold px-1.5 py-0.5 rounded bg-rose-100 text-rose-800 border border-rose-200">
                              <AlertTriangle className="w-3 h-3 text-rose-600" />
                              {row.validationError || 'Gagal'}
                            </span>
                          ) : isExisting ? (
                            <span className="inline-flex items-center gap-1 text-[9px] font-extrabold px-1.5 py-0.5 rounded bg-blue-100 text-blue-800 border border-blue-200">
                              <RefreshCw className="w-2.5 h-2.5 text-blue-600" />
                              Update Slip
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-[9px] font-extrabold px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 border border-emerald-200">
                              <CheckCircle2 className="w-3 h-3 text-emerald-600" />
                              Slip Baru
                            </span>
                          )}
                        </td>

                        {/* Periode */}
                        <td className="py-2 px-3 whitespace-nowrap font-semibold text-slate-700">
                          {row.period}
                        </td>

                        {/* Nama Pegawai */}
                        <td className="py-2 px-3">
                          <div className="font-bold text-slate-900 flex items-center gap-1">
                            <span>{row.employee_name}</span>
                          </div>
                          {row.employee?.branch && (
                            <span className="text-[10px] text-slate-500 block">
                              {row.employee.branch}
                            </span>
                          )}
                        </td>

                        {/* Hari Hadir */}
                        <td className="py-2 px-3 text-center whitespace-nowrap">
                          {row.attended_days !== undefined && Number(row.attended_days) !== 26 ? (
                            <span className={`inline-block text-[10px] font-extrabold px-1.5 py-0.5 rounded border ${
                              Number(row.attended_days) > 26
                                ? 'text-emerald-700 bg-emerald-50 border-emerald-200'
                                : 'text-amber-700 bg-amber-50 border-amber-200'
                            }`}>
                              {row.attended_days} / 26 Hari
                            </span>
                          ) : (
                            <span className="inline-block text-[10px] font-extrabold text-emerald-700 bg-emerald-50 border border-emerald-200 px-1.5 py-0.5 rounded">
                              26 Hari (Penuh)
                            </span>
                          )}
                        </td>

                        {/* Gaji Pokok */}
                        <td className="py-2 px-3 text-right whitespace-nowrap">
                          <div className="font-extrabold text-slate-800">
                            {formatRupiah(row.basic_salary)}
                          </div>
                          {row.attended_days !== undefined && Number(row.attended_days) !== 26 && (
                            <span className="text-[9px] text-slate-400 block line-through">
                              Penuh: {formatRupiah(row.master_basic_salary)}
                            </span>
                          )}
                        </td>

                        {/* Total Tunjangan */}
                        <td className="py-2 px-3 text-right whitespace-nowrap font-semibold text-emerald-700">
                          +{formatRupiah(row.total_allowances)}
                        </td>

                        {/* Total Potongan */}
                        <td className="py-2 px-3 text-right whitespace-nowrap font-semibold text-rose-700">
                          -{formatRupiah(row.total_deductions)}
                        </td>

                        {/* Take Home Pay */}
                        <td className="py-2 px-3 text-right whitespace-nowrap font-black text-blue-700">
                          {formatRupiah(row.net_salary)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>

        {/* Footer Aksi */}
        <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50/80 flex flex-wrap items-center justify-between gap-3">
          <span className="text-xs text-slate-500">
            {validRows.length} dari {previewRows.length} slip gaji siap disimpan ke database.
          </span>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              disabled={isSaving}
              className="px-4 py-2 text-xs font-bold text-slate-600 bg-white border border-slate-300 rounded-xl hover:bg-slate-100 transition cursor-pointer disabled:opacity-50"
            >
              Batalkan
            </button>

            <button
              type="button"
              onClick={() => onConfirmSave(validRows)}
              disabled={isSaving || validRows.length === 0}
              className="px-5 py-2 text-xs font-black text-white bg-blue-600 hover:bg-blue-700 rounded-xl shadow-xs transition flex items-center gap-1.5 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {isSaving ? (
                <>
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                  <span>Menyimpan...</span>
                </>
              ) : (
                <>
                  <Upload className="w-3.5 h-3.5" />
                  <span>Simpan {validRows.length} Slip Gaji</span>
                </>
              )}
            </button>
          </div>
        </div>

      </div>
    </div>
  );
}
