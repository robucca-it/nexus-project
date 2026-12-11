import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { got, supabase } from "@/lib/supabase/server";
import { addDays, todayWIB } from "@/lib/util";
import { AgencyTag } from "@/lib/ui/Flash";

// Dashboard sengaja TANPA AI: "apa yang terlambat/menunggu" adalah query pasti,
// lebih cepat, gratis, dan tidak bisa berhalusinasi.
export default async function Dashboard() {
  const user = await requireUser();
  const today = todayWIB();
  const week = addDays(today, 7);
  const sb = await supabase();

  const [overdueR, mineR, waitingR, leadsR, contentR] = await Promise.all([
    sb
      .from("task_overview")
      .select("id, title, due_date, project_id, code, agency, assignee")
      .neq("status", "selesai")
      .lt("due_date", today)
      .not("project_status", "in", "(batal,selesai,ditahan)")
      .order("due_date")
      .limit(50),
    sb
      .from("tasks")
      .select("id", { count: "exact", head: true })
      .eq("assignee_id", user.id)
      .neq("status", "selesai")
      .gte("due_date", today)
      .lte("due_date", week),
    sb
      .from("project_overview")
      .select("id, code, title, agency, client")
      .eq("dp_received", false)
      .in("status", ["draf", "menunggu_dp", "berjalan"])
      .order("created_at"),
    sb.from("leads").select("id, client_name, agency, created_at").eq("status", "baru").order("created_at"),
    sb
      .from("content_overview")
      .select("publish_date, idea, project_id, code")
      .in("status", ["draf", "review_klien"])
      .gte("publish_date", today)
      .lte("publish_date", week)
      .order("publish_date")
      .limit(30),
  ]);
  const overdue = got(overdueR);
  if (mineR.error) console.error("[supabase]", mineR.error.message);
  const mineThisWeek = mineR.count ?? 0;
  const waitingDp = got(waitingR);
  const newLeads = got(leadsR);
  const contentReview = got(contentR);

  return (
    <>
      <h1>Dashboard · {today}</h1>
      <div className="grid3">
        <div className="panel"><div className="muted">Tugas terlambat</div><div className="stat overdue">{overdue.length}</div></div>
        <div className="panel"><div className="muted">Tugas saya 7 hari ke depan</div><div className="stat">{mineThisWeek}</div></div>
        <div className="panel"><div className="muted">Proyek belum DP</div><div className="stat">{waitingDp.length}</div></div>
      </div>

      <div className="panel">
        <h2>Tugas terlambat</h2>
        {overdue.length === 0 ? <p className="muted">Tidak ada.</p> : (
          <table>
            <thead><tr><th>Tenggat</th><th>Proyek</th><th>Tugas</th><th>PIC</th></tr></thead>
            <tbody>
              {overdue.map((t) => (
                <tr key={t.id}>
                  <td className="overdue">{t.due_date}</td>
                  <td><AgencyTag agency={t.agency} /> <Link href={`/projects/${t.project_id}`}>{t.code}</Link></td>
                  <td>{t.title}</td>
                  <td>{t.assignee ?? <span className="muted">belum ada</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <div className="grid2">
        <div className="panel">
          <h2>Proyek belum DP</h2>
          {waitingDp.length === 0 ? <p className="muted">Tidak ada.</p> : (
            <ul>{waitingDp.map((p) => (
              <li key={p.id}><AgencyTag agency={p.agency} /> <Link href={`/projects/${p.id}`}>{p.code}</Link> {p.client}: {p.title}</li>
            ))}</ul>
          )}
        </div>
        <div className="panel">
          <h2>Lead baru belum ditindaklanjuti</h2>
          {newLeads.length === 0 ? <p className="muted">Tidak ada.</p> : (
            <ul>{newLeads.map((l) => (
              <li key={l.id}><AgencyTag agency={l.agency} /> <Link href={`/leads/${l.id}`}>{l.client_name}</Link> <span className="muted">{l.created_at.slice(0, 10)}</span></li>
            ))}</ul>
          )}
        </div>
      </div>

      <div className="panel">
        <h2>Konten 7 hari ke depan yang belum disetujui</h2>
        {contentReview.length === 0 ? <p className="muted">Tidak ada.</p> : (
          <ul>{contentReview.map((c, i) => (
            <li key={i}>{c.publish_date} · <Link href={`/projects/${c.project_id}#konten`}>{c.code}</Link> · {c.idea}</li>
          ))}</ul>
        )}
      </div>
    </>
  );
}
