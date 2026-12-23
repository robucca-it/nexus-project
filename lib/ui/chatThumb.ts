"use client";

// Versi kecil gambar chat, dibuat di browser pengirim: gambar asli dikirim utuh tanpa batas ukuran, jadi
// ruang chat tidak boleh memuat ukuran aslinya untuk setiap bubble. Gambar asli baru dimuat saat dibuka.
const MAX_SIDE = 960;
const SMALL_ENOUGH = 300 * 1024;
const SMALL_GIF = 5 * 1024 * 1024; // GIF ditampilkan utuh sampai ukuran ini supaya tetap bergerak

export type Shrunk = { width: number | null; height: number | null; thumb: Blob | null };

/** Ukuran dan versi kecil gambar. Bila browser tidak sanggup membacanya, gambar tetap bisa dikirim tanpa versi kecil. */
export async function shrink(file: File): Promise<Shrunk> {
  let bitmap: ImageBitmap | null = null;
  try {
    bitmap = await createImageBitmap(file);
    const { width, height } = bitmap;
    if (file.size <= (file.type === "image/gif" ? SMALL_GIF : SMALL_ENOUGH)) return { width, height, thumb: null };
    const scale = Math.min(1, MAX_SIDE / Math.max(width, height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    const ctx = canvas.getContext("2d");
    if (!ctx) return { width, height, thumb: null };
    ctx.fillStyle = "#fff"; // JPEG tidak punya transparansi
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const thumb = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.82));
    return { width, height, thumb: thumb && thumb.size < file.size ? thumb : null };
  } catch {
    return { width: null, height: null, thumb: null };
  } finally {
    bitmap?.close();
  }
}
