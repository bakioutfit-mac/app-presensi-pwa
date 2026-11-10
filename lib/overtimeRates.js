/**
 * Konfigurasi Tarif Lembur per Posisi / Jabatan
 * Standar Flat: Rp 10.000 / Jam untuk semua staf/posisi tanpa kelipatan progresif.
 */

export const DEFAULT_OVERTIME_RATES = {
  'Barista': 10000,
  'Kasir': 10000,
  'Kitchen Crew': 10000,
  'Floor Staff': 10000,
  'Tim Belanja': 10000,
  'Tim Marketing': 10000,
  'Supervisor': 10000,
  'Staff': 10000,
};

/**
 * Mendapatkan tarif lembur per jam (IDR).
 * Standar flat: Rp 10.000 / Jam.
 * @param {string} [position]
 * @returns {number} Tarif lembur per jam (IDR)
 */
export function getOvertimeRateByPosition(position) {
  return 10000;
}
