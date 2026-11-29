// Status pesanan datang dari kasir dalam beberapa penulisan berbeda
// ("Menunggu", "Sedang Disiapkan", "Siap", "PENDING", "DIPROSES", "SELESAI").
// Semua tampilan (riwayat, detail, notifikasi) memakai satu normalisasi ini
// supaya progress bar benar-benar mengikuti tombol yang ditekan di KDS.

export type NormalStatus = 'Menunggu' | 'Diproses' | 'Selesai' | 'Batal';

export function normalizeStatus(raw?: string | null): NormalStatus | string {
  const s = (raw || '').trim().toUpperCase();

  if (['PENDING', 'MENUNGGU', 'BARU', 'WAITING', 'WAITING_PAYMENT', 'UNPAID'].includes(s)) return 'Menunggu';
  if (['DIPROSES', 'SEDANG DISIAPKAN', 'SEDANG DIMASAK', 'PROSES', 'COOKING', 'MASAK', 'IN_PROGRESS'].includes(s)) return 'Diproses';
  if (['SELESAI', 'SIAP', 'SIAP DISAJIKAN', 'SIAP DIAMBIL', 'COMPLETED', 'DONE', 'READY', 'FINISHED'].includes(s)) return 'Selesai';
  if (['DIBATALKAN', 'BATAL', 'CANCELLED', 'CANCELED', 'VOID'].includes(s)) return 'Batal';

  return raw ? raw.trim() : 'Menunggu';
}

export function isFinishedStatus(raw?: string | null): boolean {
  return normalizeStatus(raw) === 'Selesai';
}

export function isCancelledStatus(raw?: string | null): boolean {
  return normalizeStatus(raw) === 'Batal';
}

/** 0 = batal, 1 = menunggu, 2 = diproses, 3 = selesai */
export function progressStep(raw?: string | null): 0 | 1 | 2 | 3 {
  switch (normalizeStatus(raw)) {
    case 'Batal':
      return 0;
    case 'Menunggu':
      return 1;
    case 'Diproses':
      return 2;
    case 'Selesai':
      return 3;
    default:
      return 1;
  }
}
