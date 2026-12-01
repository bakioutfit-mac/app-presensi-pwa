/**
 * Face & Frame Quality Validation Helper (Browser-side, MediaPipe BlazeFace).
 * Dipakai di CameraModal untuk mencegah foto hitam/blank dan memastikan
 * wajah menghadap kamera sejajar sebelum presensi dikirim.
 */

export const FACE_VALIDATION_CONFIG = {
  // Set false jika suatu saat ingin menonaktifkan validasi pose wajah cepat
  requireFaceAlignment: true,
  // Threshold anti-hitam / anti-blank
  minMeanBrightness: 26, // 0..255
  minContrastStdDev: 7,
  minNonDarkPixelRatio: 0.15,
  darkPixelThreshold: 18,
  // Threshold jarak & posisi wajah relatif terhadap kotak tengah (0..1)
  minFaceWidthRatio: 0.22,
  maxFaceWidthRatio: 0.88,
  maxCenterOffsetX: 0.24,
  maxCenterOffsetY: 0.24,
  // Threshold kemiringan & hadap wajah (derajat / rasio)
  maxRollDegrees: 15, // kepala miring kiri/kanan
  maxYawRatio: 0.28, // wajah menoleh kiri/kanan relatif jarak antar mata
  minPitchRatio: 0.20, // terlalu mendongak
  maxPitchRatio: 1.08, // terlalu menunduk
};

let detectorPromise = null;
let lastVideoTimestamp = -1;
let sampleCanvas = null;

/**
 * Menyaring sementara log INFO/WARNING C++ MediaPipe yang dikirim Emscripten lewat
 * console.error agar tidak memicu Next.js Dev Error Overlay.
 */
function muteMediaPipeConsoleError() {
  const originalError = console.error;
  console.error = (...args) => {
    const first = typeof args[0] === 'string' ? args[0] : '';
    if (
      first.startsWith('INFO:') ||
      first.startsWith('WARNING:') ||
      first.includes('Created TensorFlow Lite') ||
      first.includes('XNNPACK delegate')
    ) {
      return;
    }
    return originalError.apply(console, args);
  };
  return () => {
    console.error = originalError;
  };
}

/**
 * Mengembalikan instance singleton FaceDetector agar model hanya dimuat 1x.
 */
export async function getFaceDetector() {
  if (typeof window === 'undefined') {
    throw new Error('FaceDetector hanya tersedia di browser.');
  }

  if (!detectorPromise) {
    detectorPromise = (async () => {
      const { FilesetResolver, FaceDetector } = await import('@mediapipe/tasks-vision');

      const tryInit = async (wasmPath, modelPath) => {
        const restore = muteMediaPipeConsoleError();
        try {
          const vision = await FilesetResolver.forVisionTasks(wasmPath);
          return await FaceDetector.createFromOptions(vision, {
            baseOptions: {
              modelAssetPath: modelPath,
              delegate: 'CPU',
            },
            runningMode: 'VIDEO',
            minDetectionConfidence: 0.6,
            minSuppressionThreshold: 0.3,
          });
        } finally {
          restore();
        }
      };

      try {
        return await tryInit('/mediapipe/wasm', '/mediapipe/blaze_face_short_range.tflite');
      } catch (localErr) {
        console.warn('Local MediaPipe load failed, falling back to CDN:', localErr);
        return await tryInit(
          'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.2.3/wasm',
          'https://storage.googleapis.com/mediapipe-models/face_detector/blaze_face_short_range/float16/1/blaze_face_short_range.tflite'
        );
      }
    })().catch((err) => {
      detectorPromise = null;
      throw err;
    });
  }

  return detectorPromise;
}

/**
 * Memastikan timestamp detectForVideo selalu naik secara monotonik.
 */
function nextTimestampMs() {
  const now = Math.round(performance.now());
  lastVideoTimestamp = Math.max(lastVideoTimestamp + 1, now);
  return lastVideoTimestamp;
}

/**
 * Memeriksa apakah frame video / canvas hitam, tertutup jari, atau blank satu warna.
 */
