// Penjaga kelancaran penampil 3D: komputer yang tidak sanggup menggambar dengan mulus diturunkan mutunya.
/** 0 = lengkap, 1 = lengkap dengan titik gambar lebih sedikit, 2 = jalur langsung tanpa olahan (HP, komputer lambat). */
export type Grade = 0 | 1 | 2;
const SMOOTH_MS = 36; // di atas ini gerak mulai terasa patah
const HOPELESS_MS = 150; // langsung ke jalur paling ringan, tanpa menunggu lama
const WINDOW = 60, MOST_SLOW = 40, STUCK = 8; // dinilai per 60 gambar; 8 gambar macet berturut-turut sudah cukup
/** Titik gambar terbanyak per mutu. Jalur langsung di HP tidak dibatasi: layarnya kecil. */
export const MOST_PIXELS: Record<Grade, number> = { 0: 3.7e6, 1: 1.7e6, 2: 1.7e6 };

/** Dipanggil dengan jarak antargambar selama animasi berjalan. Mutu hanya turun, supaya gambar tidak berubah-ubah. */
export function createPace(start: Grade) {
  let grade = start, seen = 0, slow = 0, stuck = 0;
  return {
    get grade() { return grade; },
    /** Benar bila mutunya baru saja turun. Satu jeda panjang (tab ditinggal, benda dimuat) tidak dihitung lambat. */
    frame(ms: number): boolean {
      if (grade === 2 || !(ms > 0)) return false;
      stuck = ms > HOPELESS_MS ? stuck + 1 : 0;
      if (ms > SMOOTH_MS) slow++;
      const hopeless = stuck >= STUCK;
      if (++seen < WINDOW && !hopeless) return false;
      const drop = hopeless || slow > MOST_SLOW;
      seen = slow = 0;
      if (drop) grade = hopeless || grade === 1 ? 2 : 1;
      return drop;
    },
  };
}
