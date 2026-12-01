'use client';

import React, { useState, useEffect, useRef } from 'react';
import {
  Banknote,
  MapPin,
  ArrowLeft,
  Check,
  Plus,
  Lock,
  Unlock,
  Navigation,
  CheckCircle2,
  AlertCircle,
  Database,
  Building2,
  DollarSign,
  LocateFixed,
  Clock,
  XCircle,
  X,
  FileText,
  CheckCircle,
  Edit3,
  RefreshCw,
  Printer,
  ClipboardCheck,
  Eye,
  Search,
  Trash2,
  ChevronDown,
  ChevronUp,
  Copy,
  Zap,
  Sliders,
  Sparkles,
  Calendar,
  CalendarCheck,
  Upload,
  Download,
  CreditCard,
  TrendingUp,
  Wallet,
  Receipt,
  Archive,
  AlertTriangle,
  RotateCcw,
} from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/context/AuthContext';
import { formatRupiah, CurrencyInput, fetchEmployeeSalaries, saveEmployeeSalaries } from '@/lib/currency';
import { getPeriodFromDate, formatIndonesianDate, getLocalDateString } from '@/lib/date';
import { DEFAULT_OUTLETS } from '@/lib/outlets';
import PayslipPrintModal from './PayslipPrintModal';
import ImportSalaryCSVModal from './ImportSalaryCSVModal';
import { getOvertimeRateByPosition } from '@/lib/overtimeRates';
import FinanceAttendanceAuditTab from './tabs/finance/FinanceAttendanceAuditTab';

const MONTHS = [
  'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
  'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'
];
const currentYearNum = new Date().getFullYear();
const YEARS = [currentYearNum - 1, currentYearNum, currentYearNum + 1, currentYearNum + 2].map(String);


const getCutoffDateRange = (targetMonth, targetYear, payday) => {
  const monthIdx = MONTHS.indexOf(targetMonth);
  if (monthIdx === -1) return null;
  
  if (!payday || Number(payday) === 1) {
     const lastDay = new Date(targetYear, monthIdx + 1, 0).getDate();
     return {
       start: `${targetYear}-${String(monthIdx + 1).padStart(2, '0')}-01`,
       end: `${targetYear}-${String(monthIdx + 1).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`
     };
  }
  
  const pd = Number(payday);
  let prevMonthIdx = monthIdx - 1;
  let prevYear = Number(targetYear);
  if (prevMonthIdx < 0) {
    prevMonthIdx = 11;
    prevYear -= 1;
  }
  
  const maxPrevDays = new Date(prevYear, prevMonthIdx + 1, 0).getDate();
  const safePd = Math.min(pd, maxPrevDays);
  
  let endDay = pd - 1;
  if (endDay < 1) endDay = 1;
  
  const maxCurrDays = new Date(targetYear, monthIdx + 1, 0).getDate();
  const safeEndDay = Math.min(endDay, maxCurrDays);

  return {
    start: `${prevYear}-${String(prevMonthIdx + 1).padStart(2, '0')}-${String(safePd).padStart(2, '0')}`,
    end: `${targetYear}-${String(monthIdx + 1).padStart(2, '0')}-${String(safeEndDay).padStart(2, '0')}`
  };
};

const getPeriodLabel = (dateStr) => {
  if (!dateStr) return 'Periode Tidak Diketahui';
  const parts = String(dateStr).split('-');
  let year = parseInt(parts[0], 10);
  let month = parseInt(parts[1], 10) - 1;
  if (isNaN(year) || isNaN(month)) {
    const d = new Date(dateStr);
    if (!isNaN(d.getTime())) {
      year = d.getFullYear();
      month = d.getMonth();
    }
  }
  if (isNaN(year) || isNaN(month)) return 'Periode Tidak Diketahui';
  return `${MONTHS[month]} ${year}`;
};

const groupDataByPeriod = (data, dateField) => {
  const grouped = {};
  (data || []).forEach((item) => {
    const label = getPeriodLabel(item[dateField]);
    if (!grouped[label]) grouped[label] = [];
    grouped[label].push(item);
  });
  return grouped;
};

