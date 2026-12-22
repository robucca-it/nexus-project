// Pesan grup hanya dilayani bila Sora di-tag. Dipisah dari bridge.ts supaya bisa diuji tanpa sambungan WhatsApp.

/** "628…:12@s.whatsapp.net" -> "628…@s.whatsapp.net" (tanpa nomor perangkat). */
const bare = (jid: string) => jid.replace(/:\d+(?=@)/, "");

/**
 * Teks pesan grup tanpa tag Sora, atau null bila Sora tidak di-tag. `mine` = nomor dan LID Sora:
 * grup bisa memakai salah satunya. Tag orang lain dibiarkan di teks.
 */
export function taggedText(mine: (string | null | undefined)[], mentioned: string[] | null | undefined, text: string | null): string | null {
  const ids = mine.flatMap((j) => (j ? [bare(j)] : []));
  if (!mentioned?.some((j) => ids.includes(bare(j)))) return null;
  let out = text ?? "";
  for (const id of ids) out = out.replace(new RegExp(`@${id.split("@")[0]}(?!\\d)`, "g"), " ");
  return out.replace(/[ \t]{2,}/g, " ").trim();
}
