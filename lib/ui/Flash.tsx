import { AGENCIES, isKey } from "../config";
import { getT } from "../i18nServer";

export type SearchParams = Promise<Record<string, string | string[] | undefined>>;

/** errorsOnly: pesan sukses tidak ditampilkan (ruang chat, hasilnya sudah kelihatan di umpan). */
export async function Flash({ searchParams, errorsOnly = false }: { searchParams: SearchParams; errorsOnly?: boolean }) {
  const t = await getT();
  const sp = await searchParams;
  const err = typeof sp.err === "string" ? sp.err : null;
  const ok = typeof sp.ok === "string" ? sp.ok : null;
  return (
    <>
      {err && <div className="alert err">{t(err)}</div>}
      {ok && !errorsOnly && <div className="alert ok">{t(ok)}</div>}
    </>
  );
}

export function AgencyTag({ agency, name }: { agency: string | null; name?: string }) {
  return <span className={`tag ${agency ?? ""}`}>{name ?? (isKey(AGENCIES, agency) ? AGENCIES[agency] : "?")}</span>;
}
