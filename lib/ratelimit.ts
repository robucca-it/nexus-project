// Batas percobaan login, disimpan di memori proses. Cukup karena aplikasi
// berjalan sebagai satu proses (SQLite). Jika nanti lebih dari satu proses,
// pindahkan penghitung ini ke database.

type Entry = { fails: number; resetAt: number };

export class FailLimiter {
  private m = new Map<string, Entry>();
  private max: number;
  private windowMs: number;
  private maxKeys: number;
  constructor(max: number, windowMs: number, maxKeys = 10_000) {
    this.max = max;
    this.windowMs = windowMs;
    this.maxKeys = maxKeys;
  }

  /** true jika kunci ini sudah mencapai batas gagal dalam jendela waktunya. */
  blocked(key: string, now = Date.now()): boolean {
    const e = this.m.get(key);
    if (!e) return false;
    if (e.resetAt <= now) {
      this.m.delete(key);
      return false;
    }
    return e.fails >= this.max;
  }

  fail(key: string, now = Date.now()): void {
    const e = this.m.get(key);
    if (e && e.resetAt > now) {
      e.fails++;
      return;
    }
    if (this.m.size >= this.maxKeys) this.sweep(now);
    // Masih penuh setelah dibersihkan (banjir kunci acak): buang yang paling lama.
    if (this.m.size >= this.maxKeys) this.m.delete(this.m.keys().next().value!);
    this.m.set(key, { fails: 1, resetAt: now + this.windowMs });
  }

  reset(key: string): void {
    this.m.delete(key);
  }

  get size(): number {
    return this.m.size;
  }

  private sweep(now: number) {
    for (const [k, e] of this.m) if (e.resetAt <= now) this.m.delete(k);
  }
}
