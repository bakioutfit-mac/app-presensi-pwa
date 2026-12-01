'use client';

import React, { createContext, useContext, useState, useEffect } from 'react';
import { supabase } from '@/lib/supabase';
import { OUTLETS, getOutletByName, saveOutletsConfig } from '@/lib/outlets';
import { getLocalDateString } from '@/lib/date';
import { getOvertimeRateByPosition } from '@/lib/overtimeRates';

const AuthContext = createContext(null);

// Helper validasi format UUID Postgres
export const isValidUUID = (id) =>
  typeof id === 'string' &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);

// Helper generate UUID v4 standar RFC 4122
export const generateUUID = () => {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
};

const MONTH_NAMES_LIST = [
  'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
  'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'
];

export const getPeriodFromDate = (dateStr) => {
  if (!dateStr) return `${MONTH_NAMES_LIST[new Date().getMonth()]} ${new Date().getFullYear()}`;
  const parts = String(dateStr).split('-');
  if (parts.length === 3) {
    const mIdx = Number(parts[1]) - 1;
    const year = parts[0];
    return `${MONTH_NAMES_LIST[mIdx] || 'September'} ${year}`;
  }
  return `${MONTH_NAMES_LIST[new Date().getMonth()]} ${new Date().getFullYear()}`;
};

