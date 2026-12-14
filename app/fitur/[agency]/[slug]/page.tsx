import Link from "next/link";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { canAccess } from "@/lib/access";
import { db } from "@/lib/db";
import { AGENCIES, PROJECT_STATUSES, isKey } from "@/lib/config";
import { featureHref, findFeature } from "@/lib/features";
import { Empty, PageHeader, StatusTag } from "@/lib/ui/Page";
import { fmtDate, todayWIB } from "@/lib/util";

// Pintu masuk fitur dari sidebar: fitur ada per proyek, jadi halaman ini meminta pilih proyek
// divisi tersebut. Proyek yang masih berjalan di atas, yang selesai atau batal di bawah.
export default async function FeatureIndex({ params }: { params: Promise<{ agency: string; slug: string }> }) {
  const user = await requireUser();
  const { agency, slug } = await params;
  if (!isKey(AGENCIES, agency) || !canAccess(user, agency)) notFound();
  const f = findFeature(agency, slug);
  if (!f) notFound();
  const rows = db()
    .prepare(
      `SELECT p.id, p.code, p.title, p.status, p.due_date, c.name AS client
       FROM projects p JOIN clients c ON c.id=p.client_id
       WHERE p.agency=?
       ORDER BY p.status IN ('selesai','batal'), p.code DESC LIMIT 300`,
    )
    .all(agency) as { id: number; code: string; title: string; status: string; due_date: string | null; client: string }[];
  const month = todayWIB().slice(0, 7);
  return (
    <>
      <PageHeader title={f.label} icon={f.icon} color={f.color} sub={`${AGENCIES[agency]} · pilih proyek`} />
      <p className="muted" style={{ margin: "0 0 var(--gap)" }}>{f.note}</p>
      <div className="panel">
        {rows.length === 0 ? (
          <Empty title={`Belum ada proyek ${AGENCIES[agency]}`}>Buat proyek dulu di halaman <Link href="/projects">Proyek</Link>; {f.label} ada di dalam tiap proyek.</Empty>
        ) : (
          <table className="rt">
            <thead><tr><th>Proyek</th><th>Klien</th><th>Status</th><th>Tenggat</th></tr></thead>
            <tbody>
              {rows.map((p) => (
                <tr key={p.id}>
                  <td className="pri">
                    <Link href={featureHref(p.id, f, month)}>{p.title}</Link>
                    <div className="muted num" style={{ fontWeight: 400, marginTop: 2 }}>{p.code}</div>
                  </td>
                  <td data-l="Klien">{p.client}</td>
                  <td data-l="Status"><StatusTag status={p.status} label={isKey(PROJECT_STATUSES, p.status) ? PROJECT_STATUSES[p.status] : p.status} /></td>
                  <td data-l="Tenggat" className="num">{fmtDate(p.due_date, true)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </>
  );
}
