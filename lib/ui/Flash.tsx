export type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export async function Flash({ searchParams }: { searchParams: SearchParams }) {
  const sp = await searchParams;
  const err = typeof sp.err === "string" ? sp.err : null;
  const ok = typeof sp.ok === "string" ? sp.ok : null;
  return (
    <>
      {err && <div className="alert err">{err}</div>}
      {ok && <div className="alert ok">{ok}</div>}
    </>
  );
}

export function AgencyTag({ agency }: { agency: string | null }) {
  return <span className={`tag ${agency ?? ""}`}>{agency ?? "?"}</span>;
}