export function analyzeSourceBrightness(source, sourceWidth, sourceHeight) {
  if (!source || !sourceWidth || !sourceHeight) {
    return {
      ok: false,
      reason: 'not_ready',
      message: 'Kamera belum siap. Tunggu gambar tampil.',
    };
  }

  if (!sampleCanvas && typeof document !== 'undefined') {
    sampleCanvas = document.createElement('canvas');
    sampleCanvas.width = 64;
    sampleCanvas.height = 64;
  }

  if (!sampleCanvas) {
    return { ok: true, reason: 'ok', message: '' };
  }

  const ctx = sampleCanvas.getContext('2d', { willReadFrequently: true });
  const cropSize = Math.min(sourceWidth, sourceHeight);
  const sx = Math.max(0, (sourceWidth - cropSize) / 2);
  const sy = Math.max(0, (sourceHeight - cropSize) / 2);

  ctx.drawImage(source, sx, sy, cropSize, cropSize, 0, 0, 64, 64);
  const { data } = ctx.getImageData(0, 0, 64, 64);

  const totalPixels = 64 * 64;
  let sum = 0;
  let sumSq = 0;
  let nonDarkCount = 0;

  for (let i = 0; i < data.length; i += 4) {
    const lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
    sum += lum;
    sumSq += lum * lum;
    if (lum > FACE_VALIDATION_CONFIG.darkPixelThreshold) {
      nonDarkCount++;
    }
  }

  const mean = sum / totalPixels;
  const variance = Math.max(0, sumSq / totalPixels - mean * mean);
  const stdDev = Math.sqrt(variance);
  const nonDarkRatio = nonDarkCount / totalPixels;

  if (
    mean < FACE_VALIDATION_CONFIG.minMeanBrightness ||
    nonDarkRatio < FACE_VALIDATION_CONFIG.minNonDarkPixelRatio
  ) {
    return {
      ok: false,
      reason: 'too_dark',
      message: 'Kamera terlalu gelap atau tertutup. Cari cahaya lebih terang.',
      metrics: { mean, stdDev, nonDarkRatio },
    };
  }

  if (stdDev < FACE_VALIDATION_CONFIG.minContrastStdDev) {
    return {
      ok: false,
      reason: 'blank',
      message: 'Tampilan kamera blank/polos. Arahkan wajah ke kamera.',
      metrics: { mean, stdDev, nonDarkRatio },
    };
  }

  return {
    ok: true,
    reason: 'ok',
    message: '',
    metrics: { mean, stdDev, nonDarkRatio },
  };
}

/**
 * Mengevaluasi 1 frame video: anti-hitam/blank + deteksi 1 wajah sejajar & menghadap kamera.
 */
