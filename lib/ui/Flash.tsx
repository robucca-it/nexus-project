import { randomUUID } from "node:crypto";
import { AGENCIES, isKey } from "../config";
import { getT } from "../i18nServer";
import { FlashToast } from "./Toast";

export type SearchParams = Promise<Record<string, string | string[] | undefined>>;

/** Hasil aksi sebagai pop-up (lib/ui/Toast.tsx). errorsOnly: pesan sukses tidak ditampilkan (ruang chat, hasilnya sudah kelihatan di umpan). */
export async function Flash({ searchParams, errorsOnly = false }: { searchParams: SearchParams; errorsOnly?: boolean }) {
  const t = await getT();
  const sp = await searchParams;
  const err = typeof sp.err === "string" ? sp.err : null;
  const ok = typeof sp.ok === "string" ? sp.ok : null;
  return <FlashToast n={randomUUID()} err={err && t(err)} ok={ok && !errorsOnly ? t(ok) : null} />;
}

export function AgencyTag({ agency, name }: { agency: string | null; name?: string }) {
  return <span className={`tag ${agency ?? ""}`}>{name ?? (isKey(AGENCIES, agency) ? AGENCIES[agency] : "?")}</span>;
}