export default function AdminFinanceDashboard({ onBack }) {

  const {
    overtimeRequests,
    loadOvertimeRequests,
    approveOvertimeRequest,
    rejectOvertimeRequest,
    outlets,
    approveLeaveRequest,
    rejectLeaveRequest,
    lateCorrections,
    loadLateCorrections,
    approveLateCorrection,
    rejectLateCorrection,
  } = useAuth();
  const safeOutlets = Array.isArray(outlets) && outlets.length > 0 ? outlets : DEFAULT_OUTLETS;
  const [payrollSubTab, setPayrollSubTab] = useState('manage'); // 'manage' | 'overtime'
  const [printModalSlip, setPrintModalSlip] = useState(null);

  // Modal Penolakan Lembur
  const [rejectModal, setRejectModal] = useState({
    open: false,
    otId: null,
    employeeName: '',
    hours: 0,
    reason: '',
  });
  const [actionLoading, setActionLoading] = useState(false);
  const [otNominals, setOtNominals] = useState({});

  // Filter Pengajuan Lembur (Staf & Leader)
  const isPendingOt = (s) => {
    if (!s) return false;
    const lower = s.toLowerCase();
    return lower.includes('diajukan') || lower.includes('menunggu') || lower === 'pending';
  };
  const pendingOvertimes = (overtimeRequests || []).filter((ot) => isPendingOt(ot.status));
  const processedOvertimes = (overtimeRequests || []).filter((ot) => !isPendingOt(ot.status));

  // Filter Pengajuan Kasbon (Helper)
  const isPendingCashbon = (s) => {
    if (!s) return false;
    const lower = s.toLowerCase();
    return lower.includes('menunggu') || lower.includes('pending') || lower.includes('diajukan') || lower.includes('tunggu');
  };
  const isPaidCashbon = (s) => {
    if (!s) return false;
    const lower = s.toLowerCase();
    return lower.includes('lunas') || lower === 'paid';
  };
  const isApprovedCashbon = (s) => {
    if (!s) return false;
    const lower = s.toLowerCase();
    return !isPaidCashbon(s) && (lower.includes('setuju') || lower === 'approved');
  };
  const isRejectedCashbon = (s) => {
    if (!s) return false;
    const lower = s.toLowerCase();
    return lower.includes('tolak') || lower === 'rejected';
  };

  // ================= 1. KELOLA SLIP GAJI 3 OUTLET =================
  const [selectedOutletSalary, setSelectedOutletSalary] = useState('all');
  const [isAddingSalary, setIsAddingSalary] = useState(false);
  const [salaryMsg, setSalaryMsg] = useState({ type: '', text: '' });


  // 10 Komponen Gaji Outlet (6 Pendapatan + 4 Potongan)
  const [employeesList, setEmployeesList] = useState([]);
  const [employeeSalaries, setEmployeeSalaries] = useState({});

  const [salaryMonth, setSalaryMonth] = useState(() => {
    const currentMonthIdx = new Date().getMonth();
    return MONTHS[currentMonthIdx] || 'September';
  });
  const [salaryYear, setSalaryYear] = useState(() => String(new Date().getFullYear()));

  const [newSalary, setNewSalary] = useState({
    existing_slip_id: null,
    employee_name: '',
    employee_id: null,
    branch: 'LazyBloom',
    period: `${MONTHS[new Date().getMonth()] || 'September'} ${new Date().getFullYear()}`,
    // Komponen Pendapatan
    master_basic_salary: 0,
    attended_days: 26,
    basic_salary: 0,
    child_allowance: 0,
    spouse_allowance: 0,
    position_allowance: 0,
    meal_allowance: 0,
    discipline_allowance: 0,
    overtime_pay: 0,
    plus_day_count: 0,
    plus_day_pay: 0,
    plus_day_note: '',
    // Komponen Potongan
    meal_deduction: 0,
    attendance_deduction: 0,
    discipline_deduction: 0,
    cash_bon: 0,
    is_released: true,
  });

  const [salaryList, setSalaryList] = useState([]);
  const [expandedPeriods, setExpandedPeriods] = useState({});
  const [expandedOtHistoryPeriods, setExpandedOtHistoryPeriods] = useState({});
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [showDetailedComponents, setShowDetailedComponents] = useState(false);
  const [autoLateCount, setAutoLateCount] = useState(0);
  const [attendanceSummaryText, setAttendanceSummaryText] = useState('');
  const [isBulkGenerating, setIsBulkGenerating] = useState(false);

  // State Tab Master Data Gaji Staf
  const [selectedOutletMaster, setSelectedOutletMaster] = useState('all');
  const [masterSearchQuery, setMasterSearchQuery] = useState('');
  const [editingStaffSalary, setEditingStaffSalary] = useState(null);
  const [savingMaster, setSavingMaster] = useState(false);

  // State Import CSV
  const [isImportModalOpen, setIsImportModalOpen] = useState(false);
  const [importFileName, setImportFileName] = useState('');
  const [importPreviewRows, setImportPreviewRows] = useState([]);
  const [isImporting, setIsImporting] = useState(false);
  const fileInputRef = useRef(null);

  // State Kasbon Karyawan
  const [cashbonRequests, setCashbonRequests] = useState([]);
  const [isLoadingCashbons, setIsLoadingCashbons] = useState(false);
  const [selectedOutletCashbon, setSelectedOutletCashbon] = useState('all');
  const [cashbonStatusFilter, setCashbonStatusFilter] = useState('all');
  const [expandedCashbonPeriods, setExpandedCashbonPeriods] = useState({});
  const [manualCashbonModalOpen, setManualCashbonModalOpen] = useState(false);
  const [approvedCashbonNominals, setApprovedCashbonNominals] = useState({});
  const [manualCashbonForm, setManualCashbonForm] = useState({
    employee_id: '',
    nominal: 0,
    reason: '',
    target_period: `${MONTHS[new Date().getMonth()]} ${new Date().getFullYear()}`,
    date: new Date().toISOString().split('T')[0],
  });
  const [rejectCashbonModalData, setRejectCashbonModalData] = useState({
    open: false,
    item: null,
    reason: '',
  });
  const [editingCashbonId, setEditingCashbonId] = useState(null);
  const [editCashbonNominal, setEditCashbonNominal] = useState('');

  // State Laporan Kasir & Kas Outlet (Revenue Finance)
  const [cashierReports, setCashierReports] = useState([]);
  const [loadingCashierReports, setLoadingCashierReports] = useState(false);
  const [selectedCashierOutlet, setSelectedCashierOutlet] = useState('all');
  const [cashierDateFilter, setCashierDateFilter] = useState(getLocalDateString());
  const [selectedReportDetail, setSelectedReportDetail] = useState(null);
  const [verifyingReportId, setVerifyingReportId] = useState(null);
  const [expandedReports, setExpandedReports] = useState({});

  // State Persetujuan Izin & Koreksi Keterlambatan
  const [leaveRequests, setLeaveRequests] = useState([]);
  const [loadingLeaves, setLoadingLeaves] = useState(false);
  const [leaveFilter, setLeaveFilter] = useState('pending'); // 'pending' | 'approved' | 'rejected' | 'all'
  const [previewDocUrl, setPreviewDocUrl] = useState(null);
  const [rejectNoteModal, setRejectNoteModal] = useState({ open: false, type: '', id: '', name: '', note: '' });
  const [expandedLeavePeriods, setExpandedLeavePeriods] = useState({});
  const [expandedCorrectionPeriods, setExpandedCorrectionPeriods] = useState({});
  const [loadingCorrections, setLoadingCorrections] = useState(false);

  const toggleLeavePeriod = (period) => {
    setExpandedLeavePeriods((prev) => ({ ...prev, [period]: !prev[period] }));
  };
  const toggleCorrectionPeriod = (period) => {
    setExpandedCorrectionPeriods((prev) => ({ ...prev, [period]: !prev[period] }));
  };

  const pendingLeaves = leaveRequests.filter((l) => l.status === 'Menunggu');
  const filteredLeaves = leaveRequests.filter((l) => {
    if (leaveFilter === 'pending') return l.status === 'Menunggu';
    if (leaveFilter === 'approved') return l.status === 'Disetujui';
    if (leaveFilter === 'rejected') return l.status === 'Ditolak';
    return true;
  });
  const pendingCorrections = (lateCorrections || []).filter((c) => c.status === 'pending');

  // Helper mendapatkan periode bulan sebelumnya
  const getPreviousPeriod = (m, y) => {
    const idx = MONTHS.indexOf(m);
    if (idx === -1) return null;
    if (idx === 0) {
      return `Desember ${Number(y) - 1}`;
    }
    return `${MONTHS[idx - 1]} ${y}`;
  };

  const handleRefreshSalaries = async () => {
    setIsRefreshing(true);
    await loadInitialData();
    setIsRefreshing(false);
  };

  const handleRefreshOvertimes = async () => {
    setIsRefreshing(true);
    if (loadOvertimeRequests) {
      await loadOvertimeRequests();
    }
    setIsRefreshing(false);
  };

  // Muat data seluruh pengajuan kasbon staf
  const fetchCashbonRequests = async () => {
    setIsLoadingCashbons(true);
    try {
      let remoteList = [];
      const { data, error } = await supabase
        .from('cashbons')
        .select('*')
        .order('created_at', { ascending: false });

      if (!error && data) {
        remoteList = data;
      }

      let localList = [];
      if (typeof window !== 'undefined') {
        try {
          localList = JSON.parse(localStorage.getItem('pwa_cashbons_local') || '[]');
        } catch (e) {}
      }

      const combined = [...remoteList];
      for (const loc of localList) {
        if (!combined.some((r) => r.id === loc.id)) {
          combined.push(loc);
        }
      }
      combined.sort((a, b) => new Date(b.created_at || b.date) - new Date(a.created_at || a.date));
      setCashbonRequests(combined);
    } catch (err) {
      console.warn('Fetch cashbons error in Finance:', err);
    } finally {
      setIsLoadingCashbons(false);
    }
  };

  // Handler Persetujuan (ACC) Kasbon oleh Finance (bisa dengan nominal koreksi)
  const handleApproveCashbon = async (item, customNominal = null) => {
    try {
      const nowIso = new Date().toISOString();
      const approvedAmount = (customNominal !== null && customNominal !== undefined && customNominal !== '')
        ? Number(customNominal)
        : Number(item.nominal);
      const originalAmount = Number(item.original_nominal || item.nominal);

      const updateData = {
        nominal: approvedAmount,
        status: 'Disetujui',
        approved_by: 'Finance',
        approved_at: nowIso,
      };

      if (approvedAmount !== originalAmount) {
        updateData.rejection_reason = `Nominal disetujui Rp ${approvedAmount.toLocaleString('id-ID')} (Pengajuan awal Rp ${originalAmount.toLocaleString('id-ID')})`;
      }

      // Coba simpan beserta original_nominal ke Supabase
      const fullUpdateData = {
        ...updateData,
        original_nominal: originalAmount,
      };

      let { error } = await supabase
        .from('cashbons')
        .update(fullUpdateData)
        .eq('id', item.id);

      // Fallback jika kolom original_nominal belum ada di skema Supabase
      if (error && error.code === 'PGRST204') {
        const retryRes = await supabase
          .from('cashbons')
          .update(updateData)
          .eq('id', item.id);
        error = retryRes.error;
      }

      if (error) {
        console.warn('Supabase approve cashbon notice:', error);
      }

      const itemWithUpdate = {
        ...item,
        ...updateData,
        nominal: approvedAmount,
        original_nominal: originalAmount,
      };

      if (typeof window !== 'undefined') {
        try {
          const local = JSON.parse(localStorage.getItem('pwa_cashbons_local') || '[]');
          const idx = local.findIndex((c) => c.id === item.id);
          if (idx >= 0) {
            local[idx] = { ...local[idx], ...itemWithUpdate };
          } else {
            local.push(itemWithUpdate);
          }
          localStorage.setItem('pwa_cashbons_local', JSON.stringify(local));
          window.dispatchEvent(new Event('pwa_cashbons_updated'));
        } catch (e) {}
      }

      setCashbonRequests((prev) =>
        prev.map((c) =>
          c.id === item.id ? { ...c, ...itemWithUpdate } : c
        )
      );

      setSalaryMsg({
        type: 'success',
        text: `Kasbon ${item.employee_name} disetujui sebesar Rp ${approvedAmount.toLocaleString('id-ID')}${approvedAmount !== originalAmount ? ` (dikoreksi dari pengajuan Rp ${originalAmount.toLocaleString('id-ID')})` : ''} dan otomatis memotong slip gaji!`,
      });
      setTimeout(() => setSalaryMsg({ type: '', text: '' }), 4000);
    } catch (err) {
      console.error('Approve cashbon error:', err);
      alert(`Gagal menyetujui kasbon: ${err.message}`);
    }
  };

  // Handler Edit Nominal Kasbon pada Riwayat Keputusan
  const handleSaveEditNominal = async (item, newNominal) => {
    const newAmount = Number(newNominal);
    if (isNaN(newAmount) || newAmount < 0) {
      alert('Nominal harus berupa angka valid (minimal Rp 0).');
      return;
    }

    try {
      const originalAmount = Number(item.original_nominal || item.nominal);
      const updateData = {
        nominal: newAmount,
      };

      if (newAmount !== originalAmount) {
        updateData.rejection_reason = (item.status === 'Disetujui' || item.status === 'approved')
          ? `Nominal disetujui Rp ${newAmount.toLocaleString('id-ID')} (Pengajuan awal Rp ${originalAmount.toLocaleString('id-ID')})`
          : item.rejection_reason;
      }

      const fullUpdateData = {
        ...updateData,
        original_nominal: originalAmount,
      };

      let { error } = await supabase
        .from('cashbons')
        .update(fullUpdateData)
        .eq('id', item.id);

      if (error && error.code === 'PGRST204') {
        const retryRes = await supabase
          .from('cashbons')
          .update(updateData)
          .eq('id', item.id);
        error = retryRes.error;
      }

      if (error) {
        console.warn('Supabase update nominal notice:', error);
      }

      const itemWithUpdate = {
        ...item,
        ...updateData,
        nominal: newAmount,
        original_nominal: originalAmount,
      };

      if (typeof window !== 'undefined') {
        try {
          const local = JSON.parse(localStorage.getItem('pwa_cashbons_local') || '[]');
          const idx = local.findIndex((c) => c.id === item.id);
          if (idx >= 0) {
            local[idx] = { ...local[idx], ...itemWithUpdate };
          }
          localStorage.setItem('pwa_cashbons_local', JSON.stringify(local));
          window.dispatchEvent(new Event('pwa_cashbons_updated'));
        } catch (e) {}
      }

      setCashbonRequests((prev) =>
        prev.map((c) => (c.id === item.id ? { ...c, ...itemWithUpdate } : c))
      );

      setEditingCashbonId(null);
      setSalaryMsg({
        type: 'success',
        text: `Nominal kasbon ${item.employee_name} berhasil diperbarui menjadi ${formatRupiah(newAmount)}!`,
      });
      setTimeout(() => setSalaryMsg({ type: '', text: '' }), 4000);
    } catch (err) {
      console.error('Update cashbon nominal error:', err);
      alert(`Gagal memperbarui nominal kasbon: ${err.message}`);
    }
  };

  // Handler Tandai Kasbon Lunas (Otomatis pindah ke bagian Riwayat)
  const handleMarkCashbonPaid = async (item) => {
    try {
      const nowIso = new Date().toISOString();
      let { error } = await supabase
        .from('cashbons')
        .update({
          status: 'Lunas',
          paid_at: nowIso,
        })
        .eq('id', item.id);

      // Fallback jika kolom paid_at belum ada di skema Supabase
      if (error && error.code === 'PGRST204') {
        const retryRes = await supabase
          .from('cashbons')
          .update({ status: 'Lunas' })
          .eq('id', item.id);
        error = retryRes.error;
      }

      if (error) {
        console.warn('Supabase mark cashbon paid notice:', error);
      }

      const itemWithUpdate = {
        ...item,
        status: 'Lunas',
        paid_at: nowIso,
      };

      if (typeof window !== 'undefined') {
        try {
          const local = JSON.parse(localStorage.getItem('pwa_cashbons_local') || '[]');
          const idx = local.findIndex((c) => c.id === item.id);
          if (idx >= 0) {
            local[idx] = { ...local[idx], ...itemWithUpdate };
          } else {
            local.push(itemWithUpdate);
          }
          localStorage.setItem('pwa_cashbons_local', JSON.stringify(local));
          window.dispatchEvent(new Event('pwa_cashbons_updated'));
        } catch (e) {}
      }

      setCashbonRequests((prev) =>
        prev.map((c) => (c.id === item.id ? { ...c, ...itemWithUpdate } : c))
      );

      setSalaryMsg({
        type: 'success',
        text: `Kasbon ${item.employee_name} (${formatRupiah(item.nominal)}) ditandai LUNAS dan dipindahkan ke Riwayat!`,
      });
      setTimeout(() => setSalaryMsg({ type: '', text: '' }), 4000);
    } catch (err) {
      console.error('Mark cashbon paid error:', err);
      alert(`Gagal menandai kasbon lunas: ${err.message}`);
    }
  };

  // =================== HANDLER LAPORAN KASIR & KAS OUTLET ===================
  const toggleExpandReport = (id) => {
    setExpandedReports((prev) => ({
      ...prev,
      [id]: !prev[id],
    }));
  };

  const fetchCashierReports = async () => {
    setLoadingCashierReports(true);
    try {
      let query = supabase
        .from('outlet_cash_reports')
        .select('*')
        .order('created_at', { ascending: false });

      if (cashierDateFilter) {
        query = query.eq('report_date', cashierDateFilter);
      }

      const { data, error } = await query;
      let combined = [];

      if (!error && Array.isArray(data)) {
        combined = [...data];
      }

      // Check resilient local storage cache
      try {
        const local = JSON.parse(localStorage.getItem('pwa_outlet_cash_reports') || '[]');
        if (Array.isArray(local)) {
          local.forEach((item) => {
            if (!combined.some((c) => c.id === item.id)) {
              if (!cashierDateFilter || item.report_date === cashierDateFilter) {
                combined.push(item);
              }
            }
          });
        }
      } catch (e) {}

      combined.sort((a, b) => new Date(b.created_at || b.report_date) - new Date(a.created_at || a.report_date));
      setCashierReports(combined);
    } catch (e) {
      console.warn('Fetch cashier reports error in Finance:', e);
    } finally {
      setLoadingCashierReports(false);
    }
  };

  const handleVerifyCashierReport = async (report) => {
    if (!report?.id) return;
    setVerifyingReportId(report.id);
    try {
      const { error } = await supabase
        .from('outlet_cash_reports')
        .update({ status: 'Diverifikasi Finance' })
        .eq('id', report.id);

      if (error) console.warn('Supabase verify report warning:', error);

      setCashierReports((prev) =>
        prev.map((r) => (r.id === report.id ? { ...r, status: 'Diverifikasi Finance' } : r))
      );

      try {
        const local = JSON.parse(localStorage.getItem('pwa_outlet_cash_reports') || '[]');
        const updated = local.map((r) => (r.id === report.id ? { ...r, status: 'Diverifikasi Finance' } : r));
        localStorage.setItem('pwa_outlet_cash_reports', JSON.stringify(updated));
      } catch (e) {}

      if (selectedReportDetail?.id === report.id) {
        setSelectedReportDetail((prev) => ({ ...prev, status: 'Diverifikasi Finance' }));
      }

      setSalaryMsg({ type: 'success', text: `Laporan ${report.branch} (${report.shift_name}) berhasil diverifikasi Finance!` });
      setTimeout(() => setSalaryMsg({ type: '', text: '' }), 4000);
    } catch (e) {
      setSalaryMsg({ type: 'error', text: 'Gagal memverifikasi laporan.' });
    } finally {
      setVerifyingReportId(null);
    }
  };

  const handleArchiveReport = async (report) => {
    if (!report?.id) return;
    if (!window.confirm(`Yakin ingin mengarsipkan / membatalkan laporan dari ${report.branch} ini? Laporan tidak akan dihitung di total omset.`)) return;
    
    try {
      const { error } = await supabase
        .from('outlet_cash_reports')
        .update({ is_archived: true })
        .eq('id', report.id);

      if (error) console.warn('Supabase archive report warning:', error);

      setCashierReports((prev) =>
        prev.map((r) => (r.id === report.id ? { ...r, is_archived: true } : r))
      );

      try {
        const local = JSON.parse(localStorage.getItem('pwa_outlet_cash_reports') || '[]');
        const updated = local.map((r) => (r.id === report.id ? { ...r, is_archived: true } : r));
        localStorage.setItem('pwa_outlet_cash_reports', JSON.stringify(updated));
      } catch (e) {}

      if (selectedReportDetail?.id === report.id) {
        setSelectedReportDetail((prev) => ({ ...prev, is_archived: true }));
      }

      setSalaryMsg({ type: 'success', text: 'Laporan berhasil diarsipkan.' });
      setTimeout(() => setSalaryMsg({ type: '', text: '' }), 4000);
    } catch (e) {
      setSalaryMsg({ type: 'error', text: 'Gagal mengarsipkan laporan.' });
    }
  };

  const handleRestoreReport = async (report) => {
    if (!report?.id) return;
    if (!window.confirm(`Yakin ingin memulihkan laporan dari ${report.branch} (${report.report_date}) ini? Laporan akan kembali aktif dan dihitung di total omset.`)) return;
    
    try {
      const { error } = await supabase
        .from('outlet_cash_reports')
        .update({ is_archived: false })
        .eq('id', report.id);

      if (error) console.warn('Supabase restore report warning:', error);

      setCashierReports((prev) =>
        prev.map((r) => (r.id === report.id ? { ...r, is_archived: false } : r))
      );

      try {
        const local = JSON.parse(localStorage.getItem('pwa_outlet_cash_reports') || '[]');
        const updated = local.map((r) => (r.id === report.id ? { ...r, is_archived: false } : r));
        localStorage.setItem('pwa_outlet_cash_reports', JSON.stringify(updated));
      } catch (e) {}

      if (selectedReportDetail?.id === report.id) {
        setSelectedReportDetail((prev) => ({ ...prev, is_archived: false }));
      }

      setSalaryMsg({ type: 'success', text: 'Laporan berhasil dipulihkan dan kembali aktif di omset.' });
      setTimeout(() => setSalaryMsg({ type: '', text: '' }), 4000);
    } catch (e) {
      setSalaryMsg({ type: 'error', text: 'Gagal memulihkan laporan.' });
    }
  };

  // Export Laporan Kasir & Kas Outlet ke CSV
  const handleExportRevenueCSV = (reportsToExport) => {
    const list = Array.isArray(reportsToExport) ? reportsToExport : cashierReports;
    if (list.length === 0) {
      alert('Tidak ada data laporan kasir untuk diekspor.');
      return;
    }

    const headers = [
      "Tanggal",
      "Outlet",
      "Shift",
      "Kasir",
      "Modal Awal",
      "Penjualan Tunai",
      "Penjualan QRIS",
      "Total Omzet",
      "Pengeluaran (Petty Cash)",
      "Rincian Pengeluaran",
      "Uang Fisik Kasir",
      "Selisih Kas",
      "Status",
      "Catatan Kasir"
    ];

    const rows = list.map((r) => {
      const totalOmzet = Number(r.total_income) || ((Number(r.income_cash) || 0) + (Number(r.income_qris) || 0));
      return [
        r.report_date || '',
        r.branch || '',
        r.shift_name || '',
        r.cashier_name || '',
        r.starting_cash || 0,
        r.income_cash || 0,
        r.income_qris || 0,
        totalOmzet,
        r.expense_amount || 0,
        (r.expense_notes || '').replace(/"/g, '""').replace(/\n/g, ' '),
        r.actual_cash_counted || 0,
        r.cash_difference || 0,
        r.is_archived ? 'Dibatalkan/Arsip' : (r.status || 'Terkirim'),
        (r.notes || '').replace(/"/g, '""').replace(/\n/g, ' ')
      ].map((v) => `"${v}"`).join(",");
    });

    const csvContent = "\uFEFF" + [headers.join(","), ...rows].join("\r\n");
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    const dateLabel = cashierDateFilter ? cashierDateFilter : 'Semua';
    const outletLabel = selectedCashierOutlet !== 'all' ? `_${selectedCashierOutlet.replace(/\s+/g, '_')}` : '';
    link.setAttribute("href", url);
    link.setAttribute("download", `Laporan_Kas_Outlet_${dateLabel}${outletLabel}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  // Handler Penolakan Kasbon oleh Finance
  const handleRejectCashbon = async (item, reason) => {
    if (!reason || !reason.trim()) {
      alert('Harap masukkan alasan penolakan!');
      return;
    }

    try {
      const nowIso = new Date().toISOString();
      const { error } = await supabase
        .from('cashbons')
        .update({
          status: 'Ditolak',
          rejection_reason: reason.trim(),
          approved_by: 'Finance',
          approved_at: nowIso,
        })
        .eq('id', item.id);

      if (typeof window !== 'undefined') {
        try {
          const local = JSON.parse(localStorage.getItem('pwa_cashbons_local') || '[]');
          const idx = local.findIndex((c) => c.id === item.id);
          if (idx >= 0) {
            local[idx] = { ...local[idx], status: 'Ditolak', rejection_reason: reason.trim(), approved_by: 'Finance', approved_at: nowIso };
            localStorage.setItem('pwa_cashbons_local', JSON.stringify(local));
          }
          window.dispatchEvent(new Event('pwa_cashbons_updated'));
        } catch (e) {}
      }

      setCashbonRequests((prev) =>
        prev.map((c) =>
          c.id === item.id ? { ...c, status: 'Ditolak', rejection_reason: reason.trim(), approved_by: 'Finance', approved_at: nowIso } : c
        )
      );

      setRejectCashbonModalData({ open: false, item: null, reason: '' });
      setSalaryMsg({
        type: 'success',
        text: `Kasbon ${item.employee_name} DITOLAK (alasan penolakan terkirim ke staf).`,
      });
      setTimeout(() => setSalaryMsg({ type: '', text: '' }), 4000);
    } catch (err) {
      console.error('Reject cashbon error:', err);
      alert(`Gagal menolak kasbon: ${err.message}`);
    }
  };

  // Handler Simpan Kasbon Manual oleh Finance
  const handleSaveManualCashbon = async (e) => {
    e.preventDefault();
    if (!manualCashbonForm.employee_id) {
      alert('Pilih nama staf terlebih dahulu!');
      return;
    }
    if (!manualCashbonForm.nominal || Number(manualCashbonForm.nominal) <= 0) {
      alert('Masukkan nominal kasbon yang valid!');
      return;
    }

    const emp = employeesList.find((em) => em.id === manualCashbonForm.employee_id);
    const empName = emp?.full_name || 'Staf';
    const branch = emp?.branch || 'LazyBloom';

    const payload = {
      employee_id: manualCashbonForm.employee_id,
      employee_name: empName,
      branch: branch,
      nominal: Number(manualCashbonForm.nominal),
      reason: manualCashbonForm.reason?.trim() || 'Dicatat manual oleh Finance',
      date: manualCashbonForm.date || new Date().toISOString().split('T')[0],
      target_period: manualCashbonForm.target_period || `${salaryMonth} ${salaryYear}`,
      status: 'Disetujui',
      approved_by: 'Finance (Manual)',
      approved_at: new Date().toISOString(),
      created_at: new Date().toISOString(),
    };

    try {
      let savedId = null;
      const { data: inserted, error } = await supabase
        .from('cashbons')
        .insert(payload)
        .select()
        .single();

      if (!error && inserted) {
        savedId = inserted.id;
      } else {
        savedId = `cb-manual-${Date.now()}`;
      }

      const finalItem = { ...payload, id: savedId };

      if (typeof window !== 'undefined') {
        try {
          const local = JSON.parse(localStorage.getItem('pwa_cashbons_local') || '[]');
          local.unshift(finalItem);
          localStorage.setItem('pwa_cashbons_local', JSON.stringify(local));
          window.dispatchEvent(new Event('pwa_cashbons_updated'));
        } catch (e) {}
      }

      setCashbonRequests((prev) => [finalItem, ...prev]);
      setManualCashbonModalOpen(false);
      setManualCashbonForm({
        employee_id: '',
        nominal: 0,
        reason: '',
        target_period: `${salaryMonth} ${salaryYear}`,
        date: new Date().toISOString().split('T')[0],
      });

      setSalaryMsg({
        type: 'success',
        text: `Berhasil mencatat kasbon ${empName} sebesar Rp ${Number(payload.nominal).toLocaleString('id-ID')} untuk periode ${payload.target_period}!`,
      });
      setTimeout(() => setSalaryMsg({ type: '', text: '' }), 4000);
    } catch (err) {
      console.error('Save manual cashbon error:', err);
      alert(`Gagal mencatat kasbon: ${err.message}`);
    }
  };

  // Handler Export CSV Kasbon Karyawan (Nama, Tanggal Cashbon, Outlet, Total Cashbon)
  const handleExportCashbonCSV = () => {
    let filtered = [...cashbonRequests];

    if (selectedOutletCashbon !== 'all') {
      filtered = filtered.filter(
        (c) => (c.branch || '').toLowerCase() === selectedOutletCashbon.toLowerCase()
      );
    }

    if (cashbonStatusFilter === 'pending') {
      filtered = filtered.filter((c) => isPendingCashbon(c.status));
    } else if (cashbonStatusFilter === 'approved') {
      filtered = filtered.filter((c) => isApprovedCashbon(c.status));
    } else if (cashbonStatusFilter === 'paid') {
      filtered = filtered.filter((c) => isPaidCashbon(c.status));
    } else if (cashbonStatusFilter === 'rejected') {
      filtered = filtered.filter((c) => isRejectedCashbon(c.status));
    }

    if (filtered.length === 0) {
      alert('Tidak ada data kasbon yang sesuai untuk diexport.');
      return;
    }

    // Kolom sesuai permintaan user: nama, tanggal cashbon, outlet, total cashbon
    const headers = ['Nama', 'Tanggal Cashbon', 'Outlet', 'Total Cashbon'];

    const rows = filtered.map((c) => {
      let rawDate = c.date || c.created_at || '';
      let dateDisplay = '-';
      if (rawDate) {
        try {
          dateDisplay = formatIndonesianDate(rawDate);
        } catch (e) {
          dateDisplay = String(rawDate).split('T')[0];
        }
      }

      const name = (c.employee_name || '-').replace(/"/g, '""');
      const outlet = (c.branch || '-').replace(/"/g, '""');
      const totalCashbon = Number(c.nominal || 0);

      return [`"${name}"`, `"${dateDisplay}"`, `"${outlet}"`, totalCashbon].join(',');
    });

    const csvContent = '\uFEFF' + [headers.join(','), ...rows].join('\r\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');

    const outletLabel = selectedOutletCashbon !== 'all' ? `_${selectedOutletCashbon.replace(/\s+/g, '_')}` : '_Semua_Outlet';
    const statusLabel = cashbonStatusFilter !== 'all' ? `_${cashbonStatusFilter}` : '';
    const nowStr = getLocalDateString();

    link.setAttribute('href', url);
    link.setAttribute('download', `Laporan_Kasbon${outletLabel}${statusLabel}_${nowStr}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  // =================== HANDLER IZIN & KOREKSI KETERLAMBATAN ===================
  const fetchLeaves = async () => {
    setLoadingLeaves(true);
    try {
      const { data, error } = await supabase
        .from('leaves')
        .select(`*, employees:employee_id (full_name, phone, branch, position)`)
        .order('created_at', { ascending: false });

      if (!error && data) {
        setLeaveRequests(data);
      }
    } catch (e) {
      console.warn('Fetch leaves error in Finance:', e);
    } finally {
      setLoadingLeaves(false);
    }
  };

  const handleRefreshCorrections = async () => {
    setLoadingCorrections(true);
    if (typeof loadLateCorrections === 'function') {
      await loadLateCorrections();
    }
    setLoadingCorrections(false);
  };

  const handleApproveLeave = async (leaveId, staffName) => {
    const res = await approveLeaveRequest(leaveId);
    if (res?.success) {
      setSalaryMsg({ type: 'success', text: `Pengajuan izin ${staffName || ''} berhasil DISETUJUI.` });
      setTimeout(() => setSalaryMsg({ type: '', text: '' }), 4000);
      fetchLeaves();
    } else {
      setSalaryMsg({ type: 'error', text: res?.error || 'Gagal menyetujui izin.' });
      setTimeout(() => setSalaryMsg({ type: '', text: '' }), 4000);
    }
  };

  const handleApproveCorrection = async (correctionId, staffName) => {
    const res = await approveLateCorrection(correctionId, 'Disetujui & Denda Dihapuskan oleh Finance');
    if (res?.success) {
      setSalaryMsg({ type: 'success', text: `Koreksi keterlambatan ${staffName || ''} DISETUJUI. Denda Rp 10.000 telah dibebaskan.` });
      setTimeout(() => setSalaryMsg({ type: '', text: '' }), 4000);
      handleRefreshCorrections();
    } else {
      setSalaryMsg({ type: 'error', text: 'Gagal menyetujui koreksi.' });
      setTimeout(() => setSalaryMsg({ type: '', text: '' }), 4000);
    }
  };

  const handleOpenRejectNoteModal = (type, id, name) => {
    setRejectNoteModal({ open: true, type, id, name, note: '' });
  };

  const handleConfirmRejectNote = async () => {
    const { type, id, name, note } = rejectNoteModal;
    if (!note.trim()) {
      alert('Mohon isi alasan penolakan.');
      return;
    }

    if (type === 'leave') {
      const res = await rejectLeaveRequest(id, note.trim());
      if (res?.success) {
        setSalaryMsg({ type: 'success', text: `Pengajuan izin ${name} ditolak.` });
        setTimeout(() => setSalaryMsg({ type: '', text: '' }), 4000);
        fetchLeaves();
      } else {
        setSalaryMsg({ type: 'error', text: res?.error || 'Gagal menolak izin.' });
        setTimeout(() => setSalaryMsg({ type: '', text: '' }), 4000);
      }
    } else if (type === 'correction') {
      const res = await rejectLateCorrection(id, note.trim());
      if (res?.success) {
        setSalaryMsg({ type: 'success', text: `Koreksi keterlambatan ${name} ditolak.` });
        setTimeout(() => setSalaryMsg({ type: '', text: '' }), 4000);
        handleRefreshCorrections();
      } else {
        setSalaryMsg({ type: 'error', text: 'Gagal menolak koreksi.' });
        setTimeout(() => setSalaryMsg({ type: '', text: '' }), 4000);
      }
    }

    setRejectNoteModal({ open: false, type: '', id: '', name: '', note: '' });
  };

  // Fetch real payslips & employees from Supabase on mount
  const loadInitialData = async () => {
    fetchCashbonRequests();
    fetchLeaves();
    if (typeof loadLateCorrections === 'function') {
      loadLateCorrections();
    }
    try {
        // 1. Muat karyawan (staf aktif)
        const { data: emps } = await supabase
          .from('employees')
          .select('id, full_name, branch, position, role, is_active, status')
          .order('full_name', { ascending: true });
        
        if (emps) {
          // Hanya simpan karyawan yang aktif bekerja
          const activeEmps = emps.filter(
            (e) => e.is_active !== false && e.status !== 'inactive' && e.status !== 'nonaktif'
          );
          setEmployeesList(activeEmps);
        }

        // 2. Muat paket gaji karyawan
        const pkgs = await fetchEmployeeSalaries();
        setEmployeeSalaries(pkgs || {});

        // 3. Muat cache detail 11 komponen payslip
        let detailsMap = {};
        if (typeof window !== 'undefined') {
          try {
            detailsMap = JSON.parse(localStorage.getItem('pwa_payslips_detail') || '{}');
          } catch (e) {}
        }
        try {
          const { data: detailRow } = await supabase
            .from('admin_settings')
            .select('description')
            .eq('role', 'payslips_detail')
            .single();
          if (detailRow && detailRow.description) {
            const remoteDetails = JSON.parse(detailRow.description);
            // Remote details adalah sumber kebenaran data cloud
            detailsMap = { ...detailsMap, ...remoteDetails };
          }
        } catch (e) {}

        // Pembersihan & Deduplikasi Otomatis: Pastikan hanya ada 1 record per karyawan per periode
        const cleanDetailsMap = {};
        const seenEmployeePeriod = new Set();
        // Urutkan key dari yang terbaru berdasarkan created_at
        const sortedEntries = Object.entries(detailsMap).sort(([, a], [, b]) => {
          const timeA = new Date(a.created_at || 0).getTime();
          const timeB = new Date(b.created_at || 0).getTime();
          return timeB - timeA;
        });

        let hadDuplicates = false;
        for (const [key, val] of sortedEntries) {
          const empIdent = (val.employee_id || val.employee_name || '').toLowerCase().trim();
          const periodIdent = (val.period || '').toLowerCase().trim();
          const comboKey = `${empIdent}___${periodIdent}`;
          if (!seenEmployeePeriod.has(comboKey)) {
            seenEmployeePeriod.add(comboKey);
            cleanDetailsMap[key] = val;
          } else {
            hadDuplicates = true;
          }
        }

        detailsMap = cleanDetailsMap;
        if (typeof window !== 'undefined') {
          localStorage.setItem('pwa_payslips_detail', JSON.stringify(cleanDetailsMap));
        }

        if (hadDuplicates) {
          try {
            await supabase.from('admin_settings').update({
              description: JSON.stringify(cleanDetailsMap),
              updated_at: new Date().toISOString(),
            }).eq('role', 'payslips_detail');
          } catch (e) {}
        }

        // Helper deduplikasi list slip gaji
        const deduplicateList = (list) => {
          const seen = new Set();
          const result = [];
          const sorted = [...list].sort((a, b) => {
            const timeA = new Date(a.created_at || 0).getTime();
            const timeB = new Date(b.created_at || 0).getTime();
            return timeB - timeA;
          });
          for (const item of sorted) {
            const empIdent = (item.employee_id || item.employee_name || '').toLowerCase().trim();
            const periodIdent = (item.period || '').toLowerCase().trim();
            const key = `${empIdent}___${periodIdent}`;
            if (!seen.has(key)) {
              seen.add(key);
              result.push(item);
            }
          }
          return result;
        };

        // 4. Muat slip gaji yang pernah dibuat dari Supabase
        const { data, error } = await supabase
          .from('payslips')
          .select('*, employees(full_name, branch)')
          .order('created_at', { ascending: false });

        if (!error && Array.isArray(data)) {
          // DATABASE SUPABASE ADALAH SUMBER KEBENARAN UTAMA (Single Source of Truth):
          // Bersihkan detailsMap dari ID slip 'zombie' yang sudah dihapus di tabel payslips
          const existingSlipIds = new Set(data.map((p) => p.id));
          const cleanDetails = {};
          for (const [id, detail] of Object.entries(detailsMap)) {
            if (existingSlipIds.has(id)) {
              cleanDetails[id] = detail;
            }
          }
          detailsMap = cleanDetails;

          if (typeof window !== 'undefined') {
            if (Object.keys(cleanDetails).length > 0) {
              localStorage.setItem('pwa_payslips_detail', JSON.stringify(cleanDetails));
            } else {
              localStorage.removeItem('pwa_payslips_detail');
            }
          }

          if (data.length > 0) {
            const mapped = data.map((p) => {
              const detail = detailsMap[p.id] || {};
              return {
                id: p.id,
                employee_id: p.employee_id,
                employee_name: p.employees?.full_name || detail.employee_name || 'Staf',
                branch: p.employees?.branch || detail.branch || 'LazyBloom',
                period: p.period,
                master_basic_salary: detail.master_basic_salary ?? detail.basic_salary ?? p.basic_salary ?? 0,
                attended_days: detail.attended_days !== undefined ? detail.attended_days : 26,
                basic_salary: detail.basic_salary ?? p.basic_salary,
                child_allowance: detail.child_allowance ?? 0,
                spouse_allowance: detail.spouse_allowance ?? 0,
                position_allowance: detail.position_allowance ?? 0,
                meal_allowance: detail.meal_allowance ?? p.attendance_allowance ?? 0,
                discipline_allowance: detail.discipline_allowance ?? 0,
                overtime_pay: detail.overtime_pay ?? p.overtime_pay ?? 0,
                plus_day_count: detail.plus_day_count ?? p.plus_day_count ?? 0,
                plus_day_pay: detail.plus_day_pay ?? p.plus_day_pay ?? 0,
                plus_day_note: detail.plus_day_note ?? p.plus_day_note ?? '',
                meal_deduction: detail.meal_deduction ?? 0,
                attendance_deduction: detail.attendance_deduction ?? 0,
                discipline_deduction: detail.discipline_deduction ?? 0,
                cash_bon: detail.cash_bon ?? p.deductions ?? 0,
                net_salary: p.net_salary,
                is_released: p.is_released,
                is_paid: p.is_paid,
                created_at: p.created_at,
              };
            });
            setSalaryList(deduplicateList(mapped));
          } else {
            // Tabel payslips di Supabase kosong: set salaryList kosong & bersihkan cloud backup
            setSalaryList([]);
            try {
              await supabase
                .from('admin_settings')
                .update({ description: '{}', updated_at: new Date().toISOString() })
                .eq('role', 'payslips_detail');
            } catch (e) {}
          }
        } else if (error && Object.keys(detailsMap).length > 0) {
          // Hanya fallback ke cache lokal jika koneksi ke database error (misal offline)
          setSalaryList(deduplicateList(Object.values(detailsMap)));
        }
      } catch (err) {
        console.warn('Fetch salaries error:', err);
      }
    };

  useEffect(() => {
    loadInitialData();

    // Listener sinkronisasi paket gaji otomatis saat diubah di Tabel Editor
    const handlePackageUpdate = () => {
      fetchEmployeeSalaries().then((pkgs) => setEmployeeSalaries(pkgs || {}));
    };
    window.addEventListener('pwa_salary_package_updated', handlePackageUpdate);

    // Listener sinkronisasi penghapusan slip gaji dari Tabel Editor
    const handlePayslipDeleted = (e) => {
      const deletedId = e.detail?.id;
      if (deletedId) {
        setSalaryList((prev) => prev.filter((item) => item.id !== deletedId));
      }
    };
    window.addEventListener('pwa_payslips_deleted', handlePayslipDeleted);

    // Listener sinkronisasi pengajuan kasbon staf
    const handleCashbonUpdate = () => {
      fetchCashbonRequests();
    };
    window.addEventListener('pwa_cashbons_updated', handleCashbonUpdate);

    // Listener sinkronisasi laporan kasir & kas outlet
    const handleCashierReportsUpdate = () => {
      fetchCashierReports();
    };
    window.addEventListener('pwa_outlet_cash_reports_updated', handleCashierReportsUpdate);

    return () => {
      window.removeEventListener('pwa_salary_package_updated', handlePackageUpdate);
      window.removeEventListener('pwa_payslips_deleted', handlePayslipDeleted);
      window.removeEventListener('pwa_cashbons_updated', handleCashbonUpdate);
      window.removeEventListener('pwa_outlet_cash_reports_updated', handleCashierReportsUpdate);
    };
  }, []);

  useEffect(() => {
    if (payrollSubTab === 'revenue') {
      fetchCashierReports();
    } else if (payrollSubTab === 'leaves') {
      fetchLeaves();
    } else if (payrollSubTab === 'corrections') {
      handleRefreshCorrections();
    } else if (payrollSubTab === 'overtime') {
      loadOvertimeRequests?.();
    }
  }, [payrollSubTab, cashierDateFilter]);

  // Helper agregasi uang lembur disetujui berdasarkan rentang cut-off & pencocokan nama case-insensitive
  const calcApprovedOvertimeSum = (otsSource, empId, empName, payday, targetMonth, targetYear) => {
    const cleanName = (empName || '').toLowerCase().trim();
    const targetPeriod = `${targetMonth} ${targetYear}`;
    const dr = getCutoffDateRange(targetMonth, targetYear, payday || 1);

    return (otsSource || [])
      .filter((ot) => {
        const matchEmp =
          (empId && ot.employee_id === empId) ||
          (cleanName && ot.employee_name && ot.employee_name.toLowerCase().trim() === cleanName);
        let matchPeriod = false;
        if (dr) {
          const otD = new Date(ot.date);
          matchPeriod = otD >= new Date(dr.start) && otD <= new Date(dr.end);
        } else {
          matchPeriod = getPeriodFromDate(ot.date) === targetPeriod;
        }
        return matchEmp && matchPeriod && ot.status === 'Disetujui Finance';
      })
      .reduce((sum, item) => sum + (Number(item.nominal) || 0), 0);
  };

  // Helper mencari apakah staf sudah memiliki slip gaji di periode tertentu
  const findExistingSlip = (empId, empName, targetPeriod) => {
    return salaryList.find((slip) => {
      const matchEmp =
        (empId && slip.employee_id && slip.employee_id === empId) ||
        (empName && slip.employee_name && slip.employee_name.toLowerCase().trim() === empName.toLowerCase().trim());
      const matchPeriod = (slip.period || '').toLowerCase().trim() === (targetPeriod || '').toLowerCase().trim();
      return matchEmp && matchPeriod;
    });
  };

  // Helper mengisi form slip gaji: Jika sudah ada slip di bulan tersebut, otomatis beralih ke Mode Edit (Opsi A)
  const populateSalaryForm = async (empName, branch, targetMonth, targetYear) => {
    const staff = employeesList.find((e) => e.full_name === empName);
    const empId = staff?.id || null;
    const targetPeriod = `${targetMonth} ${targetYear}`;
    const existingSlip = findExistingSlip(empId, empName, targetPeriod);

    if (existingSlip) {
      // 1. JIKA SUDAH ADA: Beralih ke Mode Edit (Opsi A: Mencegah Slip Ganda)
      setNewSalary({
        existing_slip_id: existingSlip.id,
        employee_name: existingSlip.employee_name,
        employee_id: existingSlip.employee_id,
        branch: existingSlip.branch || branch,
        period: targetPeriod,
        master_basic_salary: existingSlip.master_basic_salary || existingSlip.basic_salary || 0,
        attended_days: existingSlip.attended_days !== undefined ? existingSlip.attended_days : 26,
        basic_salary: existingSlip.basic_salary ?? 0,
        child_allowance: existingSlip.child_allowance ?? 0,
        spouse_allowance: existingSlip.spouse_allowance ?? 0,
        position_allowance: existingSlip.position_allowance ?? 0,
        meal_allowance: existingSlip.meal_allowance ?? 0,
        discipline_allowance: existingSlip.discipline_allowance ?? 0,
        overtime_pay: existingSlip.overtime_pay ?? 0,
        plus_day_count: existingSlip.plus_day_count ?? 0,
        plus_day_pay: existingSlip.plus_day_pay ?? 0,
        plus_day_note: existingSlip.plus_day_note ?? '',
        meal_deduction: existingSlip.meal_deduction ?? 0,
        attendance_deduction: existingSlip.attendance_deduction ?? 0,
        discipline_deduction: existingSlip.discipline_deduction ?? 0,
        cash_bon: existingSlip.cash_bon ?? 0,
        is_released: existingSlip.is_released ?? true,
      });
      setAutoLateCount(0);
      return true;
    } else {
      // 2. JIKA BELUM ADA: Mode Buat Baru
      // Cek apakah ada slip bulan lalu sebagai acuan otomatis
      const prevPeriod = getPreviousPeriod(targetMonth, targetYear);
      const prevSlip = prevPeriod ? findExistingSlip(empId, empName, prevPeriod) : null;
      const pkg = staff ? (employeeSalaries[staff.id] || employeeSalaries[staff.full_name] || null) : null;

      // Ambil data lembur terbaru dari cloud agar penarikan ke slip gaji selalu akurat
      const latestOts = (await loadOvertimeRequests?.()) || overtimeRequests || [];
      const approvedOtSum = calcApprovedOvertimeSum(
        latestOts,
        staff?.id,
        empName,
        pkg?.payday_date || 1,
        targetMonth,
        targetYear
      );

      // Hitung otomatis denda presensi dan proporsional gaji pokok
      let autoLateFee = 0;
      let lateTimes = 0;
      let workedDays = 0;
      let presentDays = 0;
      let paidLeaveDays = 0;
      if (empId) {
        try {
          const payday = pkg?.payday_date || 1;
            const dr = getCutoffDateRange(targetMonth, targetYear, payday);
            if (dr) {
              const { data: leavesRecords } = await supabase
                .from('leaves')
                .select('start_date, end_date, leave_type')
                .eq('employee_id', empId)
                .eq('status', 'Disetujui');
              
              let approvedLateDates = new Set();
              if (leavesRecords && leavesRecords.length > 0) {
                 const cutStart = new Date(dr.start).getTime();
                 const cutEnd = new Date(dr.end).getTime();
                 leavesRecords.forEach(lv => {
                    if (lv.leave_type === 'Izin Terlambat') {
                       approvedLateDates.add(lv.start_date);
                    }
                    if (['Sakit', 'Izin', 'Cuti'].includes(lv.leave_type)) {
                      const s = new Date(lv.start_date).getTime();
                      const e = new Date(lv.end_date).getTime();
                      for (let d = s; d <= e; d += 86400000) {
                         if (d >= cutStart && d <= cutEnd) {
                            workedDays++;
                            paidLeaveDays++;
                         }
                      }
                    }
                 });
              }

              const { data: attRecords, error } = await supabase
                .from('attendance')
                .select('status, attendance_date')
                .eq('employee_id', empId)
                .gte('attendance_date', dr.start)
                .lte('attendance_date', dr.end);

              if (error) console.error('Supabase attendance err:', error);

              if (attRecords && attRecords.length > 0) {
                presentDays = attRecords.length;
                workedDays += attRecords.length;
                attRecords.forEach((a) => {
                  const isLate = typeof a.status === 'string' && a.status.toLowerCase().includes('terlambat');
                  const isExcused = approvedLateDates.has(a.attendance_date);
                  if (isLate && !isExcused) {
                    lateTimes += 1;
                    autoLateFee += 10000; // Flat 10k per late
                  }
                });
              }
          }
        } catch (e) {
          console.warn('Calculate attendance error:', e);
        }
      }

      setAutoLateCount(lateTimes);
      setAttendanceSummaryText(`Kehadiran: ${presentDays} hari, Izin Berbayar: ${paidLeaveDays} hari. (Total Dihitung: ${workedDays}/26)`);
      
      let masterBasic = (pkg && Number(pkg.basic_salary) > 0)
        ? Number(pkg.basic_salary)
        : Number(prevSlip?.master_basic_salary || prevSlip?.basic_salary || 0);

      // Default hari hadir: ambil dari workedDays jika ada record presensi/izin, jika tidak ada riwayat sama sekali default 26
      const defaultDays = (empId && (presentDays > 0 || paidLeaveDays > 0)) ? workedDays : 26;
      let calculatedBasic = masterBasic;
      if (defaultDays !== 26) {
        calculatedBasic = Math.round((masterBasic / 26) * defaultDays);
      }

      const approvedCashbonSum = (cashbonRequests || [])
        .filter((cb) => {
          const matchEmp = (empId && cb.employee_id === empId) ||
            (cb.employee_name && cb.employee_name.toLowerCase().trim() === empName.toLowerCase().trim());
          const matchPeriod = (cb.target_period || '').toLowerCase().trim() === targetPeriod.toLowerCase().trim();
          return matchEmp && matchPeriod && isApprovedCashbon(cb.status);
        })
        .reduce((sum, item) => sum + (Number(item.nominal) || 0), 0);

      setNewSalary({
        existing_slip_id: null,
        employee_name: empName,
        employee_id: empId,
        branch: staff?.branch || branch,
        period: targetPeriod,
        master_basic_salary: masterBasic,
        attended_days: defaultDays,
        basic_salary: calculatedBasic,
        child_allowance: (pkg && pkg.child_allowance !== undefined) ? pkg.child_allowance : (prevSlip?.child_allowance ?? 0),
        spouse_allowance: (pkg && pkg.spouse_allowance !== undefined) ? pkg.spouse_allowance : (prevSlip?.spouse_allowance ?? 0),
        position_allowance: (pkg && pkg.position_allowance !== undefined) ? pkg.position_allowance : (prevSlip?.position_allowance ?? 0),
        meal_allowance: (pkg && pkg.meal_allowance !== undefined) ? pkg.meal_allowance : (prevSlip?.meal_allowance ?? 0),
        discipline_allowance: (pkg && pkg.discipline_allowance !== undefined) ? pkg.discipline_allowance : (prevSlip?.discipline_allowance ?? 0),
        overtime_pay: approvedOtSum,
        plus_day_count: 0,
        plus_day_pay: 0,
        plus_day_note: '',
        meal_deduction: 0,
        attendance_deduction: 0,
        discipline_deduction: autoLateFee,
        cash_bon: approvedCashbonSum > 0 ? approvedCashbonSum : (prevSlip?.cash_bon ?? 0),
        is_released: true,
      });
      return false;
    }
  };

  // Handler saat outlet di form slip gaji berubah
  const handleBranchChange = (newBranch) => {
    const staffInBranch = employeesList.filter(
      (e) => e.branch && e.branch.toLowerCase() === newBranch.toLowerCase()
    );
    const firstStaff = staffInBranch[0];
    if (firstStaff) {
      populateSalaryForm(firstStaff.full_name, newBranch, salaryMonth, salaryYear);
    } else {
      setNewSalary((prev) => ({
        ...prev,
        existing_slip_id: null,
        branch: newBranch,
        employee_name: '',
        employee_id: null,
        master_basic_salary: 0,
        attended_days: 26,
        basic_salary: 0,
        child_allowance: 0,
        spouse_allowance: 0,
        position_allowance: 0,
        meal_allowance: 0,
        discipline_allowance: 0,
        overtime_pay: 0,
        plus_day_count: 0,
        plus_day_pay: 0,
        plus_day_note: '',
        meal_deduction: 0,
        attendance_deduction: 0,
        discipline_deduction: 0,
        cash_bon: 0,
      }));
      setAutoLateCount(0);
    }
  };


  const handleExportCSV = () => {
    if (salaryList.length === 0) {
      alert("Tidak ada slip gaji untuk diekspor di bulan ini!");
      return;
    }
    
    // Prepare CSV data (selaras 100% dengan struktur Import CSV)
    const headers = [
      "Periode", "Nama Pegawai", "Cabang/Outlet", "Hari Hadir", "Cut-Off (Tgl Gajian)",
      "Gaji Pokok Penuh", "Gaji Pokok Diterima", "Tj. Jabatan", "Tj. Anak", "Tj. Istri", "Uang Makan", "Tj. Kedisiplinan", "Uang Lembur",
      "Jumlah Hari (+Day)", "Insentif Tambahan (+Day)", "Catatan (+Day)",
      "Potongan Kehadiran", "Potongan Disiplin/Lain", "Potongan Uang Makan", "Cash Bon",
      "TAKE HOME PAY"
    ];
    
    const rows = salaryList.map(slip => {
      const pkg = employeeSalaries[slip.employee_id] || employeeSalaries[slip.employee_name] || {};
      const payday = pkg.payday_date || 1;
      
      const totalPendapatan = (slip.basic_salary||0) + (slip.position_allowance||0) + (slip.child_allowance||0) + (slip.spouse_allowance||0) + (slip.meal_allowance||0) + (slip.discipline_allowance||0) + (slip.overtime_pay||0) + (slip.plus_day_pay||0);
      const totalPotongan = (slip.attendance_deduction||0) + (slip.discipline_deduction||0) + (slip.meal_deduction||0) + (slip.cash_bon||0);
      const thp = totalPendapatan - totalPotongan;
      
      return [
        slip.period,
        slip.employee_name,
        slip.branch || "-",
        slip.attended_days !== undefined ? slip.attended_days : 26,
        `Tgl ${payday}`,
        slip.master_basic_salary || slip.basic_salary || 0,
        slip.basic_salary || 0,
        slip.position_allowance || 0,
        slip.child_allowance || 0,
        slip.spouse_allowance || 0,
        slip.meal_allowance || 0,
        slip.discipline_allowance || 0,
        slip.overtime_pay || 0,
        slip.plus_day_count || 0,
        slip.plus_day_pay || 0,
        (slip.plus_day_note || '').replace(/"/g, '""'),
        slip.attendance_deduction || 0,
        slip.discipline_deduction || 0,
        slip.meal_deduction || 0,
        slip.cash_bon || 0,
        thp
      ].map(v => `"${v}"`).join(",");
    });
    
    const csvContent = "\uFEFF" + [headers.join(","), ...rows].join("\r\n");
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.setAttribute("href", url);
    link.setAttribute("download", `Laporan_Gaji_${salaryMonth}_${salaryYear}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  // Unduh Template Spreadsheet CSV Siap Pakai
  const handleDownloadCSVTemplate = () => {
    const templateHeaders = [
      "Periode",
      "Nama Pegawai",
      "Hari Hadir",
      "Gaji Pokok Penuh",
      "Gaji Pokok Diterima",
      "Tj Jabatan",
      "Tj Anak",
      "Tj Istri",
      "Uang Makan",
      "Tj Kedisiplinan",
      "Uang Lembur",
      "Jumlah Hari (+Day)",
      "Insentif Tambahan (+Day)",
      "Catatan (+Day)",
      "Potongan Kehadiran",
      "Potongan Disiplin",
      "Potongan Uang Makan",
      "Cash Bon"
    ];

    const targetPeriod = `${salaryMonth} ${salaryYear}`;
    const sampleStaff = employeesList.length > 0 ? employeesList : [
      { full_name: 'Budi Santoso' },
      { full_name: 'Siti Rahma' },
      { full_name: 'Ahmad Fauzi' },
    ];

    const sampleRows = sampleStaff.map((emp) => {
      const pkg = employeeSalaries[emp.id] || employeeSalaries[emp.full_name] || {};
      const masterBasic = Number(pkg.basic_salary || 2500000);
      return [
        targetPeriod,
        emp.full_name,
        26,
        masterBasic,
        "",
        pkg.position_allowance || 0,
        pkg.child_allowance || 0,
        pkg.spouse_allowance || 0,
        pkg.meal_allowance || 0,
        pkg.discipline_allowance || 0,
        0,
        0,
        0,
        "",
        0,
        0,
        0,
        0
      ].map(v => `"${v}"`).join(",");
    });

    const csvContent = "\uFEFF" + [templateHeaders.join(","), ...sampleRows].join("\r\n");
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.setAttribute("href", url);
    link.setAttribute("download", `Template_Import_Gaji_${salaryMonth}_${salaryYear}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  // Helper parsing angka dari berbagai format spreadsheet (Rp, IDR, kurung akuntansi, titik, koma)
  const parseNumericValue = (val) => {
    if (typeof val === 'number') return isNaN(val) ? 0 : Math.round(val);
    if (!val) return 0;
    let raw = String(val).replace(/\u00A0/g, ' ').trim();
    if (raw === '-' || raw === '') return 0;

    let isNegative = false;
    if ((raw.startsWith('(') && raw.endsWith(')')) || raw.startsWith('-')) {
      isNegative = true;
      raw = raw.replace(/[()]/g, '').replace(/^-/, '').trim();
    }

    let str = raw.replace(/Rp|IDR/gi, '').replace(/,-$/g, '').replace(/\s+/g, '').trim();
    if (str === '-' || str === '') return 0;

    if (str.includes('.') && !str.includes(',')) {
      const parts = str.split('.');
      if (parts.length > 2 || (parts.length === 2 && parts[1].length === 3)) {
        str = str.replace(/\./g, '');
      }
    } else if (str.includes(',') && !str.includes('.')) {
      const parts = str.split(',');
      if (parts.length > 2 || (parts.length === 2 && parts[1].length === 3)) {
        str = str.replace(/,/g, '');
      } else {
        str = str.replace(',', '.');
      }
    } else if (str.includes('.') && str.includes(',')) {
      if (str.lastIndexOf(',') > str.lastIndexOf('.')) {
        str = str.replace(/\./g, '').replace(',', '.');
      } else {
        str = str.replace(/,/g, '');
      }
    }

    const num = parseFloat(str);
    if (isNaN(num)) return 0;
    return isNegative ? -Math.round(num) : Math.round(num);
  };

  const parseDaysValue = (val) => {
    if (typeof val === 'number') return isNaN(val) ? 26 : val;
    const raw = String(val || '').trim();
    if (!raw) return 26;
    const cleaned = raw.replace(/[^0-9.,]/g, '').replace(',', '.');
    const num = parseFloat(cleaned);
    if (isNaN(num)) return 26;
    return Math.max(0, Math.round(num * 10) / 10);
  };

  // Handler saat file CSV dipilih
  const handleFileSelect = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setImportFileName(file.name);

    const reader = new FileReader();
    reader.onload = (event) => {
      try {
        const rawText = event.target?.result;
        if (typeof rawText !== 'string') return;
        const text = rawText.replace(/^\uFEFF/, '');

        const lines = text.split(/\r?\n/).filter((line) => line.trim() !== '');
        if (lines.length < 2) {
          alert('File CSV kosong atau tidak memiliki baris data!');
          return;
        }

        const headerLine = lines[0];
        let delimiter = ',';
        const semicolonCount = (headerLine.match(/;/g) || []).length;
        const commaCount = (headerLine.match(/,/g) || []).length;
        const tabCount = (headerLine.match(/\t/g) || []).length;
        if (tabCount > commaCount && tabCount > semicolonCount) {
          delimiter = '\t';
        } else if (semicolonCount > commaCount) {
          delimiter = ';';
        }

        const parseLine = (line) => {
          const result = [];
          let current = '';
          let inQuotes = false;
          for (let i = 0; i < line.length; i++) {
            const char = line[i];
            if (char === '"') {
              if (inQuotes && line[i + 1] === '"') {
                current += '"';
                i++;
              } else {
                inQuotes = !inQuotes;
              }
            } else if (char === delimiter && !inQuotes) {
              result.push(current.trim());
              current = '';
            } else {
              current += char;
            }
          }
          result.push(current.trim());
          return result;
        };

        const rawHeaders = parseLine(lines[0]);
        const cleanHeaders = rawHeaders.map((h) =>
          h.toLowerCase().replace(/[^a-z0-9]/g, '')
        );

        // Prioritaskan pencocokan persis, lalu parsial sambil mengecualikan kata yang bisa bentrok
        const findColumnIndex = (exactKeywords, partialKeywords = [], excludeKeywords = []) => {
          const exactIdx = cleanHeaders.findIndex((h) => exactKeywords.includes(h));
          if (exactIdx !== -1) return exactIdx;
          return cleanHeaders.findIndex((h) => {
            if (excludeKeywords.some((ex) => h.includes(ex))) return false;
            return partialKeywords.some((k) => h.includes(k));
          });
        };

        const idxPeriod = findColumnIndex(['periode', 'bulan', 'period'], ['periode', 'period']);
        const idxName = findColumnIndex(['namapegawai', 'namakaryawan', 'namastaf', 'nama', 'employee'], ['namapegawai', 'namakaryawan', 'namastaf', 'pegawai', 'karyawan', 'staf'], ['jabatan']);
        const idxDays = findColumnIndex(['harihadir', 'jumlahhadir', 'attendeddays', 'hadir', 'hari', 'days'], ['harihadir', 'jumlahhadir', 'attended'], ['potongan', 'plusday', 'tambahan', 'denda', 'kehadiran', 'day']);
        const idxMasterBasic = findColumnIndex(['gajipokokpenuh', 'gajipokok1bln', 'gajipokok1blnpenuh', 'masterbasicsalary'], ['gajipokokpenuh', 'masterbasic']);
        const idxReceivedBasic = findColumnIndex(['gajipokokditerima', 'basicsalaryreceived'], ['gajipokokditerima']);
        const idxBasicFallback = findColumnIndex(['gajipokok', 'pokok', 'gapok', 'basicsalary'], ['gajipokok', 'gapok', 'basicsalary'], ['penuh', 'diterima', 'potongan']);
        const idxPos = findColumnIndex(['tjjabatan', 'tunjanganjabatan', 'jabatan', 'positionallowance'], ['tjjabatan', 'tunjanganjabatan', 'jabatan', 'position'], ['potongan']);
        const idxChild = findColumnIndex(['tjanak', 'tunjangananak', 'anak', 'childallowance'], ['tjanak', 'tunjangananak', 'anak', 'child'], ['potongan']);
        const idxSpouse = findColumnIndex(['tjistri', 'tunjanganistri', 'istri', 'spouseallowance'], ['tjistri', 'tunjanganistri', 'istri', 'keluarga', 'spouse'], ['potongan']);
        const idxMeal = findColumnIndex(['uangmakan', 'tjmakan', 'tunjanganmakan', 'makan', 'mealallowance', 'attendanceallowance'], ['uangmakan', 'tjmakan', 'tunjanganmakan', 'mealallowance'], ['potongan']);
        const idxDisc = findColumnIndex(['tjkedisiplinan', 'tunjangankedisiplinan', 'tjdisiplin', 'kedisiplinan', 'disciplineallowance'], ['tjkedisiplinan', 'tunjangankedisiplinan', 'tjdisiplin', 'kedisiplinan', 'disciplineallowance'], ['potongan', 'denda']);
        const idxOt = findColumnIndex(['uanglembur', 'lembur', 'overtime', 'overtimepay'], ['uanglembur', 'lembur', 'overtime'], ['potongan']);
        const idxPlusDayCount = findColumnIndex(['jumlahhariday', 'jumlahhariplusday', 'plusdaycount', 'hariday'], ['jumlahhariday', 'jumlahhariplus', 'plusdaycount']);
        const idxPlusDay = findColumnIndex(['insentiftambahanday', 'insentiftambahan', 'totaluangperbantuan', 'plusdaypay', 'insentif', 'plusday', 'tambahan'], ['insentif', 'plusday', 'perbantuan'], ['jumlahhari', 'catatan', 'keterangan', 'note', 'count']);
        const idxPlusDayNote = findColumnIndex(['catatanday', 'catatanplusday', 'keteranganevent', 'plusdaynote'], ['catatanday', 'catatanplusday', 'plusdaynote', 'keteranganevent']);
        const idxAttDed = findColumnIndex(['potongankehadiran', 'potonganhadir', 'attendancededuction'], ['potongankehadiran', 'potonganhadir', 'attendancededuction']);
        const idxDiscDed = findColumnIndex(['potongandisiplin', 'potongandisiplinlain', 'potongankedisiplinan', 'dendapresensi', 'disciplinededuction'], ['potongandisiplin', 'potongankedisiplinan', 'dendapresensi', 'disciplinededuction']);
        const idxMealDed = findColumnIndex(['potonganuangmakan', 'potonganmakan', 'mealdeduction'], ['potonganuangmakan', 'potonganmakan', 'mealdeduction']);
        const idxCashBon = findColumnIndex(['cashbon', 'kasbon', 'potongancashbon', 'potongankasbon', 'deductions'], ['cashbon', 'kasbon', 'deductions']);

        if (idxName === -1) {
          alert('Kolom "Nama Pegawai" tidak ditemukan di file CSV. Harap pastikan header kolom sudah benar atau unduh template CSV.');
          return;
        }

        const parsedRows = [];
        for (let i = 1; i < lines.length; i++) {
          const values = parseLine(lines[i]);
          if (values.length === 0 || (values.length === 1 && !values[0])) continue;

          const rawName = (idxName !== -1 ? values[idxName] : '')?.trim() || '';
          if (!rawName) continue;

          const cleanTarget = rawName.toLowerCase().trim();
          let matchedEmp = employeesList.find(
            (emp) => (emp.full_name || '').toLowerCase().trim() === cleanTarget
          );
          let isAmbiguous = false;
          let ambiguousNames = '';
          if (!matchedEmp) {
            const partialMatches = employeesList.filter((emp) => {
              const cleanEmp = (emp.full_name || '').toLowerCase().trim();
              return cleanEmp && (cleanEmp.includes(cleanTarget) || cleanTarget.includes(cleanEmp));
            });
            if (partialMatches.length === 1) {
              matchedEmp = partialMatches[0];
            } else if (partialMatches.length > 1) {
              isAmbiguous = true;
              ambiguousNames = partialMatches.map((m) => m.full_name).slice(0, 3).join(', ');
            }
          }

          const rowPeriod = (idxPeriod !== -1 && values[idxPeriod]?.trim())
            ? values[idxPeriod].trim()
            : `${salaryMonth} ${salaryYear}`;

          const rawDays = idxDays !== -1 ? values[idxDays]?.trim() : '';
          const attendedDays = parseDaysValue(rawDays);

          const pkgBasic = matchedEmp ? Number(employeeSalaries[matchedEmp.id]?.basic_salary || employeeSalaries[matchedEmp.full_name]?.basic_salary || 0) : 0;
          const rawMasterVal = idxMasterBasic !== -1 && values[idxMasterBasic]?.trim() !== ''
            ? parseNumericValue(values[idxMasterBasic])
            : (idxBasicFallback !== -1 && values[idxBasicFallback]?.trim() !== '' ? parseNumericValue(values[idxBasicFallback]) : null);

          const hasExplicitReceived = idxReceivedBasic !== -1 && values[idxReceivedBasic]?.trim() !== '';
          const explicitReceivedVal = hasExplicitReceived ? parseNumericValue(values[idxReceivedBasic]) : 0;

          let masterBasic = rawMasterVal !== null ? rawMasterVal : pkgBasic;
          let calculatedBasic = 0;

          if (hasExplicitReceived) {
            // Jika kolom "Gaji Pokok Diterima" diisi eksplisit, pakai nilai tersebut langsung tanpa prorata ulang
            calculatedBasic = explicitReceivedVal;
            if (!masterBasic) masterBasic = explicitReceivedVal;
          } else {
            calculatedBasic = attendedDays === 26 ? masterBasic : Math.round((masterBasic / 26) * attendedDays);
          }

          const posAllowance = idxPos !== -1 ? parseNumericValue(values[idxPos]) : 0;
          const childAllowance = idxChild !== -1 ? parseNumericValue(values[idxChild]) : 0;
          const spouseAllowance = idxSpouse !== -1 ? parseNumericValue(values[idxSpouse]) : 0;
          const mealAllowance = idxMeal !== -1 ? parseNumericValue(values[idxMeal]) : 0;
          const discAllowance = idxDisc !== -1 ? parseNumericValue(values[idxDisc]) : 0;
          const overtimePay = idxOt !== -1 ? parseNumericValue(values[idxOt]) : 0;
          const plusDayCount = idxPlusDayCount !== -1 ? parseNumericValue(values[idxPlusDayCount]) : 0;
          const plusDayPay = idxPlusDay !== -1 ? parseNumericValue(values[idxPlusDay]) : 0;
          const plusDayNote = idxPlusDayNote !== -1 ? (values[idxPlusDayNote]?.trim() || '') : '';

          const attDeduction = idxAttDed !== -1 ? parseNumericValue(values[idxAttDed]) : 0;
          const discDeduction = idxDiscDed !== -1 ? parseNumericValue(values[idxDiscDed]) : 0;
          const mealDeduction = idxMealDed !== -1 ? parseNumericValue(values[idxMealDed]) : 0;
          const cashBon = idxCashBon !== -1 ? parseNumericValue(values[idxCashBon]) : 0;

          const totalAllowances = childAllowance + spouseAllowance + posAllowance + mealAllowance + discAllowance + overtimePay + plusDayPay;
          const totalDeductions = attDeduction + discDeduction + mealDeduction + cashBon;
          const netSalary = calculatedBasic + totalAllowances - totalDeductions;

          const existingSlip = matchedEmp ? findExistingSlip(matchedEmp.id, matchedEmp.full_name, rowPeriod) : null;

          const isValid = Boolean(matchedEmp) && !isAmbiguous;
          let validationError = '';
          if (isAmbiguous) {
            validationError = `Nama ambigu (${ambiguousNames})`;
          } else if (!matchedEmp) {
            validationError = `Staf "${rawName}" tidak ditemukan`;
          }

          parsedRows.push({
            employee: matchedEmp || null,
            employee_name: matchedEmp ? matchedEmp.full_name : rawName,
            period: rowPeriod,
            attended_days: attendedDays,
            master_basic_salary: masterBasic,
            basic_salary: calculatedBasic,
            position_allowance: posAllowance,
            child_allowance: childAllowance,
            spouse_allowance: spouseAllowance,
            meal_allowance: mealAllowance,
            discipline_allowance: discAllowance,
            overtime_pay: overtimePay,
            plus_day_count: plusDayCount,
            plus_day_pay: plusDayPay,
            plus_day_note: plusDayNote,
            attendance_deduction: attDeduction,
            discipline_deduction: discDeduction,
            meal_deduction: mealDeduction,
            cash_bon: cashBon,
            total_allowances: totalAllowances,
            total_deductions: totalDeductions,
            net_salary: netSalary,
            isExisting: Boolean(existingSlip),
            existingSlipId: existingSlip?.id || null,
            isValid,
            validationError,
          });
        }

        if (parsedRows.length === 0) {
          alert('Tidak ada baris data gaji yang dapat dibaca dari file CSV.');
          return;
        }

        setImportPreviewRows(parsedRows);
        setIsImportModalOpen(true);
      } catch (err) {
        console.error('Error reading CSV:', err);
        alert(`Gagal membaca file CSV: ${err.message}`);
      } finally {
        if (e.target) e.target.value = '';
      }
    };
    reader.readAsText(file);
  };

  // Simpan data hasil import CSV ke Supabase & persistent detail cache
  const handleConfirmImport = async (validRows) => {
    if (!validRows || validRows.length === 0) return;
    setIsImporting(true);
    let successCount = 0;

    try {
      let savedDetails = {};
      if (typeof window !== 'undefined') {
        try {
          savedDetails = JSON.parse(localStorage.getItem('pwa_payslips_detail') || '{}');
        } catch (e) {}
      }

      try {
        const { data: remoteData } = await supabase
          .from('admin_settings')
          .select('description')
          .eq('role', 'payslips_detail')
          .single();
        if (remoteData?.description) {
          const remoteDetails = JSON.parse(remoteData.description);
          savedDetails = { ...savedDetails, ...remoteDetails };
        }
      } catch (e) {}

      let updatedSalaryList = [...salaryList];

      for (const row of validRows) {
        const emp = row.employee;
        if (!emp || !emp.id) continue;

        const targetPeriod = row.period || `${salaryMonth} ${salaryYear}`;
        const attendedDays = row.attended_days !== undefined ? Number(row.attended_days) : 26;
        const masterBasic = Number(row.master_basic_salary || 0);
        const finalBasic = row.basic_salary !== undefined
          ? Number(row.basic_salary)
          : (attendedDays === 26 ? masterBasic : Math.round((masterBasic / 26) * attendedDays));

        const child = Number(row.child_allowance || 0);
        const spouse = Number(row.spouse_allowance || 0);
        const pos = Number(row.position_allowance || 0);
        const meal = Number(row.meal_allowance || 0);
        const disc = Number(row.discipline_allowance || 0);
        const ot = Number(row.overtime_pay || 0);
        const plusDayCount = Number(row.plus_day_count || 0);
        const plusDay = Number(row.plus_day_pay || 0);
        const plusDayNote = row.plus_day_note || '';

        const attDed = Number(row.attendance_deduction || 0);
        const discDed = Number(row.discipline_deduction || 0);
        const mealDed = Number(row.meal_deduction || 0);
        const cashBon = Number(row.cash_bon || 0);

        const net = (finalBasic + child + spouse + pos + meal + disc + ot + plusDay) -
                    (attDed + discDed + mealDed + cashBon);

        const totalAllowances = child + spouse + pos + disc;
        const totalDeductions = attDed + discDed + mealDed + cashBon;

        const basePayload = {
          employee_id: emp.id,
          period: targetPeriod,
          basic_salary: finalBasic,
          attendance_allowance: meal,
          transport_allowance: totalAllowances,
          overtime_pay: ot,
          deductions: totalDeductions,
          net_salary: net,
          is_released: false,
        };

        const existingSlip = findExistingSlip(emp.id, emp.full_name, targetPeriod);
        let savedId = existingSlip ? existingSlip.id : null;

        if (existingSlip) {
          const { error: updErr } = await supabase
            .from('payslips')
            .update(basePayload)
            .eq('id', existingSlip.id);
          if (updErr) console.warn('Supabase update err on import:', updErr);
          savedId = existingSlip.id;
        } else {
          const { data: inserted, error: insErr } = await supabase
            .from('payslips')
            .insert(basePayload)
            .select('*, employees(full_name, branch)')
            .single();

          if (!insErr && inserted) {
            savedId = inserted.id;
          } else {
            savedId = `imp-${emp.id}-${Date.now()}`;
          }
        }

        if (emp.id && typeof emp.id === 'string' && emp.id.includes('-')) {
          await supabase
            .from('payslips')
            .delete()
            .eq('employee_id', emp.id)
            .eq('period', targetPeriod)
            .neq('id', savedId);
        }

        const item = {
          id: savedId,
          employee_id: emp.id,
          employee_name: emp.full_name,
          branch: emp.branch || 'LazyBloom',
          period: targetPeriod,
          master_basic_salary: masterBasic,
          attended_days: attendedDays,
          basic_salary: finalBasic,
          child_allowance: child,
          spouse_allowance: spouse,
          position_allowance: pos,
          meal_allowance: meal,
          discipline_allowance: disc,
          overtime_pay: ot,
          plus_day_count: plusDayCount,
          plus_day_pay: plusDay,
          plus_day_note: plusDayNote,
          meal_deduction: mealDed,
          attendance_deduction: attDed,
          discipline_deduction: discDed,
          cash_bon: cashBon,
          net_salary: net,
          is_released: false,
          created_at: new Date().toISOString(),
        };

        const targetEmpName = (emp.full_name || '').toLowerCase().trim();
        const pClean = targetPeriod.toLowerCase().trim();
        for (const [k, v] of Object.entries(savedDetails)) {
          const vEmpName = (v.employee_name || '').toLowerCase().trim();
          const vPeriod = (v.period || '').toLowerCase().trim();
          const sameEmp = (v.employee_id && emp.id && v.employee_id === emp.id) || (vEmpName === targetEmpName);
          if (sameEmp && vPeriod === pClean) {
            delete savedDetails[k];
          }
        }
        savedDetails[savedId] = item;

        const existingIdx = updatedSalaryList.findIndex((s) => {
          const sameId = s.id === savedId;
          const sameEmp = (s.employee_id && emp.id && s.employee_id === emp.id) ||
            ((s.employee_name || '').toLowerCase().trim() === targetEmpName);
          const sameP = (s.period || '').toLowerCase().trim() === pClean;
          return sameId || (sameEmp && sameP);
        });

        if (existingIdx >= 0) {
          updatedSalaryList[existingIdx] = item;
        } else {
          updatedSalaryList.unshift(item);
        }

        successCount++;
      }

      if (typeof window !== 'undefined') {
        localStorage.setItem('pwa_payslips_detail', JSON.stringify(savedDetails));
        window.dispatchEvent(new Event('pwa_payslips_detail_updated'));
      }

      await supabase.from('admin_settings').upsert({
        role: 'payslips_detail',
        pin: '000000',
        name: 'Detail Komponen Payslips',
        description: JSON.stringify(savedDetails),
        updated_at: new Date().toISOString(),
      }, { onConflict: 'role' });

      setSalaryList(deduplicateList(updatedSalaryList));
      setSalaryMsg({
        type: 'success',
        text: `Berhasil mengimpor ${successCount} slip gaji dari spreadsheet CSV!`,
      });
      setIsImportModalOpen(false);
      setImportPreviewRows([]);
    } catch (err) {
      console.error('Confirm import error:', err);
      setSalaryMsg({
        type: 'error',
        text: `Gagal mengimpor data slip gaji: ${err.message}`,
      });
    } finally {
      setIsImporting(false);
    }
  };

  // Handler saat nama karyawan di dropdown form slip gaji dipilih

  const handleSelectEmployee = (empName) => {
    populateSalaryForm(empName, newSalary.branch, salaryMonth, salaryYear);
  };

  // Handler untuk menghitung ulang lembur dan denda absen secara manual saat di mode edit
  const handleRecalculateCurrentSlip = async () => {
    if (!newSalary.employee_name || !newSalary.employee_id) {
       alert("Pilih staf terlebih dahulu!");
       return;
    }
    
    setSalaryMsg({ type: '', text: 'Mengkalkulasi ulang...' });
    
    const targetMonth = salaryMonth;
    const targetYear = salaryYear;
    const empName = newSalary.employee_name;
    const empId = newSalary.employee_id;
    const targetPeriod = `${targetMonth} ${targetYear}`;
    
    const staff = employeesList.find((e) => e.id === empId);
    const pkg = staff ? (employeeSalaries[staff.id] || employeeSalaries[staff.full_name] || null) : null;
    
    const latestOts = (await loadOvertimeRequests?.()) || overtimeRequests || [];
    const approvedOtSum = calcApprovedOvertimeSum(
      latestOts,
      staff?.id,
      empName,
      pkg?.payday_date || 1,
      targetMonth,
      targetYear
    );

    let autoLateFee = 0;
    let lateTimes = 0;
    let workedDays = 0;
    let presentDays = 0;
    let paidLeaveDays = 0;
    try {
      const payday = pkg?.payday_date || 1;
      const dr = getCutoffDateRange(targetMonth, targetYear, payday);
      if (dr) {
        const { data: leavesRecords } = await supabase
          .from('leaves')
          .select('start_date, end_date, leave_type')
          .eq('employee_id', empId)
          .eq('status', 'Disetujui');
        
        let approvedLateDates = new Set();
        if (leavesRecords && leavesRecords.length > 0) {
           const cutStart = new Date(dr.start).getTime();
           const cutEnd = new Date(dr.end).getTime();
           leavesRecords.forEach(lv => {
              if (lv.leave_type === 'Izin Terlambat') {
                 approvedLateDates.add(lv.start_date);
              }
              if (['Sakit', 'Izin', 'Cuti'].includes(lv.leave_type)) {
                const s = new Date(lv.start_date).getTime();
                const e = new Date(lv.end_date).getTime();
                for (let d = s; d <= e; d += 86400000) {
                   if (d >= cutStart && d <= cutEnd) {
                      workedDays++;
                   }
                }
              }
           });
        }

        const { data: attRecords, error } = await supabase
          .from('attendance')
          .select('status, attendance_date')
          .eq('employee_id', empId)
          .gte('attendance_date', dr.start)
          .lte('attendance_date', dr.end);
        
        if (error) console.error('Supabase attendance recalc err:', error);

        if (attRecords && attRecords.length > 0) {
          workedDays += attRecords.length;
          attRecords.forEach((a) => {
            const isLate = typeof a.status === 'string' && a.status.toLowerCase().includes('terlambat');
            const isExcused = approvedLateDates.has(a.attendance_date);
            if (isLate && !isExcused) {
              lateTimes += 1;
              autoLateFee += 10000;
            }
          });
        }
      }
    } catch (e) {
      console.warn('Calculate attendance error:', e);
    }
    
    setAutoLateCount(lateTimes);
    
    let masterBasic = Number(pkg?.basic_salary || newSalary.master_basic_salary || newSalary.basic_salary || 0);
    const daysCount = workedDays > 0 ? workedDays : 26;
    let calculatedBasic = masterBasic;
    if (daysCount !== 26) {
       calculatedBasic = Math.round((masterBasic / 26) * daysCount);
    }

    const approvedCashbonSum = (cashbonRequests || [])
      .filter((cb) => {
        const matchEmp = (empId && cb.employee_id === empId) ||
          (cb.employee_name && cb.employee_name.toLowerCase().trim() === empName.toLowerCase().trim());
        const matchPeriod = (cb.target_period || '').toLowerCase().trim() === targetPeriod.toLowerCase().trim();
        return matchEmp && matchPeriod && isApprovedCashbon(cb.status);
      })
      .reduce((sum, item) => sum + (Number(item.nominal) || 0), 0);
    
    setNewSalary(prev => ({
      ...prev,
      master_basic_salary: masterBasic,
      attended_days: daysCount,
      basic_salary: calculatedBasic,
      overtime_pay: approvedOtSum,
      discipline_deduction: autoLateFee,
      ...(approvedCashbonSum > 0 ? { cash_bon: approvedCashbonSum } : {})
    }));
    
    setSalaryMsg({
      type: 'success',
      text: `Scan ulang berhasil! Hadir: ${workedDays} hari. Terlambat: ${lateTimes}x. Lembur Rp ${approvedOtSum.toLocaleString('id-ID')}.${approvedCashbonSum > 0 ? ` Kasbon: Rp ${approvedCashbonSum.toLocaleString('id-ID')}` : ''}`
    });
    setTimeout(() => setSalaryMsg({ type: '', text: '' }), 4000);
  };

  // Handler Salin Gaji dari Bulan Sebelumnya
  const handleCopyPreviousSalary = () => {
    const prevPeriod = getPreviousPeriod(salaryMonth, salaryYear);
    if (!prevPeriod || !newSalary.employee_name) return;
    const prevSlip = findExistingSlip(newSalary.employee_id, newSalary.employee_name, prevPeriod);
    if (!prevSlip) {
      setSalaryMsg({
        type: 'error',
        text: `Tidak ada data slip gaji ${newSalary.employee_name} di periode sebelumnya (${prevPeriod}).`,
      });
      return;
    }
    const copiedMasterBasic = prevSlip.master_basic_salary ?? prevSlip.basic_salary ?? newSalary.master_basic_salary ?? newSalary.basic_salary;
    const currentAttendedDays = newSalary.attended_days !== undefined ? Number(newSalary.attended_days) : 26;
    const calculatedBasic = currentAttendedDays === 26 ? copiedMasterBasic : Math.round((copiedMasterBasic / 26) * currentAttendedDays);

    setNewSalary((prev) => ({
      ...prev,
      master_basic_salary: copiedMasterBasic,
      basic_salary: calculatedBasic,
      child_allowance: prevSlip.child_allowance ?? prev.child_allowance,
      spouse_allowance: prevSlip.spouse_allowance ?? prev.spouse_allowance,
      position_allowance: prevSlip.position_allowance ?? prev.position_allowance,
      meal_allowance: prevSlip.meal_allowance ?? prev.meal_allowance,
      discipline_allowance: prevSlip.discipline_allowance ?? prev.discipline_allowance,
      meal_deduction: prevSlip.meal_deduction ?? prev.meal_deduction,
      attendance_deduction: prevSlip.attendance_deduction ?? prev.attendance_deduction,
      cash_bon: prevSlip.cash_bon ?? 0,
    }));
    setSalaryMsg({
      type: 'success',
      text: `Berhasil menyalin data gaji ${newSalary.employee_name} dari periode ${prevPeriod}!`,
    });
  };

  // Handler Generate Draft Gaji Otomatis untuk Semua Staf Outlet Terpilih
  const handleBulkGenerateSalary = async () => {
    const targetPeriod = `${salaryMonth} ${salaryYear}`;
    const targetBranch = selectedOutletSalary;
    const branchStaff = employeesList.filter(
      (e) => targetBranch === 'all' || e.branch?.toLowerCase() === targetBranch.toLowerCase()
    );

    const ungenerated = branchStaff.filter(
      (emp) =>
        !salaryList.some(
          (s) =>
            (s.employee_id === emp.id || s.employee_name === emp.full_name) &&
            s.period === targetPeriod
        )
    );

    if (ungenerated.length === 0) {
      setSalaryMsg({
        type: 'error',
        text: `Semua staf di ${targetBranch === 'all' ? 'Semua Outlet' : targetBranch} sudah memiliki slip gaji periode ${targetPeriod}.`,
      });
      return;
    }

    if (
      !window.confirm(
        `Generate draf slip gaji otomatis untuk ${ungenerated.length} staf ${
          targetBranch === 'all' ? 'Semua Outlet' : targetBranch
        } periode ${targetPeriod}?`
      )
    ) {
      return;
    }

    setIsBulkGenerating(true);
    setSalaryMsg({ type: '', text: '' });

    try {
      const latestOts = (await loadOvertimeRequests?.()) || overtimeRequests || [];
      const prevPeriod = getPreviousPeriod(salaryMonth, salaryYear);
      let newSlips = [];

      for (const emp of ungenerated) {
        const prevSlip = prevPeriod ? findExistingSlip(emp.id, emp.full_name, prevPeriod) : null;
        const pkg = employeeSalaries[emp.id] || employeeSalaries[emp.full_name] || null;

        const basic = Number(prevSlip?.basic_salary ?? pkg?.basic_salary ?? 2000000);
        const child = Number(prevSlip?.child_allowance ?? pkg?.child_allowance ?? 0);
        const spouse = Number(prevSlip?.spouse_allowance ?? pkg?.spouse_allowance ?? 0);
        const pos = Number(prevSlip?.position_allowance ?? pkg?.position_allowance ?? 0);
        const meal = Number(prevSlip?.meal_allowance ?? pkg?.meal_allowance ?? 0);
        const discAllowance = Number(prevSlip?.discipline_allowance ?? pkg?.discipline_allowance ?? 0);

        const approvedOtSum = calcApprovedOvertimeSum(
          latestOts,
          emp.id,
          emp.full_name,
          pkg?.payday_date || 1,
          salaryMonth,
          salaryYear
        );

        let lateDeduction = 0;
        let workedDays = 0;
        try {
          const payday = pkg?.payday_date || 1;
          const dr = getCutoffDateRange(salaryMonth, salaryYear, payday);
          if (dr && emp.id) {
            const { data: leavesRecords } = await supabase
              .from('leaves')
              .select('start_date, end_date, leave_type')
              .eq('employee_id', emp.id)
              .eq('status', 'Disetujui');
            
            let approvedLateDates = new Set();
            if (leavesRecords && leavesRecords.length > 0) {
               const cutStart = new Date(dr.start).getTime();
               const cutEnd = new Date(dr.end).getTime();
               leavesRecords.forEach(lv => {
                  if (lv.leave_type === 'Izin Terlambat') {
                     approvedLateDates.add(lv.start_date);
                  }
                  if (['Sakit', 'Izin', 'Cuti'].includes(lv.leave_type)) {
                    const s = new Date(lv.start_date).getTime();
                    const e = new Date(lv.end_date).getTime();
                    for (let d = s; d <= e; d += 86400000) {
                       if (d >= cutStart && d <= cutEnd) {
                          workedDays++;
                       }
                    }
                  }
               });
            }

            const { data: attRecords, error } = await supabase
              .from('attendance')
              .select('status, attendance_date')
              .eq('employee_id', emp.id)
              .gte('attendance_date', dr.start)
              .lte('attendance_date', dr.end);
            
            if (error) console.error('Supabase attendance bulk err:', error);

            if (attRecords && attRecords.length > 0) {
              workedDays += attRecords.length;
              attRecords.forEach((a) => {
                const isLate = typeof a.status === 'string' && a.status.toLowerCase().includes('terlambat');
                const isExcused = approvedLateDates.has(a.attendance_date);
                if (isLate && !isExcused) {
                  lateDeduction += 10000;
                }
              });
            }
          }
        } catch (e) {}

        let masterBasic = Number(prevSlip?.master_basic_salary ?? prevSlip?.basic_salary ?? pkg?.basic_salary ?? 2000000);
        const daysCount = workedDays > 0 ? workedDays : 26;
        let calculatedBasic = masterBasic;
        if (daysCount !== 26) {
           calculatedBasic = Math.round((masterBasic / 26) * daysCount);
        }

        const finalBasic = calculatedBasic;

        const approvedCashbonSum = (cashbonRequests || [])
          .filter((cb) => {
            const matchEmp = (emp.id && cb.employee_id === emp.id) ||
              (cb.employee_name && cb.employee_name.toLowerCase().trim() === emp.full_name?.toLowerCase().trim());
            const matchPeriod = (cb.target_period || '').toLowerCase().trim() === targetPeriod.toLowerCase().trim();
            return matchEmp && matchPeriod && isApprovedCashbon(cb.status);
          })
          .reduce((sum, item) => sum + (Number(item.nominal) || 0), 0);

        const totalDeductions = lateDeduction + approvedCashbonSum;
        const net = finalBasic + child + spouse + pos + meal + discAllowance + approvedOtSum - totalDeductions;

        const totalAllowances = child + spouse + pos + discAllowance;
        
        const basePayload = {
          employee_id: emp.id,
          period: targetPeriod,
          basic_salary: finalBasic,
          attendance_allowance: meal,
          transport_allowance: totalAllowances,
          overtime_pay: approvedOtSum,
          deductions: totalDeductions,
          net_salary: net,
          is_released: false, // Draf agar Finance bisa cek & sesuaikan
        };

        const { data: inserted } = await supabase
          .from('payslips')
          .insert(basePayload)
          .select('*, employees(full_name, branch)')
          .single();

        const slipId = inserted?.id || `gen-${emp.id}-${Date.now()}`;
        const item = {
          id: slipId,
          employee_id: emp.id,
          employee_name: emp.full_name,
          branch: emp.branch,
          period: targetPeriod,
          master_basic_salary: masterBasic,
          attended_days: daysCount,
          basic_salary: finalBasic,
          child_allowance: child,
          spouse_allowance: spouse,
          position_allowance: pos,
          meal_allowance: meal,
          discipline_allowance: discAllowance,
          overtime_pay: approvedOtSum,
          plus_day_count: 0,
          plus_day_pay: 0,
          plus_day_note: '',
          meal_deduction: 0,
          attendance_deduction: 0,
          discipline_deduction: lateDeduction,
          cash_bon: approvedCashbonSum,
          net_salary: net,
          is_released: false,
          created_at: inserted?.created_at || new Date().toISOString(),
        };

        newSlips.push(item);

        try {
          let savedDetails = JSON.parse(localStorage.getItem('pwa_payslips_detail') || '{}');
          savedDetails[slipId] = item;
          localStorage.setItem('pwa_payslips_detail', JSON.stringify(savedDetails));
        } catch (e) {}
      }

      if (newSlips.length > 0) {
        setSalaryList((prev) => [...newSlips, ...prev]);
        setSalaryMsg({
          type: 'success',
          text: `⚡ Berhasil membuat ${newSlips.length} draft slip gaji untuk periode ${targetPeriod}!`,
        });
        
        // Sync ke cloud admin_settings
        try {
          const currentDetails = JSON.parse(localStorage.getItem('pwa_payslips_detail') || '{}');
          await supabase.from('admin_settings').update({
            description: JSON.stringify(currentDetails),
            updated_at: new Date().toISOString(),
          }).eq('role', 'payslips_detail');
        } catch(e) {}
      }
    } catch (err) {
      console.error('Bulk generate error:', err);
      setSalaryMsg({ type: 'error', text: `Gagal generate massal: ${err.message}` });
    } finally {
      setIsBulkGenerating(false);
    }
  };

  // Handler Simpan / Perbarui Paket Master Gaji Karyawan
  const handleSaveStaffPackage = async (e) => {
    e.preventDefault();
    if (!editingStaffSalary) return;
    setSavingMaster(true);
    try {
      const empId = editingStaffSalary.id;
      const empName = editingStaffSalary.full_name;

      const updatedMap = {
        ...employeeSalaries,
        [empId]: {
          basic_salary: Number(editingStaffSalary.basic_salary || 0),
          position_allowance: Number(editingStaffSalary.position_allowance || 0),
          meal_allowance: Number(editingStaffSalary.meal_allowance || 0),
          child_allowance: Number(editingStaffSalary.child_allowance || 0),
          spouse_allowance: Number(editingStaffSalary.spouse_allowance || 0),
          discipline_allowance: Number(editingStaffSalary.discipline_allowance || 0),
          payday_date: Number(editingStaffSalary.payday_date) || 1,
        },
        [empName]: {
          basic_salary: Number(editingStaffSalary.basic_salary || 0),
          position_allowance: Number(editingStaffSalary.position_allowance || 0),
          meal_allowance: Number(editingStaffSalary.meal_allowance || 0),
          child_allowance: Number(editingStaffSalary.child_allowance || 0),
          spouse_allowance: Number(editingStaffSalary.spouse_allowance || 0),
          discipline_allowance: Number(editingStaffSalary.discipline_allowance || 0),
          payday_date: Number(editingStaffSalary.payday_date) || 1,
        },
      };

      await saveEmployeeSalaries(updatedMap);
      setEmployeeSalaries(updatedMap);
      setEditingStaffSalary(null);
      setSalaryMsg({
        type: 'success',
        text: `Berhasil memperbarui paket gaji master untuk ${empName}!`,
      });
    } catch (err) {
      console.error('Save staff package error:', err);
      setSalaryMsg({
        type: 'error',
        text: `Gagal menyimpan paket gaji master: ${err.message}`,
      });
    } finally {
      setSavingMaster(false);
    }
  };

  // Handler tombol [Edit] pada kartu slip gaji yang ada di daftar
  const handleEditExistingSlip = (slip) => {
    const parts = (slip.period || '').split(' ');
    if (parts.length === 2) {
      setSalaryMonth(parts[0]);
      setSalaryYear(parts[1]);
    }
    setNewSalary({
      existing_slip_id: slip.id,
      employee_name: slip.employee_name,
      employee_id: slip.employee_id,
      branch: slip.branch,
      period: slip.period,
      master_basic_salary: slip.master_basic_salary || slip.basic_salary || 0,
      attended_days: slip.attended_days !== undefined ? slip.attended_days : 26,
      basic_salary: slip.basic_salary ?? 0,
      child_allowance: slip.child_allowance ?? 0,
      spouse_allowance: slip.spouse_allowance ?? 0,
      position_allowance: slip.position_allowance ?? 0,
      meal_allowance: slip.meal_allowance ?? 0,
      discipline_allowance: slip.discipline_allowance ?? 0,
      overtime_pay: slip.overtime_pay ?? 0,
      plus_day_count: slip.plus_day_count ?? 0,
      plus_day_pay: slip.plus_day_pay ?? 0,
      plus_day_note: slip.plus_day_note ?? '',
      meal_deduction: slip.meal_deduction ?? 0,
      attendance_deduction: slip.attendance_deduction ?? 0,
      discipline_deduction: slip.discipline_deduction ?? 0,
      cash_bon: slip.cash_bon ?? 0,
      is_released: slip.is_released ?? true,
    });
    setIsAddingSalary(true);
    if (typeof window !== 'undefined') {
      window.scrollTo({ top: 300, behavior: 'smooth' });
    }
  };

  // Kalkulasi total pendapatan (7 Komponen Tetap + Lembur + Perbantuan +Day)
  const calculateTotalIncome = (s) => {
    return (
      (Number(s.basic_salary) || 0) +
      (Number(s.child_allowance) || 0) +
      (Number(s.spouse_allowance) || 0) +
      (Number(s.position_allowance) || 0) +
      (Number(s.meal_allowance) || 0) +
      (Number(s.discipline_allowance) || 0) +
      (Number(s.overtime_pay) || 0) +
      (Number(s.plus_day_pay) || 0)
    );
  };

  // Kalkulasi total potongan
  const calculateTotalDeductions = (s) => {
    return (
      (Number(s.meal_deduction) || 0) +
      (Number(s.attendance_deduction) || 0) +
      (Number(s.discipline_deduction) || 0) +
      (Number(s.cash_bon) || 0)
    );
  };

  // Kalkulasi total gaji bersih (Take Home Pay)
  const calculateNetSalary = (s) => {
    return calculateTotalIncome(s) - calculateTotalDeductions(s);
  };

  const handleSaveSalary = async (e) => {
    e.preventDefault();

    // Cari objek karyawan terpilih
    const targetEmployee = employeesList.find(
      (emp) => emp.id === newSalary.employee_id || emp.full_name === newSalary.employee_name
    );

    if (!targetEmployee) {
      setSalaryMsg({ type: 'error', text: 'Pilih nama karyawan terlebih dahulu.' });
      return;
    }

    const net = calculateNetSalary(newSalary);
    const totalDeductions = calculateTotalDeductions(newSalary);
    const totalAllowances =
      Number(newSalary.child_allowance || 0) +
      Number(newSalary.spouse_allowance || 0) +
      Number(newSalary.position_allowance || 0) +
      Number(newSalary.discipline_allowance || 0);

    // Cek apakah mode edit/update atau buat baru (Opsi A: Mencegah Slip Ganda)
    const existingSlip = newSalary.existing_slip_id
      ? salaryList.find((s) => s.id === newSalary.existing_slip_id)
      : findExistingSlip(targetEmployee.id, targetEmployee.full_name, newSalary.period);

    const isUpdate = !!existingSlip;
    let savedId = existingSlip ? existingSlip.id : `sal_${Date.now()}`;
    let remoteCreated = existingSlip?.created_at || null;

    const basePayload = {
      employee_id: targetEmployee.id,
      period: newSalary.period,
      basic_salary: Number(newSalary.basic_salary || 0),
      attendance_allowance: Number(newSalary.meal_allowance || 0),
      transport_allowance: totalAllowances,
      overtime_pay: Number(newSalary.overtime_pay || 0),
      deductions: totalDeductions,
      net_salary: net,
      is_released: Boolean(newSalary.is_released),
    };

    try {
      if (isUpdate) {
        // UPDATE SLIP YANG SUDAH ADA (TIDAK MEMBUAT DUPLIKAT)
        const { error: updErr } = await supabase
          .from('payslips')
          .update(basePayload)
          .eq('id', savedId);

        if (updErr) {
          console.warn('Supabase payslips update error:', updErr);
        }
      } else {
        // INSERT SLIP BARU
        const { data: inserted, error: insertErr } = await supabase
          .from('payslips')
          .insert(basePayload)
          .select('*, employees(full_name, branch)')
          .single();

        if (!insertErr && inserted) {
          savedId = inserted.id;
          remoteCreated = inserted.created_at;
        } else if (insertErr) {
          console.warn('Supabase payslips insert error:', insertErr);
        }
      }

      // Hapus potensi baris duplikat lain di tabel Supabase untuk staf & periode ini
      if (targetEmployee.id && typeof targetEmployee.id === 'string' && targetEmployee.id.includes('-')) {
        await supabase
          .from('payslips')
          .delete()
          .eq('employee_id', targetEmployee.id)
          .eq('period', newSalary.period)
          .neq('id', savedId);
      }
    } catch (err) {
      console.warn('Payslip sync catch error:', err);
    }

    const item = {
      id: savedId,
      employee_id: targetEmployee.id,
      employee_name: targetEmployee.full_name,
      branch: targetEmployee.branch || newSalary.branch,
      period: newSalary.period,
      master_basic_salary: Number(newSalary.master_basic_salary || newSalary.basic_salary || 0),
      attended_days: newSalary.attended_days !== undefined ? Number(newSalary.attended_days) : 26,
      basic_salary: Number(newSalary.basic_salary || 0),
      child_allowance: Number(newSalary.child_allowance || 0),
      spouse_allowance: Number(newSalary.spouse_allowance || 0),
      position_allowance: Number(newSalary.position_allowance || 0),
      meal_allowance: Number(newSalary.meal_allowance || 0),
      discipline_allowance: Number(newSalary.discipline_allowance || 0),
      overtime_pay: Number(newSalary.overtime_pay || 0),
      plus_day_count: Number(newSalary.plus_day_count || 0),
      plus_day_pay: Number(newSalary.plus_day_pay || 0),
      plus_day_note: newSalary.plus_day_note || '',
      meal_deduction: Number(newSalary.meal_deduction || 0),
      attendance_deduction: Number(newSalary.attendance_deduction || 0),
      discipline_deduction: Number(newSalary.discipline_deduction || 0),
      cash_bon: Number(newSalary.cash_bon || 0),
      net_salary: net,
      is_released: Boolean(newSalary.is_released),
      created_at: remoteCreated || new Date().toISOString(),
    };

    // 2. Simpan rincian 11 komponen ke persistent cache (localStorage & cloud admin_settings)
    try {
      let savedDetails = {};
      if (typeof window !== 'undefined') {
        savedDetails = JSON.parse(localStorage.getItem('pwa_payslips_detail') || '{}');
      }

      // Hapus SEMUA key lama di savedDetails untuk karyawan & periode yang sama
      const targetEmpName = (targetEmployee.full_name || '').toLowerCase().trim();
      const targetPeriod = (newSalary.period || '').toLowerCase().trim();

      for (const [k, v] of Object.entries(savedDetails)) {
        const vEmpName = (v.employee_name || '').toLowerCase().trim();
        const vPeriod = (v.period || '').toLowerCase().trim();
        const sameEmp =
          (v.employee_id && targetEmployee.id && v.employee_id === targetEmployee.id) ||
          (vEmpName === targetEmpName);
        const samePeriod = vPeriod === targetPeriod;
        if (sameEmp && samePeriod) {
          delete savedDetails[k];
        }
      }

      // Simpan item tunggal yang valid
      savedDetails[savedId] = item;

      if (typeof window !== 'undefined') {
        localStorage.setItem('pwa_payslips_detail', JSON.stringify(savedDetails));
        window.dispatchEvent(new Event('pwa_payslips_detail_updated'));
      }

      await supabase.from('admin_settings').upsert(
        {
          role: 'payslips_detail',
          pin: '000000',
          name: 'Detail Komponen Payslips',
          description: JSON.stringify(savedDetails),
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'role' }
      );
    } catch (e) {
      console.warn('Save persistent payslip details fallback:', e);
    }

    setSalaryList((prev) => {
      const targetEmpName = (targetEmployee.full_name || '').toLowerCase().trim();
      const targetPeriod = (newSalary.period || '').toLowerCase().trim();

      const filtered = prev.filter((s) => {
        if (s.id === savedId) return false;
        const sEmpName = (s.employee_name || '').toLowerCase().trim();
        const sPeriod = (s.period || '').toLowerCase().trim();
        const sameEmp =
          (s.employee_id && targetEmployee.id && s.employee_id === targetEmployee.id) ||
          (sEmpName === targetEmpName);
        const samePeriod = sPeriod === targetPeriod;
        if (sameEmp && samePeriod) return false;
        return true;
      });
      return [item, ...filtered];
    });
    setIsAddingSalary(false);
    setSalaryMsg({
      type: 'success',
      text: isUpdate
        ? `Slip gaji ${item.employee_name} (${item.period}) berhasil DIPERBARUI (data disinkronkan)!`
        : `Slip gaji ${item.employee_name} (${item.period}) berhasil DITERBITKAN!`,
    });
    setTimeout(() => setSalaryMsg({ type: '', text: '' }), 4000);
  };

  const handleToggleRelease = async (id) => {
    const targetSlip = salaryList.find((s) => s.id === id);
    if (!targetSlip) return;
    const newStatus = !targetSlip.is_released;

    setSalaryList((prev) =>
      prev.map((s) => (s.id === id ? { ...s, is_released: newStatus } : s))
    );

    // 1. Update di persistent cache (localStorage & cloud admin_settings)
    try {
      let savedDetails = {};
      if (typeof window !== 'undefined') {
        savedDetails = JSON.parse(localStorage.getItem('pwa_payslips_detail') || '{}');
      }
      try {
        const { data: remoteRow } = await supabase
          .from('admin_settings')
          .select('description')
          .eq('role', 'payslips_detail')
          .single();
        if (remoteRow && remoteRow.description) {
          savedDetails = { ...savedDetails, ...JSON.parse(remoteRow.description) };
        }
      } catch (e) {}

      // Cari entri yang cocok di savedDetails
      let matchedKey = id;
      if (!savedDetails[id]) {
        const targetEmpName = (targetSlip.employee_name || '').toLowerCase().trim();
        const targetPeriod = (targetSlip.period || '').toLowerCase().trim();
        const foundEntry = Object.entries(savedDetails).find(([, v]) => {
          const vEmpName = (v.employee_name || '').toLowerCase().trim();
          const vPeriod = (v.period || '').toLowerCase().trim();
          const sameEmp =
            (v.employee_id && targetSlip.employee_id && v.employee_id === targetSlip.employee_id) ||
            (vEmpName === targetEmpName);
          const samePeriod = vPeriod === targetPeriod;
          return sameEmp && samePeriod;
        });
        if (foundEntry) matchedKey = foundEntry[0];
      }

      if (savedDetails[matchedKey]) {
        savedDetails[matchedKey].is_released = newStatus;
      } else {
        savedDetails[matchedKey] = {
          ...targetSlip,
          is_released: newStatus,
        };
      }

      if (typeof window !== 'undefined') {
        localStorage.setItem('pwa_payslips_detail', JSON.stringify(savedDetails));
        window.dispatchEvent(new Event('pwa_payslips_detail_updated'));
      }

      await supabase.from('admin_settings').upsert(
        {
          role: 'payslips_detail',
          pin: '000000',
          name: 'Detail Komponen Payslips',
          description: JSON.stringify(savedDetails),
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'role' }
      );
    } catch (e) {
      console.warn('Persistent release toggle error:', e);
    }

    // 2. Update atau Upsert di Supabase tabel payslips resmi
    try {
      const { error: updErr } = await supabase
        .from('payslips')
        .update({ is_released: newStatus })
        .eq('id', id);

      if (updErr && targetSlip.employee_id && typeof targetSlip.employee_id === 'string' && targetSlip.employee_id.includes('-')) {
        await supabase.from('payslips').upsert({
          id: id,
          employee_id: targetSlip.employee_id,
          period: targetSlip.period,
          basic_salary: Number(targetSlip.basic_salary || 0),
          attendance_allowance: Number(targetSlip.meal_allowance || 0),
          transport_allowance: Number(targetSlip.transport_allowance || targetSlip.position_allowance || 0),
          overtime_pay: Number(targetSlip.overtime_pay || 0),
          deductions: Number(targetSlip.deductions || 0),
          net_salary: Number(targetSlip.net_salary || 0),
          is_released: newStatus,
        }, { onConflict: 'id' });
      }
    } catch (e) {
      console.warn('Update payslip release status error:', e);
    }
  };

  const toggleSalaryRelease = handleToggleRelease;

  // Finance Setujui Lembur (Nominal Diinput & Ditentukan oleh Finance)
  const handleApproveOvertimeItem = async (ot, inputNominal = null) => {
    const finalNominal = inputNominal !== null && inputNominal !== undefined && inputNominal !== ''
      ? Number(inputNominal)
      : (ot.nominal > 0 ? Number(ot.nominal) : Number(ot.hours || 1) * 10000);

    setActionLoading(true);
    try {
      await approveOvertimeRequest(ot.id, finalNominal);
      setSalaryMsg({
        type: 'success',
        text: `Lembur ${ot.employee_name} (${ot.hours} Jam - Rp ${finalNominal.toLocaleString('id-ID')}) telah DISETUJUI & otomatis diagregasikan ke slip gaji!`,
      });
      setTimeout(() => setSalaryMsg({ type: '', text: '' }), 4000);
    } catch (err) {
      setSalaryMsg({ type: 'error', text: 'Gagal menyetujui lembur.' });
    } finally {
      setActionLoading(false);
    }
  };

  const handleOpenReject = (ot) => {
    setRejectModal({
      open: true,
      otId: ot.id,
      employeeName: ot.employee_name,
      hours: ot.hours || 1,
      reason: '',
    });
  };

  const handleConfirmReject = async () => {
    if (!rejectModal.reason.trim()) {
      alert('Mohon tuliskan alasan penolakan lembur.');
      return;
    }
    setActionLoading(true);
    try {
      await rejectOvertimeRequest(rejectModal.otId, rejectModal.reason.trim());
      setSalaryMsg({
        type: 'success',
        text: `Pengajuan lembur ${rejectModal.employeeName} ditolak. Alasan dicatat & akan tampil transparan pada slip gaji staf.`,
      });
      setTimeout(() => setSalaryMsg({ type: '', text: '' }), 4000);
      setRejectModal({ open: false, otId: null, employeeName: '', hours: 0, reason: '' });
    } catch (err) {
      setSalaryMsg({ type: 'error', text: 'Gagal menolak lembur.' });
    } finally {
      setActionLoading(false);
    }
  };

  // Handle Hapus Slip Gaji Langsung dari Kelola Gaji
  const handleDeleteSlip = async (slip) => {
    if (
      !window.confirm(
        `Yakin ingin menghapus slip gaji ${slip.employee_name} (${slip.period})? Data akan dihapus permanen dari sistem.`
      )
    ) {
      return;
    }

    try {
      // 1. Hapus dari Supabase tabel payslips
      const { error } = await supabase.from('payslips').delete().eq('id', slip.id);
      if (error) throw error;

      // 2. Hapus dari localStorage
      let currentDetails = {};
      if (typeof window !== 'undefined') {
        try {
          currentDetails = JSON.parse(localStorage.getItem('pwa_payslips_detail') || '{}');
          delete currentDetails[slip.id];
          if (Object.keys(currentDetails).length > 0) {
            localStorage.setItem('pwa_payslips_detail', JSON.stringify(currentDetails));
          } else {
            localStorage.removeItem('pwa_payslips_detail');
          }
        } catch (e) {}
      }

      // 3. Update admin_settings di Supabase
      try {
        await supabase
          .from('admin_settings')
          .update({
            description: JSON.stringify(currentDetails),
            updated_at: new Date().toISOString(),
          })
          .eq('role', 'payslips_detail');
      } catch (e) {}

      // 4. Update state salaryList
      setSalaryList((prev) => prev.filter((s) => s.id !== slip.id));

      // 5. Tampilkan notifikasi
      setSalaryMsg({
        type: 'success',
        text: `Slip gaji ${slip.employee_name} (${slip.period}) berhasil dihapus permanen!`,
      });
      setTimeout(() => setSalaryMsg({ type: '', text: '' }), 4000);

      // 6. Broadcast event
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('pwa_payslips_deleted', { detail: { id: slip.id } }));
      }
    } catch (err) {
      console.error('Delete slip error:', err);
      setSalaryMsg({
        type: 'error',
        text: `Gagal menghapus slip gaji: ${err.message}`,
      });
    }
  };

  return (
    <div className="space-y-4 animate-in fade-in duration-200">
      {/* Header Bar */}
      <div className="bg-white rounded-2xl p-4 border border-slate-200/80 shadow-sm flex items-center justify-between">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onBack}
            className="p-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 shadow-xs transition"
            title="Kembali ke Beranda Staf"
          >
            <ArrowLeft className="w-4 h-4" />
          </button>
          <div>
            <h3 className="text-xs font-black text-slate-900 flex items-center gap-1.5">
              <DollarSign className="w-4 h-4 text-[#2563EB]" />
              <span>Dashboard Admin Finance</span>
              <span className="text-[9px] bg-[#2563EB] text-white px-2 py-0.5 rounded-full font-black">
                Keuangan &amp; Payroll
              </span>
            </h3>
            <p className="text-[10px] text-slate-500">
              Kelola gaji 3 outlet &amp; persetujuan pengajuan lembur staf
            </p>
          </div>
        </div>
      </div>

      <div className="space-y-4">
        {/* Tab Navigation: Scrollable Horizontal Menu */}
        <div className="bg-slate-200/80 p-1.5 rounded-2xl flex items-center gap-1.5 border border-slate-300/60 shadow-inner overflow-x-auto whitespace-nowrap scrollbar-none">
            <button
              type="button"
              onClick={() => setPayrollSubTab('manage')}
              className={`px-4 py-2.5 rounded-xl text-xs font-black transition flex items-center justify-center gap-1.5 shrink-0 cursor-pointer ${
                ['manage', 'master'].includes(payrollSubTab)
                  ? 'bg-white text-[#2563EB] shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Banknote className="w-4 h-4 shrink-0" />
              <span>Gaji</span>
            </button>

            <button
              type="button"
              onClick={() => setPayrollSubTab('overtime')}
              className={`px-3 py-2.5 rounded-xl text-xs font-black transition flex items-center justify-center gap-1.5 relative shrink-0 cursor-pointer ${
                payrollSubTab === 'overtime'
                  ? 'bg-white text-[#2563EB] shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Clock className="w-4 h-4 shrink-0" />
              <span className="truncate">Lembur</span>
              {pendingOvertimes.length > 0 && (
                <span className="bg-rose-500 text-white text-[10px] font-black px-1.5 py-0.2 rounded-full shadow-xs animate-pulse">
                  {pendingOvertimes.length}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => setPayrollSubTab('cashbon')}
              className={`px-3 py-2.5 rounded-xl text-xs font-black transition flex items-center justify-center gap-1.5 relative shrink-0 cursor-pointer ${
                payrollSubTab === 'cashbon'
                  ? 'bg-white text-[#2563EB] shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <CreditCard className="w-4 h-4 shrink-0" />
              <span className="truncate">Kasbon</span>
              {cashbonRequests.filter((c) => isPendingCashbon(c.status)).length > 0 && (
                <span className="bg-rose-500 text-white text-[10px] font-black px-1.5 py-0.2 rounded-full shadow-xs animate-pulse">
                  {cashbonRequests.filter((c) => isPendingCashbon(c.status)).length}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => setPayrollSubTab('revenue')}
              className={`px-3 py-2.5 rounded-xl text-xs font-black transition flex items-center justify-center gap-1.5 shrink-0 cursor-pointer ${
                payrollSubTab === 'revenue'
                  ? 'bg-white text-[#2563EB] shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <DollarSign className="w-4 h-4 shrink-0" />
              <span>Revenue</span>
            </button>

            <button
              type="button"
              onClick={() => setPayrollSubTab('attendance')}
              className={`px-3 py-2.5 rounded-xl text-xs font-black transition flex items-center justify-center gap-1.5 shrink-0 cursor-pointer ${
                payrollSubTab === 'attendance'
                  ? 'bg-white text-[#2563EB] shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <CalendarCheck className="w-4 h-4 shrink-0" />
              <span>Daftar Hadir</span>
            </button>

            <button
              type="button"
              onClick={() => setPayrollSubTab('leaves')}
              className={`px-3 py-2.5 rounded-xl text-xs font-black transition flex items-center justify-center gap-1.5 relative shrink-0 cursor-pointer ${
                payrollSubTab === 'leaves'
                  ? 'bg-white text-[#2563EB] shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <FileText className="w-4 h-4 shrink-0" />
              <span className="truncate">Izin / Cuti / Sakit</span>
              {pendingLeaves.length > 0 && (
                <span className="bg-rose-500 text-white text-[10px] font-black px-1.5 py-0.2 rounded-full shadow-xs animate-pulse">
                  {pendingLeaves.length}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => setPayrollSubTab('corrections')}
              className={`px-3 py-2.5 rounded-xl text-xs font-black transition flex items-center justify-center gap-1.5 relative shrink-0 cursor-pointer ${
                payrollSubTab === 'corrections'
                  ? 'bg-white text-[#EA580C] shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Clock className="w-4 h-4 shrink-0" />
              <span className="truncate">Koreksi Keterlambatan</span>
              {pendingCorrections.length > 0 && (
                <span className="bg-rose-500 text-white text-[10px] font-black px-1.5 py-0.2 rounded-full shadow-xs animate-pulse">
                  {pendingCorrections.length}
                </span>
              )}
            </button>
          </div>

          {/* ================= NESTED TABS UNTUK GAJI ================= */}
          {['manage', 'master'].includes(payrollSubTab) && (
            <div className="bg-white p-1.5 rounded-2xl flex items-center gap-1.5 shadow-sm border border-slate-200 w-full mb-2">
              <button
                type="button"
                onClick={() => setPayrollSubTab('manage')}
                className={`flex-1 py-2 rounded-xl text-[11px] font-bold transition flex items-center justify-center gap-1.5 cursor-pointer ${
                  payrollSubTab === 'manage'
                    ? 'bg-[#2563EB]/10 text-[#2563EB] shadow-xs border border-[#2563EB]/20'
                    : 'text-slate-500 hover:bg-slate-50'
                }`}
              >
                Kelola Slip
              </button>
              <button
                type="button"
                onClick={() => setPayrollSubTab('master')}
                className={`flex-1 py-2 rounded-xl text-[11px] font-bold transition flex items-center justify-center gap-1.5 cursor-pointer ${
                  payrollSubTab === 'master'
                    ? 'bg-[#2563EB]/10 text-[#2563EB] shadow-xs border border-[#2563EB]/20'
                    : 'text-slate-500 hover:bg-slate-50'
                }`}
              >
                Master Data
              </button>
            </div>
          )}

          {/* ================= SUB-TAB: KAS OUTLET & REVENUE ================= */}
          {payrollSubTab === 'revenue' && (() => {
            const filteredCashier = cashierReports.filter((r) => {
              if (selectedCashierOutlet === 'all') return true;
              const dbBranch = (r.branch || '').toLowerCase().replace(/\s/g, '');
              const filterBranch = selectedCashierOutlet.toLowerCase().replace(/\s/g, '');
              return dbBranch.includes(filterBranch);
            });

            const activeCashier = filteredCashier.filter((r) => !r.is_archived);

            const totalOmzet = activeCashier.reduce((sum, r) => sum + (Number(r.total_income) || (Number(r.income_cash) || 0) + (Number(r.income_qris) || 0)), 0);
            const totalCash = activeCashier.reduce((sum, r) => sum + (Number(r.income_cash) || 0), 0);
            const totalQris = activeCashier.reduce((sum, r) => sum + (Number(r.income_qris) || 0), 0);

            return (
              <div className="space-y-3.5 animate-in fade-in duration-200">
                {/* Header Card (Clean & Minimalist) */}
                <div className="bg-white rounded-2xl p-4 border border-slate-200 shadow-xs flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="w-9 h-9 rounded-xl bg-emerald-50 text-emerald-700 flex items-center justify-center shrink-0 border border-emerald-100">
                      <Banknote className="w-5 h-5" />
                    </div>
                    <div className="min-w-0">
                      <h4 className="text-xs sm:text-sm font-black text-slate-900 truncate">
                        Laporan Kasir &amp; Kas Outlet
                      </h4>
                      <p className="text-[10px] font-semibold text-slate-500 mt-0.5">
                        {filteredCashier.length} Laporan Diterima
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => handleExportRevenueCSV(filteredCashier)}
                      disabled={filteredCashier.length === 0}
                      className="p-2 rounded-xl border border-slate-200 hover:bg-slate-50 text-slate-600 hover:text-emerald-700 text-xs font-bold transition flex items-center justify-center cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                      title="Export CSV Laporan Kas Outlet"
                      aria-label="Export CSV"
                    >
                      <Download className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={fetchCashierReports}
                      disabled={loadingCashierReports}
                      className="p-2 rounded-xl border border-slate-200 hover:bg-slate-50 text-slate-600 text-xs font-bold transition flex items-center justify-center cursor-pointer"
                      title="Segarkan data laporan kasir"
                      aria-label="Segarkan Data"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${loadingCashierReports ? 'animate-spin text-emerald-600' : ''}`} />
                    </button>
                  </div>
                </div>

                {/* Filter Date & Outlet Bar */}
                <div className="bg-white rounded-2xl p-3 border border-slate-200 shadow-xs space-y-2.5">
                  {/* Tanggal Selector */}
                  <div className="flex items-center gap-2">
                    <div className="flex-1 flex items-center bg-slate-50 border border-slate-200 rounded-xl px-3 py-1.5 focus-within:border-emerald-500 focus-within:bg-white transition">
                      <Calendar className="w-3.5 h-3.5 text-slate-400 mr-2 shrink-0" />
                      <input
                        type="date"
                        value={cashierDateFilter}
                        onChange={(e) => setCashierDateFilter(e.target.value)}
                        className="w-full bg-transparent text-xs font-bold text-slate-900 focus:outline-none cursor-pointer"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={() => setCashierDateFilter(getLocalDateString())}
                      className="px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold transition cursor-pointer shrink-0"
                    >
                      Hari Ini
                    </button>
                  </div>

                  {/* Outlet Pills */}
                  <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 scrollbar-none text-xs">
                    <button
                      type="button"
                      onClick={() => setSelectedCashierOutlet('all')}
                      className={`px-3 py-1.5 rounded-xl font-bold transition whitespace-nowrap cursor-pointer ${
                        selectedCashierOutlet === 'all'
                          ? 'bg-slate-900 text-white shadow-xs'
                          : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                      }`}
                    >
                      Semua Cabang
                    </button>
                    {safeOutlets.map((o) => (
                      <button
                        key={o.id}
                        type="button"
                        onClick={() => setSelectedCashierOutlet(o.name)}
                        className={`px-3 py-1.5 rounded-xl font-bold transition whitespace-nowrap cursor-pointer ${
                          selectedCashierOutlet.toLowerCase() === o.name.toLowerCase()
                            ? 'bg-emerald-600 text-white shadow-xs'
                            : 'bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                        }`}
                      >
                        {o.name}
                      </button>
                    ))}
                  </div>
                </div>

                {/* KPI Summary 3-Cards Grid */}
                <div className="grid grid-cols-3 gap-2">
                  {/* Omzet Total */}
                  <div className="bg-white rounded-xl p-2.5 sm:p-3 border border-slate-200/90 shadow-2xs space-y-1">
                    <div className="flex items-center justify-between text-slate-500">
                      <span className="text-[10px] font-semibold">Total omset</span>
                      <TrendingUp className="w-3.5 h-3.5 text-emerald-600" />
                    </div>
                    <div className="text-xs sm:text-sm font-black text-slate-900 truncate">
                      {formatRupiah(totalOmzet)}
                    </div>
                  </div>

                  {/* Penjualan Tunai */}
                  <div className="bg-white rounded-xl p-2.5 sm:p-3 border border-slate-200/90 shadow-2xs space-y-1">
                    <div className="flex items-center justify-between text-slate-500">
                      <span className="text-[10px] font-semibold">Tunai</span>
                      <Banknote className="w-3.5 h-3.5 text-emerald-600" />
                    </div>
                    <div className="text-xs sm:text-sm font-black text-emerald-700 truncate">
                      {formatRupiah(totalCash)}
                    </div>
                  </div>

                  {/* Non-Tunai / QRIS */}
                  <div className="bg-white rounded-xl p-2.5 sm:p-3 border border-slate-200/90 shadow-2xs space-y-1">
                    <div className="flex items-center justify-between text-slate-500">
                      <span className="text-[10px] font-semibold">Non-tunai</span>
                      <Wallet className="w-3.5 h-3.5 text-blue-600" />
                    </div>
                    <div className="text-xs sm:text-sm font-black text-blue-700 truncate">
                      {formatRupiah(totalQris)}
                    </div>
                  </div>
                </div>

                {/* List of Cashier Report Accordion Cards */}
                {loadingCashierReports ? (
                  <div className="bg-white rounded-2xl p-8 border border-slate-200 text-center">
                    <RefreshCw className="w-6 h-6 text-emerald-600 animate-spin mx-auto mb-2" />
                    <p className="text-xs text-slate-500 font-medium">Memuat data laporan kasir...</p>
                  </div>
                ) : filteredCashier.length === 0 ? (
                  <div className="bg-white rounded-2xl p-8 border border-slate-200 text-center space-y-2">
                    <div className="w-12 h-12 rounded-2xl bg-emerald-50 text-emerald-600 flex items-center justify-center mx-auto">
                      <Receipt className="w-6 h-6" />
                    </div>
                    <p className="text-xs font-bold text-slate-700">Belum ada laporan kasir untuk tanggal ini</p>
                    <p className="text-[11px] text-slate-400">
                      Laporan yang diinput kasir outlet akan otomatis muncul di sini secara realtime.
                    </p>
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {filteredCashier.map((report) => {
                      const isVerified = (report.status || '').toLowerCase().includes('verifikasi');
                      const diff = Number(report.cash_difference) || 0;
                      const isBalanced = diff === 0;
                      const isShortage = diff < 0;
                      const isExpanded = Boolean(expandedReports[report.id]);

                      return (
                        <div
                          key={report.id}
                          className={`w-full bg-white rounded-xl border border-slate-200/90 shadow-2xs overflow-hidden transition-all ${
                            report.is_archived ? 'opacity-60 grayscale' : ''
                          }`}
                        >
                          {/* Accordion Header / Summary Row */}
                          <button
                            type="button"
                            onClick={() => toggleExpandReport(report.id)}
                            className="w-full p-3.5 flex items-center justify-between gap-3 text-left hover:bg-slate-50/70 transition cursor-pointer select-none"
                          >
                            <div className="flex items-center gap-2.5 min-w-0 flex-1">
                              <span className="px-3 py-1 rounded-lg bg-slate-900 text-white text-xs font-black tracking-wide shrink-0">
                                {report.branch}
                              </span>
                              <div className="flex items-center gap-1.5 text-xs text-slate-600 font-semibold truncate">
                                <Calendar className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                                <span>{report.report_date}</span>
                              </div>
                            </div>

                            <div className="flex items-center gap-2 shrink-0">
                              <span
                                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-bold ${
                                  report.is_archived
                                    ? 'bg-slate-100 text-slate-500 border border-slate-200'
                                    : isVerified
                                    ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                    : 'bg-amber-50 text-amber-700 border border-amber-200'
                                }`}
                              >
                                {report.is_archived ? (
                                  <Archive className="w-3 h-3 text-slate-500" />
                                ) : isVerified ? (
                                  <CheckCircle2 className="w-3 h-3 text-emerald-600" />
                                ) : (
                                  <Clock className="w-3 h-3 text-amber-600" />
                                )}
                                <span>{report.is_archived ? 'Dibatalkan' : isVerified ? 'Diverifikasi' : 'Menunggu'}</span>
                              </span>

                              <div className="p-1 rounded-md text-slate-400">
                                {isExpanded ? (
                                  <ChevronUp className="w-4 h-4 text-slate-700" />
                                ) : (
                                  <ChevronDown className="w-4 h-4 text-slate-400" />
                                )}
                              </div>
                            </div>
                          </button>

                          {/* Accordion Content / Rincian Lengkap */}
                          {isExpanded && (
                            <div className="p-4 pt-3.5 border-t border-slate-100 bg-slate-50/60 space-y-3.5">
                              {/* Info Petugas Kasir & Jam */}
                              <div className="flex items-center justify-between text-xs pb-2 border-b border-slate-200/70 flex-wrap gap-2">
                                <div className="flex items-center gap-2 text-slate-700">
                                  <span className="text-[11px] text-slate-400 font-medium">Kasir Bertugas:</span>
                                  <span className="font-bold text-slate-900">{report.cashier_name}</span>
                                  <span className="px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-800 border border-emerald-200 text-[10px] font-bold">
                                    {report.shift_name}
                                  </span>
                                </div>
                                <div className="text-[11px] text-slate-400 font-mono">
                                  Waktu Input: {report.created_at ? new Date(report.created_at).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }) : '-'} WIB
                                </div>
                              </div>

                              {/* Finansial: Modal Awal, Breakdown Cash & QRIS, Total Omzet */}
                              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                                {/* Modal Awal */}
                                <div className="bg-white p-2.5 rounded-xl border border-slate-200/80 shadow-2xs space-y-0.5">
                                  <span className="text-[9px] font-bold text-slate-400 uppercase tracking-wider block">Modal Awal Laci</span>
                                  <span className="font-mono font-bold text-xs text-slate-800 block">
                                    {formatRupiah(report.starting_cash || 0)}
                                  </span>
                                </div>

                                {/* Penjualan Tunai */}
                                <div className="bg-emerald-50/50 p-2.5 rounded-xl border border-emerald-200/60 shadow-2xs space-y-0.5">
                                  <div className="flex items-center justify-between">
                                    <span className="text-[9px] font-bold text-emerald-700 uppercase tracking-wider block">Penjualan Tunai</span>
                                    <Banknote className="w-3.5 h-3.5 text-emerald-600" />
                                  </div>
                                  <span className="font-mono font-black text-xs text-emerald-800 block">
                                    {formatRupiah(report.income_cash || 0)}
                                  </span>
                                </div>

                                {/* Penjualan Non-Tunai / QRIS */}
                                <div className="bg-blue-50/50 p-2.5 rounded-xl border border-blue-200/60 shadow-2xs space-y-0.5">
                                  <div className="flex items-center justify-between">
                                    <span className="text-[9px] font-bold text-blue-700 uppercase tracking-wider block">Non-Tunai / QRIS</span>
                                    <Wallet className="w-3.5 h-3.5 text-blue-600" />
                                  </div>
                                  <span className="font-mono font-black text-xs text-blue-800 block">
                                    {formatRupiah(report.income_qris || 0)}
                                  </span>
                                </div>

                                {/* Total Omzet */}
                                <div className="bg-slate-900 text-white p-2.5 rounded-xl shadow-2xs space-y-0.5">
                                  <span className="text-[9px] font-bold text-slate-300 uppercase tracking-wider block">Total Omzet</span>
                                  <span className="font-mono font-black text-xs text-white block">
                                    {formatRupiah(report.total_income || (Number(report.income_cash || 0) + Number(report.income_qris || 0)))}
                                  </span>
                                </div>
                              </div>

                              {/* Uang Fisik di Laci & Status Selisih Kas */}
                              <div className="flex items-center justify-between p-2.5 rounded-xl bg-white border border-slate-200/80 gap-2 flex-wrap">
                                <div className="flex items-center gap-2">
                                  <Wallet className="w-4 h-4 text-slate-500 shrink-0" />
                                  <div>
                                    <span className="text-[10px] text-slate-400 block font-medium">Uang Fisik Dihitung di Laci:</span>
                                    <span className="font-mono font-black text-xs text-slate-900">
                                      {formatRupiah(report.actual_cash_counted || 0)}
                                    </span>
                                  </div>
                                </div>

                                <div
                                  className={`px-3 py-1 rounded-xl text-xs font-black flex items-center gap-1.5 ${
                                    isBalanced
                                      ? 'bg-emerald-100 text-emerald-800'
                                      : isShortage
                                      ? 'bg-rose-100 text-rose-800'
                                      : 'bg-blue-100 text-blue-800'
                                  }`}
                                >
                                  {isBalanced ? (
                                    <>
                                      <CheckCircle2 className="w-3.5 h-3.5" />
                                      <span>Kas Sesuai / Pas (Rp 0)</span>
                                    </>
                                  ) : isShortage ? (
                                    <>
                                      <AlertTriangle className="w-3.5 h-3.5" />
                                      <span>Kas Kurang {formatRupiah(Math.abs(diff))}</span>
                                    </>
                                  ) : (
                                    <>
                                      <Check className="w-3.5 h-3.5" />
                                      <span>Kas Lebih +{formatRupiah(diff)}</span>
                                    </>
                                  )}
                                </div>
                              </div>

                              {/* Rincian Nota Belanja Operasional (Petty Cash) */}
                              {(Number(report.expense_amount) > 0 || report.expense_notes) ? (
                                <div className="bg-amber-50/70 border border-amber-200/80 rounded-xl p-3 space-y-1.5">
                                  <div className="flex items-center justify-between text-xs font-bold text-amber-900">
                                    <span className="flex items-center gap-1.5">
                                      <Receipt className="w-3.5 h-3.5 text-amber-700" />
                                      <span>Rincian Nota Belanja Operasional:</span>
                                    </span>
                                    <span className="font-mono font-black text-rose-700">
                                      {formatRupiah(report.expense_amount || 0)}
                                    </span>
                                  </div>
                                  <div className="text-xs font-mono text-amber-900 bg-white/80 p-2.5 rounded-lg border border-amber-200/50 whitespace-pre-line leading-relaxed">
                                    {report.expense_notes || 'Tidak ada keterangan rincian nota belanja.'}
                                  </div>
                                </div>
                              ) : (
                                <div className="text-[11px] text-slate-400 italic bg-white p-2 rounded-xl border border-slate-100 flex items-center gap-1.5">
                                  <Receipt className="w-3.5 h-3.5 text-slate-300" />
                                  <span>Tidak ada pengeluaran operasional toko (Rp 0)</span>
                                </div>
                              )}

                              {/* Catatan Kasir */}
                              {report.notes && (
                                <div className="text-xs text-slate-700 bg-white p-2.5 rounded-xl border border-slate-200/70 space-y-0.5">
                                  <span className="text-[10px] font-bold text-slate-400 block uppercase tracking-wider">Catatan Kasir:</span>
                                  <p className="font-medium text-slate-800">{report.notes}</p>
                                </div>
                              )}

                              {/* Action Toolbar: Verifikasi dan Modal Detail */}
                              <div className="pt-2 border-t border-slate-200/70 flex items-center justify-between gap-2 flex-wrap">
                                <button
                                  type="button"
                                  onClick={() => setSelectedReportDetail(report)}
                                  className="px-3 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold transition flex items-center gap-1.5 cursor-pointer shadow-2xs"
                                >
                                  <Eye className="w-3.5 h-3.5 text-slate-500" />
                                  <span>Lihat Detail Modal</span>
                                </button>

                                <div className="flex items-center gap-2">
                                  {/* Verifikasi Button (Finance) */}
                                  {!report.is_archived && !isVerified ? (
                                    <button
                                      type="button"
                                      disabled={verifyingReportId === report.id}
                                      onClick={() => handleVerifyCashierReport(report)}
                                      className="px-3.5 py-1.5 rounded-xl bg-purple-600 hover:bg-purple-700 text-white text-xs font-bold transition flex items-center gap-1.5 shadow-2xs cursor-pointer disabled:opacity-50"
                                    >
                                      <CheckCircle2 className="w-3.5 h-3.5" />
                                      <span>{verifyingReportId === report.id ? 'Memverifikasi...' : 'Verifikasi Finance'}</span>
                                    </button>
                                  ) : !report.is_archived && isVerified ? (
                                    <span className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-emerald-50 text-emerald-700 border border-emerald-200 text-xs font-bold">
                                      <CheckCircle2 className="w-3.5 h-3.5" />
                                      <span>Terverifikasi</span>
                                    </span>
                                  ) : null}

                                  {/* Arsipkan / Pulihkan Button */}
                                  {!report.is_archived ? (
                                    <button
                                      type="button"
                                      onClick={() => handleArchiveReport(report)}
                                      className="px-3 py-1.5 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-xs font-bold transition flex items-center gap-1.5 shadow-2xs cursor-pointer"
                                      title="Arsipkan / Batalkan laporan ini karena salah input"
                                    >
                                      <Archive className="w-3.5 h-3.5" />
                                      <span>Arsip</span>
                                    </button>
                                  ) : (
                                    <button
                                      type="button"
                                      onClick={() => handleRestoreReport(report)}
                                      className="px-3 py-1.5 rounded-xl bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200 text-xs font-bold transition flex items-center gap-1.5 shadow-2xs cursor-pointer"
                                      title="Pulihkan laporan yang diarsipkan agar kembali aktif di omset"
                                    >
                                      <RotateCcw className="w-3.5 h-3.5" />
                                      <span>Pulihkan Laporan</span>
                                    </button>
                                  )}
                                </div>
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })()}

          {/* ================= SUB-TAB: DAFTAR HADIR (VERIFIKASI CUT-OFF PAYSLIP) ================= */}
          {payrollSubTab === 'attendance' && (
            <FinanceAttendanceAuditTab />
          )}

          {/* ================= SUB-TAB: PERSETUJUAN IZIN, CUTI & SAKIT ================= */}
          {payrollSubTab === 'leaves' && (
            <div className="bg-white rounded-2xl p-4 border border-slate-200 shadow-xs space-y-4 animate-in fade-in duration-200">
              <div className="flex items-center justify-between pb-2 border-b border-slate-100">
                <div>
                  <h3 className="text-xs font-extrabold text-slate-800 flex items-center gap-1.5">
                    <FileText className="w-4 h-4 text-[#2563EB]" />
                    <span>Persetujuan Izin, Cuti &amp; Sakit Staf</span>
                  </h3>
                  <p className="text-[10px] text-slate-500 mt-0.5">
                    Tinjau alasan staf, surat dokter, dan berikan persetujuan resmi.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={fetchLeaves}
                  disabled={loadingLeaves}
                  className="p-1.5 bg-slate-100 hover:bg-slate-200 rounded-xl text-slate-600 transition cursor-pointer"
                  title="Segarkan data izin"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${loadingLeaves ? 'animate-spin text-[#2563EB]' : ''}`} />
                </button>
              </div>

              {/* Filter status izin */}
              <div className="flex items-center gap-1.5 text-xs pb-1">
                {[
                  { id: 'pending', label: 'Menunggu' },
                  { id: 'approved', label: 'Disetujui' },
                  { id: 'rejected', label: 'Ditolak' },
                  { id: 'all', label: 'Semua' },
                ].map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setLeaveFilter(f.id)}
                    className={`px-3 py-1 rounded-xl font-bold transition text-xs cursor-pointer ${
                      leaveFilter === f.id
                        ? 'bg-[#2563EB] text-white shadow-xs'
                        : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>

              {/* List Izin */}
              {loadingLeaves ? (
                <div className="py-12 text-center text-xs text-slate-400 font-semibold flex items-center justify-center gap-2">
                  <RefreshCw className="w-4 h-4 animate-spin text-[#2563EB]" />
                  <span>Memuat pengajuan izin...</span>
                </div>
              ) : filteredLeaves.length === 0 ? (
                <div className="py-10 text-center text-xs text-slate-400">
                  Tidak ada pengajuan izin dalam status ini.
                </div>
              ) : (
                <div className="space-y-4">
                  {Object.entries(groupDataByPeriod(filteredLeaves, 'start_date')).map(([period, items]) => {
                    const isExpanded = !!expandedLeavePeriods[period];
                    return (
                      <div key={period} className="bg-slate-50 border border-slate-200 rounded-2xl overflow-hidden">
                        <button
                          type="button"
                          onClick={() => toggleLeavePeriod(period)}
                          className="w-full p-3.5 bg-slate-100 flex items-center justify-between hover:bg-slate-200 transition cursor-pointer"
                        >
                          <span className="font-extrabold text-slate-800 text-xs">{period} ({items.length})</span>
                          {isExpanded ? <ChevronUp className="w-4 h-4 text-slate-500" /> : <ChevronDown className="w-4 h-4 text-slate-500" />}
                        </button>
                        {isExpanded && (
                          <div className="p-3.5 space-y-3">
                            {items.map((l) => {
                              const staffName = l.employees?.full_name || 'Staf';
                              const branch = l.branch || l.employees?.branch || 'LazyBloom';

                              return (
                                <div
                                  key={l.id}
                                  className="p-3.5 bg-white rounded-2xl border border-slate-200/80 space-y-2.5 shadow-sm"
                                >
                                  <div className="flex items-start justify-between gap-2">
                                    <div>
                                      <span className="text-xs font-extrabold text-slate-900 block">{staffName}</span>
                                      <span className="text-[10px] text-slate-500 font-medium">
                                        {branch} &bull; {l.employees?.position || 'Staff'}
                                      </span>
                                    </div>
                                    <span
                                      className={`px-2.5 py-0.5 rounded-full text-[10px] font-extrabold border ${
                                        l.status === 'Disetujui'
                                          ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
                                          : l.status === 'Ditolak'
                                          ? 'bg-rose-100 text-rose-800 border-rose-300'
                                          : 'bg-amber-100 text-amber-800 border-amber-300'
                                      }`}
                                    >
                                      {l.status}
                                    </span>
                                  </div>

                                  <div className="bg-slate-50/50 p-2.5 rounded-xl border border-slate-100 text-xs space-y-1">
                                    <div className="flex items-center justify-between text-slate-700">
                                      <span className="font-bold text-slate-800">{l.leave_type}</span>
                                      <span className="text-[10px] text-slate-500">
                                        {l.start_date} {l.end_date && l.end_date !== l.start_date ? `s/d ${l.end_date}` : ''}
                                      </span>
                                    </div>
                                    <p className="text-slate-600 text-[11px] leading-relaxed italic">
                                      &ldquo;{l.reason || 'Tidak ada alasan khusus'}&rdquo;
                                    </p>

                                    {/* Tombol Preview Dokumen */}
                                    {l.document_url && (
                                      <div className="pt-1">
                                        <button
                                          type="button"
                                          onClick={() => setPreviewDocUrl(l.document_url)}
                                          className="text-[11px] font-bold text-blue-600 hover:text-blue-800 flex items-center gap-1 cursor-pointer"
                                        >
                                          <Eye className="w-3.5 h-3.5" />
                                          <span>Lihat Lampiran / Surat Dokter</span>
                                        </button>
                                      </div>
                                    )}
                                  </div>

                                  {/* Action Buttons */}
                                  {l.status === 'Menunggu' && (
                                    <div className="flex items-center gap-2 pt-1">
                                      <button
                                        type="button"
                                        onClick={() => handleApproveLeave(l.id, staffName)}
                                        className="flex-1 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold transition flex items-center justify-center gap-1 cursor-pointer shadow-xs"
                                      >
                                        <Check className="w-3.5 h-3.5" />
                                        <span>Setujui Izin</span>
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => handleOpenRejectNoteModal('leave', l.id, staffName)}
                                        className="flex-1 py-2 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 rounded-xl text-xs font-bold transition flex items-center justify-center gap-1 cursor-pointer shadow-xs"
                                      >
                                        <X className="w-3.5 h-3.5" />
                                        <span>Tolak Izin</span>
                                      </button>
                                    </div>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* ================= SUB-TAB: PERSETUJUAN KOREKSI KETERLAMBATAN ================= */}
          {payrollSubTab === 'corrections' && (
            <div className="bg-white rounded-2xl p-4 border border-slate-200 shadow-xs space-y-4 animate-in fade-in duration-200">
              <div className="flex items-center justify-between pb-2 border-b border-slate-100">
                <div>
                  <h3 className="text-xs font-extrabold text-slate-800 flex items-center gap-1.5">
                    <Clock className="w-4 h-4 text-[#EA580C]" />
                    <span>Persetujuan Koreksi Keterlambatan (Bebas Denda)</span>
                  </h3>
                  <p className="text-[10px] text-slate-500 mt-0.5">
                    Tinjau pengajuan koreksi staf untuk membebaskan denda keterlambatan (Rp 10.000).
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleRefreshCorrections}
                  disabled={loadingCorrections}
                  className="p-1.5 bg-slate-100 hover:bg-slate-200 rounded-xl text-slate-600 transition cursor-pointer"
                  title="Segarkan data koreksi"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${loadingCorrections ? 'animate-spin text-[#EA580C]' : ''}`} />
                </button>
              </div>

              {loadingCorrections ? (
                <div className="py-12 text-center text-xs text-slate-400 font-semibold flex items-center justify-center gap-2">
                  <RefreshCw className="w-4 h-4 animate-spin text-[#EA580C]" />
                  <span>Memuat pengajuan koreksi...</span>
                </div>
              ) : (!lateCorrections || lateCorrections.length === 0) ? (
                <div className="py-10 text-center text-xs text-slate-400">
                  Belum ada pengajuan koreksi keterlambatan dari staf.
                </div>
              ) : (
                <div className="space-y-4">
                  {Object.entries(groupDataByPeriod(lateCorrections, 'attendance_date')).map(([period, items]) => {
                    const isExpanded = !!expandedCorrectionPeriods[period];
                    return (
                      <div key={period} className="bg-slate-50 border border-slate-200 rounded-2xl overflow-hidden">
                        <button
                          type="button"
                          onClick={() => toggleCorrectionPeriod(period)}
                          className="w-full p-3.5 bg-slate-100 flex items-center justify-between hover:bg-slate-200 transition cursor-pointer"
                        >
                          <span className="font-extrabold text-slate-800 text-xs">{period} ({items.length})</span>
                          {isExpanded ? <ChevronUp className="w-4 h-4 text-slate-500" /> : <ChevronDown className="w-4 h-4 text-slate-500" />}
                        </button>
                        {isExpanded && (
                          <div className="p-3.5 space-y-3">
                            {items.map((c) => (
                              <div
                                key={c.id}
                                className="p-3.5 bg-white rounded-2xl border border-slate-200/80 space-y-2.5 shadow-sm"
                              >
                                <div className="flex items-start justify-between gap-2">
                                  <div>
                                    <span className="text-xs font-extrabold text-slate-900 block">
                                      {c.employee_name || 'Staf'}
                                    </span>
                                    <span className="text-[10px] text-slate-500 font-medium block">
                                      {c.branch} &bull; Tgl Absen: {c.attendance_date}
                                      {c.created_at && (
                                        <span className="text-slate-400 ml-1">
                                          (Diinput: {formatIndonesianDate(c.created_at)})
                                        </span>
                                      )}
                                    </span>
                                  </div>
                                  <span
                                    className={`px-2.5 py-0.5 rounded-full text-[10px] font-extrabold border ${
                                      c.status === 'approved'
                                        ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
                                        : c.status === 'rejected'
                                        ? 'bg-rose-100 text-rose-800 border-rose-300'
                                        : 'bg-amber-100 text-amber-800 border-amber-300'
                                    }`}
                                  >
                                    {c.status === 'approved'
                                      ? 'Disetujui (Bebas Denda)'
                                      : c.status === 'rejected'
                                      ? 'Ditolak'
                                      : 'Menunggu Persetujuan'}
                                  </span>
                                </div>

                                <div className="bg-slate-50/50 p-2.5 rounded-xl border border-slate-100 text-xs space-y-1">
                                  <div className="flex items-center justify-between text-slate-700">
                                    <span className="font-bold text-rose-600">Denda Asli: Rp 10.000</span>
                                    <span className="text-[10px] text-slate-500">
                                      Masuk: {c.check_in_time ? new Date(c.check_in_time).toLocaleTimeString('id-ID') : '-'}
                                    </span>
                                  </div>
                                  <p className="text-slate-600 text-[11px] leading-relaxed italic">
                                    Alasan Staf: &ldquo;{c.reason || 'Tidak ada alasan khusus'}&rdquo;
                                  </p>
                                  {c.review_notes && (
                                    <p className="text-[10px] text-slate-500 border-t border-slate-100 pt-1 mt-1">
                                      Catatan Keputusan: {c.review_notes}
                                    </p>
                                  )}
                                </div>

                                {/* Action Buttons */}
                                {c.status === 'pending' && (
                                  <div className="flex items-center gap-2 pt-1">
                                    <button
                                      type="button"
                                      onClick={() => handleApproveCorrection(c.id, c.employee_name)}
                                      className="flex-1 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold transition flex items-center justify-center gap-1 cursor-pointer shadow-xs"
                                    >
                                      <Check className="w-3.5 h-3.5" />
                                      <span>Setujui &amp; Hapus Denda</span>
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => handleOpenRejectNoteModal('correction', c.id, c.employee_name)}
                                      className="flex-1 py-2 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 rounded-xl text-xs font-bold transition flex items-center justify-center gap-1 cursor-pointer shadow-xs"
                                    >
                                      <X className="w-3.5 h-3.5" />
                                      <span>Tolak Koreksi</span>
                                    </button>
                                  </div>
                                )}
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* ================= SUB-TAB: PERSETUJUAN LEMBUR ================= */}
          {payrollSubTab === 'overtime' && (
            <div className="space-y-4 animate-in fade-in duration-200">
              {/* Banner Info Kebijakan Lembur */}
              <div className="bg-gradient-to-r from-blue-900 via-indigo-900 to-slate-900 text-white rounded-2xl p-4 shadow-sm border border-blue-800/50 space-y-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2.5">
                    <div className="w-9 h-9 rounded-xl bg-white/10 border border-white/20 flex items-center justify-center text-blue-300">
                      <Clock className="w-5 h-5" />
                    </div>
                    <div>
                      <h4 className="text-xs font-black tracking-wide flex items-center gap-1.5">
                        <span>Pusat Persetujuan Lembur Staf</span>
                        <span className="text-[9px] bg-emerald-500/30 text-emerald-300 border border-emerald-400/30 font-black px-2 py-0.5 rounded-full">
                          Nominal Diinput Finance
                        </span>
                      </h4>
                      <p className="text-[10px] text-blue-200">
                        Staf &amp; Leader mengajukan lembur, Finance mengambil keputusan resmi
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="text-[10px] font-black bg-white/10 px-2.5 py-1 rounded-full border border-white/20 text-blue-100">
                      {pendingOvertimes.length} Menunggu
                    </span>
                    <button
                      type="button"
                      onClick={handleRefreshOvertimes}
                      disabled={isRefreshing}
                      className="px-2 py-1 bg-white/10 hover:bg-white/20 text-white text-[10px] font-black rounded-full border border-white/20 flex items-center gap-1 shadow-xs transition cursor-pointer disabled:opacity-50"
                      title="Muat ulang data lembur"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
                    </button>
                  </div>
                </div>
              </div>

              {/* Section 1: Antrean Pengajuan yang Menunggu Persetujuan */}
              <div className="bg-white rounded-2xl p-4 border border-slate-200/80 shadow-sm space-y-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <div className="w-8 h-8 rounded-xl bg-orange-50 border border-orange-200 flex items-center justify-center text-[#F97316]">
                      <Clock className="w-4 h-4" />
                    </div>
                    <div>
                      <h4 className="text-xs font-black text-slate-900 flex items-center gap-1.5">
                        <span>Menunggu Keputusan Finance</span>
                        {pendingOvertimes.length > 0 && (
                          <span className="text-[9px] bg-rose-100 text-rose-800 font-black px-2 py-0.5 rounded-full">
                            Perlu Tindakan
                          </span>
                        )}
                      </h4>
                      <p className="text-[10px] text-slate-500">
                        Tinjau jam lembur dan tentukan persetujuan
                      </p>
                    </div>
                  </div>
                  <span className="text-xs font-black bg-orange-100 text-orange-800 px-2.5 py-1 rounded-full border border-orange-200">
                    {pendingOvertimes.length} Pengajuan
                  </span>
                </div>

                {pendingOvertimes.length === 0 ? (
                  <div className="py-8 text-center bg-slate-50 border border-slate-200/80 rounded-2xl space-y-2">
                    <div className="w-10 h-10 rounded-full bg-emerald-50 border border-emerald-200 flex items-center justify-center mx-auto text-emerald-600">
                      <CheckCircle2 className="w-5 h-5" />
                    </div>
                    <p className="text-xs font-black text-slate-800">Semua Pengajuan Telah Diproses</p>
                    <p className="text-[10px] text-slate-400 max-w-xs mx-auto">
                      Tidak ada pengajuan lembur yang menunggu persetujuan dari Leader saat ini.
                    </p>
                  </div>
                ) : (
                  <div className="space-y-3">
                    {pendingOvertimes.map((ot) => {
                      const currentNominal = otNominals[ot.id] !== undefined
                        ? otNominals[ot.id]
                        : (ot.nominal > 0 ? ot.nominal : Number(ot.hours || 1) * 10000);

                      return (
                        <div
                          key={ot.id}
                          className="p-3.5 bg-slate-50 border border-slate-200/80 rounded-2xl hover:border-blue-200 transition space-y-3"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="text-xs font-black text-slate-900">{ot.employee_name}</span>
                              <span className="text-[9px] font-bold px-2 py-0.5 rounded-md bg-blue-100 text-blue-800 border border-blue-200">
                                {ot.branch}
                              </span>
                              {ot.position && (
                                <span className="text-[9px] font-bold px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 border border-slate-200">
                                  {ot.position}
                                </span>
                              )}
                              <span className="text-[10px] text-slate-600 font-semibold">• Tgl Lembur: {ot.date}</span>
                              {ot.created_at && (
                                <span className="text-[9px] text-slate-400">
                                  (Diinput: {formatIndonesianDate(ot.created_at)})
                                </span>
                              )}
                            </div>
                            <span className="text-[9px] font-black bg-orange-100 text-orange-800 px-2 py-0.5 rounded-full border border-orange-200">
                              Menunggu Keputusan
                            </span>
                          </div>

                          <div className="bg-white p-3.5 rounded-xl border border-slate-200/70 space-y-2.5">
                            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                              <div>
                                <span className="text-[10px] text-slate-400 block font-medium uppercase tracking-wider">Durasi Lembur:</span>
                                <span className="text-xs font-black text-slate-800">
                                  {ot.hours} Jam ({ot.position || 'Staff'})
                                </span>
                              </div>

                              <div className="w-full sm:w-60">
                                <label className="text-[10px] font-bold text-slate-700 block mb-1 flex items-center justify-between">
                                  <span>Nominal Uang Lembur:</span>
                                  <span className="text-[9px] text-[#2563EB] font-bold">Input oleh Finance</span>
                                </label>
                                <div className="relative">
                                  <span className="absolute left-3 top-1/2 -translate-y-1/2 text-xs font-black text-slate-400">Rp</span>
                                  <input
                                    type="number"
                                    min="0"
                                    step="5000"
                                    value={currentNominal}
                                    onChange={(e) => setOtNominals({ ...otNominals, [ot.id]: e.target.value })}
                                    className="w-full bg-slate-50 border border-slate-300 rounded-xl pl-9 pr-3 py-1.5 text-xs font-black text-emerald-700 focus:outline-none focus:ring-2 focus:ring-emerald-500/40 focus:bg-white"
                                    placeholder="Contoh: 30000"
                                  />
                                </div>
                              </div>
                            </div>

                            <div className="pt-2 border-t border-slate-100 text-[11px] text-slate-600">
                              <span className="font-bold text-slate-700">Tugas / Catatan Leader: </span>
                              <span className="italic">&ldquo;{ot.reason}&rdquo;</span>
                            </div>
                          </div>

                          <div className="flex items-center gap-2 pt-1">
                            <button
                              type="button"
                              disabled={actionLoading}
                              onClick={() => handleApproveOvertimeItem(ot, currentNominal)}
                              className="flex-1 py-2.5 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-black rounded-xl shadow-xs flex items-center justify-center gap-1.5 transition cursor-pointer active:scale-98"
                            >
                              <CheckCircle2 className="w-4 h-4" />
                              <span>Setujui (Rp {Number(currentNominal || 0).toLocaleString('id-ID')})</span>
                            </button>

                            <button
                              type="button"
                              disabled={actionLoading}
                              onClick={() => handleOpenReject(ot)}
                              className="py-2.5 px-4 bg-rose-50 hover:bg-rose-100 disabled:opacity-50 text-rose-700 border border-rose-200 text-xs font-bold rounded-xl flex items-center justify-center gap-1.5 transition cursor-pointer"
                            >
                              <XCircle className="w-4 h-4" />
                              <span>Tolak</span>
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Section 2: Riwayat Keputusan Lembur (ACC & Ditolak) */}
              <div className="bg-white rounded-2xl p-4 border border-slate-200/80 shadow-sm space-y-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <div className="w-8 h-8 rounded-xl bg-slate-100 border border-slate-200 flex items-center justify-center text-slate-600">
                      <FileText className="w-4 h-4" />
                    </div>
                    <div>
                      <h4 className="text-xs font-black text-slate-900">
                        Riwayat Keputusan Lembur
                      </h4>
                      <p className="text-[10px] text-slate-500">
                        Arsip keputusan lembur yang telah disetujui atau ditolak Finance
                      </p>
                    </div>
                  </div>
                  <span className="text-[10px] font-black bg-slate-100 text-slate-700 px-2.5 py-1 rounded-full border border-slate-200">
                    {processedOvertimes.length} Selesai
                  </span>
                </div>

                {processedOvertimes.length === 0 ? (
                  <div className="py-6 text-center text-xs text-slate-400 italic">
                    Belum ada riwayat keputusan lembur yang tersimpan.
                  </div>
                ) : (
                  <div className="space-y-3">
                    {(() => {
                      const groupedOt = processedOvertimes.reduce((acc, ot) => {
                        const dateObj = new Date(ot.date);
                        const monthName = dateObj.toLocaleString('id-ID', { month: 'long', year: 'numeric' });
                        const period = isNaN(dateObj.getTime()) ? 'Periode Lainnya' : monthName;
                        if (!acc[period]) acc[period] = [];
                        acc[period].push(ot);
                        return acc;
                      }, {});

                      // Sort descending by date
                      const sortedPeriods = Object.entries(groupedOt).sort((a, b) => {
                        if (a[0] === 'Periode Lainnya') return 1;
                        if (b[0] === 'Periode Lainnya') return -1;
                        const dateA = new Date(a[1][0].date).getTime();
                        const dateB = new Date(b[1][0].date).getTime();
                        return dateB - dateA;
                      });

                      return sortedPeriods.map(([period, ots]) => {
                        const isExpanded = !!expandedOtHistoryPeriods[period];
                        return (
                          <div key={period} className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
                            <button
                              type="button"
                              onClick={() => setExpandedOtHistoryPeriods(prev => ({ ...prev, [period]: !isExpanded }))}
                              className="w-full px-4 py-3 bg-slate-50 flex items-center justify-between hover:bg-slate-100 transition cursor-pointer"
                            >
                              <div className="flex items-center gap-2">
                                <div className="w-8 h-8 rounded-full bg-indigo-100 text-indigo-700 flex items-center justify-center">
                                  <Calendar className="w-4 h-4" />
                                </div>
                                <div className="text-left">
                                  <h4 className="text-xs font-black text-slate-900">{period}</h4>
                                  <p className="text-[10px] font-medium text-slate-500">{ots.length} Keputusan Lembur</p>
                                </div>
                              </div>
                              {isExpanded ? (
                                <ChevronUp className="w-4 h-4 text-slate-400" />
                              ) : (
                                <ChevronDown className="w-4 h-4 text-slate-400" />
                              )}
                            </button>

                            {isExpanded && (
                              <div className="p-3 bg-white space-y-2 border-t border-slate-100">
                                {ots.map((ot) => {
                                  const isApproved = ot.status === 'Disetujui Finance';
                                  return (
                                    <div
                                      key={ot.id}
                                      className="p-3 bg-slate-50 border border-slate-200/80 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
                                    >
                                      <div className="space-y-1">
                                        <div className="flex flex-wrap items-center gap-2">
                                          <span className="text-xs font-black text-slate-900">{ot.employee_name}</span>
                                          <span className="text-[9px] font-bold px-2 py-0.5 rounded-md bg-blue-100 text-blue-800">
                                            {ot.branch}
                                          </span>
                                          <span className="text-[10px] text-slate-500 font-medium">• {ot.date}</span>
                                          {ot.created_at && (
                                            <span className="text-[9px] text-slate-400">
                                              (Diinput: {formatIndonesianDate(ot.created_at)})
                                            </span>
                                          )}
                                          <span
                                            className={`text-[9px] font-black px-2 py-0.5 rounded-full border ${
                                              isApproved
                                                ? 'bg-emerald-100 text-emerald-800 border-emerald-200'
                                                : 'bg-rose-100 text-rose-800 border-rose-200'
                                            }`}
                                          >
                                            {isApproved ? 'Disetujui Finance' : 'Ditolak Finance'}
                                          </span>
                                        </div>
                                        <p className="text-[11px] text-slate-600">
                                          Durasi: <strong className="text-slate-900">{ot.hours} Jam</strong> • Tugas: <span className="italic">{ot.reason}</span>
                                        </p>
                                        {!isApproved && ot.rejection_reason && (
                                          <p className="text-[11px] text-rose-700 bg-rose-50 border border-rose-200 p-2 rounded-lg font-medium">
                                            <strong>Alasan Penolakan: </strong>
                                            &ldquo;{ot.rejection_reason}&rdquo; <span className="text-[10px] text-rose-500 block sm:inline sm:ml-1">• Tampil di slip gaji staf</span>
                                          </p>
                                        )}
                                      </div>

                                      <div className="text-right shrink-0">
                                        {isApproved ? (
                                          <div>
                                            <span className="text-[10px] text-slate-400 block font-medium">Uang Lembur:</span>
                                            <span className="text-xs font-black text-emerald-600">
                                              +Rp {Number(ot.nominal || (ot.hours * (ot.hourly_rate || getOvertimeRateByPosition(ot.position)))).toLocaleString('id-ID')}
                                            </span>
                                            <span className="text-[9px] text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-md block mt-1">
                                              Masuk Slip Gaji
                                            </span>
                                          </div>
                                        ) : (
                                          <div>
                                            <span className="text-[10px] text-rose-500 block font-bold">Lembur Dibatalkan</span>
                                            <span className="text-xs font-black text-slate-400">Rp 0</span>
                                          </div>
                                        )}
                                      </div>
                                    </div>
                                  );
                                })}
                              </div>
                            )}
                          </div>
                        );
                      });
                    })()}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* ================= SUB-TAB: KELOLA KASBON STAF ================= */}
          {payrollSubTab === 'cashbon' && (
            <div className="space-y-4 animate-in fade-in duration-200">
              {/* Header Banner Kasbon */}
              <div className="bg-gradient-to-r from-indigo-900 via-purple-900 to-slate-900 text-white rounded-2xl p-4 shadow-sm border border-indigo-800/50 space-y-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2.5">
                    <div className="w-9 h-9 rounded-xl bg-white/10 border border-white/20 flex items-center justify-center text-indigo-300">
                      <CreditCard className="w-5 h-5" />
                    </div>
                    <div>
                      <h3 className="font-black text-sm text-white">
                        Kelola &amp; Persetujuan Kasbon Staf
                      </h3>
                      <p className="text-[10px] text-indigo-200">
                        Persetujuan pinjaman kas advance dan pemotongan otomatis pada slip gaji
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 flex-wrap">
                    <button
                      type="button"
                      onClick={handleExportCashbonCSV}
                      className="px-3 py-1.5 bg-white/10 hover:bg-white/20 border border-white/20 text-white text-[10px] font-bold rounded-xl flex items-center gap-1.5 transition cursor-pointer"
                      title="Export data kasbon ke CSV / Excel"
                    >
                      <Download className="w-3.5 h-3.5 text-indigo-300" />
                      <span>Export Kasbon</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setManualCashbonModalOpen(true)}
                      className="px-3 py-1.5 bg-gradient-to-r from-emerald-500 to-teal-600 hover:from-emerald-600 hover:to-teal-700 text-white text-[10px] font-black rounded-xl flex items-center gap-1.5 shadow-xs transition cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>+ Catat Kasbon Manual</span>
                    </button>
                    <button
                      type="button"
                      onClick={fetchCashbonRequests}
                      disabled={isLoadingCashbons}
                      className="px-2.5 py-1.5 bg-white/10 hover:bg-white/20 text-white text-[10px] font-bold rounded-xl flex items-center gap-1 transition cursor-pointer disabled:opacity-50"
                      title="Segarkan data kasbon"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${isLoadingCashbons ? 'animate-spin' : ''}`} />
                    </button>
                  </div>
                </div>

                {/* Metrik Ringkasan Kasbon */}
                {(() => {
                  const pending = cashbonRequests.filter((c) => isPendingCashbon(c.status));
                  const approved = cashbonRequests.filter((c) => isApprovedCashbon(c.status));
                  const currentPeriodStr = `${salaryMonth} ${salaryYear}`.toLowerCase().trim();
                  const approvedThisMonth = approved.filter(
                    (c) => (c.target_period || '').toLowerCase().trim() === currentPeriodStr
                  );

                  const sumPending = pending.reduce((sum, c) => sum + (Number(c.nominal) || 0), 0);
                  const sumApprovedMonth = approvedThisMonth.reduce(
                    (sum, c) => sum + (Number(c.nominal) || 0),
                    0
                  );
                  const sumTotalApproved = approved.reduce(
                    (sum, c) => sum + (Number(c.nominal) || 0),
                    0
                  );

                  return (
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-1">
                      <div className="bg-white/10 border border-white/10 rounded-xl p-2.5">
                        <span className="text-[10px] font-bold text-amber-300 block">
                          Menunggu ACC Finance
                        </span>
                        <div className="flex items-baseline justify-between mt-0.5">
                          <span className="text-sm font-black text-white">
                            {pending.length} Pengajuan
                          </span>
                          <span className="text-[11px] font-bold text-amber-200">
                            {formatRupiah(sumPending)}
                          </span>
                        </div>
                      </div>

                      <div className="bg-white/10 border border-white/10 rounded-xl p-2.5">
                        <span className="text-[10px] font-bold text-emerald-300 block">
                          Disetujui ({salaryMonth} {salaryYear})
                        </span>
                        <div className="flex items-baseline justify-between mt-0.5">
                          <span className="text-sm font-black text-white">
                            {approvedThisMonth.length} Staf
                          </span>
                          <span className="text-[11px] font-bold text-emerald-200">
                            {formatRupiah(sumApprovedMonth)}
                          </span>
                        </div>
                      </div>

                      <div className="bg-white/10 border border-white/10 rounded-xl p-2.5">
                        <span className="text-[10px] font-bold text-blue-300 block">
                          Total Kasbon Aktif Disetujui
                        </span>
                        <div className="flex items-baseline justify-between mt-0.5">
                          <span className="text-sm font-black text-white">
                            {approved.length} Transaksi
                          </span>
                          <span className="text-[11px] font-bold text-blue-200">
                            {formatRupiah(sumTotalApproved)}
                          </span>
                        </div>
                      </div>
                    </div>
                  );
                })()}
              </div>

              {/* Filter Outlet & Status */}
              <div className="bg-white rounded-2xl p-3 border border-slate-200/80 shadow-xs space-y-2.5">
                <div className="flex items-center justify-between flex-wrap gap-2">
                  {/* Filter Outlet Pills */}
                  <div className="flex items-center gap-1.5 overflow-x-auto pb-1 scrollbar-none">
                    {[
                      { id: 'all', label: 'Semua Outlet' },
                      { id: 'LazyBloom', label: 'LazyBloom' },
                      { id: 'Deru Ombak', label: 'Deru Ombak' },
                      { id: 'Sea Cafe', label: 'Sea Cafe' },
                      { id: '3 Pillar', label: '3 Pillar' },
                    ].map((tab) => (
                      <button
                        key={tab.id}
                        type="button"
                        onClick={() => setSelectedOutletCashbon(tab.id)}
                        className={`px-3 py-1.5 rounded-xl text-[11px] font-black whitespace-nowrap transition cursor-pointer ${
                          selectedOutletCashbon === tab.id
                            ? 'bg-indigo-600 text-white shadow-xs'
                            : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                        }`}
                      >
                        {tab.label}
                      </button>
                    ))}
                  </div>

                  <div className="flex items-center gap-2 flex-wrap">
                    {/* Filter Status Pills */}
                    <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-xl text-[10px] font-bold flex-wrap">
                      {[
                        { id: 'all', label: 'Semua Status' },
                        { id: 'pending', label: 'Menunggu ACC' },
                        { id: 'approved', label: 'Disetujui' },
                        { id: 'paid', label: 'Lunas' },
                        { id: 'rejected', label: 'Ditolak' },
                      ].map((st) => (
                        <button
                          key={st.id}
                          type="button"
                          onClick={() => setCashbonStatusFilter(st.id)}
                          className={`px-2.5 py-1 rounded-lg transition cursor-pointer ${
                            cashbonStatusFilter === st.id
                              ? 'bg-white text-indigo-700 shadow-xs font-black'
                              : 'text-slate-500 hover:text-slate-800'
                          }`}
                        >
                          {st.label}
                        </button>
                      ))}
                    </div>

                    {/* Tombol Export Kasbon */}
                    <button
                      type="button"
                      onClick={handleExportCashbonCSV}
                      className="px-3 py-1.5 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-emerald-800 text-[10px] font-bold rounded-xl flex items-center gap-1.5 transition cursor-pointer shadow-2xs"
                      title="Export data kasbon terfilter ke CSV / Excel"
                    >
                      <Download className="w-3.5 h-3.5 text-emerald-600" />
                      <span>Export Kasbon</span>
                    </button>
                  </div>
                </div>
              </div>

              {/* Data Kasbon Terfilter */}
              {(() => {
                let filtered = [...cashbonRequests];

                // Filter Outlet
                if (selectedOutletCashbon !== 'all') {
                  filtered = filtered.filter(
                    (c) => (c.branch || '').toLowerCase() === selectedOutletCashbon.toLowerCase()
                  );
                }

                // Filter Status
                if (cashbonStatusFilter === 'pending') {
                  filtered = filtered.filter((c) => isPendingCashbon(c.status));
                } else if (cashbonStatusFilter === 'approved') {
                  filtered = filtered.filter((c) => isApprovedCashbon(c.status));
                } else if (cashbonStatusFilter === 'paid') {
                  filtered = filtered.filter((c) => isPaidCashbon(c.status));
                } else if (cashbonStatusFilter === 'rejected') {
                  filtered = filtered.filter((c) => isRejectedCashbon(c.status));
                }

                const pendingItems = filtered.filter((c) => isPendingCashbon(c.status));
                const activeApprovedItems = filtered.filter((c) => isApprovedCashbon(c.status));
                const historyItems = filtered.filter((c) => isPaidCashbon(c.status) || isRejectedCashbon(c.status));

                return (
                  <div className="space-y-4">
                    {/* SECTION 1: ANTREAN MENUNGGU ACC */}
                    {(cashbonStatusFilter === 'all' || cashbonStatusFilter === 'pending') && (
                      <div className="bg-white rounded-2xl p-4 border border-amber-200/80 shadow-xs space-y-3">
                        <div className="flex items-center justify-between pb-2 border-b border-slate-150">
                          <div className="flex items-center gap-2">
                            <Clock className="w-4 h-4 text-amber-600 animate-pulse" />
                            <h4 className="text-xs font-black text-slate-800">
                              Antrean Kasbon Menunggu Persetujuan ({pendingItems.length})
                            </h4>
                          </div>
                          {pendingItems.length > 0 && (
                            <span className="text-[10px] font-bold text-amber-700 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded-full">
                              Perlu Tindakan Finance
                            </span>
                          )}
                        </div>

                        {pendingItems.length === 0 ? (
                          <div className="py-8 text-center space-y-1.5 bg-slate-50/70 border border-slate-150 rounded-xl p-4">
                            <div className="w-9 h-9 rounded-full bg-emerald-100 text-emerald-600 flex items-center justify-center mx-auto">
                              <CheckCircle2 className="w-5 h-5" />
                            </div>
                            <p className="text-xs font-bold text-slate-700">Semua Pengajuan Kasbon Terverifikasi</p>
                            <p className="text-[10px] text-slate-400">
                              Tidak ada antrean kasbon staf yang menunggu keputusan saat ini.
                            </p>
                          </div>
                        ) : (
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                            {pendingItems.map((item) => {
                              const currentNominal = approvedCashbonNominals[item.id] !== undefined
                                ? approvedCashbonNominals[item.id]
                                : item.nominal;
                              const isCorrected = Number(currentNominal) !== Number(item.nominal);

                              return (
                                <div
                                  key={item.id}
                                  className="bg-amber-50/40 border border-amber-200 rounded-2xl p-3.5 space-y-2.5 shadow-2xs"
                                >
                                  <div className="flex items-start justify-between gap-2">
                                    <div>
                                      <div className="flex items-center gap-1.5 flex-wrap">
                                        <h5 className="text-xs font-black text-slate-900">
                                          {item.employee_name}
                                        </h5>
                                        <span className="text-[9px] font-black px-2 py-0.5 rounded-md bg-blue-100 text-blue-800">
                                          {item.branch || 'LazyBloom'}
                                        </span>
                                      </div>
                                      <span className="text-[10px] text-slate-500 block mt-0.5">
                                        Diajukan: {formatIndonesianDate(item.date || item.created_at)}
                                      </span>
                                    </div>

                                    <span className="text-[9px] font-black text-indigo-700 bg-indigo-50 border border-indigo-200 px-2 py-0.5 rounded-full shrink-0">
                                      Potong Slip: {item.target_period || `${salaryMonth} ${salaryYear}`}
                                    </span>
                                  </div>

                                  <div className="bg-white p-2.5 rounded-xl border border-amber-150 space-y-2">
                                    <div className="flex items-baseline justify-between">
                                      <span className="text-[10px] font-bold text-slate-500">
                                        Nominal Pengajuan Awal:
                                      </span>
                                      <span className="text-sm font-black text-slate-900">
                                        {formatRupiah(item.nominal)}
                                      </span>
                                    </div>
                                    <p className="text-[11px] text-slate-700 italic border-t border-slate-100 pt-1">
                                      &ldquo;{item.reason || 'Tidak ada uraian alasan'}&rdquo;
                                    </p>

                                    {/* Input Koreksi Nominal oleh Finance */}
                                    <div className="pt-2 border-t border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                                      <div>
                                        <label className="text-[10px] font-bold text-slate-700 block">
                                          Nominal Disetujui (Bisa Dikoreksi):
                                        </label>
                                        {isCorrected && (
                                          <span className="text-[9px] font-bold text-amber-600 block">
                                            *Terkoreksi dari {formatRupiah(item.nominal)}
                                          </span>
                                        )}
                                      </div>
                                      <div className="relative w-full sm:w-44">
                                        <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-[11px] font-black text-slate-400">Rp</span>
                                        <input
                                          type="number"
                                          min="0"
                                          step="10000"
                                          value={currentNominal}
                                          onChange={(e) =>
                                            setApprovedCashbonNominals({
                                              ...approvedCashbonNominals,
                                              [item.id]: e.target.value,
                                            })
                                          }
                                          className="w-full bg-slate-50 border border-slate-300 rounded-xl pl-8 pr-2.5 py-1 text-xs font-black text-emerald-700 focus:outline-none focus:ring-2 focus:ring-emerald-500/40 focus:bg-white"
                                          placeholder="Contoh: 100000"
                                        />
                                      </div>
                                    </div>
                                  </div>

                                  <div className="flex items-center justify-end gap-2 pt-1 border-t border-amber-150">
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setRejectCashbonModalData({
                                          open: true,
                                          item,
                                          reason: '',
                                        })
                                      }
                                      className="px-3 py-1.5 rounded-xl text-[11px] font-bold text-rose-700 bg-white border border-rose-200 hover:bg-rose-50 transition cursor-pointer"
                                    >
                                      Tolak
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => handleApproveCashbon(item, currentNominal)}
                                      className="px-3.5 py-1.5 rounded-xl text-[11px] font-black text-white bg-emerald-600 hover:bg-emerald-700 shadow-xs transition flex items-center gap-1 cursor-pointer active:scale-98"
                                    >
                                      <Check className="w-3.5 h-3.5" />
                                      <span>ACC {formatRupiah(currentNominal || 0)}</span>
                                    </button>
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    )}

                    {/* SECTION 2: KASBON DISETUJUI / AKTIF BERJALAN */}
                    {(cashbonStatusFilter === 'all' || cashbonStatusFilter === 'approved') && (
                      <div className="bg-white rounded-2xl p-4 border border-emerald-200/80 shadow-xs space-y-3">
                        <div className="flex items-center justify-between pb-2 border-b border-slate-150">
                          <div className="flex items-center gap-2">
                            <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                            <h4 className="text-xs font-black text-slate-800">
                              Kasbon Aktif Disetujui — Belum Lunas ({activeApprovedItems.length})
                            </h4>
                          </div>
                          <span className="text-[10px] text-emerald-700 font-bold">
                            Klik Lunas jika sudah selesai dibayar/dipotong
                          </span>
                        </div>

                        {activeApprovedItems.length === 0 ? (
                          <div className="py-6 text-center text-xs text-slate-400 bg-slate-50/70 border border-slate-150 rounded-xl p-4">
                            Tidak ada kasbon aktif yang sedang berjalan saat ini.
                          </div>
                        ) : (
                          <div className="divide-y divide-slate-150">
                            {activeApprovedItems.map((item) => (
                              <div
                                key={item.id}
                                className="py-3 flex flex-wrap items-center justify-between gap-3"
                              >
                                <div>
                                  <div className="flex items-center gap-1.5 flex-wrap">
                                    <span className="text-xs font-black text-slate-900">
                                      {item.employee_name}
                                    </span>
                                    <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-slate-100 text-slate-700">
                                      {item.branch}
                                    </span>
                                    <span className="text-[10px] text-slate-400">
                                      • {formatIndonesianDate(item.date || item.created_at)}
                                    </span>
                                  </div>
                                  <p className="text-[11px] text-slate-600 mt-0.5">
                                    {item.reason}
                                  </p>
                                </div>

                                <div className="text-right shrink-0 space-y-1">
                                  {editingCashbonId === item.id ? (
                                    <div className="flex items-center justify-end gap-1">
                                      <div className="relative w-28">
                                        <span className="absolute left-2 top-1/2 -translate-y-1/2 text-[10px] font-black text-slate-400">Rp</span>
                                        <input
                                          type="number"
                                          min="0"
                                          step="10000"
                                          value={editCashbonNominal}
                                          onChange={(e) => setEditCashbonNominal(e.target.value)}
                                          className="w-full bg-white border border-blue-400 rounded-lg pl-6 pr-1.5 py-0.5 text-xs font-black text-slate-900 focus:outline-none focus:ring-1 focus:ring-blue-500"
                                          autoFocus
                                          onKeyDown={(e) => {
                                            if (e.key === 'Enter') handleSaveEditNominal(item, editCashbonNominal);
                                            if (e.key === 'Escape') setEditingCashbonId(null);
                                          }}
                                        />
                                      </div>
                                      <button
                                        type="button"
                                        onClick={() => handleSaveEditNominal(item, editCashbonNominal)}
                                        className="p-1 rounded-md bg-emerald-600 text-white hover:bg-emerald-700 transition cursor-pointer"
                                        title="Simpan Nominal"
                                        aria-label="Simpan"
                                      >
                                        <Check className="w-3 h-3" />
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => setEditingCashbonId(null)}
                                        className="p-1 rounded-md bg-slate-200 text-slate-600 hover:bg-slate-300 transition cursor-pointer"
                                        title="Batal"
                                        aria-label="Batal"
                                      >
                                        <X className="w-3 h-3" />
                                      </button>
                                    </div>
                                  ) : (
                                    <div className="flex items-center justify-end gap-1.5">
                                      <span className="text-xs font-black text-slate-900">
                                        {formatRupiah(item.nominal)}
                                      </span>
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setEditingCashbonId(item.id);
                                          setEditCashbonNominal(item.nominal);
                                        }}
                                        className="p-1 rounded-md text-slate-400 hover:text-blue-600 hover:bg-blue-50 transition cursor-pointer"
                                        title="Ubah nominal kasbon"
                                        aria-label="Edit nominal"
                                      >
                                        <Edit3 className="w-3.5 h-3.5" />
                                      </button>
                                    </div>
                                  )}

                                  {(item.original_nominal && Number(item.original_nominal) !== Number(item.nominal)) && (
                                    <div className="text-[9px] text-amber-600 font-bold">
                                      Pengajuan: {formatRupiah(item.original_nominal)}
                                    </div>
                                  )}
                                  {(!item.original_nominal && item.rejection_reason && item.rejection_reason.includes('Pengajuan awal')) && (
                                    <div className="text-[9px] text-amber-600 font-bold">
                                      {item.rejection_reason}
                                    </div>
                                  )}

                                  <div className="flex items-center justify-end gap-1.5 pt-0.5">
                                    <span className="inline-flex items-center gap-1 text-[9px] font-black px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 border border-emerald-300">
                                      <CheckCircle2 className="w-3 h-3 text-emerald-600" />
                                      <span>Disetujui ({item.target_period})</span>
                                    </span>
                                    <button
                                      type="button"
                                      onClick={() => handleMarkCashbonPaid(item)}
                                      className="inline-flex items-center gap-1 text-[9px] font-black px-2.5 py-0.5 rounded-full bg-teal-600 hover:bg-teal-700 text-white shadow-2xs transition cursor-pointer active:scale-95"
                                      title="Tandai kasbon ini sudah Lunas & pindahkan ke Riwayat"
                                    >
                                      <Check className="w-3 h-3" />
                                      <span>Lunas</span>
                                    </button>
                                  </div>
                                </div>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}

                    {/* SECTION 3: RIWAYAT KASBON (LUNAS & DITOLAK) */}
                    {(cashbonStatusFilter === 'all' || cashbonStatusFilter === 'paid' || cashbonStatusFilter === 'rejected') && (
                      <div className="bg-white rounded-2xl p-4 border border-slate-200/80 shadow-xs space-y-3">
                        <div className="flex items-center justify-between pb-2 border-b border-slate-150">
                          <h4 className="text-xs font-black text-slate-800">
                            Riwayat Kasbon — Lunas &amp; Ditolak ({historyItems.length})
                          </h4>
                          <span className="text-[10px] text-slate-400">
                            Tercatat di sistem cloud
                          </span>
                        </div>

                        {historyItems.length === 0 ? (
                          <div className="py-8 text-center text-xs text-slate-400 bg-slate-50/70 border border-slate-150 rounded-xl p-4">
                            Belum ada riwayat kasbon lunas atau ditolak untuk filter yang dipilih.
                          </div>
                        ) : (
                          <div className="divide-y divide-slate-150">
                            {historyItems.map((item) => {
                              const isPaid = isPaidCashbon(item.status);
                              const isRejected = isRejectedCashbon(item.status);

                              return (
                                <div
                                  key={item.id}
                                  className="py-3 flex flex-wrap items-center justify-between gap-3"
                                >
                                  <div>
                                    <div className="flex items-center gap-1.5 flex-wrap">
                                      <span className="text-xs font-black text-slate-900">
                                        {item.employee_name}
                                      </span>
                                      <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-slate-100 text-slate-700">
                                        {item.branch}
                                      </span>
                                      <span className="text-[10px] text-slate-400">
                                        • {formatIndonesianDate(item.date || item.created_at)}
                                      </span>
                                    </div>
                                    <p className="text-[11px] text-slate-600 mt-0.5">
                                      {item.reason}
                                    </p>
                                    {isPaid && item.paid_at && (
                                      <p className="text-[9px] text-teal-700 font-semibold mt-0.5">
                                        Dilunasi pada: {formatIndonesianDate(item.paid_at)}
                                      </p>
                                    )}
                                    {isRejected && item.rejection_reason && (
                                      <p className="text-[10px] text-rose-700 bg-rose-50 border border-rose-200 px-2 py-1 rounded-md mt-1 inline-block">
                                        <strong>Alasan Ditolak:</strong> &ldquo;{item.rejection_reason}&rdquo;
                                      </p>
                                    )}
                                  </div>

                                  <div className="text-right shrink-0">
                                    <div className="flex items-center justify-end gap-1.5">
                                      <span className="text-xs font-black text-slate-900">
                                        {formatRupiah(item.nominal)}
                                      </span>
                                    </div>

                                    {(item.original_nominal && Number(item.original_nominal) !== Number(item.nominal)) && (
                                      <div className="text-[9px] text-amber-600 font-bold">
                                        Pengajuan: {formatRupiah(item.original_nominal)}
                                      </div>
                                    )}
                                    <div className="mt-0.5">
                                      {isPaid ? (
                                        <span className="inline-flex items-center gap-1 text-[9px] font-black px-2 py-0.5 rounded-full bg-teal-100 text-teal-800 border border-teal-300">
                                          <CheckCircle2 className="w-3 h-3 text-teal-600" />
                                          <span>Lunas ({item.target_period})</span>
                                        </span>
                                      ) : isRejected ? (
                                        <span className="inline-flex items-center gap-1 text-[9px] font-bold px-2 py-0.5 rounded-full bg-rose-100 text-rose-800 border border-rose-300">
                                          <XCircle className="w-3 h-3 text-rose-600" />
                                          <span>Ditolak</span>
                                        </span>
                                      ) : null}
                                    </div>
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })()}
            </div>
          )}

          {/* ================= SUB-TAB: MASTER GAJI (DAFTAR GAJI STAF) ================= */}
          {payrollSubTab === 'master' && (
            <div className="space-y-4 animate-in fade-in duration-200">
              {/* Header Banner Master Gaji */}
              <div className="bg-gradient-to-r from-blue-900 via-indigo-900 to-slate-900 text-white rounded-2xl p-4 shadow-sm border border-blue-800/50 space-y-2.5">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2.5">
                    <div className="w-9 h-9 rounded-xl bg-white/10 border border-white/20 flex items-center justify-center text-blue-300">
                      <Sliders className="w-5 h-5" />
                    </div>
                    <div>
                      <h4 className="text-xs font-black tracking-wide flex items-center gap-1.5">
                        <span>Master Pengaturan Gaji Staf</span>
                        <span className="text-[9px] bg-emerald-500/30 text-emerald-300 border border-emerald-400/30 font-black px-2 py-0.5 rounded-full">
                          Otomatisasi Payroll
                        </span>
                      </h4>
                      <p className="text-[10px] text-blue-200/80">
                        Atur Gaji Pokok &amp; 4 Tunjangan Tetap per staf (Jabatan, Makan, Anak, Keluarga/Istri).
                      </p>
                    </div>
                  </div>
                </div>
              </div>

              {/* Feedback Message */}
              {salaryMsg.text && (
                <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-xl text-xs text-emerald-800 flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                  <span className="font-medium">{salaryMsg.text}</span>
                </div>
              )}

              {/* Search & Filter Outlet */}
              <div className="bg-white rounded-2xl p-3 border border-slate-200/80 shadow-xs space-y-2.5">
                {/* Outlet filter pills */}
                <div className="flex items-center gap-1.5 overflow-x-auto pb-1 scrollbar-none">
                  {[
                    { id: 'all', label: 'Semua Outlet' },
                    { id: 'LazyBloom', label: 'LazyBloom' },
                    { id: 'Deru Ombak', label: 'Deru Ombak' },
                    { id: 'Sea Cafe', label: 'Sea Cafe' },
                    { id: '3 Pillar', label: '3 Pillar' },
                  ].map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setSelectedOutletMaster(tab.id)}
                      className={`px-3 py-1.5 rounded-xl text-[11px] font-black whitespace-nowrap transition cursor-pointer ${
                        selectedOutletMaster === tab.id
                          ? 'bg-[#2563EB] text-white shadow-xs'
                          : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>

                {/* Staff Search Input */}
                <div className="relative">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={masterSearchQuery}
                    onChange={(e) => setMasterSearchQuery(e.target.value)}
                    placeholder="Cari nama staf di master gaji..."
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl pl-9 pr-3 py-2 text-xs text-slate-800 placeholder-slate-400 focus:bg-white focus:border-[#2563EB] focus:outline-hidden"
                  />
                  {masterSearchQuery && (
                    <button
                      type="button"
                      onClick={() => setMasterSearchQuery('')}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>

              {/* Modal / Form Edit Paket Gaji Karyawan */}
              {editingStaffSalary && (
                <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-3">
                  <div className="bg-white rounded-2xl max-w-md md:max-w-xl w-full border border-slate-200 shadow-2xl overflow-hidden animate-in zoom-in-95 duration-150">
                    <div className="bg-gradient-to-r from-blue-900 to-indigo-900 text-white p-4 flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <Sliders className="w-4 h-4 text-blue-300" />
                        <div>
                          <h4 className="text-xs font-black">Atur Paket Gaji Tetap</h4>
                          <p className="text-[10px] text-blue-200">
                            {editingStaffSalary.full_name} • {editingStaffSalary.branch}
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setEditingStaffSalary(null)}
                        className="text-white/70 hover:text-white p-1 rounded-lg hover:bg-white/10 cursor-pointer"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>

                    <form onSubmit={handleSaveStaffPackage} className="p-4 space-y-3.5 max-h-[80vh] overflow-y-auto">
                      <div className="p-2.5 bg-blue-50/70 border border-blue-200 rounded-xl text-[10px] text-blue-900">
                        Nilai ini tersimpan di sistem cloud dan otomatis diisikan ke form gaji bulanan staf <strong>{editingStaffSalary.full_name}</strong>.
                      </div>

                      {/* 0. Tanggal Gajian */}
                      <div>
                        <label className="block text-[10px] font-bold text-slate-700 mb-1">
                          Tanggal Gajian (Cut-Off)
                        </label>
                        <input
                          type="number"
                          min="1"
                          max="31"
                          value={editingStaffSalary.payday_date !== undefined ? editingStaffSalary.payday_date : '1'}
                          onChange={(e) => setEditingStaffSalary(prev => ({...prev, payday_date: e.target.value}))}
                          className="w-full text-xs font-bold text-slate-900 border border-slate-300 rounded-xl px-3 py-2 bg-slate-50 focus:bg-white cursor-text"
                          placeholder="Contoh: 1, 10, 15, 25"
                        />
                        <p className="text-[9px] text-slate-500 mt-1 px-1">
                          Jika diisi 1 = Hitungan dari tgl 1 s.d akhir bulan.<br/>
                          Jika diisi 16 = Hitungan dari tgl 16 bulan lalu s.d 15 bulan ini.
                        </p>
                      </div>

                      {/* Gaji Pokok */}
                      <div>
                        <label className="block text-[10px] font-bold text-slate-700 mb-1">
                          1. Gaji Pokok (Wajib)
                        </label>
                        <CurrencyInput
                          value={editingStaffSalary.basic_salary}
                          onChange={(val) =>
                            setEditingStaffSalary((prev) => ({ ...prev, basic_salary: val }))
                          }
                          className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 text-xs font-black text-slate-900 focus:bg-white"
                          placeholder="Rp 0"
                          required
                        />
                      </div>

                      {/* 4 Tunjangan Tetap */}
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                        <div>
                          <label className="block text-[10px] font-bold text-slate-700 mb-1">
                            2. Tunjangan Jabatan
                          </label>
                          <CurrencyInput
                            value={editingStaffSalary.position_allowance}
                            onChange={(val) =>
                              setEditingStaffSalary((prev) => ({ ...prev, position_allowance: val }))
                            }
                            className="w-full bg-white border border-slate-300 rounded-xl px-2.5 py-1.5 text-xs font-semibold text-slate-900"
                            placeholder="Rp 0"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] font-bold text-slate-700 mb-1">
                            3. Tunjangan Makan
                          </label>
                          <CurrencyInput
                            value={editingStaffSalary.meal_allowance}
                            onChange={(val) =>
                              setEditingStaffSalary((prev) => ({ ...prev, meal_allowance: val }))
                            }
                            className="w-full bg-white border border-slate-300 rounded-xl px-2.5 py-1.5 text-xs font-semibold text-slate-900"
                            placeholder="Rp 0"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] font-bold text-slate-700 mb-1">
                            4. Tunjangan Anak
                          </label>
                          <CurrencyInput
                            value={editingStaffSalary.child_allowance}
                            onChange={(val) =>
                              setEditingStaffSalary((prev) => ({ ...prev, child_allowance: val }))
                            }
                            className="w-full bg-white border border-slate-300 rounded-xl px-2.5 py-1.5 text-xs font-semibold text-slate-900"
                            placeholder="Rp 0"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] font-bold text-slate-700 mb-1">
                            5. Tunjangan Keluarga / Istri
                          </label>
                          <CurrencyInput
                            value={editingStaffSalary.spouse_allowance}
                            onChange={(val) =>
                              setEditingStaffSalary((prev) => ({ ...prev, spouse_allowance: val }))
                            }
                            className="w-full bg-white border border-slate-300 rounded-xl px-2.5 py-1.5 text-xs font-semibold text-slate-900"
                            placeholder="Rp 0"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] font-bold text-slate-700 mb-1">
                            6. Tunjangan Kedisiplinan
                          </label>
                          <CurrencyInput
                            value={editingStaffSalary.discipline_allowance}
                            onChange={(val) =>
                              setEditingStaffSalary((prev) => ({ ...prev, discipline_allowance: val }))
                            }
                            className="w-full bg-white border border-slate-300 rounded-xl px-2.5 py-1.5 text-xs font-semibold text-slate-900"
                            placeholder="Rp 0"
                          />
                        </div>
                      </div>

                      {/* Summary Box */}
                      {(() => {
                        const totalTetap =
                          Number(editingStaffSalary.basic_salary || 0) +
                          Number(editingStaffSalary.position_allowance || 0) +
                          Number(editingStaffSalary.meal_allowance || 0) +
                          Number(editingStaffSalary.child_allowance || 0) +
                          Number(editingStaffSalary.spouse_allowance || 0) +
                          Number(editingStaffSalary.discipline_allowance || 0);

                        return (
                          <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-xl flex items-center justify-between">
                            <div>
                              <span className="text-[10px] font-bold text-emerald-900 block">Total Paket Tetap:</span>
                              <span className="text-[9px] text-emerald-700">Pokok + 5 Tunjangan Tetap</span>
                            </div>
                            <span className="font-black text-sm text-emerald-700">
                              Rp {totalTetap.toLocaleString('id-ID')}
                            </span>
                          </div>
                        );
                      })()}

                      <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
                        <button
                          type="button"
                          onClick={() => setEditingStaffSalary(null)}
                          className="px-3 py-2 rounded-xl text-xs font-bold text-slate-600 hover:bg-slate-100 transition cursor-pointer"
                        >
                          Batal
                        </button>
                        <button
                          type="submit"
                          disabled={savingMaster}
                          className="px-4 py-2 bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-black rounded-xl transition shadow-xs cursor-pointer disabled:opacity-50 flex items-center gap-1.5"
                        >
                          {savingMaster ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
                          <span>{savingMaster ? 'Menyimpan...' : 'Simpan Master Gaji'}</span>
                        </button>
                      </div>
                    </form>
                  </div>
                </div>
              )}

              {/* Daftar Karyawan & Paket Gaji */}
              {(() => {
                const filteredStaff = employeesList
                  .filter((emp) => selectedOutletMaster === 'all' || emp.branch?.toLowerCase() === selectedOutletMaster.toLowerCase())
                  .filter((emp) =>
                    !masterSearchQuery
                      ? true
                      : emp.full_name?.toLowerCase().includes(masterSearchQuery.toLowerCase()) ||
                        emp.position?.toLowerCase().includes(masterSearchQuery.toLowerCase())
                  );

                if (filteredStaff.length === 0) {
                  return (
                    <div className="bg-white rounded-2xl p-8 text-center border border-slate-200 text-slate-500 space-y-2">
                      <p className="text-xs font-bold">Tidak ada staf yang ditemukan</p>
                      <p className="text-[10px]">Coba ubah filter outlet atau kata kunci pencarian.</p>
                    </div>
                  );
                }

                return (
                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between px-1">
                      <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">
                        Menampilkan {filteredStaff.length} Staf ({selectedOutletMaster === 'all' ? 'Semua Outlet' : selectedOutletMaster})
                      </span>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2.5">
                      {filteredStaff.map((emp) => {
                        const pkg = employeeSalaries[emp.id] || employeeSalaries[emp.full_name] || {};
                        const basic = Number(pkg.basic_salary || 0);
                        const pos = Number(pkg.position_allowance || 0);
                        const meal = Number(pkg.meal_allowance || 0);
                        const child = Number(pkg.child_allowance || 0);
                        const spouse = Number(pkg.spouse_allowance || 0);
                        const disc = Number(pkg.discipline_allowance || 0);
                        const paydayDate = Number(pkg.payday_date || 1);
                        const totalTetap = basic + pos + meal + child + spouse + disc;
                        const isConfigured = basic > 0 || totalTetap > 0;

                        return (
                          <div
                            key={emp.id}
                            className="bg-white rounded-2xl p-3.5 border border-slate-200/80 shadow-xs hover:border-blue-200 transition space-y-3"
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div className="flex items-center gap-2.5">
                                <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-blue-600 to-indigo-700 text-white font-black text-xs flex items-center justify-center shadow-xs">
                                  {emp.full_name ? emp.full_name.charAt(0).toUpperCase() : 'S'}
                                </div>
                                <div>
                                  <h5 className="text-xs font-black text-slate-900 leading-tight">
                                    {emp.full_name}
                                  </h5>
                                  <div className="flex items-center gap-1.5 mt-0.5">
                                    <span className="text-[10px] font-medium text-slate-500">
                                      {emp.position || 'Staff'}
                                    </span>
                                    <span className="text-[9px] bg-slate-100 text-slate-700 font-bold px-1.5 py-0.2 rounded-md">
                                      {emp.branch}
                                    </span>
                                  </div>
                                </div>
                              </div>

                              <button
                                type="button"
                                onClick={() =>
                                  setEditingStaffSalary({
                                    id: emp.id,
                                    full_name: emp.full_name,
                                    branch: emp.branch,
                                    position: emp.position,
                                    basic_salary: basic,
                                    position_allowance: pos,
                                    meal_allowance: meal,
                                    child_allowance: child,
                                    spouse_allowance: spouse,
                                    discipline_allowance: disc,
                                    payday_date: paydayDate,
                                  })
                                }
                                className="px-3 py-1.5 bg-blue-50 hover:bg-blue-100 text-[#2563EB] text-[10px] font-black rounded-xl border border-blue-200 flex items-center gap-1 transition cursor-pointer"
                              >
                                <Edit3 className="w-3 h-3" />
                                <span>{isConfigured ? 'Ubah Paket' : 'Atur Paket'}</span>
                              </button>
                            </div>

                            {/* Rincian 6 Komponen Tetap */}
                            <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5 p-2 bg-slate-50 rounded-xl text-[10px]">
                              <div>
                                <span className="text-[8px] text-slate-400 font-bold block">Gaji Pokok</span>
                                <span className="font-black text-slate-800">
                                  Rp {basic.toLocaleString('id-ID')}
                                </span>
                              </div>
                              <div>
                                <span className="text-[8px] text-slate-400 font-bold block">Tunj. Jabatan</span>
                                <span className="font-bold text-slate-700">
                                  Rp {pos.toLocaleString('id-ID')}
                                </span>
                              </div>
                              <div>
                                <span className="text-[8px] text-slate-400 font-bold block">Tunj. Makan</span>
                                <span className="font-bold text-slate-700">
                                  Rp {meal.toLocaleString('id-ID')}
                                </span>
                              </div>
                              <div>
                                <span className="text-[8px] text-slate-400 font-bold block">Tunj. Anak</span>
                                <span className="font-bold text-slate-700">
                                  Rp {child.toLocaleString('id-ID')}
                                </span>
                              </div>
                              <div>
                                <span className="text-[8px] text-slate-400 font-bold block">Tunj. Keluarga</span>
                                <span className="font-bold text-slate-700">
                                  Rp {spouse.toLocaleString('id-ID')}
                                </span>
                              </div>
                              <div>
                                <span className="text-[8px] text-slate-400 font-bold block">Tunj. Disiplin</span>
                                <span className="font-bold text-slate-700">
                                  Rp {disc.toLocaleString('id-ID')}
                                </span>
                              </div>
                            </div>

                            <div className="flex flex-col gap-1 pt-2 border-t border-slate-100 text-[10px]">
                              <div className="flex items-center justify-between">
                                <span className="text-slate-500 font-medium">Total Paket Tetap Bulanan:</span>
                                <span className="font-black text-[#2563EB]">
                                  Rp {totalTetap.toLocaleString('id-ID')}
                                </span>
                              </div>
                              <div className="flex items-center justify-between">
                                <span className="text-slate-500 font-medium">Periode Cut-Off:</span>
                                <span className={`font-bold px-1.5 rounded-sm ${paydayDate === 1 ? 'bg-slate-100 text-slate-600' : 'bg-indigo-50 text-indigo-700'}`}>
                                  Tanggal {paydayDate}
                                </span>
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })()}
            </div>
          )}

          {/* ================= SUB-TAB: KELOLA GAJI ================= */}
          {payrollSubTab === 'manage' && (
            <div className="space-y-4">
              {/* Section Slip Gaji Karyawan */}
              <div className="bg-white rounded-2xl p-4 border border-slate-200/80 shadow-sm space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-xl bg-blue-50 border border-blue-100 flex items-center justify-center text-[#2563EB]">
                  <Banknote className="w-4 h-4" />
                </div>
                <div>
                  <h4 className="text-xs font-black text-slate-900">
                    Kelola &amp; Rilis Slip Gaji Resmi Outlet
                  </h4>
                  <p className="text-[10px] text-slate-500">
                    10 Komponen Penggajian: 6 Pendapatan &amp; 4 Potongan
                  </p>
                </div>
              </div>
                         <div className="flex items-center gap-1.5 flex-wrap">
                <button
                  type="button"
                  onClick={handleBulkGenerateSalary}
                  disabled={isBulkGenerating}
                  className="px-2.5 py-1.5 bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-600 hover:to-orange-600 text-white text-[10px] font-black rounded-xl flex items-center gap-1.5 shadow-xs transition cursor-pointer disabled:opacity-50"
                  title={`Generate draf gaji otomatis untuk seluruh staf ${selectedOutletSalary === 'all' ? 'Semua Outlet' : selectedOutletSalary}`}
                >
                  <Zap className="w-3.5 h-3.5" />
                  <span>{isBulkGenerating ? 'Memproses...' : 'Generate Massal'}</span>
                </button>

                <button
                  type="button"
                  onClick={() => setIsAddingSalary(!isAddingSalary)}
                  className="px-3 py-1.5 bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-[10px] font-black rounded-xl flex items-center gap-1 shadow-xs transition cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Tambah Slip Gaji</span>
                </button>

                <button
                  type="button"
                  onClick={handleRefreshSalaries}
                  disabled={isRefreshing}
                  className="px-2 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 text-[10px] font-black rounded-xl flex items-center gap-1 shadow-xs transition cursor-pointer disabled:opacity-50"
                  title="Muat ulang data gaji"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
                </button>
                <button
                  onClick={handleExportCSV}
                  className="px-3 py-1.5 bg-slate-800 hover:bg-slate-900 text-white text-[10px] font-black rounded-xl flex items-center gap-1 shadow-xs transition cursor-pointer"
                  title="Export seluruh slip gaji bulan ini ke CSV/Excel"
                >
                  <FileText className="w-3.5 h-3.5" />
                  <span>Export Laporan</span>
                </button>

                {/* Input File Tersembunyi untuk Import CSV */}
                <input
                  type="file"
                  ref={fileInputRef}
                  onChange={handleFileSelect}
                  accept=".csv,text/csv"
                  className="hidden"
                />

                <button
                  type="button"
                  onClick={handleDownloadCSVTemplate}
                  className="px-2.5 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 text-[10px] font-black rounded-xl flex items-center gap-1 shadow-xs transition cursor-pointer border border-slate-300"
                  title="Unduh format spreadsheet CSV kosong yang siap diisi"
                >
                  <Download className="w-3.5 h-3.5 text-slate-600" />
                  <span>Template CSV</span>
                </button>

                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white text-[10px] font-black rounded-xl flex items-center gap-1.5 shadow-xs transition cursor-pointer"
                  title="Import slip gaji dari file spreadsheet CSV"
                >
                  <Upload className="w-3.5 h-3.5" />
                  <span>Import CSV</span>
                </button>
              </div>
            </div>

            {salaryMsg.text && (
              <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-xl text-xs text-emerald-800 flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                <span className="font-medium">{salaryMsg.text}</span>
              </div>
            )}

            {/* Form Tambah / Edit Slip Gaji (Mode Ringkas & Pintar) */}
            {isAddingSalary && (
              <form onSubmit={handleSaveSalary} className="p-4 bg-slate-50/90 border border-blue-200 rounded-2xl space-y-3.5 animate-in fade-in">
                <div className="flex items-center justify-between pb-2 border-b border-slate-200">
                  <h5 className="font-black text-xs text-[#2563EB] flex items-center gap-1.5">
                    <span>
                      {newSalary.existing_slip_id
                        ? 'Form Edit / Perbarui Slip Gaji (Mode Update)'
                        : 'Form Input Slip Gaji Ringkas (Smart View)'}
                    </span>
                  </h5>
                  <span
                    className={`text-[10px] font-bold px-2.5 py-0.5 rounded-full ${
                      newSalary.existing_slip_id
                        ? 'bg-amber-100 text-amber-800 border border-amber-300'
                        : 'bg-blue-100 text-blue-800'
                    }`}
                  >
                    {newSalary.existing_slip_id ? 'Slip Sudah Ada (Edit)' : 'Slip Baru'}
                  </span>
                </div>

                {/* Profil Penerima */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <div>
                    <label className="block text-[10px] font-bold text-slate-600 mb-1">Outlet</label>
                    <select
                      value={newSalary.branch}
                      onChange={(e) => handleBranchChange(e.target.value)}
                      className="w-full bg-white border border-slate-300 rounded-xl px-2.5 py-1.5 text-xs text-slate-800 font-semibold cursor-pointer"
                    >
                      <option value="LazyBloom">LazyBloom</option>
                      <option value="Deru Ombak">Deru Ombak</option>
                      <option value="Sea Cafe">Sea Cafe</option>
                      <option value="3 Pillar">3 Pillar</option>
                    </select>
                  </div>
                  <div>
                    {(() => {
                      const filteredStaff = employeesList.filter(
                        (e) => e.branch && e.branch.toLowerCase() === newSalary.branch.toLowerCase()
                      );
                      return (
                        <>
                          <label className="block text-[10px] font-bold text-slate-600 mb-1">
                            Nama Karyawan ({filteredStaff.length} Staf)
                          </label>
                          <select
                            value={newSalary.employee_name}
                            onChange={(e) => handleSelectEmployee(e.target.value)}
                            className="w-full bg-white border border-slate-300 rounded-xl px-2.5 py-1.5 text-xs text-slate-800 font-semibold cursor-pointer"
                            required
                          >
                            <option value="">-- Pilih Karyawan {newSalary.branch} --</option>
                            {filteredStaff.map((emp) => {
                              const alreadyHasSlip = salaryList.some(
                                (s) =>
                                  (s.employee_id === emp.id || s.employee_name === emp.full_name) &&
                                  s.period === `${salaryMonth} ${salaryYear}`
                              );
                              return (
                                <option key={emp.id} value={emp.full_name}>
                                  {emp.full_name} ({emp.position || 'Staff'}) {alreadyHasSlip ? '• [Ada Slip]' : ''}
                                </option>
                              );
                            })}
                          </select>
                        </>
                      );
                    })()}
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold text-slate-600 mb-1">Periode Slip</label>
                    <div className="grid grid-cols-2 gap-1">
                      <select
                        value={salaryMonth}
                        onChange={(e) => {
                          const m = e.target.value;
                          setSalaryMonth(m);
                          if (newSalary.employee_name) {
                            populateSalaryForm(newSalary.employee_name, newSalary.branch, m, salaryYear);
                          } else {
                            setNewSalary((prev) => ({ ...prev, period: `${m} ${salaryYear}` }));
                          }
                        }}
                        className="w-full bg-white border border-slate-300 rounded-xl px-2 py-1.5 text-xs text-slate-800 font-semibold cursor-pointer"
                      >
                        {MONTHS.map((m) => (
                          <option key={m} value={m}>
                            {m}
                          </option>
                        ))}
                      </select>
                      <select
                        value={salaryYear}
                        onChange={(e) => {
                          const y = e.target.value;
                          setSalaryYear(y);
                          if (newSalary.employee_name) {
                            populateSalaryForm(newSalary.employee_name, newSalary.branch, salaryMonth, y);
                          } else {
                            setNewSalary((prev) => ({ ...prev, period: `${salaryMonth} ${y}` }));
                          }
                        }}
                        className="w-full bg-white border border-slate-300 rounded-xl px-2 py-1.5 text-xs text-slate-800 font-semibold cursor-pointer"
                      >
                        {YEARS.map((y) => (
                          <option key={y} value={y}>
                            {y}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                </div>

                {/* Banner Status & Tombol Pintasan Cepat */}
                {newSalary.employee_name && (
                  <div className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-xl bg-blue-50/80 border border-blue-200 text-xs">
                    <div className="flex items-center gap-2">
                      <Sparkles className="w-4 h-4 text-[#2563EB] shrink-0" />
                      <div className="text-[10px] text-blue-900 leading-tight">
                        <span>Gaji staf <strong>{newSalary.employee_name}</strong></span>
                        {autoLateCount > 0 ? (
                          <span className="block text-rose-700 font-bold mt-0.5">
                            • Terdeteksi {autoLateCount}x Terlambat
                          </span>
                        ) : (
                          <span className="block text-emerald-700 font-medium mt-0.5">
                            • Presensi tepat waktu (Tidak ada denda)
                          </span>
                        )}
                        <button
                          type="button"
                          onClick={handleRecalculateCurrentSlip}
                          className="mt-2 py-1 px-2.5 bg-[#2563EB] hover:bg-blue-600 text-white text-[9px] font-black rounded-lg transition shadow-xs flex items-center gap-1.5 cursor-pointer"
                        >
                          <RefreshCw className="w-3 h-3" />
                          Hitung Ulang Absen & Lembur (Sesuai Cut-Off)
                        </button>
                      </div>
                    </div>

                    {/* Tombol Salin dari Bulan Lalu */}
                    {(() => {
                      const prevPeriod = getPreviousPeriod(salaryMonth, salaryYear);
                      const prevSlip = prevPeriod ? findExistingSlip(newSalary.employee_id, newSalary.employee_name, prevPeriod) : null;
                      if (!prevSlip) return null;
                      return (
                        <button
                          type="button"
                          onClick={handleCopyPreviousSalary}
                          className="px-2.5 py-1 rounded-lg bg-white hover:bg-blue-100 text-blue-700 border border-blue-300 text-[10px] font-bold flex items-center gap-1 transition shadow-2xs cursor-pointer"
                          title={`Salin data gaji dari periode ${prevPeriod}`}
                        >
                          <Copy className="w-3 h-3 text-blue-600" />
                          <span>Salin Gaji dari {prevPeriod}</span>
                        </button>
                      );
                    })()}
                  </div>
                )}

                {/* ================= GRID 2 KOLOM RESPONSIF (DESKTOP / TABLET) ================= */}
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5 items-start">
                  {/* KOLOM KIRI: PENDAPATAN & DATA TETAP MASTER */}
                  <div className="space-y-3.5">
                    {/* 1. RINGKASAN DATA GAJI TETAP (DARI MASTER) */}
                    {newSalary.employee_name && (
                      <div className="p-3.5 bg-blue-50/50 rounded-xl border border-blue-200/80 space-y-2.5">
                        <div className="flex items-center justify-between pb-1.5 border-b border-blue-200/60">
                          <div className="flex items-center gap-1.5">
                            <CheckCircle2 className="w-3.5 h-3.5 text-blue-600" />
                            <span className="text-[11px] font-black uppercase text-blue-900 tracking-wider">
                              Data Gaji Tetap (Otomatis dari Master)
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={() => setPayrollSubTab('master')}
                            className="text-[10px] font-black text-[#2563EB] hover:underline flex items-center gap-1 cursor-pointer"
                            title="Buka tab Master Gaji untuk edit paket tetap staf ini"
                          >
                            <Sliders className="w-3 h-3" />
                            <span>Ubah di Master Gaji</span>
                          </button>
                        </div>

                        {/* Chips Nilai Tetap & Otomatis */}
                        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-[10px]">
                          <div className="bg-white p-2 rounded-lg border border-blue-100">
                            <div className="flex items-center justify-between">
                              <span className="text-[8px] text-slate-400 font-bold block">Gaji Pokok</span>
                              {newSalary.attended_days !== undefined && Number(newSalary.attended_days) !== 26 && (
                                <span className={`text-[8px] font-extrabold px-1 rounded border ${
                                  Number(newSalary.attended_days) > 26
                                    ? 'text-emerald-700 bg-emerald-50 border-emerald-200'
                                    : 'text-blue-600 bg-blue-50 border-blue-150'
                                }`}>
                                  {newSalary.attended_days}/26 Hari
                                </span>
                              )}
                            </div>
                            <span className="font-black text-slate-800">
                              Rp {Number(newSalary.basic_salary || 0).toLocaleString('id-ID')}
                            </span>
                          </div>
                          <div className="bg-white p-2 rounded-lg border border-blue-100">
                            <span className="text-[8px] text-slate-400 font-bold block">Tunj. Jabatan</span>
                            <span className="font-bold text-slate-700">
                              Rp {Number(newSalary.position_allowance || 0).toLocaleString('id-ID')}
                            </span>
                          </div>
                          <div className="bg-white p-2 rounded-lg border border-blue-100">
                            <span className="text-[8px] text-slate-400 font-bold block">Tunj. Makan</span>
                            <span className="font-bold text-slate-700">
                              Rp {Number(newSalary.meal_allowance || 0).toLocaleString('id-ID')}
                            </span>
                          </div>
                          <div className="bg-white p-2 rounded-lg border border-blue-100">
                            <span className="text-[8px] text-slate-400 font-bold block">Tunj. Disiplin</span>
                            <span className="font-bold text-slate-700">
                              Rp {Number(newSalary.discipline_allowance || 0).toLocaleString('id-ID')}
                            </span>
                          </div>
                          <div className="bg-white p-2 rounded-lg border border-blue-100 col-span-2 sm:col-span-2">
                            <span className="text-[8px] text-slate-400 font-bold block">Tunj. Anak &amp; Istri</span>
                            <span className="font-bold text-slate-700">
                              Rp {(Number(newSalary.child_allowance || 0) + Number(newSalary.spouse_allowance || 0)).toLocaleString('id-ID')}
                            </span>
                          </div>
                        </div>
                        
                        {attendanceSummaryText && (
                          <div className="mt-1 mb-1 p-2 bg-blue-100/60 border border-blue-200/80 rounded-lg text-[10px] text-blue-900 flex items-center gap-1.5 shadow-[inset_0_1px_2px_rgba(255,255,255,0.5)]">
                            <Clock className="w-3.5 h-3.5 text-blue-600" />
                            <span className="font-bold">{attendanceSummaryText}</span>
                          </div>
                        )}

                        <div className="flex flex-wrap items-center justify-between gap-1.5 pt-1 text-[10px] text-slate-600">
                          <div className="flex items-center gap-2">
                            <span className="font-bold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-md border border-emerald-200">
                              Lembur: Rp {Number(newSalary.overtime_pay || 0).toLocaleString('id-ID')}
                            </span>
                            <span className="font-bold text-rose-700 bg-rose-50 px-2 py-0.5 rounded-md border border-rose-200">
                              Denda Presensi: Rp {Number(newSalary.discipline_deduction || 0).toLocaleString('id-ID')}
                            </span>
                          </div>
                          <div className="font-black text-blue-900">
                            Total Tetap: Rp {(
                              Number(newSalary.basic_salary || 0) +
                              Number(newSalary.position_allowance || 0) +
                              Number(newSalary.meal_allowance || 0) +
                              Number(newSalary.child_allowance || 0) +
                              Number(newSalary.spouse_allowance || 0) +
                              Number(newSalary.discipline_allowance || 0)
                            ).toLocaleString('id-ID')}
                          </div>
                        </div>
                      </div>
                    )}

                    {/* 3. ACCORDION: SESUAIKAN NILAI TETAP BULAN INI */}
                    <div className="space-y-2">
                      <button
                        type="button"
                        onClick={() => setShowDetailedComponents(!showDetailedComponents)}
                        className="w-full py-2 px-3 rounded-xl border border-dashed border-slate-300 hover:border-blue-400 bg-white hover:bg-blue-50/30 text-xs font-bold text-slate-600 flex items-center justify-between transition cursor-pointer"
                      >
                        <div className="flex items-center gap-2">
                          <Sliders className="w-3.5 h-3.5 text-slate-400" />
                          <span>Sesuaikan Rincian Gaji Pokok / Tunjangan Bulan Ini (Opsional)</span>
                        </div>
                        <ChevronDown
                          className={`w-4 h-4 text-slate-400 transition-transform duration-200 ${
                            showDetailedComponents ? 'rotate-180 text-blue-600' : ''
                          }`}
                        />
                      </button>

                      {showDetailedComponents && (
                        <div className="p-3 bg-white rounded-xl border border-slate-200 space-y-3 animate-in fade-in duration-150">
                          <div>
                            <span className="text-[10px] font-black uppercase tracking-wider text-slate-700 block mb-1.5">
                              Penyesuaian Pendapatan Khusus Bulan Ini:
                            </span>
                            {attendanceSummaryText && (
                              <div className="mb-2 p-1.5 bg-blue-50/50 border border-blue-100 rounded text-[10px] text-blue-700 flex items-center gap-1.5">
                                <Clock className="w-3 h-3 text-blue-500" />
                                <span className="font-semibold">{attendanceSummaryText}</span>
                              </div>
                            )}
                            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                              {/* 1. Hari Hadir */}
                              <div>
                                <div className="flex items-center justify-between mb-0.5">
                                  <label className="block text-[8px] font-bold text-slate-500">Hari Hadir</label>
                                  <span className="text-[8px] font-bold text-blue-600">/ 26 Hari</span>
                                </div>
                                <input
                                  type="number"
                                  min="0"
                                  max="31"
                                  value={newSalary.attended_days !== undefined ? newSalary.attended_days : 26}
                                  onChange={(e) => {
                                    const days = Math.max(0, parseInt(e.target.value, 10) || 0);
                                    const master = Number(newSalary.master_basic_salary || newSalary.basic_salary || 0);
                                    const calculated = days === 26 ? master : Math.round((master / 26) * days);
                                    setNewSalary((prev) => ({
                                      ...prev,
                                      attended_days: days,
                                      basic_salary: calculated,
                                    }));
                                  }}
                                  className="w-full bg-blue-50/50 border border-blue-300 focus:border-blue-500 focus:ring-1 focus:ring-blue-400 rounded-lg px-2 py-1 text-xs font-bold text-blue-900"
                                  placeholder="26"
                                />
                              </div>

                              {/* 2. Gaji Pokok Penuh (Standar 26 Hari) */}
                              <div>
                                <label className="block text-[8px] font-bold text-slate-500 mb-0.5">Gaji Pokok (1 Bln Penuh)</label>
                                <CurrencyInput
                                  value={newSalary.master_basic_salary || newSalary.basic_salary}
                                  onChange={(val) => {
                                    const days = newSalary.attended_days !== undefined ? Number(newSalary.attended_days) : 26;
                                    const calculated = days === 26 ? val : Math.round((val / 26) * days);
                                    setNewSalary((prev) => ({
                                      ...prev,
                                      master_basic_salary: val,
                                      basic_salary: calculated,
                                    }));
                                  }}
                                  className="w-full bg-slate-50 border border-slate-300 rounded-lg px-2 py-1 text-xs font-semibold text-slate-700"
                                  placeholder="Rp 0"
                                />
                              </div>

                              {/* 3. Gaji Pokok Diterima (Dihitung Sesuai Kehadiran) */}
                              <div>
                                <div className="flex items-center justify-between mb-0.5">
                                  <label className="block text-[8px] font-bold text-slate-500">Gaji Pokok Diterima</label>
                                  {newSalary.attended_days !== undefined && Number(newSalary.attended_days) !== 26 ? (
                                    <span className={`text-[8px] font-extrabold px-1 rounded border ${
                                      Number(newSalary.attended_days) > 26
                                        ? 'text-emerald-700 bg-emerald-50 border-emerald-200'
                                        : 'text-amber-700 bg-amber-50 border-amber-200'
                                    }`}>
                                      {newSalary.attended_days}/26 Hari
                                    </span>
                                  ) : (
                                    <span className="text-[8px] font-extrabold text-emerald-700 bg-emerald-50 border border-emerald-200 px-1 rounded">
                                      Penuh
                                    </span>
                                  )}
                                </div>
                                <CurrencyInput
                                  value={newSalary.basic_salary}
                                  onChange={(val) => setNewSalary((prev) => ({ ...prev, basic_salary: val }))}
                                  className="w-full bg-emerald-50/60 border border-emerald-300 rounded-lg px-2 py-1 text-xs font-black text-emerald-900"
                                  placeholder="Rp 0"
                                />
                              </div>
                              <div>
                                <label className="block text-[8px] font-bold text-slate-500 mb-0.5">Tunjangan Jabatan</label>
                                <CurrencyInput
                                  value={newSalary.position_allowance}
                                  onChange={(val) => setNewSalary({ ...newSalary, position_allowance: val })}
                                  className="w-full bg-slate-50 border border-slate-300 rounded-lg px-2 py-1 text-xs font-semibold text-slate-900"
                                  placeholder="Rp 0"
                                />
                              </div>
                              <div>
                                <label className="block text-[8px] font-bold text-slate-500 mb-0.5">Tunjangan Makan</label>
                                <CurrencyInput
                                  value={newSalary.meal_allowance}
                                  onChange={(val) => setNewSalary({ ...newSalary, meal_allowance: val })}
                                  className="w-full bg-slate-50 border border-slate-300 rounded-lg px-2 py-1 text-xs font-semibold text-slate-900"
                                  placeholder="Rp 0"
                                />
                              </div>
                              <div>
                                <label className="block text-[8px] font-bold text-slate-500 mb-0.5">Tunjangan Kedisiplinan</label>
                                <CurrencyInput
                                  value={newSalary.discipline_allowance}
                                  onChange={(val) => setNewSalary({ ...newSalary, discipline_allowance: val })}
                                  className="w-full bg-slate-50 border border-slate-300 rounded-lg px-2 py-1 text-xs font-semibold text-slate-900"
                                  placeholder="Rp 0"
                                />
                              </div>
                              <div>
                                <label className="block text-[8px] font-bold text-slate-500 mb-0.5">Tunjangan Anak</label>
                                <CurrencyInput
                                  value={newSalary.child_allowance}
                                  onChange={(val) => setNewSalary({ ...newSalary, child_allowance: val })}
                                  className="w-full bg-slate-50 border border-slate-300 rounded-lg px-2 py-1 text-xs font-semibold text-slate-900"
                                  placeholder="Rp 0"
                                />
                              </div>
                              <div>
                                <label className="block text-[8px] font-bold text-slate-500 mb-0.5">Tunjangan Istri</label>
                                <CurrencyInput
                                  value={newSalary.spouse_allowance}
                                  onChange={(val) => setNewSalary({ ...newSalary, spouse_allowance: val })}
                                  className="w-full bg-slate-50 border border-slate-300 rounded-lg px-2 py-1 text-xs font-semibold text-slate-900"
                                  placeholder="Rp 0"
                                />
                              </div>
                              <div>
                                <label className="block text-[8px] font-bold text-slate-500 mb-0.5">Uang Lembur (Jam)</label>
                                <CurrencyInput
                                  value={newSalary.overtime_pay}
                                  onChange={(val) => setNewSalary({ ...newSalary, overtime_pay: val })}
                                  className="w-full bg-slate-50 border border-slate-300 rounded-lg px-2 py-1 text-xs font-semibold text-emerald-700"
                                  placeholder="Rp 0"
                                />
                              </div>
                              <div>
                                <label className="block text-[8px] font-bold text-slate-500 mb-0.5">Denda Presensi</label>
                                <CurrencyInput
                                  value={newSalary.discipline_deduction}
                                  onChange={(val) => setNewSalary({ ...newSalary, discipline_deduction: val })}
                                  className="w-full bg-slate-50 border border-slate-300 rounded-lg px-2 py-1 text-xs font-semibold text-rose-600"
                                  placeholder="Rp 0"
                                />
                              </div>
                            </div>
                          </div>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* KOLOM KANAN: POTONGAN BULAN INI & PERBANTUAN */}
                  <div className="space-y-3.5">
                    {/* 2. FOKUS INPUT FINANCE: 3 POTONGAN VARIABEL */}
                    <div className="p-3.5 bg-white rounded-xl border-2 border-amber-300/80 shadow-xs space-y-3">
                      <div className="flex items-center justify-between pb-1.5 border-b border-amber-200/60">
                        <div className="flex items-center gap-1.5">
                          <span className="w-2 h-2 rounded-full bg-amber-500 animate-pulse"></span>
                          <span className="text-[11px] font-black uppercase text-amber-900 tracking-wider">
                            Input Potongan Bulan Ini (Wajib Diisi Finance)
                          </span>
                        </div>
                        <span className="text-[9px] bg-amber-100 text-amber-900 font-extrabold px-2 py-0.5 rounded-full">
                          3 Kolom Potongan
                        </span>
                      </div>
                      <p className="text-[10px] text-slate-500">
                        Finance hanya perlu mengisi potongan berikut untuk periode <strong>{newSalary.period}</strong> (biarkan Rp 0 jika tidak ada):
                      </p>

                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                        {/* 1. Potongan Cash Bon */}
                        <div className="p-2.5 rounded-xl bg-amber-50/50 border border-amber-200 space-y-1">
                          <label className="block text-[10px] font-black text-amber-900">
                            1. Potongan Cash Bon (Kasbon)
                          </label>
                          <CurrencyInput
                            value={newSalary.cash_bon}
                            onChange={(val) => setNewSalary({ ...newSalary, cash_bon: val })}
                            className="w-full bg-white border border-amber-300 rounded-lg px-2.5 py-1.5 text-xs font-black text-rose-700 focus:outline-hidden focus:border-amber-500"
                            placeholder="Rp 0"
                          />
                          <span className="text-[8px] text-slate-500 block">Pinjaman staf bulan ini</span>
                        </div>

                        {/* 2. Potongan Makan */}
                        <div className="p-2.5 rounded-xl bg-rose-50/40 border border-rose-200 space-y-1">
                          <label className="block text-[10px] font-black text-rose-900">
                            2. Potongan Makan
                          </label>
                          <CurrencyInput
                            value={newSalary.meal_deduction}
                            onChange={(val) => setNewSalary({ ...newSalary, meal_deduction: val })}
                            className="w-full bg-white border border-rose-300 rounded-lg px-2.5 py-1.5 text-xs font-black text-rose-700 focus:outline-hidden focus:border-rose-500"
                            placeholder="Rp 0"
                          />
                          <span className="text-[8px] text-slate-500 block">Biaya makan di outlet</span>
                        </div>

                        {/* 3. Potongan Kehadiran */}
                        <div className="p-2.5 rounded-xl bg-rose-50/40 border border-rose-200 space-y-1">
                          <label className="block text-[10px] font-black text-rose-900">
                            3. Potongan Kehadiran
                          </label>
                          <CurrencyInput
                            value={newSalary.attendance_deduction}
                            onChange={(val) => setNewSalary({ ...newSalary, attendance_deduction: val })}
                            className="w-full bg-white border border-rose-300 rounded-lg px-2.5 py-1.5 text-xs font-black text-rose-700 focus:outline-hidden focus:border-rose-500"
                            placeholder="Rp 0"
                          />
                          <span className="text-[8px] text-slate-500 block">Absen tanpa keterangan / izin</span>
                        </div>
                      </div>
                    </div>

                    {/* Komponen Khusus: Perbantuan Hari Libur / Event (+Day) */}
                    <div className="bg-slate-50/70 p-2.5 rounded-xl border border-slate-200/80 space-y-1.5">
                      <div className="flex items-center justify-between">
                        <span className="text-[10px] font-black text-slate-800 flex items-center gap-1">
                          <Plus className="w-3 h-3 text-[#2563EB]" />
                          <span>Perbantuan Event / Hari Libur (+Day)</span>
                        </span>
                        <span className="text-[8px] text-slate-400">Opsional (isi jika ada tugas)</span>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                        <div>
                          <label className="block text-[8px] font-bold text-slate-500 mb-0.5">Jumlah Hari (+Day)</label>
                          <input
                            type="number"
                            min="0"
                            value={newSalary.plus_day_count || 0}
                            onChange={(e) =>
                              setNewSalary({
                                ...newSalary,
                                plus_day_count: Math.max(0, parseInt(e.target.value) || 0),
                              })
                            }
                            className="w-full bg-white border border-slate-300 rounded-lg px-2 py-1 text-xs font-bold text-slate-900"
                            placeholder="0 Hari"
                          />
                        </div>
                        <div>
                          <label className="block text-[8px] font-bold text-slate-500 mb-0.5">Total Uang Perbantuan (Rp)</label>
                          <CurrencyInput
                            value={newSalary.plus_day_pay}
                            onChange={(val) => setNewSalary({ ...newSalary, plus_day_pay: val })}
                            className="w-full bg-white border border-emerald-300 rounded-lg px-2 py-1 text-xs font-black text-emerald-700"
                            placeholder="Rp 0"
                          />
                        </div>
                        <div>
                          <label className="block text-[8px] font-bold text-slate-500 mb-0.5">Keterangan Event (Opsional)</label>
                          <input
                            type="text"
                            value={newSalary.plus_day_note || ''}
                            onChange={(e) => setNewSalary({ ...newSalary, plus_day_note: e.target.value })}
                            className="w-full bg-white border border-slate-300 rounded-lg px-2 py-1 text-xs text-slate-800"
                            placeholder="Contoh: Event Musik Weekend"
                          />
                        </div>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Status Rilis & Total Preview */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                  <div>
                    <label className="block text-[10px] font-bold text-slate-600 mb-1">Status Rilis Slip</label>
                    <select
                      value={newSalary.is_released ? 'true' : 'false'}
                      onChange={(e) => setNewSalary({ ...newSalary, is_released: e.target.value === 'true' })}
                      className="w-full bg-white border border-slate-300 rounded-xl px-2.5 py-2 text-xs font-bold text-slate-800 cursor-pointer"
                    >
                      <option value="true">Rilis Terbuka (Staf bisa melihat &amp; unduh)</option>
                      <option value="false">Terkunci / Bergembok (Draft Finance)</option>
                    </select>
                  </div>

                  <div className="p-3 bg-blue-50 border border-blue-200 rounded-xl flex items-center justify-between">
                    <div>
                      <span className="text-[10px] font-bold text-blue-900 block">Total Gaji Bersih (THP):</span>
                      <span className="text-[9px] text-blue-700">Total Pendapatan - Total Potongan</span>
                    </div>
                    <span className="font-black text-base text-[#2563EB]">
                      Rp {calculateNetSalary(newSalary).toLocaleString('id-ID')}
                    </span>
                  </div>
                </div>

                <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
                  <button
                    type="button"
                    onClick={() => {
                      setIsAddingSalary(false);
                      setShowDetailedComponents(false);
                    }}
                    className="px-3 py-2 rounded-xl text-xs font-bold text-slate-600 hover:bg-slate-200 transition cursor-pointer"
                  >
                    Batal
                  </button>
                  <button
                    type="submit"
                    className={`px-4 py-2 rounded-xl text-xs font-black shadow-md shadow-blue-500/25 transition flex items-center gap-1.5 cursor-pointer ${
                      newSalary.existing_slip_id
                        ? 'bg-amber-600 hover:bg-amber-700 text-white'
                        : 'bg-[#2563EB] hover:bg-[#1D4ED8] text-white'
                    }`}
                  >
                    {newSalary.existing_slip_id ? (
                      <>
                        <RefreshCw className="w-3.5 h-3.5" />
                        <span>Perbarui Slip Gaji Ini</span>
                      </>
                    ) : (
                      <>
                        <Check className="w-3.5 h-3.5" />
                        <span>Simpan &amp; Terbitkan Slip</span>
                      </>
                    )}
                  </button>
                </div>
              </form>
            )}

            {/* Filter Outlet */}
            <div className="flex items-center gap-1.5 text-[10px] font-bold overflow-x-auto pb-1">
              <span className="text-slate-500">Filter Outlet:</span>
              {['all', 'LazyBloom', 'Deru Ombak', 'Sea Cafe', '3 Pillar'].map((b) => (
                <button
                  key={b}
                  type="button"
                  onClick={() => setSelectedOutletSalary(b)}
                  className={`px-3 py-1 rounded-full border transition shrink-0 ${
                    selectedOutletSalary === b
                      ? 'bg-[#2563EB] text-white border-[#2563EB] font-black shadow-xs'
                      : 'bg-white text-slate-700 border-slate-300 hover:border-slate-400'
                  }`}
                >
                  {b === 'all' ? 'Semua Outlet' : b}
                </button>
              ))}
            </div>

            {/* Tabel Daftar Slip Gaji */}
            <div className="space-y-3">
              {(() => {
                const activeEmployeeIds = new Set(employeesList.map((e) => e.id));
                const filteredSalaries = salaryList.filter(
                  (s) => (selectedOutletSalary === 'all' || s.branch === selectedOutletSalary) && activeEmployeeIds.has(s.employee_id)
                );

                if (filteredSalaries.length === 0) {
                  return (
                    <div className="bg-white rounded-2xl p-8 border border-slate-200/80 text-center shadow-xs space-y-2">
                      <div className="w-10 h-10 rounded-xl bg-slate-100 flex items-center justify-center mx-auto text-slate-400">
                        <Banknote className="w-5 h-5" />
                      </div>
                      <h5 className="text-xs font-bold text-slate-700">Belum Ada Data Penggajian</h5>
                      <p className="text-[11px] text-slate-400 max-w-xs mx-auto">
                        Klik tombol "+ Buat &amp; Terbitkan Slip Gaji Baru" di atas untuk memproses gaji dan denda staf.
                      </p>
                    </div>
                  );
                }

                // Group by period
                const grouped = filteredSalaries.reduce((acc, slip) => {
                  const p = slip.period || 'Periode Lainnya';
                  if (!acc[p]) acc[p] = [];
                  acc[p].push(slip);
                  return acc;
                }, {});

                return Object.entries(grouped).map(([period, slips]) => {
                  const isExpanded = !!expandedPeriods[period];
                  return (
                    <div key={period} className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
                      <button
                        type="button"
                        onClick={() => setExpandedPeriods(prev => ({ ...prev, [period]: !isExpanded }))}
                        className="w-full px-4 py-3 bg-slate-50 flex items-center justify-between hover:bg-slate-100 transition cursor-pointer"
                      >
                        <div className="flex items-center gap-2">
                          <div className="w-8 h-8 rounded-full bg-blue-100 text-blue-700 flex items-center justify-center">
                            <Calendar className="w-4 h-4" />
                          </div>
                          <div className="text-left">
                            <h4 className="text-xs font-black text-slate-900">{period}</h4>
                            <p className="text-[10px] font-medium text-slate-500">{slips.length} Slip Gaji</p>
                          </div>
                        </div>
                        {isExpanded ? (
                          <ChevronUp className="w-4 h-4 text-slate-400" />
                        ) : (
                          <ChevronDown className="w-4 h-4 text-slate-400" />
                        )}
                      </button>
                      
                      {isExpanded && (
                        <div className="p-3 bg-white grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3 border-t border-slate-100">
                          {slips.map((slip) => (
                            <div
                              key={slip.id}
                              className="p-3.5 bg-white border border-slate-200/90 rounded-2xl flex flex-col gap-2.5 hover:border-slate-300 transition shadow-xs w-full overflow-hidden relative"
                            >
                              {slip.is_paid && (
                                <span className="absolute top-3 right-3 text-[9px] font-black px-2 py-0.5 rounded-md bg-emerald-100 text-emerald-800 border border-emerald-200">
                                  Terbayarkan
                                </span>
                              )}
                              {/* Informasi Karyawan & Gaji */}
                              <div className="flex flex-col gap-1">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <h5 className="text-xs font-black text-slate-900 pr-16">{slip.employee_name}</h5>
                                  <span className="text-[9px] font-black px-2 py-0.5 rounded-md bg-blue-100 text-blue-800">
                                    {slip.branch}
                                  </span>
                                </div>
                                <div className="flex flex-wrap items-baseline gap-2 mt-0.5">
                                  <span className="font-black text-sm text-[#2563EB]">
                                    Rp {Number(slip.net_salary || 0).toLocaleString('id-ID')}
                                  </span>
                                  <span className="text-slate-400 text-[10px]">
                                    (Gaji Pokok: Rp {Number(slip.basic_salary || 0).toLocaleString('id-ID')}
                                    {slip.attended_days !== undefined && Number(slip.attended_days) !== 26 ? ` · ${slip.attended_days}/26 Hari` : ''})
                                  </span>
                                </div>
                                {(Number(slip.plus_day_pay) > 0 || Number(slip.plus_day_count) > 0) && (
                                  <div className="mt-0.5">
                                    <span className="text-[9px] font-bold px-2 py-0.5 rounded-md bg-indigo-50 text-indigo-700 border border-indigo-200 inline-block">
                                      +Day: {slip.plus_day_count || 0} Hari (+Rp {Number(slip.plus_day_pay || 0).toLocaleString('id-ID')})
                                    </span>
                                  </div>
                                )}
                              </div>

                              {/* Tombol Aksi: Terbungkus Rapi di Dalam Kotak */}
                              <div className="pt-2.5 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 w-full">
                                {/* Tombol Status Rilis Slip */}
                                <button
                                  type="button"
                                  onClick={() => handleToggleRelease(slip.id, slip.is_released)}
                                  className={`px-2.5 py-1.5 rounded-xl text-[11px] font-black transition flex items-center gap-1.5 shadow-2xs cursor-pointer ${
                                    slip.is_released
                                      ? 'bg-emerald-50 text-emerald-800 border border-emerald-300 hover:bg-emerald-100'
                                      : 'bg-slate-100 text-slate-700 border border-slate-300 hover:bg-slate-200'
                                  }`}
                                  title={slip.is_released ? 'Klik untuk mengunci kembali slip gaji' : 'Klik untuk merilis slip ke staf'}
                                >
                                  {slip.is_released ? (
                                    <>
                                      <Unlock className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                                      <span>Rilis (Terbuka)</span>
                                    </>
                                  ) : (
                                    <>
                                      <Lock className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                                      <span>Terkunci (Draft)</span>
                                    </>
                                  )}
                                </button>

                                {/* Grup Tombol Cetak, Edit, Hapus */}
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  <button
                                    type="button"
                                    onClick={() => setPrintModalSlip(slip)}
                                    className="px-2.5 py-1.5 rounded-xl text-[11px] font-bold bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200 transition flex items-center gap-1 shadow-2xs cursor-pointer"
                                    title="Pratinjau & Cetak Slip PDF Resmi"
                                  >
                                    <Printer className="w-3.5 h-3.5 text-blue-600" />
                                    <span>Cetak</span>
                                  </button>

                                  <button
                                    type="button"
                                    onClick={() => handleEditExistingSlip(slip)}
                                    className="px-2.5 py-1.5 rounded-xl text-[11px] font-bold bg-slate-50 hover:bg-amber-50 hover:text-amber-800 hover:border-amber-300 text-slate-700 border border-slate-200 transition flex items-center gap-1 shadow-2xs cursor-pointer"
                                    title="Edit / Sesuaikan Slip Gaji Ini"
                                  >
                                    <Edit3 className="w-3.5 h-3.5 text-slate-500" />
                                    <span>Edit</span>
                                  </button>

                                  <button
                                    type="button"
                                    onClick={() => handleDeleteSlip(slip)}
                                    className="px-2 py-1.5 rounded-xl text-[11px] font-bold bg-rose-50 hover:bg-rose-100 text-rose-600 border border-rose-200 transition flex items-center gap-1 shadow-2xs cursor-pointer"
                                    title="Hapus Slip Gaji Ini Permanen"
                                  >
                                    <Trash2 className="w-3.5 h-3.5 text-rose-600" />
                                    <span>Hapus</span>
                                  </button>
                                </div>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                });
              })()}
            </div>
          </div>
        </div>
      )}
    </div>

      {/* Modal Pratinjau & Cetak Slip Gaji Resmi Kop 3 Pillar (Admin Finance) */}
      <PayslipPrintModal
        isOpen={!!printModalSlip}
        onClose={() => setPrintModalSlip(null)}
        slip={printModalSlip}
        user={null}
        approvedOvertimes={
          printModalSlip
            ? (overtimeRequests || []).filter(
                (ot) =>
                  ((printModalSlip.employee_id && ot.employee_id === printModalSlip.employee_id) ||
                    ot.employee_name === printModalSlip.employee_name) &&
                  getPeriodFromDate(ot.date) === printModalSlip.period &&
                  ot.status === 'Disetujui Finance'
              )
            : []
        }
        rejectedOvertimes={
          printModalSlip
            ? (overtimeRequests || []).filter(
                (ot) =>
                  ((printModalSlip.employee_id && ot.employee_id === printModalSlip.employee_id) ||
                    ot.employee_name === printModalSlip.employee_name) &&
                  getPeriodFromDate(ot.date) === printModalSlip.period &&
                  ot.status === 'Ditolak Finance'
              )
            : []
        }
      />
      {/* Modal Pratinjau & Konfirmasi Import CSV */}
      <ImportSalaryCSVModal
        isOpen={isImportModalOpen}
        onClose={() => {
          setIsImportModalOpen(false);
          setImportPreviewRows([]);
        }}
        fileName={importFileName}
        previewRows={importPreviewRows}
        onConfirmSave={handleConfirmImport}
        isSaving={isImporting}
      />

      {/* Modal Tolak Pengajuan Lembur */}
      {rejectModal.open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs animate-in fade-in duration-200">
          <div className="bg-white rounded-3xl max-w-md w-full p-6 shadow-2xl border border-slate-150 space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <div className="flex items-center gap-2.5">
                <div className="w-10 h-10 rounded-2xl bg-rose-50 border border-rose-200 flex items-center justify-center text-rose-600">
                  <XCircle className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-sm font-black text-slate-900">Tolak Pengajuan Lembur</h3>
                  <p className="text-[11px] text-slate-500">Berikan alasan jelas agar staf memahami keputusan</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setRejectModal({ open: false, otId: null, employeeName: '', hours: 0, reason: '' })}
                className="w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-500 flex items-center justify-center transition cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="bg-slate-50 rounded-2xl p-3.5 border border-slate-200 space-y-1">
              <div className="flex items-center justify-between text-xs">
                <span className="font-bold text-slate-600">Staf:</span>
                <span className="font-black text-slate-900">{rejectModal.employeeName}</span>
              </div>
              <div className="flex items-center justify-between text-xs">
                <span className="font-bold text-slate-600">Durasi Lembur:</span>
                <span className="font-bold text-slate-900">{rejectModal.hours} Jam</span>
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-bold text-slate-700 block">
                Alasan Penolakan <span className="text-rose-500">*</span>
              </label>
              <textarea
                rows={3}
                value={rejectModal.reason}
                onChange={(e) =>
                  setRejectModal((prev) => ({ ...prev, reason: e.target.value }))
                }
                placeholder="Contoh: Pekerjaan dapat diselesaikan di jam reguler, atau belum ada konfirmasi Leader."
                className="w-full text-xs p-3 rounded-xl border border-slate-200 focus:border-rose-500 focus:ring-2 focus:ring-rose-200 outline-hidden transition"
              />
              <p className="text-[10px] text-slate-400">
                Alasan ini akan tampil secara transparan pada slip gaji staf.
              </p>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={actionLoading}
                onClick={() => setRejectModal({ open: false, otId: null, employeeName: '', hours: 0, reason: '' })}
                className="px-4 py-2 rounded-xl text-xs font-bold text-slate-600 bg-slate-100 hover:bg-slate-200 transition cursor-pointer disabled:opacity-50"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={actionLoading || !rejectModal.reason.trim()}
                onClick={handleConfirmReject}
                className="px-4 py-2 rounded-xl text-xs font-black text-white bg-rose-600 hover:bg-rose-700 shadow-sm transition flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <XCircle className="w-4 h-4" />
                <span>{actionLoading ? 'Memproses...' : 'Konfirmasi Tolak Lembur'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal Tolak Kasbon Staf */}
      {rejectCashbonModalData.open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs animate-in fade-in duration-200">
          <div className="bg-white rounded-3xl max-w-md w-full p-6 shadow-2xl border border-slate-150 space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <div className="flex items-center gap-2.5">
                <div className="w-10 h-10 rounded-2xl bg-rose-50 border border-rose-200 flex items-center justify-center text-rose-600">
                  <XCircle className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-sm font-black text-slate-900">Tolak Pengajuan Kasbon</h3>
                  <p className="text-[11px] text-slate-500">Berikan alasan jelas agar staf memahami keputusan</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setRejectCashbonModalData({ open: false, item: null, reason: '' })}
                className="w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-500 flex items-center justify-center transition cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {rejectCashbonModalData.item && (
              <div className="bg-slate-50 rounded-2xl p-3.5 border border-slate-200 space-y-1">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-bold text-slate-600">Staf:</span>
                  <span className="font-black text-slate-900">
                    {rejectCashbonModalData.item.employee_name} ({rejectCashbonModalData.item.branch || 'Outlet'})
                  </span>
                </div>
                <div className="flex items-center justify-between text-xs">
                  <span className="font-bold text-slate-600">Nominal Diminta:</span>
                  <span className="font-black text-rose-600">
                    {formatRupiah(rejectCashbonModalData.item.nominal)}
                  </span>
                </div>
                <div className="flex items-center justify-between text-xs">
                  <span className="font-bold text-slate-600">Target Periode:</span>
                  <span className="font-bold text-slate-800">
                    {rejectCashbonModalData.item.target_period}
                  </span>
                </div>
                {rejectCashbonModalData.item.reason && (
                  <p className="text-[11px] text-slate-500 italic pt-1 border-t border-slate-200/60 mt-1">
                    &ldquo;{rejectCashbonModalData.item.reason}&rdquo;
                  </p>
                )}
              </div>
            )}

            <div className="space-y-1.5">
              <label className="text-xs font-bold text-slate-700 block">
                Alasan Penolakan <span className="text-rose-500">*</span>
              </label>
              <textarea
                rows={3}
                value={rejectCashbonModalData.reason}
                onChange={(e) =>
                  setRejectCashbonModalData((prev) => ({ ...prev, reason: e.target.value }))
                }
                placeholder="Contoh: Melebihi batas maksimal kasbon bulan berjalan, atau kuota kasbon cabang sudah penuh."
                className="w-full text-xs p-3 rounded-xl border border-slate-200 focus:border-rose-500 focus:ring-2 focus:ring-rose-200 outline-hidden transition"
              />
              <p className="text-[10px] text-slate-400">
                Alasan penolakan ini akan langsung tampil di akun staf pada tab Slip Gaji.
              </p>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setRejectCashbonModalData({ open: false, item: null, reason: '' })}
                className="px-4 py-2 rounded-xl text-xs font-bold text-slate-600 bg-slate-100 hover:bg-slate-200 transition cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={() =>
                  handleRejectCashbon(rejectCashbonModalData.item, rejectCashbonModalData.reason)
                }
                className="px-4 py-2 rounded-xl text-xs font-black text-white bg-rose-600 hover:bg-rose-700 shadow-sm transition flex items-center gap-1.5 cursor-pointer"
              >
                <XCircle className="w-4 h-4" />
                <span>Konfirmasi Tolak Kasbon</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal Catat Kasbon Manual oleh Finance */}
      {manualCashbonModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs animate-in fade-in duration-200">
          <div className="bg-white rounded-3xl max-w-lg w-full p-6 shadow-2xl border border-slate-150 space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <div className="flex items-center gap-2.5">
                <div className="w-10 h-10 rounded-2xl bg-indigo-50 border border-indigo-200 flex items-center justify-center text-indigo-600">
                  <CreditCard className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-sm font-black text-slate-900">Catat Kasbon Manual (Finance)</h3>
                  <p className="text-[11px] text-slate-500">Input pinjaman kasbon staf yang langsung berstatus Disetujui</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setManualCashbonModalOpen(false)}
                className="w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-500 flex items-center justify-center transition cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveManualCashbon} className="space-y-3.5">
              {/* Pilih Karyawan */}
              <div className="space-y-1">
                <label className="text-xs font-bold text-slate-700 block">
                  Pilih Staf / Karyawan <span className="text-rose-500">*</span>
                </label>
                <select
                  required
                  value={manualCashbonForm.employee_id}
                  onChange={(e) =>
                    setManualCashbonForm((prev) => ({ ...prev, employee_id: e.target.value }))
                  }
                  className="w-full text-xs p-2.5 rounded-xl border border-slate-200 bg-white focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100 outline-hidden transition cursor-pointer"
                >
                  <option value="">-- Pilih Staf Penerima Kasbon --</option>
                  {employeesList.map((emp) => (
                    <option key={emp.id} value={emp.id}>
                      {emp.full_name} — {emp.branch || 'Outlet'} {emp.role ? `(${emp.role})` : ''}
                    </option>
                  ))}
                </select>
              </div>

              {/* Nominal Kasbon */}
              <div className="space-y-1">
                <label className="text-xs font-bold text-slate-700 block">
                  Nominal Kasbon <span className="text-rose-500">*</span>
                </label>
                <CurrencyInput
                  value={manualCashbonForm.nominal}
                  onChange={(val) =>
                    setManualCashbonForm((prev) => ({ ...prev, nominal: val }))
                  }
                  className="w-full text-sm font-black p-2.5 rounded-xl border border-slate-200 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100 outline-hidden transition"
                  placeholder="0"
                />
                <div className="flex items-center gap-1.5 flex-wrap pt-1">
                  {[100000, 200000, 300000, 500000, 1000000].map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() =>
                        setManualCashbonForm((prev) => ({ ...prev, nominal: preset }))
                      }
                      className={`px-2.5 py-1 rounded-lg text-[10px] font-bold border transition cursor-pointer ${
                        Number(manualCashbonForm.nominal) === preset
                          ? 'bg-indigo-50 border-indigo-300 text-indigo-700 font-black'
                          : 'bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100'
                      }`}
                    >
                      {formatRupiah(preset)}
                    </button>
                  ))}
                </div>
              </div>

              {/* Tanggal & Periode Potong */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="text-xs font-bold text-slate-700 block">
                    Tanggal Pengambilan <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="date"
                    required
                    value={manualCashbonForm.date}
                    onChange={(e) =>
                      setManualCashbonForm((prev) => ({ ...prev, date: e.target.value }))
                    }
                    className="w-full text-xs p-2.5 rounded-xl border border-slate-200 bg-white focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100 outline-hidden transition cursor-pointer"
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-xs font-bold text-slate-700 block">
                    Target Periode Slip Gaji <span className="text-rose-500">*</span>
                  </label>
                  <select
                    value={manualCashbonForm.target_period}
                    onChange={(e) =>
                      setManualCashbonForm((prev) => ({ ...prev, target_period: e.target.value }))
                    }
                    className="w-full text-xs p-2.5 rounded-xl border border-slate-200 bg-white focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100 outline-hidden transition cursor-pointer"
                  >
                    {MONTHS.map((m) => (
                      <option key={m} value={`${m} ${salaryYear}`}>
                        {m} {salaryYear}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Keperluan / Alasan */}
              <div className="space-y-1">
                <label className="text-xs font-bold text-slate-700 block">
                  Keperluan / Catatan Kasbon
                </label>
                <textarea
                  rows={2}
                  value={manualCashbonForm.reason}
                  onChange={(e) =>
                    setManualCashbonForm((prev) => ({ ...prev, reason: e.target.value }))
                  }
                  placeholder="Contoh: Kasbon darurat perbaikan motor / dicatat manual oleh Finance"
                  className="w-full text-xs p-2.5 rounded-xl border border-slate-200 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100 outline-hidden transition"
                />
              </div>

              <div className="p-3 bg-amber-50 border border-amber-200/80 rounded-2xl flex items-start gap-2">
                <AlertCircle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                <p className="text-[11px] text-amber-800 leading-relaxed">
                  Kasbon yang dicatat oleh Finance akan otomatis berstatus <strong>Disetujui</strong> dan memotong nominal gaji staf pada slip periode yang dipilih saat slip digenerate/dihitung.
                </p>
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setManualCashbonModalOpen(false)}
                  className="px-4 py-2 rounded-xl text-xs font-bold text-slate-600 bg-slate-100 hover:bg-slate-200 transition cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-xl text-xs font-black text-white bg-indigo-600 hover:bg-indigo-700 shadow-sm transition flex items-center gap-1.5 cursor-pointer"
                >
                  <Check className="w-4 h-4" />
                  <span>Simpan Kasbon</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      {/* Modal Detail Laporan Kasir (Kas Outlet) */}
      {selectedReportDetail && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-xs animate-in fade-in duration-200">
          <div className="bg-white rounded-3xl max-w-lg w-full p-5 sm:p-6 shadow-2xl border border-slate-200 space-y-4 max-h-[90vh] overflow-y-auto">
            {/* Header Modal */}
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <div className="flex items-center gap-2.5">
                <div className="w-10 h-10 rounded-2xl bg-emerald-50 text-emerald-700 flex items-center justify-center font-bold border border-emerald-100">
                  <Banknote className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-sm font-black text-slate-900">
                    Laporan Kasir - {selectedReportDetail.branch}
                  </h3>
                  <p className="text-[10px] text-slate-500">
                    {selectedReportDetail.shift_name} &bull; {selectedReportDetail.report_date}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSelectedReportDetail(null)}
                className="p-1.5 text-slate-400 hover:text-slate-700 rounded-xl hover:bg-slate-100 transition cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Receipt Summary Card */}
            <div className="bg-slate-50 rounded-2xl p-4 border border-slate-200 space-y-2.5 font-mono text-xs">
              <div className="flex justify-between text-slate-600">
                <span>Kasir:</span>
                <span className="font-bold text-slate-900">{selectedReportDetail.cashier_name}</span>
              </div>
              <div className="flex justify-between text-slate-600">
                <span>Status:</span>
                <span className={`font-bold ${(selectedReportDetail.status || '').toLowerCase().includes('verifikasi') ? 'text-emerald-600' : 'text-amber-600'}`}>
                  {selectedReportDetail.status || 'Terkirim'}
                </span>
              </div>

              <div className="border-t border-dashed border-slate-300 pt-2 space-y-1.5">
                <div className="flex justify-between">
                  <span className="text-slate-500">Modal Awal Laci:</span>
                  <span className="font-bold text-slate-800">{formatRupiah(selectedReportDetail.starting_cash || 0)}</span>
                </div>
                <div className="flex justify-between text-emerald-700">
                  <span>+ Penjualan Tunai (Cash):</span>
                  <span className="font-bold">{formatRupiah(selectedReportDetail.income_cash || 0)}</span>
                </div>
                <div className="flex justify-between text-blue-700">
                  <span>+ Penjualan Non-Tunai (QRIS):</span>
                  <span className="font-bold">{formatRupiah(selectedReportDetail.income_qris || 0)}</span>
                </div>
                <div className="flex justify-between font-black text-slate-900 pt-1 border-t border-slate-200">
                  <span>= Total Omzet Penjualan:</span>
                  <span>{formatRupiah(selectedReportDetail.total_income || (Number(selectedReportDetail.income_cash || 0) + Number(selectedReportDetail.income_qris || 0)))}</span>
                </div>
              </div>

              <div className="border-t border-dashed border-slate-300 pt-2 space-y-1.5">
                <div className="flex justify-between text-rose-700">
                  <span>- Total Pengeluaran (Petty Cash):</span>
                  <span className="font-bold">-{formatRupiah(selectedReportDetail.expense_amount || 0)}</span>
                </div>
                {selectedReportDetail.expense_notes && (
                  <div className="bg-white p-2 rounded-xl border border-slate-200 text-[11px] text-slate-700 whitespace-pre-line">
                    {selectedReportDetail.expense_notes}
                  </div>
                )}
              </div>

              <div className="border-t border-dashed border-slate-300 pt-2 space-y-1.5">
                <div className="flex justify-between text-slate-700">
                  <span>Ekspektasi Uang Kas Laci:</span>
                  <span className="font-bold">{formatRupiah(selectedReportDetail.expected_cash || 0)}</span>
                </div>
                <div className="flex justify-between text-slate-900 font-bold">
                  <span>Uang Fisik di Laci:</span>
                  <span className="font-black text-sm">{formatRupiah(selectedReportDetail.actual_cash_counted || 0)}</span>
                </div>
                <div className="flex justify-between font-black pt-1">
                  <span>Status Selisih Kas:</span>
                  <span className={Number(selectedReportDetail.cash_difference) === 0 ? 'text-emerald-700' : Number(selectedReportDetail.cash_difference) < 0 ? 'text-rose-700' : 'text-blue-700'}>
                    {Number(selectedReportDetail.cash_difference) === 0
                      ? 'PAS (Rp 0)'
                      : Number(selectedReportDetail.cash_difference) < 0
                      ? `KURANG (${formatRupiah(selectedReportDetail.cash_difference)})`
                      : `LEBIH (+${formatRupiah(selectedReportDetail.cash_difference)})`}
                  </span>
                </div>
              </div>

              {selectedReportDetail.notes && (
                <div className="border-t border-dashed border-slate-300 pt-2 text-[11px] text-slate-600">
                  <span className="font-bold">Catatan Kasir:</span> {selectedReportDetail.notes}
                </div>
              )}
            </div>

            {/* Buttons */}
            <div className="flex items-center gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setSelectedReportDetail(null)}
                className="flex-1 py-2.5 rounded-xl border border-slate-200 text-slate-600 text-xs font-bold hover:bg-slate-50 transition cursor-pointer"
              >
                Tutup
              </button>

              {!selectedReportDetail.is_archived && !(selectedReportDetail.status || '').toLowerCase().includes('verifikasi') && (
                <button
                  type="button"
                  disabled={verifyingReportId === selectedReportDetail.id}
                  onClick={() => handleVerifyCashierReport(selectedReportDetail)}
                  className="flex-1 py-2.5 rounded-xl bg-purple-600 hover:bg-purple-700 text-white text-xs font-black shadow-md shadow-purple-500/20 transition cursor-pointer disabled:opacity-50 flex items-center justify-center gap-1.5"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>{verifyingReportId === selectedReportDetail.id ? 'Memverifikasi...' : 'Verifikasi Finance'}</span>
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ================= MODAL PREVIEW SURAT DOKTER / DOKUMEN IZIN ================= */}
      {previewDocUrl && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-xs animate-in fade-in duration-200">
          <div className="relative max-w-md w-full bg-slate-900 rounded-3xl overflow-hidden shadow-2xl border border-slate-800 p-2">
            <button
              type="button"
              onClick={() => setPreviewDocUrl(null)}
              className="absolute top-4 right-4 z-10 p-2 bg-black/60 text-white rounded-full hover:bg-black transition cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
            <img src={previewDocUrl} alt="Dokumen Izin" className="w-full h-auto rounded-2xl object-contain max-h-[80vh]" />
          </div>
        </div>
      )}

      {/* ================= MODAL ALASAN PENOLAKAN IZIN / KOREKSI ================= */}
      {rejectNoteModal.open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-xs animate-in fade-in duration-200">
          <div className="relative max-w-sm w-full bg-white rounded-3xl p-5 shadow-2xl border border-slate-100 space-y-4">
            <div className="flex items-center justify-between pb-2 border-b border-slate-100">
              <h4 className="text-xs font-black text-slate-900">
                Alasan Penolakan ({rejectNoteModal.name})
              </h4>
              <button
                type="button"
                onClick={() => setRejectNoteModal({ open: false, type: '', id: '', name: '', note: '' })}
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <p className="text-[11px] text-slate-500">
              Tuliskan alasan penolakan agar staf memahami keputusan Finance:
            </p>

            <textarea
              rows={3}
              value={rejectNoteModal.note}
              onChange={(e) => setRejectNoteModal((prev) => ({ ...prev, note: e.target.value }))}
              placeholder="Contoh: Jadwal sangat padat / Keterlambatan melebihi batas toleransi."
              className="w-full bg-slate-50 border border-slate-200 rounded-xl p-3 text-xs font-medium text-slate-900 focus:outline-none focus:border-rose-500 focus:bg-white"
              autoFocus
            />

            <div className="flex items-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => setRejectNoteModal({ open: false, type: '', id: '', name: '', note: '' })}
                className="flex-1 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-bold transition cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={handleConfirmRejectNote}
                className="flex-1 py-2.5 bg-rose-600 hover:bg-rose-700 text-white rounded-xl text-xs font-black shadow-md shadow-rose-500/20 transition cursor-pointer"
              >
                Tolak Pengajuan
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