// Akun demo dinonaktifkan (Karyawan diinput murni lewat aplikasi / Supabase)
export const DEMO_USERS = {};

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const [todayAttendance, setTodayAttendance] = useState(null);
  const [activeLeave, setActiveLeave] = useState(null);

  // 3 Mode Admin: 'owner' | 'leader' | 'finance' | null
  const [adminRole, setAdminRole] = useState(null);

  // PIN Admin (Owner: 123123 | Leader: 987321 | Finance: 020103 | Monitoring: 654321)
  const [adminPins, setAdminPins] = useState({
    owner: '123123', // PIN Owner Executive
    leader: '987321', // PIN Admin Leader
    finance: '020103', // PIN Admin Finance
    monitoring: '654321', // PIN Khusus Tab Monitoring (legacy)
  });

  // Outlets state (disinkronkan dengan koordinat GPS terbaru)
  const [outletsList, setOutletsList] = useState(OUTLETS);

  // State pengajuan lembur dari Admin Leader ke Admin Finance
  const [overtimeRequests, setOvertimeRequests] = useState([]);

  // State pengajuan koreksi keterlambatan dari Staf ke Admin Leader
  const [lateCorrections, setLateCorrections] = useState([]);

  // State daftar ID staf yang diberi izin bebas radius (tugas lapangan / mobile) oleh Owner
  const [fieldStaffIds, setFieldStaffIds] = useState([]);

  // 1. Sinkronisasi daftar pengajuan lembur dari Cloud (Supabase overtimes / admin_settings)
  const loadOvertimeRequests = async () => {
    let allRequests = [];

    // Coba ambil dari tabel overtimes jika tabel sudah ada di Supabase
    try {
      const { data: otRows, error: otErr } = await supabase
        .from('overtimes')
        .select('*')
        .order('created_at', { ascending: false });
      if (!otErr && otRows && otRows.length > 0) {
        allRequests = otRows;
      }
    } catch (e) {}

    // Ambil sinkronisasi dari admin_settings (role: 'overtime_requests')
    try {
      const { data: settingRow } = await supabase
        .from('admin_settings')
        .select('description')
        .eq('role', 'overtime_requests')
        .maybeSingle();

      if (settingRow?.description) {
        const parsed = JSON.parse(settingRow.description);
        if (Array.isArray(parsed) && parsed.length > 0) {
          const existingIds = new Set(allRequests.map((r) => r.id));
          parsed.forEach((item) => {
            if (!existingIds.has(item.id)) {
              allRequests.push(item);
              existingIds.add(item.id);
            }
          });
        }
      }
    } catch (e) {}

    // Fallback localStorage
    if (typeof window !== 'undefined') {
      try {
        const local = JSON.parse(localStorage.getItem('pwa_overtime_requests') || '[]');
        if (Array.isArray(local) && local.length > 0) {
          const existingIds = new Set(allRequests.map((r) => r.id));
          local.forEach((item) => {
            if (!existingIds.has(item.id)) {
              allRequests.push(item);
              existingIds.add(item.id);
            }
          });
        }
      } catch (e) {}
    }

    allRequests.sort(
      (a, b) => new Date(b.created_at || b.date).getTime() - new Date(a.created_at || a.date).getTime()
    );

    setOvertimeRequests(allRequests);
    if (typeof window !== 'undefined') {
      localStorage.setItem('pwa_overtime_requests', JSON.stringify(allRequests));
    }
    return allRequests;
  };

  // Helper sinkronisasi state lembur ke cloud (merge-before-write agar anti-timpa antar perangkat)
  const mergeAndSyncOvertimeCloud = async (localUpdates = [], fallbackFullList = []) => {
    let cloudList = [];
    try {
      const { data: settingRow } = await supabase
        .from('admin_settings')
        .select('description')
        .eq('role', 'overtime_requests')
        .maybeSingle();

      if (settingRow?.description) {
        const parsed = JSON.parse(settingRow.description);
        if (Array.isArray(parsed)) {
          cloudList = parsed;
        }
      }
    } catch (e) {}

    // Gabungkan data lama + cloud terbaru + perubahan terbaru (berdasarkan ID)
    const byId = new Map();
    for (const item of [...fallbackFullList, ...cloudList]) {
      if (item?.id) byId.set(item.id, item);
    }
    for (const upd of localUpdates) {
      if (upd?.id) {
        byId.set(upd.id, { ...(byId.get(upd.id) || {}), ...upd });
      }
    }

    const mergedList = Array.from(byId.values()).sort(
      (a, b) => new Date(b.created_at || b.date || 0).getTime() - new Date(a.created_at || a.date || 0).getTime()
    );

    if (typeof window !== 'undefined') {
      localStorage.setItem('pwa_overtime_requests', JSON.stringify(mergedList));
    }

    try {
      await supabase.from('admin_settings').upsert(
        {
          role: 'overtime_requests',
          pin: '000000',
          name: 'Daftar Pengajuan Lembur',
          description: JSON.stringify(mergedList),
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'role' }
      );
    } catch (e) {
      console.warn('Sync overtimes to admin_settings error:', e);
    }

    return mergedList;
  };

  // 2. Sinkronisasi daftar pengajuan koreksi keterlambatan (Supabase attendance_corrections / admin_settings)
  const loadLateCorrections = async () => {
    let all = [];
    try {
      const { data, error } = await supabase
        .from('attendance_corrections')
        .select('*')
        .order('created_at', { ascending: false });
      if (!error && data && data.length > 0) {
        all = data;
      }
    } catch (e) {}

    // Fallback sync via admin_settings
    try {
      const { data: settingRow } = await supabase
        .from('admin_settings')
        .select('description')
        .eq('role', 'attendance_corrections')
        .maybeSingle();
      if (settingRow?.description) {
        const parsed = JSON.parse(settingRow.description);
        if (Array.isArray(parsed) && parsed.length > 0) {
          const existingIds = new Set(all.map((r) => r.id));
          parsed.forEach((item) => {
            if (!existingIds.has(item.id)) {
              all.push(item);
              existingIds.add(item.id);
            }
          });
        }
      }
    } catch (e) {}

    // Fallback localStorage
    if (typeof window !== 'undefined') {
      try {
        const local = JSON.parse(localStorage.getItem('pwa_late_corrections') || '[]');
        if (Array.isArray(local) && local.length > 0) {
          const existingIds = new Set(all.map((r) => r.id));
          local.forEach((item) => {
            if (!existingIds.has(item.id)) {
              all.push(item);
              existingIds.add(item.id);
            }
          });
        }
      } catch (e) {}
    }

    all.sort((a, b) => new Date(b.created_at || b.attendance_date || 0).getTime() - new Date(a.created_at || a.attendance_date || 0).getTime());
    setLateCorrections(all);
    if (typeof window !== 'undefined') {
      localStorage.setItem('pwa_late_corrections', JSON.stringify(all));
    }
    return all;
  };

  // Merge-before-write ke cloud admin_settings agar pengajuan koreksi antar perangkat tidak saling menimpa
  const mergeAndSyncCorrectionsCloud = async (localUpdates = [], fallbackFullList = []) => {
    let cloudList = [];
    try {
      const { data: settingRow } = await supabase
        .from('admin_settings')
        .select('description')
        .eq('role', 'attendance_corrections')
        .maybeSingle();
      if (settingRow?.description) {
        const parsed = JSON.parse(settingRow.description);
        if (Array.isArray(parsed)) {
          cloudList = parsed;
        }
      }
    } catch (e) {}

    const byId = new Map();
    for (const item of [...fallbackFullList, ...cloudList]) {
      if (item?.id) byId.set(item.id, item);
    }
    for (const upd of localUpdates) {
      if (upd?.id) {
        byId.set(upd.id, { ...(byId.get(upd.id) || {}), ...upd });
      }
    }

    const mergedList = Array.from(byId.values()).sort(
      (a, b) => new Date(b.created_at || b.attendance_date || 0).getTime() - new Date(a.created_at || a.attendance_date || 0).getTime()
    );

    if (typeof window !== 'undefined') {
      localStorage.setItem('pwa_late_corrections', JSON.stringify(mergedList));
    }
    try {
      await supabase.from('admin_settings').upsert(
        {
          role: 'attendance_corrections',
          pin: '000000',
          name: 'Daftar Pengajuan Koreksi Keterlambatan',
          description: JSON.stringify(mergedList),
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'role' }
      );
    } catch (e) {
      console.warn('Sync late corrections to admin_settings error:', e);
    }

    return mergedList;
  };

  // 3. Load & sync daftar staf bebas radius dari admin_settings
  const loadFieldStaffIds = async () => {
    try {
      const { data } = await supabase
        .from('admin_settings')
        .select('description')
        .eq('role', 'field_staff_ids')
        .maybeSingle();

      if (data?.description) {
        const ids = JSON.parse(data.description);
        if (Array.isArray(ids)) {
          setFieldStaffIds(ids);
          if (typeof window !== 'undefined') {
            localStorage.setItem('pwa_field_staff_ids', JSON.stringify(ids));
          }
          return ids;
        }
      }
    } catch (e) {
      console.warn('Failed to load field_staff_ids from admin_settings:', e);
    }
    if (typeof window !== 'undefined') {
      try {
        const cached = JSON.parse(localStorage.getItem('pwa_field_staff_ids') || '[]');
        if (Array.isArray(cached) && cached.length > 0) {
          setFieldStaffIds(cached);
          return cached;
        }
      } catch (e) {}
    }
    return [];
  };

  const updateFieldStaffAccess = async (staffId, isAllowed) => {
    let updated = [];
    if (isAllowed) {
      updated = Array.from(new Set([...fieldStaffIds, staffId]));
    } else {
      updated = fieldStaffIds.filter((id) => id !== staffId);
    }
    setFieldStaffIds(updated);
    if (typeof window !== 'undefined') {
      localStorage.setItem('pwa_field_staff_ids', JSON.stringify(updated));
    }
    try {
      await supabase.from('admin_settings').upsert(
        {
          role: 'field_staff_ids',
          pin: '000000',
          name: 'Daftar ID Staf Bebas Radius',
          description: JSON.stringify(updated),
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'role' }
      );
    } catch (e) {
      console.warn('Sync field_staff_ids error:', e);
    }
    return { success: true, data: updated };
  };

  // Helper konversi role string ke adminRole aktif
  const mapRoleToAdminRole = (roleStr) => {
    const r = (roleStr || '').toLowerCase();
    if (r === 'admin_owner' || r === 'owner') return 'owner';
    if (r === 'admin_finance' || r === 'finance') return 'finance';
    return '';
  };

  // Sinkronisasi data profil & role terbaru dari Supabase ke state & localStorage
  const syncUserProfile = async (targetUser = null) => {
    const activeUser = targetUser || user;
    if (!activeUser) return;

    // Lewati akun demo default
    if (
      ['admin-owner-default', 'admin-leader-default', 'admin-finance-default', 'demo-cashier-lazybloom'].includes(
        activeUser.id
      )
    ) {
      return;
    }

    try {
      let query = supabase.from('employees').select('*');
      if (activeUser.id && isValidUUID(activeUser.id)) {
        query = query.eq('id', activeUser.id);
      } else if (activeUser.phone) {
        query = query.eq('phone', activeUser.phone);
      } else {
        return;
      }

      const { data: latest, error } = await query.maybeSingle();
      if (!error && latest) {
        // Jika akun dinonaktifkan / resign oleh Owner, otomatis logout
        if (latest.status === 'inactive' || latest.status === 'nonaktif' || latest.is_active === false) {
          logout();
          return;
        }

        const currentRole = (activeUser.role || '').toLowerCase();
        const newRole = (latest.role || '').toLowerCase();

        setUser(latest);
        localStorage.setItem('pwa_presensi_user', JSON.stringify(latest));

        // Jika role di Supabase berubah, update adminRole seketika
        if (currentRole !== newRole || targetUser) {
          setAdminRole(mapRoleToAdminRole(latest.role));
        }
      }
    } catch (err) {
      console.warn('Auto-refresh user profile error:', err);
    }
  };

  // Initialize session and admin PINs on mount
  useEffect(() => {
    try {
      const stored = localStorage.getItem('pwa_presensi_user');
      if (stored) {
        const parsed = JSON.parse(stored);
        // Hapus sesi dummy lama jika masih tersimpan di browser pengguna
        if (['085775560400', '081233445566', '081998877665'].includes(parsed.phone)) {
          localStorage.removeItem('pwa_presensi_user');
          setUser(null);
        } else {
          setUser(parsed);
          setAdminRole(mapRoleToAdminRole(parsed.role));
        }
      }

      const storedAttendance = localStorage.getItem('pwa_today_attendance');
      if (storedAttendance) {
        setTodayAttendance(JSON.parse(storedAttendance));
      }

      const storedLeave = localStorage.getItem('pwa_active_leave');
      if (storedLeave) {
        try {
          const parsed = JSON.parse(storedLeave);
          const today = getLocalDateString();
          const isTodayValid =
            parsed.status === 'Disetujui' &&
            today >= (parsed.start_date || '') &&
            today <= (parsed.end_date || parsed.start_date || '');
          if (isTodayValid) {
            setActiveLeave(parsed);
          } else {
            localStorage.removeItem('pwa_active_leave');
            setActiveLeave(null);
          }
        } catch {
          localStorage.removeItem('pwa_active_leave');
          setActiveLeave(null);
        }
      }

      // Muat PIN admin tersimpan jika ada
      const storedPins = localStorage.getItem('pwa_admin_pins');
      if (storedPins) {
        try {
          const parsedPins = JSON.parse(storedPins);
          setAdminPins((prev) => ({ ...prev, ...parsedPins }));
        } catch (e) {}
      } else {
        localStorage.setItem('pwa_admin_pins', JSON.stringify({ owner: '123123', leader: '987321', finance: '020103', monitoring: '654321' }));
      }

      // Muat koordinat outlet tersimpan
      const storedOutlets = localStorage.getItem('pwa_outlets_config');
      if (storedOutlets) {
        setOutletsList(JSON.parse(storedOutlets));
      }

      // Muat pengajuan lembur tersimpan
      const storedOvertimes = localStorage.getItem('pwa_overtime_requests');
      if (storedOvertimes) {
        try {
          setOvertimeRequests(JSON.parse(storedOvertimes));
        } catch (e) {}
      }

      // Muat pengajuan koreksi keterlambatan tersimpan
      const storedCorrections = localStorage.getItem('pwa_late_corrections');
      if (storedCorrections) {
        try {
          setLateCorrections(JSON.parse(storedCorrections));
        } catch (e) {}
      }

      // Sync data admin PIN, outlets & pengajuan lembur/koreksi dari Supabase jika ada
      (async () => {
        // Revalidasi profil & role pengguna terkini dari Supabase
        const currentStored = localStorage.getItem('pwa_presensi_user');
        if (currentStored) {
          try {
            await syncUserProfile(JSON.parse(currentStored));
          } catch (e) {}
        }

        try {
          await loadOvertimeRequests();
        } catch (e) {}

        try {
          await loadLateCorrections();
          await loadFieldStaffIds();
        } catch (e) {}

        try {
          const { data: adminData } = await supabase.from('admin_settings').select('role, pin');
          if (adminData && adminData.length > 0) {
            const remotePins = {};
            adminData.forEach((item) => {
              if (item.role && item.pin) remotePins[item.role] = item.pin;
            });
            setAdminPins((prev) => {
              const merged = { ...prev, ...remotePins };
              localStorage.setItem('pwa_admin_pins', JSON.stringify(merged));
              return merged;
            });
          }
        } catch (e) {
          // Table might not exist yet
        }

        try {
          const { data: outletsData } = await supabase.from('outlets_config').select('*');
          if (outletsData && outletsData.length > 0) {
            setOutletsList((prev) => {
              const updated = prev.map((o) => {
                const found = outletsData.find((dbO) => dbO.id === o.id || dbO.name.toLowerCase() === o.name.toLowerCase());
                if (found) {
                  return {
                    ...o,
                    address: found.address || o.address,
                    coords: {
                      lat: parseFloat(found.latitude || o.coords.lat),
                      lng: parseFloat(found.longitude || o.coords.lng),
                      radiusMeters: parseInt(found.radius_meters || o.coords.radiusMeters || 50, 10),
                    },
                  };
                }
                return o;
              });
              saveOutletsConfig(updated);
              return updated;
            });
          }
        } catch (e) {
          // Table might not exist yet
        }
      })();
    } catch (e) {
      console.warn('Failed to load local session:', e);
    } finally {
      setLoading(false);
    }
  }, []);

  // Fetch today's attendance for the logged-in user
  const loadAttendanceAndLeave = async (employee) => {
    if (!employee) return;
    const todayStr = getLocalDateString();

    // Supabase query jika user id berformat valid UUID
    if (isValidUUID(employee.id)) {
      try {
        let attData = null;
        const { data, error: attError } = await supabase
          .from('attendance')
          .select('*')
          .eq('employee_id', employee.id)
          .eq('attendance_date', todayStr)
          .maybeSingle();

        if (!attError && data) {
          attData = data;
        } else if (!attError && !data) {
          // Fallback: cek jika ada presensi aktif yang belum checkout dalam 20 jam terakhir
          const { data: openAtt } = await supabase
            .from('attendance')
            .select('*')
            .eq('employee_id', employee.id)
            .is('check_out_time', null)
            .order('created_at', { ascending: false })
            .limit(1)
            .maybeSingle();

          if (openAtt && openAtt.check_in_time) {
            const checkInTime = new Date(openAtt.check_in_time).getTime();
            const hoursSince = (Date.now() - checkInTime) / (1000 * 60 * 60);
            if (hoursSince >= 0 && hoursSince < 20) {
              attData = openAtt;
            }
          }
        }

        if (attData) {
          setTodayAttendance(attData);
          localStorage.setItem('pwa_today_attendance', JSON.stringify(attData));
        } else {
          // Cek apakah local storage masih memiliki data presensi hari ini untuk user ini
          const stored = localStorage.getItem('pwa_today_attendance');
          if (stored) {
            try {
              const parsed = JSON.parse(stored);
              const isSameDay = parsed.attendance_date === todayStr;
              const isRecentOpen = !parsed.check_out_time && parsed.check_in_time &&
                ((Date.now() - new Date(parsed.check_in_time).getTime()) / (1000 * 60 * 60) < 20);

              if ((isSameDay || isRecentOpen) && parsed.employee_id === employee.id && parsed.check_in_time) {
                setTodayAttendance(parsed);
                // Sinkronkan ke Supabase
                const cleanPayload = {
                  employee_id: parsed.employee_id,
                  branch: parsed.branch || 'LazyBloom',
                  attendance_date: parsed.attendance_date || todayStr,
                  check_in_time: parsed.check_in_time || null,
                  check_out_time: parsed.check_out_time || null,
                  check_in_photo: parsed.check_in_photo || null,
                  check_out_photo: parsed.check_out_photo || null,
                  check_in_lat: parsed.check_in_lat != null ? Number(parsed.check_in_lat) : null,
                  check_in_lng: parsed.check_in_lng != null ? Number(parsed.check_in_lng) : null,
                  check_out_lat: parsed.check_out_lat != null ? Number(parsed.check_out_lat) : null,
                  check_out_lng: parsed.check_out_lng != null ? Number(parsed.check_out_lng) : null,
                  status: parsed.status || 'Hadir',
                  working_hours_seconds: Number(parsed.working_hours_seconds || 0),
                };
                supabase.from('attendance').upsert(cleanPayload, { onConflict: 'employee_id, attendance_date' });
              } else {
                setTodayAttendance(null);
                localStorage.removeItem('pwa_today_attendance');
              }
            } catch (e) {
              setTodayAttendance(null);
              localStorage.removeItem('pwa_today_attendance');
            }
          } else {
            setTodayAttendance(null);
          }
        }

        const { data: leaveData, error: leaveError } = await supabase
          .from('leaves')
          .select('*')
          .eq('employee_id', employee.id)
          .lte('start_date', todayStr)
          .gte('end_date', todayStr)
          .eq('status', 'Disetujui')
          .maybeSingle();

        if (!leaveError && leaveData) {
          setActiveLeave(leaveData);
          localStorage.setItem('pwa_active_leave', JSON.stringify(leaveData));
        } else {
          // Jika tidak ada izin aktif yang disetujui hari ini, bersihkan cache agar presensi bisa jalan
          setActiveLeave(null);
          localStorage.removeItem('pwa_active_leave');
        }
      } catch (err) {
        console.warn('Could not fetch attendance/leave from Supabase, using local cache:', err);
      }
    }
  };

  useEffect(() => {
    if (user) {
      loadAttendanceAndLeave(user);
    }
  }, [user]);

  // Listener event perubahan status izin (misal di-approve/reject oleh Admin Finance)
  useEffect(() => {
    const handleLeaveStatusChanged = () => {
      if (user) {
        loadAttendanceAndLeave(user);
      }
    };
    window.addEventListener('pwa_leave_status_changed', handleLeaveStatusChanged);
    return () => window.removeEventListener('pwa_leave_status_changed', handleLeaveStatusChanged);
  }, [user]);

  // Auto-refresh sesi saat pengguna kembali membuka tab / aplikasi PWA aktif
  useEffect(() => {
    let lastSync = 0;
    const handleActive = () => {
      const now = Date.now();
      // Throttle minimal 10 detik agar tidak membebani Supabase
      if (now - lastSync > 10000 && typeof document !== 'undefined' && document.visibilityState === 'visible') {
        lastSync = now;
        syncUserProfile();
      }
    };

    if (typeof window !== 'undefined') {
      window.addEventListener('visibilitychange', handleActive);
      window.addEventListener('focus', handleActive);
    }

    return () => {
      if (typeof window !== 'undefined') {
        window.removeEventListener('visibilitychange', handleActive);
        window.removeEventListener('focus', handleActive);
      }
    };
  }, [user]);

  // Verifikasi PIN Admin (Owner, Leader, Finance, atau Tab Monitoring)
  const verifyAdminPin = (role, inputPin) => {
    const cleanPin = (inputPin || '').trim();
    const fallbackPin =
      role === 'owner' ? '123123' : role === 'leader' ? '987321' : role === 'finance' ? '020103' : role === 'monitoring' ? '654321' : '123456';
    const currentPin = adminPins?.[role] || fallbackPin;
    if (cleanPin === currentPin) {
      if (role === 'owner' || role === 'leader' || role === 'finance') {
        setAdminRole(role);
      }
      return { success: true, role };
    }
    return {
      success: false,
      error: `PIN ${
        role === 'owner' ? 'Owner Executive' : role === 'monitoring' ? 'Akses Monitoring' : role === 'leader' ? 'Admin Leader' : 'Finance'
      } salah! Silakan periksa kembali.`,
    };
  };

  // Perbarui PIN Admin
  const updateAdminPin = async (role, newPin) => {
    const cleanPin = (newPin || '').trim();
    if (!cleanPin || cleanPin.length !== 6 || !/^\d{6}$/.test(cleanPin)) {
      return { success: false, error: 'PIN harus berupa 6 digit angka numerik.' };
    }

    const updated = {
      ...adminPins,
      [role]: cleanPin,
    };

    setAdminPins(updated);
    if (typeof window !== 'undefined') {
      localStorage.setItem('pwa_admin_pins', JSON.stringify(updated));
    }

    // 1. Simpan / upsert ke Supabase tabel admin_settings dengan field 'name' yang wajib ada
    try {
      const roleName =
        role === 'owner'
          ? 'Owner Executive'
          : role === 'leader'
          ? 'Admin Leader'
          : role === 'finance'
          ? 'Admin Finance'
          : 'PIN Monitoring Presensi';
      const roleDesc =
        role === 'owner'
          ? 'PIN Verifikasi Owner (Monitoring, Titik GPS, Persetujuan)'
          : role === 'leader'
          ? 'PIN Verifikasi Admin Leader (Shift, Lembur, Staf)'
          : role === 'finance'
          ? 'PIN Verifikasi Admin Finance (Gaji & Lembur)'
          : 'PIN Khusus Akses Tab Monitoring Admin Leader';

      const { error: upsertErr } = await supabase.from('admin_settings').upsert(
        {
          role,
          name: roleName,
          pin: cleanPin,
          description: roleDesc,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'role' }
      );
      if (upsertErr) {
        console.warn('Supabase admin_settings upsert error:', upsertErr);
      }
    } catch (e) {
      console.warn('Supabase admin_settings upsert exception:', e);
    }

    // 2. Simpan juga ke tabel employees jika akun admin terdaftar (mendukung role dengan atau tanpa prefix 'admin_')
    try {
      const targetRoles =
        role === 'owner'
          ? ['owner', 'admin_owner']
          : role === 'leader'
          ? ['leader', 'admin_leader']
          : ['finance', 'admin_finance'];

      await supabase
        .from('employees')
        .update({ pin: cleanPin })
        .in('role', targetRoles);
    } catch (e) {
      console.warn('Supabase employees update error:', e);
    }

    return { success: true, pins: updated };
  };

  // Perbarui Koordinat Outlet dari Admin Finance
  const updateOutletCoords = async (outletId, newCoords) => {
    const lat = parseFloat(newCoords.lat);
    const lng = parseFloat(newCoords.lng);
    const radius = parseInt(newCoords.radiusMeters || 50, 10);
    const address = newCoords.address;

    const updated = outletsList.map((o) => {
      if (o.id === outletId) {
        return {
          ...o,
          address: address || o.address,
          coords: {
            lat: !isNaN(lat) ? lat : o.coords.lat,
            lng: !isNaN(lng) ? lng : o.coords.lng,
            radiusMeters: !isNaN(radius) ? radius : 50,
          },
        };
      }
      return o;
    });

    setOutletsList(updated);
    saveOutletsConfig(updated);

    // Simpan ke Supabase outlets_config jika tabel ada
    try {
      const targetOutlet = updated.find((o) => o.id === outletId);
      if (targetOutlet) {
        await supabase.from('outlets_config').upsert(
          {
            id: targetOutlet.id,
            name: targetOutlet.name,
            address: targetOutlet.address,
            latitude: targetOutlet.coords.lat,
            longitude: targetOutlet.coords.lng,
            radius_meters: targetOutlet.coords.radiusMeters,
            updated_at: new Date().toISOString(),
          },
          { onConflict: 'id' }
        );
      }
    } catch (e) {
      console.warn('Supabase outlets_config upsert error:', e);
    }

    return { success: true, outlets: updated };
  };

  // Login method (Mendukung Staf, Admin Leader, & Admin Finance dari 1 Pintu Login)
  const login = async (phone, pin) => {
    setLoading(true);
    try {
      const cleanPhone = (phone || '').trim();
      const cleanPin = (pin || '').trim();

      // 0. Akun Default / Uji Coba untuk Owner
      const isDefaultOwner =
        ['081100000000', '081200000000', '081234567890'].includes(cleanPhone) &&
        [adminPins?.owner, '123123', '000000'].includes(cleanPin);

      if (isDefaultOwner) {
        const ownerData = {
          id: 'admin-owner-default',
          employee_id: 'OWNER_01',
          full_name: 'Bapak / Ibu Owner',
          phone: cleanPhone,
          pin: cleanPin,
          role: 'admin_owner',
          position: 'Owner & Executive Director',
          branch: '3 Pillar',
        };
        setUser(ownerData);
        setAdminRole('owner');
        localStorage.setItem('pwa_presensi_user', JSON.stringify(ownerData));
        return { success: true, user: ownerData };
      }

      // 1. Akun Default / Uji Coba untuk Admin Leader
      const isDefaultLeader =
        ['081122334455', '081200000001', '081234567891'].includes(cleanPhone) &&
        [adminPins?.leader, '987321', '112233'].includes(cleanPin);

      if (isDefaultLeader) {
        const leaderData = {
          id: 'admin-leader-default',
          employee_id: 'ADM_LDR1',
          full_name: 'Admin Leader Operational',
          phone: cleanPhone,
          pin: cleanPin,
          role: 'admin_leader',
          position: 'Operational Area Leader',
          branch: '3 Pillar HQ',
        };
        setUser(leaderData);
        setAdminRole(''); // Leader mulai dari staf
        localStorage.setItem('pwa_presensi_user', JSON.stringify(leaderData));
        return { success: true, user: leaderData };
      }

      // 2. Akun Default / Uji Coba untuk Admin Finance
      const isDefaultFinance =
        ['081199887766', '081200000002', '081234567892'].includes(cleanPhone) &&
        [adminPins?.finance, '020103', '445566'].includes(cleanPin);

      if (isDefaultFinance) {
        const financeData = {
          id: 'admin-finance-default',
          employee_id: 'ADM_FIN1',
          full_name: 'Admin Finance Payroll',
          phone: cleanPhone,
          pin: cleanPin,
          role: 'admin_finance',
          position: 'Finance & Payroll Manager',
          branch: '3 Pillar HQ',
        };
        setUser(financeData);
        setAdminRole('finance');
        localStorage.setItem('pwa_presensi_user', JSON.stringify(financeData));
        return { success: true, user: financeData };
      }

      // 2.5 Akun Default / Uji Coba untuk Kasir Outlet
      const isDefaultCashier =
        ['081234567800', '081299880011'].includes(cleanPhone) &&
        ['123456', '000000'].includes(cleanPin);

      if (isDefaultCashier) {
        const cashierData = {
          id: 'demo-cashier-lazybloom',
          employee_id: 'KASIR_01',
          full_name: 'Siti Rahma',
          phone: cleanPhone,
          pin: cleanPin,
          role: 'staff',
          position: 'Kasir Outlet',
          branch: 'LazyBloom',
          birth_date: '12 Mei 2001',
          address: 'Jl. Melati No. 45, Outlet Area',
        };
        setUser(cashierData);
        setAdminRole(null);
        localStorage.setItem('pwa_presensi_user', JSON.stringify(cashierData));
        await loadAttendanceAndLeave(cashierData);
        return { success: true, user: cashierData };
      }

      // 3. Query Karyawan / Admin terdaftar dari Supabase berdasarkan nomor HP
      const { data, error } = await supabase
        .from('employees')
        .select('*')
        .eq('phone', cleanPhone)
        .maybeSingle();

      if (!error && data) {
        // Cek kecocokan PIN: baik PIN tersimpan karyawan maupun PIN Master role (Owner, Leader, Finance)
        const isMasterPinMatch =
          ((data.role === 'admin_finance' || data.role === 'finance') &&
            [adminPins?.finance, '020103', '445566', '112121'].includes(cleanPin)) ||
          ((data.role === 'admin_owner' || data.role === 'owner') &&
            [adminPins?.owner, '123123', '000000', '112121'].includes(cleanPin)) ||
          ((data.role === 'admin_leader' || data.role === 'leader') &&
            [adminPins?.leader, '987321', '112233', '112121'].includes(cleanPin));

        const isPinCorrect = (data.pin && String(data.pin).trim() === cleanPin) || isMasterPinMatch;

        if (!isPinCorrect) {
          return {
            success: false,
            error: 'Nomor HP atau PIN salah. Pastikan PIN 6 digit yang Anda masukkan benar.',
          };
        }

        // Cek status aktif/nonaktif karyawan (karyawan keluar/resign)
        if (data.status === 'inactive' || data.status === 'nonaktif' || data.is_active === false) {
          return {
            success: false,
            error: 'Akun karyawan ini telah dinonaktifkan (status keluar/resign). Hubungi Leader atau Owner untuk info lebih lanjut.',
          };
        }

        setUser(data);
        setAdminRole(mapRoleToAdminRole(data.role));
        localStorage.setItem('pwa_presensi_user', JSON.stringify(data));
        await loadAttendanceAndLeave(data);
        return { success: true, user: data };
      }

      return {
        success: false,
        error: 'Nomor HP atau PIN salah. Pastikan akun sudah didaftarkan.',
      };
    } catch (err) {
      return { success: false, error: 'Gagal melakukan login. Silakan coba lagi.' };
    } finally {
      setLoading(false);
    }
  };

  // Logout method
  const logout = () => {
    setUser(null);
    setTodayAttendance(null);
    setActiveLeave(null);
    setAdminRole(null);
    localStorage.removeItem('pwa_presensi_user');
    localStorage.removeItem('pwa_today_attendance');
    localStorage.removeItem('pwa_active_leave');
  };

  // Update profile / PIN / Phone
  const updateProfile = async ({ newPhone, oldPin, newPin, avatar_url, branch }) => {
    if (!user) return { success: false, error: 'Tidak ada sesi login.' };

    if (oldPin && user.pin && oldPin !== user.pin) {
      return { success: false, error: 'PIN lama tidak cocok!' };
    }

    const updatedUser = {
      ...user,
      phone: newPhone || user.phone,
      pin: newPin || user.pin,
      branch: branch || user.branch,
      avatar_url: avatar_url !== undefined ? avatar_url : user.avatar_url,
    };

    try {
      const { error } = await supabase
        .from('employees')
        .update({
          phone: updatedUser.phone,
          pin: updatedUser.pin,
          branch: updatedUser.branch,
          avatar_url: updatedUser.avatar_url,
        })
        .eq('id', user.id);

      if (error) {
        console.error('Supabase update employee error:', error);
        return { success: false, error: 'Gagal memperbarui di database: ' + error.message };
      }
    } catch (err) {
      console.warn('Could not sync update to Supabase:', err);
      return { success: false, error: 'Gagal menghubungi server database.' };
    }

    setUser(updatedUser);
    localStorage.setItem('pwa_presensi_user', JSON.stringify(updatedUser));
    return { success: true, user: updatedUser };
  };

  // Reset attendance state (dipanggil saat data presensi dihapus di tabel editor)
  const resetTodayAttendance = () => {
    setTodayAttendance(null);
    localStorage.removeItem('pwa_today_attendance');
    try {
      const todayStr = getLocalDateString();
      const storedHistory = localStorage.getItem('pwa_attendance_history');
      if (storedHistory) {
        let historyList = JSON.parse(storedHistory);
        historyList = historyList.filter((item) => item.attendance_date !== todayStr);
        localStorage.setItem('pwa_attendance_history', JSON.stringify(historyList));
      }
    } catch (e) {
      console.warn('Reset local attendance history error:', e);
    }
  };



  // Helper akumulasi lembur disetujui otomatis ke slip gaji karyawan pada bulan terkait
  const syncOvertimeToEmployeePayslip = async (otRecord, currentAllOts = null) => {
    if (!otRecord || !otRecord.date) return;
    const period = getPeriodFromDate(otRecord.date);
    const targetEmpId = otRecord.employee_id;
    const targetEmpName = otRecord.employee_name;

    const sourceList = currentAllOts || overtimeRequests;
    const approvedInPeriod = sourceList.filter((ot) => {
      const matchEmp = (targetEmpId && ot.employee_id === targetEmpId) || ot.employee_name === targetEmpName;
      const matchPeriod = getPeriodFromDate(ot.date) === period;
      return matchEmp && matchPeriod && ot.status === 'Disetujui Finance';
    });

    const totalOvertime = approvedInPeriod.reduce((sum, item) => sum + (Number(item.nominal) || 0), 0);

    try {
      let query = supabase.from('payslips').select('*').eq('period', period);
      if (targetEmpId && isValidUUID(targetEmpId)) {
        query = query.eq('employee_id', targetEmpId);
      }
      const { data: existingSlips } = await query;
      if (existingSlips && existingSlips.length > 0) {
        for (const slip of existingSlips) {
          let detailsMap = {};
          try {
            detailsMap = JSON.parse(localStorage.getItem('pwa_payslips_detail') || '{}');
          } catch (e) {}
          const detail = detailsMap[slip.id] || {};

          const plusDay = Number(detail.plus_day_pay ?? slip.plus_day_pay ?? 0);
          const childAllowance = Number(detail.child_allowance ?? 0);
          const spouseAllowance = Number(detail.spouse_allowance ?? 0);
          const positionAllowance = Number(detail.position_allowance ?? 0);
          const mealAllowance = Number(detail.meal_allowance ?? slip.attendance_allowance ?? 0);
          const disciplineAllowance = Number(detail.discipline_allowance ?? 0);

          const newTotalIncome =
            (Number(slip.basic_salary) || 0) +
            childAllowance +
            spouseAllowance +
            positionAllowance +
            mealAllowance +
            disciplineAllowance +
            plusDay +
            totalOvertime;

          const totalDeductions =
            (Number(detail.meal_deduction) || 0) +
            (Number(detail.attendance_deduction) || 0) +
            (Number(detail.discipline_deduction) || 0) +
            (Number(detail.cash_bon ?? slip.deductions) || 0);

          const newNetSalary = newTotalIncome - totalDeductions;

          await supabase
            .from('payslips')
            .update({
              overtime_pay: totalOvertime,
              net_salary: newNetSalary,
            })
            .eq('id', slip.id);

          detailsMap[slip.id] = {
            ...(detailsMap[slip.id] || {}),
            overtime_pay: totalOvertime,
            net_salary: newNetSalary,
          };
          localStorage.setItem('pwa_payslips_detail', JSON.stringify(detailsMap));
          try {
            await supabase.from('admin_settings').upsert(
              {
                role: 'payslips_detail',
                pin: '000000',
                name: 'Detail Komponen Payslips',
                description: JSON.stringify(detailsMap),
                updated_at: new Date().toISOString(),
              },
              { onConflict: 'role' }
            );
          } catch (e) {}
        }
      }
    } catch (e) {
      console.warn('Sync overtime to payslip error:', e);
    }
  };

  // Pengajuan lembur dari Staf / Leader ke Admin Finance (Nominal ditentukan oleh Finance)
  const submitOvertimeRequest = async (otData) => {
    const items = Array.isArray(otData) ? otData : [otData];
    const newItems = items.map((item) => {
      const hours = Number(item.hours || 1);
      const nominal = item.nominal != null ? Number(item.nominal) : 0;
      return {
        id: item.id && isValidUUID(item.id) ? item.id : generateUUID(),
        created_at: new Date().toISOString(),
        status: 'Diajukan Leader',
        nominal,
        hours,
        rejection_reason: null,
        ...item,
      };
    });

    // 1. Simpan ke tabel overtimes Supabase (primary row-level storage jika tabel tersedia)
    try {
      let { error: insErr } = await supabase.from('overtimes').insert(newItems);
      // Fallback jika kolom position belum ada di tabel overtimes
      if (insErr && insErr.code === 'PGRST204') {
        const sanitized = newItems.map(({ position, ...rest }) => rest);
        await supabase.from('overtimes').insert(sanitized);
      }
    } catch (e) {
      console.warn('Supabase overtime insert fallback:', e);
    }

    // 2. Merge-before-write ke cloud admin_settings agar tidak pernah menimpa pengajuan staf lain
    const mergedList = await mergeAndSyncOvertimeCloud(newItems, overtimeRequests);
    setOvertimeRequests(mergedList);

    if (typeof window !== 'undefined') {
      window.dispatchEvent(new Event('pwa_overtime_updated'));
    }
    return { success: true, data: Array.isArray(otData) ? newItems : newItems[0] };
  };

  // Keputusan Finance: Setujui Pengajuan Lembur dengan nominal yang diinput oleh Finance
  const approveOvertimeRequest = async (otId, customNominal = null) => {
    const nowIso = new Date().toISOString();
    const existingItem = overtimeRequests.find((i) => i.id === otId);
    if (!existingItem) return { success: false, error: 'Data lembur tidak ditemukan.' };

    const hours = Number(existingItem.hours || 1);
    const nominal = customNominal != null && customNominal !== ''
      ? Number(customNominal)
      : (existingItem.nominal != null && Number(existingItem.nominal) > 0 ? Number(existingItem.nominal) : hours * 10000);

    const approvedRecord = {
      ...existingItem,
      nominal,
      status: 'Disetujui Finance',
      approved_at: nowIso,
      approved_by: 'Finance',
      rejection_reason: null,
    };

    try {
      await supabase
        .from('overtimes')
        .update({
          status: 'Disetujui Finance',
          nominal: approvedRecord.nominal,
          approved_at: nowIso,
          approved_by: 'Finance',
          rejection_reason: null,
        })
        .eq('id', otId);
    } catch (e) {
      console.warn('Update overtimes in Supabase error:', e);
    }

    const mergedList = await mergeAndSyncOvertimeCloud([approvedRecord], overtimeRequests);
    setOvertimeRequests(mergedList);
    await syncOvertimeToEmployeePayslip(approvedRecord, mergedList);

    if (typeof window !== 'undefined') {
      window.dispatchEvent(new Event('pwa_overtime_updated'));
    }
    return { success: true, data: approvedRecord };
  };

  // Keputusan Finance: Tolak Pengajuan Lembur (Memberikan alasan penolakan untuk tampil di slip gaji)
  const rejectOvertimeRequest = async (otId, rejectionReason) => {
    const reasonText = rejectionReason?.trim() || 'Tidak disetujui Finance';
    const existingItem = overtimeRequests.find((i) => i.id === otId);
    if (!existingItem) return { success: false, error: 'Data lembur tidak ditemukan.' };

    const rejectedRecord = {
      ...existingItem,
      nominal: 0,
      status: 'Ditolak Finance',
      rejection_reason: reasonText,
    };

    try {
      await supabase
        .from('overtimes')
        .update({
          status: 'Ditolak Finance',
          nominal: 0,
          rejection_reason: reasonText,
        })
        .eq('id', otId);
    } catch (e) {
      console.warn('Reject overtime in Supabase error:', e);
    }

    const mergedList = await mergeAndSyncOvertimeCloud([rejectedRecord], overtimeRequests);
    setOvertimeRequests(mergedList);
    await syncOvertimeToEmployeePayslip(rejectedRecord, mergedList);

    if (typeof window !== 'undefined') {
      window.dispatchEvent(new Event('pwa_overtime_updated'));
    }
    return { success: true, data: rejectedRecord };
  };

  // Kompatibilitas mundur fungsi lama
  const updateOvertimeNominal = (otId, nominalAmount) => {
    return approveOvertimeRequest(otId, nominalAmount);
  };

  // Submit pengajuan koreksi keterlambatan oleh Staf
  const submitLateCorrection = async ({
    attendanceId,
    employeeId,
    employeeName,
    branch,
    attendanceDate,
    checkInTime,
    originalStatus,
    targetShift,
    reason,
  }) => {
    const newCorrection = {
      id: 'corr-' + Date.now() + '-' + Math.random().toString(36).substring(2, 7),
      attendance_id: attendanceId,
      employee_id: employeeId || user?.id,
      employee_name: employeeName || user?.full_name || 'Staff',
      branch: branch || user?.branch || 'LazyBloom',
      attendance_date: attendanceDate || getLocalDateString(),
      check_in_time: checkInTime || null,
      original_status: originalStatus || 'Terlambat',
      original_penalty: 10000,
      target_shift: targetShift,
      reason: reason,
      status: 'pending',
      created_at: new Date().toISOString(),
    };

    try {
      let { error: insErr } = await supabase.from('attendance_corrections').insert([newCorrection]);
      if (insErr && insErr.code === 'PGRST204') {
        const { employee_name, ...rest } = newCorrection;
        await supabase.from('attendance_corrections').insert([rest]);
      }
    } catch (e) {
      console.warn('Insert correction to Supabase error:', e);
    }

    const merged = await mergeAndSyncCorrectionsCloud([newCorrection], lateCorrections);
    setLateCorrections(merged);
    return { success: true, data: newCorrection };
  };

  // Persetujuan koreksi keterlambatan oleh Leader / Finance / Owner
  const approveLateCorrection = async (correctionId, reviewNotes = 'Koreksi disetujui Leader') => {
    const existingItem = lateCorrections.find((c) => c.id === correctionId);
    if (!existingItem) return { success: false, error: 'Data koreksi tidak ditemukan.' };

    const targetCorrection = {
      ...existingItem,
      status: 'approved',
      reviewed_by: user?.full_name || 'Admin Leader',
      review_notes: reviewNotes,
      reviewed_at: new Date().toISOString(),
    };

    try {
      await supabase
        .from('attendance_corrections')
        .update({
          status: 'approved',
          reviewed_by: targetCorrection.reviewed_by,
          review_notes: targetCorrection.review_notes,
          reviewed_at: targetCorrection.reviewed_at,
        })
        .eq('id', correctionId);
    } catch (e) {}

    const merged = await mergeAndSyncCorrectionsCloud([targetCorrection], lateCorrections);
    setLateCorrections(merged);

    // Update tabel attendance di database: status -> Hadir (Koreksi Disetujui), denda -> 0
    try {
      if (targetCorrection.attendance_id) {
        await supabase
          .from('attendance')
          .update({
            status: 'Hadir (Koreksi Disetujui)',
            discipline_penalty: 0,
          })
          .eq('id', targetCorrection.attendance_id);
      } else if (targetCorrection.employee_id && targetCorrection.attendance_date) {
        await supabase
          .from('attendance')
          .update({
            status: 'Hadir (Koreksi Disetujui)',
            discipline_penalty: 0,
          })
          .match({
            employee_id: targetCorrection.employee_id,
            attendance_date: targetCorrection.attendance_date,
          });
      }
    } catch (e) {
      console.warn('Update attendance on approval error:', e);
    }

    // Update state todayAttendance jika record adalah presensi hari ini
    if (
      todayAttendance &&
      (todayAttendance.id === targetCorrection.attendance_id ||
        todayAttendance.attendance_date === targetCorrection.attendance_date)
    ) {
      const updatedToday = {
        ...todayAttendance,
        status: 'Hadir (Koreksi Disetujui)',
        is_late: false,
        discipline_penalty: 0,
      };
      setTodayAttendance(updatedToday);
      if (typeof window !== 'undefined') {
        localStorage.setItem('pwa_today_attendance', JSON.stringify(updatedToday));
      }
    }

    return { success: true };
  };

  // Penolakan koreksi keterlambatan oleh Leader / Finance / Owner
  const rejectLateCorrection = async (correctionId, reviewNotes = 'Ditolak Leader') => {
    const existingItem = lateCorrections.find((c) => c.id === correctionId);
    if (!existingItem) return { success: false, error: 'Data koreksi tidak ditemukan.' };

    const targetCorrection = {
      ...existingItem,
      status: 'rejected',
      reviewed_by: user?.full_name || 'Admin Leader',
      review_notes: reviewNotes,
      reviewed_at: new Date().toISOString(),
    };

    try {
      await supabase
        .from('attendance_corrections')
        .update({
          status: 'rejected',
          reviewed_by: targetCorrection.reviewed_by,
          review_notes: targetCorrection.review_notes,
          reviewed_at: targetCorrection.reviewed_at,
        })
        .eq('id', correctionId);
    } catch (e) {}

    const merged = await mergeAndSyncCorrectionsCloud([targetCorrection], lateCorrections);
    setLateCorrections(merged);

    return { success: true };
  };

  // Record attendance check-in / check-out
  const recordAttendance = async ({ type, photoUrl, coords, outletName, scheduledShift }) => {
    if (!user) return { success: false, error: 'Belum login.' };

    const todayStr = getLocalDateString();
    const now = new Date();
    const nowIso = now.toISOString();

    let updatedRecord = todayAttendance ? { ...todayAttendance } : {
      employee_id: user.id,
      attendance_date: todayStr,
      status: 'Hadir',
      branch: outletName || user?.branch || 'LazyBloom',
    };

    if (type === 'checkin') {
      let isLate = false;
      let lateMins = 0;
      let disciplinePenalty = 0;

      let shiftStartHour = 12;
      let shiftStartMin = 0;
      let shiftLabel = 'Shift Weekday (12:00 - 21:00)';

      // 1. PRIORITAS UTAMA: Cek penugasan jadwal shift resmi staf hari ini dari tabel 'shifts' Supabase
      let leaderAssignedShift = null;
      try {
        const { data: dbShift } = await supabase
          .from('shifts')
          .select('*')
          .eq('employee_id', user.id)
          .eq('shift_date', todayStr)
          .maybeSingle();
        if (dbShift) {
          leaderAssignedShift = dbShift;
        }
      } catch (err) {
        console.warn('Query assigned shift error:', err);
      }

      // Deteksi staf non-shift (3 Pillar, Head, Finance, Purchasing, Content Creator)
      const isNonShift =
        user?.branch === '3 Pillar' ||
        user?.branch === '3 Pillar All Outlets' ||
        user?.branch === '3 Pillar HQ' ||
        user?.branch?.toLowerCase().includes('3 pillar') ||
        user?.position?.toLowerCase().includes('head') ||
        user?.position?.toLowerCase().includes('finance') ||
        user?.position?.toLowerCase().includes('purchasing') ||
        user?.position?.toLowerCase().includes('creator');

      if (leaderAssignedShift && leaderAssignedShift.start_time) {
        // Menggunakan jam kerja riil yang diatur Leader (misal: 04:00 - 12:00)
        const parts = leaderAssignedShift.start_time.split(':');
        shiftStartHour = parseInt(parts[0], 10);
        shiftStartMin = parseInt(parts[1] || '0', 10);
        shiftLabel = leaderAssignedShift.shift_name || `Shift ${leaderAssignedShift.start_time.substring(0, 5)}`;

        const scheduledTime = new Date();
        scheduledTime.setHours(shiftStartHour, shiftStartMin, 0, 0);
        const graceTime = new Date(scheduledTime.getTime() + 10 * 60 * 1000);

        if (now > graceTime) {
          isLate = true;
          lateMins = Math.max(11, Math.round((now.getTime() - scheduledTime.getTime()) / (60 * 1000)));
          disciplinePenalty = 10000;
        }
      } else if (isNonShift) {
        // Staf Non-Shift 3 Pillar All Outlets / Office / Head / Finance / Purchasing / Content Creator
        // Jam kerja fleksibel kantor tanpa denda keterlambatan shift toko
        shiftLabel = 'Jam Kerja Fleksibel / Office';
        isLate = false;
        lateMins = 0;
        disciplinePenalty = 0;
      } else {
        // 2. JIKA BELUM DISET LEADER (KHUSUS STAF TOKO/OUTLET): Gunakan shift pilihan staf atau shift default
        const dayOfWeek = now.getDay(); // 0 = Minggu, 1 = Senin, ..., 4 = Kamis, 5 = Jumat, 6 = Sabtu
        const isWeekday = dayOfWeek >= 1 && dayOfWeek <= 4; // Senin s/d Kamis
        const shiftStr = (scheduledShift || '').toLowerCase();

        if (shiftStr.includes('09:00') || shiftStr.includes('pagi') || shiftStr.includes('weekend 1')) {
          shiftStartHour = 9;
          shiftStartMin = 0;
          shiftLabel = 'Shift Pagi / Weekend 1 (09:00 - 18:00)';
        } else if (shiftStr.includes('11:00') || shiftStr.includes('middle')) {
          shiftStartHour = 11;
          shiftStartMin = 0;
          shiftLabel = 'Shift Middle (11:00 - 20:00)';
        } else if (shiftStr.includes('13:00') || shiftStr.includes('weekend 2')) {
          shiftStartHour = 13;
          shiftStartMin = 0;
          shiftLabel = 'Shift Siang / Weekend 2 (13:00 - 22:00)';
        } else if (shiftStr.includes('12:00') || shiftStr.includes('weekday') || shiftStr.includes('siang')) {
          shiftStartHour = 12;
          shiftStartMin = 0;
          shiftLabel = 'Shift Siang / Weekday (12:00 - 21:00)';
        } else {
          // Default fallback tanpa tebakan jam (Smart Nearest Shift dihapus):
          const matchTime = shiftStr.match(/(\d{1,2})[:.](\d{2})/);
          if (matchTime) {
            shiftStartHour = parseInt(matchTime[1], 10);
            shiftStartMin = parseInt(matchTime[2], 10);
            shiftLabel = scheduledShift || `Shift ${shiftStartHour}:${String(shiftStartMin).padStart(2, '0')}`;
          } else {
            shiftStartHour = 12;
            shiftStartMin = 0;
            shiftLabel = isWeekday ? 'Shift Weekday (12:00 - 21:00)' : 'Shift Weekend (12:00 - 21:00)';
          }
        }

        const scheduledTime = new Date();
        scheduledTime.setHours(shiftStartHour, shiftStartMin, 0, 0);

        // Toleransi 10 menit
        const graceTime = new Date(scheduledTime.getTime() + 10 * 60 * 1000);

        if (now > graceTime) {
          isLate = true;
          lateMins = Math.max(11, Math.round((now.getTime() - scheduledTime.getTime()) / (60 * 1000)));
          disciplinePenalty = 10000; // Flat Rp 10.000 sesuai kebijakan outlet
        }
      }

      updatedRecord = {
        ...updatedRecord,
        check_in_time: nowIso,
        check_in_photo: photoUrl,
        check_in_lat: coords?.lat,
        check_in_lng: coords?.lng,
        status: isLate ? `Terlambat ${lateMins} Mnt` : 'Hadir Tepat Waktu',
        is_late: isLate,
        late_duration_minutes: lateMins,
        discipline_penalty: disciplinePenalty,
        branch: outletName || user?.branch || 'LazyBloom',
      };
    } else {
      const checkInDate = new Date(updatedRecord.check_in_time || nowIso);
      const diffSecs = Math.max(0, Math.floor((new Date().getTime() - checkInDate.getTime()) / 1000));
      updatedRecord = {
        ...updatedRecord,
        check_out_time: nowIso,
        check_out_photo: photoUrl,
        check_out_lat: coords?.lat,
        check_out_lng: coords?.lng,
        working_hours_seconds: diffSecs,
      };
    }

    // Simpan ke Supabase jika employee_id bertipe valid UUID
    if (isValidUUID(updatedRecord.employee_id)) {
      try {
        const supabasePayload = {
          employee_id: updatedRecord.employee_id,
          branch: updatedRecord.branch || 'LazyBloom',
          attendance_date: updatedRecord.attendance_date || todayStr,
          check_in_time: updatedRecord.check_in_time || null,
          check_out_time: updatedRecord.check_out_time || null,
          check_in_photo: updatedRecord.check_in_photo || null,
          check_out_photo: updatedRecord.check_out_photo || null,
          check_in_lat: updatedRecord.check_in_lat != null ? Number(updatedRecord.check_in_lat) : null,
          check_in_lng: updatedRecord.check_in_lng != null ? Number(updatedRecord.check_in_lng) : null,
          check_out_lat: updatedRecord.check_out_lat != null ? Number(updatedRecord.check_out_lat) : null,
          check_out_lng: updatedRecord.check_out_lng != null ? Number(updatedRecord.check_out_lng) : null,
          status: updatedRecord.status || 'Hadir',
          working_hours_seconds: Number(updatedRecord.working_hours_seconds || 0),
        };

        const { data: upsertData, error: upsertErr } = await supabase
          .from('attendance')
          .upsert(supabasePayload, { onConflict: 'employee_id, attendance_date' })
          .select()
          .maybeSingle();

        if (upsertErr) {
          console.error('Supabase upsert attendance error:', upsertErr);
        } else if (upsertData) {
          updatedRecord = { ...updatedRecord, ...upsertData };
        }
      } catch (err) {
        console.error('Supabase upsert attendance exception:', err);
      }
    }

    setTodayAttendance(updatedRecord);
    localStorage.setItem('pwa_today_attendance', JSON.stringify(updatedRecord));

    // Sinkronkan ke riwayat lokal agar tab riwayat kehadiran langsung tercatat
    try {
      const storedHistory = localStorage.getItem('pwa_attendance_history');
      let historyList = storedHistory ? JSON.parse(storedHistory) : [];
      const existingIdx = historyList.findIndex(
        (item) => item.attendance_date === updatedRecord.attendance_date && (item.employee_id === user.id || item.employee_id === updatedRecord.employee_id)
      );
      if (existingIdx >= 0) {
        historyList[existingIdx] = { ...historyList[existingIdx], ...updatedRecord };
      } else {
        historyList.unshift(updatedRecord);
      }
      localStorage.setItem('pwa_attendance_history', JSON.stringify(historyList));
    } catch (e) {
      console.warn('Failed to save to local attendance history:', e);
    }

    return { success: true, data: updatedRecord };
  };

  // Submit leave request (status awal: 'Menunggu' persetujuan Admin Finance)
  const submitLeave = async (leaveData) => {
    if (!user) return { success: false, error: 'Belum login.' };

    const todayStr = getLocalDateString();
    const newLeave = {
      employee_id: user.id,
      branch: user.branch || 'LazyBloom',
      leave_type: leaveData.leave_type,
      start_date: leaveData.start_date || todayStr,
      end_date: leaveData.end_date || todayStr,
      late_duration_minutes: Number(leaveData.late_duration_minutes || 0),
      reason: leaveData.reason,
      document_url: leaveData.document_url || null,
      status: 'Menunggu',
    };

    try {
      const { data, error } = await supabase.from('leaves').insert(newLeave).select().single();
      if (!error && data) {
        newLeave.id = data.id;
      }
    } catch (err) {
      console.warn('Supabase insert leave error:', err);
    }

    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('pwa_leave_submitted', { detail: newLeave }));
    }

    return { success: true, data: newLeave };
  };

  // Helper untuk Admin Finance menyetujui pengajuan izin
  const approveLeaveRequest = async (leaveId) => {
    try {
      const { error } = await supabase
        .from('leaves')
        .update({ status: 'Disetujui' })
        .eq('id', leaveId);
      if (error) throw error;

      if (user) {
        await loadAttendanceAndLeave(user);
      }
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('pwa_leave_status_changed', { detail: { id: leaveId, status: 'Disetujui' } }));
      }
      return { success: true };
    } catch (err) {
      console.error('approveLeaveRequest error:', err);
      return { success: false, error: err.message };
    }
  };

  // Helper untuk Admin Finance menolak pengajuan izin
  const rejectLeaveRequest = async (leaveId, rejectionReason = '') => {
    try {
      const { error } = await supabase
        .from('leaves')
        .update({ status: 'Ditolak' })
        .eq('id', leaveId);
      if (error) throw error;

      if (user) {
        await loadAttendanceAndLeave(user);
      }
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('pwa_leave_status_changed', { detail: { id: leaveId, status: 'Ditolak', rejectionReason } }));
      }
      return { success: true };
    } catch (err) {
      console.error('rejectLeaveRequest error:', err);
      return { success: false, error: err.message };
    }
  };

  // Ambil outlet dari profil user dengan koordinat terupdate
  const userOutletConfig = outletsList.find(
    (o) => o.name.toLowerCase() === (user?.branch || '').toLowerCase()
  ) || outletsList[0];

  return (
    <AuthContext.Provider
      value={{
        user,
        userOutlet: userOutletConfig,
        loading,
        login,
        logout,
        updateProfile,
        todayAttendance,
        recordAttendance,
        activeLeave,
        submitLeave,
        approveLeaveRequest,
        rejectLeaveRequest,
        resetTodayAttendance,
        overtimeRequests,
        loadOvertimeRequests,
        submitOvertimeRequest,
        approveOvertimeRequest,
        rejectOvertimeRequest,
        updateOvertimeNominal,
        lateCorrections,
        loadLateCorrections,
        submitLateCorrection,
        approveLateCorrection,
        rejectLateCorrection,
        adminRole,
        setAdminRole,
        adminPins,
        verifyAdminPin,
        updateAdminPin,
        updateOutletCoords,
        outlets: outletsList,
        currentOutlet: userOutletConfig,
        fieldStaffIds,
        loadFieldStaffIds,
        updateFieldStaffAccess,
        refreshAttendance: () => loadAttendanceAndLeave(user),
        refreshSession: () => syncUserProfile(),
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}
