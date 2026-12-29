// Perintah untuk caption Sora (dipanggil writeCaption di lib/ai.ts). Terpisah supaya bisa diuji tanpa Next.js.

/** Hashtag dari AI: Instagram dan TikTok hanya menghitung lima hashtag per konten sejak akhir 2025. */
export const AI_HASHTAGS = 5;

/** Gaya caption per platform untuk prompt AI. */
const CAPTION_RULES: Record<string, string> = {
  "Instagram Feed": "kalimat pertama harus kuat berdiri sendiri karena sisanya tersembunyi di balik \"selengkapnya\"; setelah itu boleh bercerita dalam paragraf pendek",
  "Instagram Reels": "1-3 kalimat pendek yang melengkapi video, bukan mengulang naskahnya",
  "Instagram Story": "teks di layar, paling banyak 15 kata, tanpa hashtag",
  TikTok: "1-2 kalimat dengan gaya percakapan; kata yang mungkin dicari orang ditulis di awal",
};

/** Contoh caption bawaan (dari Hans, 29 Des 2026), dipakai selama proyek belum menyimpan contohnya sendiri. */
export const CAPTION_EXAMPLES = `Just another day at Robucca 💚
Berrycano, worth a little curiosity 🤎
Your daily coffee fix ☕️
A golden yolk in every slice.`;

// Konten yang hasilnya terbaik (lib/socialInsight.ts) sebagai contoh pola, bukan bahan salinan.
const BEST_RULE = `
Di data ada konten klien ini yang hasilnya terbaik. Pelajari polanya (kalimat pembuka, topik, panjang, format, waktu tayang) dan pakai yang cocok. Jangan menyalin kalimatnya, jangan memakai promo, harga, atau tanggal dari sana, dan jangan menyebut angkanya. Bila bertentangan dengan strategi atau brand, ikuti strategi dan brand.`;
const bestBlock = (best: string | null) => (best ? `\n\nKonten klien ini dengan hasil terbaik:\n${best}` : "");

export type CaptionInput = {
  clientName: string; platform: string; idea: string;
  /** Caption yang sudah ditulis tim; null = tulis dari ide. */
  caption: string | null;
  guide: { brief: string; audience: string | null; tone: string | null; guardrails: string | null } | null;
  /** Contoh caption yang ditiru gayanya; "" = ikuti gaya umum platform. */
  examples: string;
  best: string | null;
};
const EXAMPLES_RULE = `
Di data ada contoh caption. Tulis seolah penulisnya orang yang sama: tiru panjang, jumlah kalimat, nada, tanda baca, huruf besar, serta jumlah dan letak emojinya. Bila contohnya satu kalimat pendek, tulis satu kalimat pendek. Jangan menambah ajakan, penjelasan, atau paragraf yang tidak ada di contoh.
Contoh hanya acuan gaya: jangan menyalin kalimatnya, dan jangan memakai produk atau nama brand dari contoh kecuali memang milik klien ini dan sesuai idenya. Gaya contoh didahulukan dari kebiasaan platform dan konten terbaik; aturan brand dan hal yang dihindari tetap berlaku.`;
export function captionPrompt(p: CaptionInput): { rules: string; data: string } {
  const like = p.examples.trim();
  const tags = like ? (like.includes("#") ? `Hashtag: ikuti pola di contoh, paling banyak ${AI_HASHTAGS}.` : "Tanpa hashtag.")
    : `Akhiri dengan ajakan yang jelas. Hashtag: 3-${AI_HASHTAGS} yang paling relevan (niche, lokal, dan brand), tanpa hashtag generik seperti #love; kosong untuk Instagram Story.`;
  const rules = `${p.caption ? "Perbaiki caption" : "Tulis caption"} untuk satu konten ${p.platform} klien "${p.clientName}".
${like ? EXAMPLES_RULE.trim() : `Gaya caption ${p.platform}: ${CAPTION_RULES[p.platform] ?? "ringkas dan jelas"}.`}
${tags}
${p.caption ? "Pertahankan maksud, fakta, dan bahasa caption yang ada." : like ? "Pakai bahasa yang sama dengan contoh." : ""}
Jangan menambah klaim, harga, promo, atau tanggal yang tidak disebut di input.${p.best ? BEST_RULE : ""}`;
  const data = `Ide: ${p.idea || "-"}\nCaption saat ini: ${p.caption ?? "-"}\nTentang klien: ${p.guide?.brief.slice(0, 3000) || "-"}\nAudiens: ${p.guide?.audience ?? "-"}\nGaya bahasa: ${p.guide?.tone ?? "-"}\nHindari: ${p.guide?.guardrails ?? "-"}${like ? `\nContoh caption:\n${like}` : ""}${bestBlock(p.best)}`;
  return { rules, data };
}