export function evaluateVideoFaceFrame(video, detector) {
  if (!video || video.readyState < 2 || !video.videoWidth || !video.videoHeight) {
    return {
      valid: false,
      status: 'not_ready',
      message: 'Menunggu kamera depan aktif...',
    };
  }

  const quality = analyzeSourceBrightness(video, video.videoWidth, video.videoHeight);
  if (!quality.ok) {
    return {
      valid: false,
      status: quality.reason,
      message: quality.message,
    };
  }

  if (!FACE_VALIDATION_CONFIG.requireFaceAlignment) {
    return {
      valid: true,
      status: 'verified',
      message: 'Kamera siap. Silakan kirim presensi.',
    };
  }

  if (!detector) {
    return {
      valid: false,
      status: 'loading_model',
      message: 'Memuat pemindai wajah...',
    };
  }

  const restoreConsole = muteMediaPipeConsoleError();
  let result;
  try {
    result = detector.detectForVideo(video, nextTimestampMs());
  } finally {
    restoreConsole();
  }
  const detections = result?.detections || [];

  if (detections.length === 0) {
    return {
      valid: false,
      status: 'no_face',
      message: 'Wajah tidak terdeteksi. Arahkan wajah ke dalam lingkaran.',
    };
  }

  if (detections.length > 1) {
    return {
      valid: false,
      status: 'multiple_faces',
      message: 'Terdeteksi lebih dari 1 wajah. Pastikan hanya Anda di kamera.',
    };
  }

  const det = detections[0];
  const box = det.boundingBox;
  const keypoints = det.keypoints || [];

  if (!box || keypoints.length < 3) {
    return {
      valid: false,
      status: 'incomplete_face',
      message: 'Wajah kurang jelas. Posisikan wajah penuh di lingkaran.',
    };
  }

  const vw = video.videoWidth;
  const vh = video.videoHeight;
  const minDim = Math.min(vw, vh);

  const boxCenterX = box.originX + box.width / 2;
  const boxCenterY = box.originY + box.height / 2;
  const offsetX = (boxCenterX - vw / 2) / minDim;
  const offsetY = (boxCenterY - vh / 2) / minDim;
  const faceWidthRatio = box.width / minDim;

  if (faceWidthRatio < FACE_VALIDATION_CONFIG.minFaceWidthRatio) {
    return {
      valid: false,
      status: 'too_far',
      message: 'Wajah terlalu jauh. Dekatkan sedikit ke kamera.',
    };
  }

  if (faceWidthRatio > FACE_VALIDATION_CONFIG.maxFaceWidthRatio) {
    return {
      valid: false,
      status: 'too_close',
      message: 'Wajah terlalu dekat. Jauhkan sedikit dari kamera.',
    };
  }

  if (
    Math.abs(offsetX) > FACE_VALIDATION_CONFIG.maxCenterOffsetX ||
    Math.abs(offsetY) > FACE_VALIDATION_CONFIG.maxCenterOffsetY
  ) {
    return {
      valid: false,
      status: 'off_center',
      message: 'Posisikan wajah tepat di tengah lingkaran.',
    };
  }

  // Keypoints BlazeFace: [0]=right eye, [1]=left eye, [2]=nose tip
  const rightEye = { x: keypoints[0].x * vw, y: keypoints[0].y * vh };
  const leftEye = { x: keypoints[1].x * vw, y: keypoints[1].y * vh };
  const nose = { x: keypoints[2].x * vw, y: keypoints[2].y * vh };

  const dxEyes = Math.abs(leftEye.x - rightEye.x);
  const dyEyes = leftEye.y - rightEye.y;
  const eyeDist = Math.max(Math.hypot(dxEyes, dyEyes), 1);

  // 1. Cek kepala miring (Roll)
  const rollDeg = Math.abs((Math.atan2(dyEyes, Math.max(dxEyes, 1)) * 180) / Math.PI);
  if (rollDeg > FACE_VALIDATION_CONFIG.maxRollDegrees) {
    return {
      valid: false,
      status: 'tilted',
      message: 'Sejajarkan posisi kepala (jangan miring).',
    };
  }

  // 2. Cek menoleh kiri/kanan (Yaw)
  const eyeMidX = (rightEye.x + leftEye.x) / 2;
  const yawRatio = Math.abs(nose.x - eyeMidX) / eyeDist;
  if (yawRatio > FACE_VALIDATION_CONFIG.maxYawRatio) {
    return {
      valid: false,
      status: 'turned',
      message: 'Hadapkan wajah lurus menghadap kamera.',
    };
  }

  // 3. Cek mendongak / menunduk (Pitch)
  const eyeMidY = (rightEye.y + leftEye.y) / 2;
  const noseDropRatio = (nose.y - eyeMidY) / eyeDist;
  if (noseDropRatio < FACE_VALIDATION_CONFIG.minPitchRatio) {
    return {
      valid: false,
      status: 'looking_up',
      message: 'Turunkan pandangan sejajar kamera.',
    };
  }
  if (noseDropRatio > FACE_VALIDATION_CONFIG.maxPitchRatio) {
    return {
      valid: false,
      status: 'looking_down',
      message: 'Angkat wajah sejajar kamera.',
    };
  }

  return {
    valid: true,
    status: 'verified',
    message: 'Wajah sejajar & terverifikasi!',
    metrics: { rollDeg, yawRatio, noseDropRatio, faceWidthRatio },
  };
}
