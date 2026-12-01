'use client';

import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  X,
  Send,
  Camera,
  AlertCircle,
  Loader2,
  CheckCircle2,
  RefreshCw,
  ScanFace,
  ShieldCheck,
} from 'lucide-react';
import confetti from 'canvas-confetti';
import { useAuth } from '@/context/AuthContext';
import { uploadAttendancePhoto } from '@/lib/storage';
import {
  FACE_VALIDATION_CONFIG,
  getFaceDetector,
  evaluateVideoFaceFrame,
  analyzeSourceBrightness,
} from '@/lib/faceValidation';

export default function CameraModal({ isOpen, onClose, type = 'checkin', coords, outlet, scheduledShift }) {
  const { user, recordAttendance, currentOutlet, fieldStaffIds } = useAuth();
  const activeOutlet = outlet || currentOutlet;
  const isMobileStaff =
    (fieldStaffIds && fieldStaffIds.includes(user?.id)) ||
    user?.is_field_staff === true;

  const [stream, setStream] = useState(null);
  const [capturing, setCapturing] = useState(false);
  const [capturedPhoto, setCapturedPhoto] = useState(null);
  const [cameraError, setCameraError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');
  const [isLoadingCamera, setIsLoadingCamera] = useState(false);

  const [detectorReady, setDetectorReady] = useState(!FACE_VALIDATION_CONFIG.requireFaceAlignment);
  const [modelError, setModelError] = useState('');
  const [scanProgress, setScanProgress] = useState(0);
  const [scanState, setScanState] = useState({
    valid: false,
    status: 'not_ready',
    message: 'Mengaktifkan kamera depan...',
  });

  const videoRef = useRef(null);
  const canvasRef = useRef(null);
  const streamRef = useRef(null);
  const detectorRef = useRef(null);
  const validStreakRef = useRef(0);

  const stopStream = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    setStream(null);
  }, []);

  // Muat model MediaPipe FaceDetector sekali saat modal dibuka
  const loadFaceModel = useCallback(async () => {
    if (!FACE_VALIDATION_CONFIG.requireFaceAlignment) {
      setDetectorReady(true);
      setModelError('');
      return;
    }
    if (detectorRef.current) {
      setDetectorReady(true);
      setModelError('');
      return;
    }
    setModelError('');
    setDetectorReady(false);
    try {
      const detector = await getFaceDetector();
      detectorRef.current = detector;
      setDetectorReady(true);
    } catch (err) {
      console.error('FaceDetector init failed:', err);
      setModelError('Gagal memuat pemindai wajah. Periksa koneksi lalu coba muat ulang.');
    }
  }, []);

  // Fungsi mengaktifkan kamera depan (hanya camera depan / selfie)
  const startCamera = useCallback(async () => {
    setIsLoadingCamera(true);
    setCameraError('');
    validStreakRef.current = 0;
    setScanProgress(0);
    setScanState({
      valid: false,
      status: 'not_ready',
      message: 'Mengaktifkan kamera depan...',
    });

    stopStream();

    try {
      if (!navigator?.mediaDevices?.getUserMedia) {
        throw new Error('Browser tidak mendukung akses kamera langsung (getUserMedia).');
      }

      let activeStream = null;
      try {
        activeStream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: 'user',
            width: { ideal: 1280 },
            height: { ideal: 1280 },
          },
          audio: false,
        });
      } catch (err1) {
        console.warn('Fallback ke basic video constraint:', err1);
        activeStream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'user' },
          audio: false,
        });
      }

      streamRef.current = activeStream;
      setStream(activeStream);

      if (videoRef.current) {
        videoRef.current.srcObject = activeStream;
        videoRef.current.onloadedmetadata = () => {
          videoRef.current
            ?.play()
            .then(() => setIsLoadingCamera(false))
            .catch((e) => {
              console.warn('Video play catch:', e);
              setIsLoadingCamera(false);
            });
        };
      } else {
        setIsLoadingCamera(false);
      }
    } catch (err) {
      console.warn('Camera access error:', err);
      setIsLoadingCamera(false);
      setCameraError(
        'Kamera depan belum aktif atau izin ditolak. Silakan izinkan akses kamera lalu klik "Refresh Kamera".'
      );
    }
  }, [stopStream]);

  // Trigger startCamera + loadFaceModel saat modal dibuka
  useEffect(() => {
    if (!isOpen || capturedPhoto) {
      return undefined;
    }

    const timerId = setTimeout(() => {
      loadFaceModel();
      startCamera();
    }, 0);

    return () => {
      clearTimeout(timerId);
      stopStream();
    };
  }, [isOpen, capturedPhoto, loadFaceModel, startCamera, stopStream]);

  // Pastikan video element selalu terhubung ke stream aktif
  useEffect(() => {
    if (videoRef.current && stream) {
      videoRef.current.srcObject = stream;
      videoRef.current
        .play()
        .then(() => setIsLoadingCamera(false))
        .catch((e) => console.log('Autoplay video err:', e));
    }
  }, [stream]);

  // Loop pemindaian wajah & kecerahan real-time (~10 FPS)
  useEffect(() => {
    if (!isOpen || !stream || capturedPhoto || capturing || successMsg || modelError) {
      return;
    }

    const timerId = setInterval(() => {
      const video = videoRef.current;
      if (!video || video.readyState < 2 || !video.videoWidth) {
        validStreakRef.current = 0;
        setScanProgress(0);
        setScanState({
          valid: false,
          status: 'not_ready',
          message: 'Menyiapkan tampilan kamera depan...',
        });
        return;
      }

      if (FACE_VALIDATION_CONFIG.requireFaceAlignment && !detectorRef.current) {
        validStreakRef.current = 0;
        setScanProgress(0);
        setScanState({
          valid: false,
          status: 'loading_model',
          message: 'Memuat pemindai wajah...',
        });
        return;
      }

      try {
        const res = evaluateVideoFaceFrame(video, detectorRef.current);
        setScanState(res);

        if (res.valid) {
          // Terkunci penuh dalam ~500ms (5 x 100ms) posisi wajah stabil
          validStreakRef.current = Math.min(100, validStreakRef.current + 20);
        } else if (res.status === 'too_dark' || res.status === 'blank' || res.status === 'not_ready') {
          validStreakRef.current = 0;
        } else {
          validStreakRef.current = Math.max(0, validStreakRef.current - 25);
        }

        setScanProgress(validStreakRef.current);
      } catch (err) {
        console.warn('Face scan tick error:', err);
      }
    }, 100);

    return () => clearInterval(timerId);
  }, [isOpen, stream, capturedPhoto, capturing, successMsg, modelError, detectorReady]);

  // Bersihkan state & stream saat modal ditutup
  const handleClose = () => {
    stopStream();
    validStreakRef.current = 0;
    setScanProgress(0);
    setCapturedPhoto(null);
    setCameraError('');
    setSuccessMsg('');
    onClose();
  };

  // Jepret foto asli dari video kamera depan + validasi anti-blank di canvas hasil
  const takeSnapshot = () => {
    const video = videoRef.current;
    const canvas = canvasRef.current;

    if (!video || !canvas || video.readyState < 2 || !video.videoWidth || !video.videoHeight) {
      throw new Error('Kamera depan belum siap menangkap gambar. Silakan klik "Refresh Kamera".');
    }

    const size = Math.min(video.videoWidth, video.videoHeight);
    canvas.width = size;
    canvas.height = size;

    const ctx = canvas.getContext('2d');
    const startX = (video.videoWidth - size) / 2;
    const startY = (video.videoHeight - size) / 2;

    ctx.save();
    ctx.translate(size, 0);
    ctx.scale(-1, 1);
    ctx.drawImage(video, startX, startY, size, size, 0, 0, size, size);
    ctx.restore();

    const canvasQuality = analyzeSourceBrightness(canvas, size, size);
    if (!canvasQuality.ok) {
      throw new Error(canvasQuality.message || 'Hasil foto gelap atau blank. Coba lagi.');
    }

    return canvas.toDataURL('image/jpeg', 0.9);
  };

  // Kirim presensi (memverifikasi frame tepat saat tombol ditekan)
  const handleSubmit = async () => {
    if (capturing || successMsg) return;

    const video = videoRef.current;
    if (!streamRef.current || !video || video.readyState < 2 || !video.videoWidth) {
      setCameraError('Kamera depan belum aktif. Klik "Refresh Kamera" lalu posisikan wajah Anda.');
      return;
    }

    // Validasi ulang frame tepat sebelum jepret agar tidak bisa diakali saat klik
    const finalCheck = evaluateVideoFaceFrame(video, detectorRef.current);
    if (!finalCheck.valid) {
      validStreakRef.current = 0;
      setScanProgress(0);
      setScanState(finalCheck);
      setCameraError(`Presensi gagal: ${finalCheck.message}`);
      return;
    }

    setCapturing(true);
    setCameraError('');

    try {
      const photoDataUrl = takeSnapshot();
      setCapturedPhoto(photoDataUrl);
      stopStream();

      const uploadedUrl = await uploadAttendancePhoto(
        photoDataUrl,
        user?.employee_id || 'emp',
        type
      );

      const attendanceBranch = activeOutlet?.name || user?.branch || '3 Pillar';

      const res = await recordAttendance({
        type,
        photoUrl: uploadedUrl,
        coords,
        outletName: attendanceBranch,
        scheduledShift,
      });

      if (res?.success) {
        try {
          confetti({
            particleCount: 90,
            spread: 75,
            origin: { y: 0.6 },
            colors: ['#F97316', '#2563EB', '#10B981', '#FBBF24'],
          });
        } catch (e) {
          console.log('Confetti trigger:', e);
        }

        setSuccessMsg(
          isMobileStaff
            ? type === 'checkin'
              ? 'Presensi Masuk Tugas Lapangan Berhasil!'
              : 'Presensi Pulang Tugas Lapangan Berhasil!'
            : type === 'checkin'
            ? `Presensi Masuk di ${activeOutlet?.name || 'Outlet'} Berhasil!`
            : `Presensi Pulang di ${activeOutlet?.name || 'Outlet'} Berhasil!`
        );

        setTimeout(() => {
          handleClose();
        }, 1800);
      } else {
        setCapturedPhoto(null);
        setCameraError(res?.message || 'Gagal mencatat presensi. Silakan ulangi pemindaian wajah.');
      }
    } catch (err) {
      console.error('Error recording attendance:', err);
      setCapturedPhoto(null);
      setCameraError(err?.message || 'Gagal mencatat presensi. Silakan coba kembali.');
    } finally {
      setCapturing(false);
    }
  };

  if (!isOpen) return null;

  const isCheckIn = type === 'checkin';
  const isVerifiedReady =
    Boolean(stream) &&
    !isLoadingCamera &&
    !modelError &&
    scanState.valid &&
    scanProgress >= 100;

  const isWarningState =
    Boolean(stream) &&
    !isLoadingCamera &&
    !scanState.valid &&
    scanState.status !== 'not_ready' &&
    scanState.status !== 'loading_model';

  const circleRingRadius = 108;
  const circleCircumference = 2 * Math.PI * circleRingRadius;
  const progressOffset = circleCircumference - (scanProgress / 100) * circleCircumference;

  const ringBorderClass = capturedPhoto || isVerifiedReady
    ? 'border-emerald-500 shadow-[0_0_24px_rgba(16,185,129,0.45)]'
    : isWarningState
    ? 'border-rose-500 shadow-[0_0_22px_rgba(244,63,94,0.35)]'
    : 'border-[#2563EB] camera-glow-ring';

  const ovalGuideClass = isVerifiedReady
    ? 'border-emerald-400 shadow-[inset_0_0_16px_rgba(16,185,129,0.35)]'
    : isWarningState
    ? 'border-rose-400/90'
    : 'border-sky-400/80';

  const statusPillClass = isVerifiedReady
    ? 'bg-emerald-50 border-emerald-300 text-emerald-800'
    : isWarningState
    ? 'bg-rose-50 border-rose-200 text-rose-700'
    : 'bg-sky-50 border-sky-200 text-sky-800';

  const canSubmit = isVerifiedReady && !capturing && !successMsg;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs animate-in fade-in duration-200">
      <div className="relative w-full max-w-[390px] bg-white rounded-3xl shadow-2xl border-2 border-[#F97316] overflow-hidden flex flex-col">
        {/* Header */}
        <div className="px-5 py-3.5 flex items-center justify-between border-b border-slate-200 bg-slate-50">
          <div className="flex-1 text-center pl-6">
            <h3 className="font-black text-sm tracking-wider text-slate-900">
              {isCheckIn ? 'PRESENSI MASUK' : 'PRESENSI PULANG'}
            </h3>
            <p className="text-[11px] font-bold text-[#2563EB]">
              {activeOutlet?.name || 'LazyBloom'}
              {isCheckIn && scheduledShift ? ` • ${scheduledShift.split(' (')[0]}` : ''}
            </p>
          </div>
          <button
            type="button"
            onClick={handleClose}
            className="p-1.5 rounded-full text-slate-400 hover:text-slate-700 hover:bg-slate-200 transition"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Center Content */}
        <div className="p-5 flex flex-col items-center text-center space-y-3.5">
          {/* Circular Camera Container + Progress Ring */}
          <div className="relative w-56 h-56 flex items-center justify-center">
            {/* Circular Scan Progress Overlay */}
            {!capturedPhoto && stream && !isLoadingCamera && (
              <svg
                className="pointer-events-none absolute -inset-1.5 w-[236px] h-[236px] -rotate-90 z-20"
                viewBox="0 0 236 236"
              >
                <circle
                  cx="118"
                  cy="118"
                  r={circleRingRadius}
                  fill="none"
                  stroke="rgba(148,163,184,0.22)"
                  strokeWidth="4"
                />
                <circle
                  cx="118"
                  cy="118"
                  r={circleRingRadius}
                  fill="none"
                  stroke={isVerifiedReady ? '#10B981' : '#38BDF8'}
                  strokeWidth="4.5"
                  strokeLinecap="round"
                  strokeDasharray={circleCircumference}
                  strokeDashoffset={progressOffset}
                  className="transition-all duration-150"
                />
              </svg>
            )}

            <div
              className={`relative w-56 h-56 rounded-full border-4 overflow-hidden bg-slate-950 flex items-center justify-center shadow-lg transition-all duration-200 ${ringBorderClass}`}
            >
              {/* Foto yang sudah dijepret */}
              {capturedPhoto ? (
                <img
                  src={capturedPhoto}
                  alt="Selfie"
                  className="w-full h-full object-cover"
                />
              ) : (
                <>
                  {/* Elemen Video: Selalu cermin / mirror kamera depan */}
                  <video
                    ref={videoRef}
                    autoPlay
                    playsInline
                    muted
                    onLoadedMetadata={(e) => {
                      e.currentTarget.play().catch(() => {});
                      setIsLoadingCamera(false);
                    }}
                    className={`w-full h-full object-cover scale-x-[-1] ${!stream ? 'hidden' : 'block'}`}
                  />

                  {/* Indikator Memuat Kamera atau Error */}
                  {!stream && (
                    <div className="flex flex-col items-center justify-center p-4 text-gray-300">
                      {isLoadingCamera ? (
                        <>
                          <Loader2 className="w-10 h-10 text-[#2563EB] animate-spin mb-2" />
                          <p className="text-[11px] text-gray-300 font-semibold">
                            Mengaktifkan Kamera Depan...
                          </p>
                        </>
                      ) : (
                        <>
                          <Camera className="w-10 h-10 text-[#2563EB] mb-2 animate-pulse" />
                          <p className="text-[11px] text-gray-300 font-medium max-w-[180px]">
                            {cameraError
                              ? 'Kamera Belum Aktif'
                              : 'Meminta Izin Kamera Depan...'}
                          </p>
                        </>
                      )}
                    </div>
                  )}

                  {/* Laser Scan Animation Line saat kamera aktif */}
                  {stream && !isLoadingCamera && !isVerifiedReady && (
                    <div className="pointer-events-none absolute inset-x-4 h-0.5 camera-scan-beam z-10 bg-linear-to-r from-transparent via-cyan-300 to-transparent shadow-[0_0_12px_3px_rgba(34,211,238,0.75)]" />
                  )}
                </>
              )}

              {/* Oval Face Guide */}
              {!capturedPhoto && (
                <div
                  className={`pointer-events-none absolute inset-5 rounded-[50%] border-2 border-dashed flex items-center justify-center transition-colors duration-200 ${ovalGuideClass}`}
                />
              )}

              {/* Top Scan Badge */}
              {!capturedPhoto && stream && !isLoadingCamera && (
                <div
                  className={`absolute top-2.5 px-2.5 py-0.5 rounded-full text-[9px] font-black tracking-wider uppercase border backdrop-blur-xs flex items-center gap-1 z-10 ${
                    isVerifiedReady
                      ? 'bg-emerald-600/90 border-emerald-300 text-white'
                      : isWarningState
                      ? 'bg-rose-600/85 border-rose-300 text-white'
                      : 'bg-slate-900/75 border-cyan-400/60 text-cyan-200'
                  }`}
                >
                  {isVerifiedReady ? (
                    <>
                      <ShieldCheck className="w-3 h-3" />
                      <span>Wajah Sejajar</span>
                    </>
                  ) : (
                    <>
                      <ScanFace className="w-3 h-3 animate-pulse" />
                      <span>
                        {scanProgress > 0 && scanProgress < 100
                          ? `Memindai ${scanProgress}%`
                          : 'Pindai Wajah'}
                      </span>
                    </>
                  )}
                </div>
              )}

              {/* Verified GPS Badge inside bottom of circle */}
              <div className="absolute bottom-2.5 px-3 py-0.5 bg-black/75 backdrop-blur-xs rounded-full border border-emerald-500/60 flex items-center gap-1 shadow-sm z-10">
                <span className="text-[10px] font-bold text-[#10B981] tracking-wide">
                  {activeOutlet?.name || 'LazyBloom'} GPS Verified
                </span>
              </div>
            </div>
          </div>

          {/* Hidden Canvas */}
          <canvas ref={canvasRef} className="hidden" />

          {/* Live Scan Guidance Pill */}
          {!capturedPhoto && !modelError && (
            <div
              className={`w-full px-3 py-2 rounded-xl border text-[11px] font-bold flex items-center justify-center gap-1.5 transition-colors ${statusPillClass}`}
            >
              {isVerifiedReady ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              ) : scanState.status === 'loading_model' || isLoadingCamera ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
              ) : (
                <ScanFace className="w-4 h-4 shrink-0" />
              )}
              <span>
                {isVerifiedReady
                  ? 'Wajah sejajar & jelas. Tekan Kirim Presensi.'
                  : scanState.message}
              </span>
            </div>
          )}

          {/* Subtext info */}
          <div className="space-y-0.5 max-w-[290px]">
            <h4 className="font-bold text-xs text-[#0F172A]">
              Hadapkan Wajah Lurus &amp; Sejajar Kamera
            </h4>
            <p className="text-[11px] text-gray-500 leading-tight">
              Pastikan pencahayaan cukup &amp; seluruh wajah masuk lingkaran agar tombol kirim aktif.
            </p>
          </div>

          {/* Control Bar */}
          <div className="flex items-center justify-center gap-2 pt-0.5">
            {!capturedPhoto && (
              <button
                type="button"
                onClick={() => {
                  if (modelError) loadFaceModel();
                  startCamera();
                }}
                className="px-3.5 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-bold rounded-xl border border-slate-300 flex items-center gap-1.5 transition shadow-xs"
                title="Refresh / Coba Ulang Kamera Depan"
              >
                <RefreshCw className="w-3.5 h-3.5 text-[#2563EB]" />
                <span>Refresh Kamera</span>
              </button>
            )}
          </div>

          {/* Success Message */}
          {successMsg && (
            <div className="w-full p-2.5 bg-emerald-100 border border-emerald-300 rounded-xl text-xs font-semibold text-emerald-800 flex items-center justify-center gap-2 animate-bounce">
              <CheckCircle2 className="w-4 h-4 text-emerald-600" />
              <span>{successMsg}</span>
            </div>
          )}

          {/* Error Message */}
          {(cameraError || modelError) && !successMsg && (
            <div className="w-full p-2.5 bg-amber-50 border border-amber-200 rounded-xl text-[11px] text-amber-900 flex items-center justify-center gap-1.5 text-left">
              <AlertCircle className="w-4 h-4 text-amber-600 shrink-0" />
              <span>{modelError || cameraError}</span>
            </div>
          )}
        </div>

        {/* Footer / Kirim Presensi Button */}
        <div className="border-t border-slate-200 bg-slate-50 p-3.5">
          <button
            type="button"
            onClick={handleSubmit}
            disabled={!canSubmit}
            className={`w-full py-2.5 flex items-center justify-center gap-2 text-xs font-black text-white active:scale-98 transition rounded-xl shadow-xs disabled:opacity-50 disabled:cursor-not-allowed ${
              isVerifiedReady
                ? 'bg-emerald-600 hover:bg-emerald-700'
                : 'bg-[#2563EB] hover:bg-[#1D4ED8]'
            }`}
          >
            {capturing ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin text-white" />
                <span>Memproses Foto &amp; GPS...</span>
              </>
            ) : successMsg ? (
              <span className="text-white font-bold">Presensi Berhasil!</span>
            ) : !isVerifiedReady ? (
              <>
                <ScanFace className="w-4 h-4 text-white" />
                <span>Menunggu Wajah Sejajar...</span>
              </>
            ) : (
              <>
                <Send className="w-4 h-4 text-white fill-white" />
                <span>Kirim Presensi</span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
