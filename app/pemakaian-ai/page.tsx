import { requireSuperAdmin } from "@/lib/auth";
import { db } from "@/lib/db";
import { aiStatus } from "@/lib/ai";
import { AI_FEATURE_LABELS, budgetState, monthUsage, recentErrors, type UsageRow } from "@/lib/aiUsage";
import { getKurs, rp } from "@/lib/money";
import { Flash, type SearchParams } from "@/lib/ui/Flash";
import { Empty, PageHeader } from "@/lib/ui/Page";
import { Submit } from "@/lib/ui/Submit";
import { mediaUsage } from "@/lib/media";
import { mediaProvider } from "@/lib/mediaProvider";
import { saveAiBudget, saveKurs, saveMediaBudget } from "./actions";

export const metadata = { title: "Pemakaian AI · Narta Dev" };

const num = (n: number) => n.toLocaleString("id-ID");
const monthName = (m: string) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString("id-ID", { month: "long", year: "numeric", timeZone: "UTC" });

function UsageTable({ head, rows, label, kurs }: { head: string; rows: UsageRow[]; label: (key: string) => string; kurs: number }) {
  return (
    <table className="rt">
      <thead><tr><th>{head}</th><th>Request</th><th>Gagal</th><th>Token masuk</th><th>Token keluar</th><th>Estimasi biaya</th></tr></thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.key}>
            <td className="pri">{label(r.key)}</td>
            <td data-l="Panggilan" className="num">{num(r.calls)}</td>
            <td data-l="Gagal" className={r.failed ? "num overdue" : "num"}>{num(r.failed)}</td>
            <td data-l="Token masuk" className="num">{num(r.input)}{r.cacheRead > 0 && <span className="muted"> ({num(r.cacheRead)} cache)</span>}</td>
            <td data-l="Token keluar" className="num">{num(r.output)}</td>
            <td data-l="Estimasi biaya" className="num">{rp(r.usd, kurs)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export default async function AiUsagePage({ searchParams }: { searchParams: SearchParams }) {
  await requireSuperAdmin();
  const conn = db();
  const budget = budgetState(conn);
  const sp = await searchParams;
  const asked = typeof sp.bulan === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(sp.bulan) ? sp.bulan : budget.month;
  const usage = monthUsage(conn, asked);
  const current = asked === budget.month;
  const errors = recentErrors(conn);
  const status = aiStatus();
  const media = mediaUsage(conn, asked);
  const kurs = getKurs(conn);
  const idr = (usd: number) => String(Math.round(usd * kurs));
  return (
    <>
      <PageHeader wide title="Pemakaian AI" icon="sparkle" color="#30b0c7" sub={`Model ${status.model} · API key ${status.keySet ? "aktif" : "belum diisi"}`}>
        <form method="get" className="row" style={{ flexWrap: "nowrap" }}>
          <label className="sr" htmlFor="bulan">Bulan</label>
          <input id="bulan" type="month" name="bulan" defaultValue={asked} max={budget.month} style={{ flex: 1, minWidth: 180 }} />
          <button className="ghost small">Lihat</button>
        </form>
      </PageHeader>
      <Flash searchParams={searchParams} />

      <div className="panel">
        <div className="ph2">
          <h2>{monthName(asked)}</h2>
          <span className="muted num">{num(usage.calls)} panggilan · {num(usage.failed)} gagal</span>
        </div>
        <div className={current && budget.over ? "stat overdue" : "stat"}>{rp(usage.usd, kurs)}</div>
        {current && (
          <>
            <p className="muted">dari pagu {rp(budget.budgetUsd, kurs)} per bulan</p>
            <progress className="wide" max={budget.budgetUsd} value={Math.min(budget.spentUsd, budget.budgetUsd)} aria-label="Pemakaian terhadap pagu bulan ini" />
            {budget.over && <div className="alert err" style={{ marginTop: 14 }}>Pagu bulan ini udah habis. AI off sampai pagu dinaikin atau ganti bulan.</div>}
            <form action={saveAiBudget} className="row" style={{ marginTop: 18 }}>
              <label htmlFor="budget" style={{ margin: 0 }}>Pagu per bulan (Rp)</label>
              <input id="budget" name="budget" inputMode="numeric" required maxLength={15} defaultValue={idr(budget.budgetUsd)} style={{ width: 150 }} />
              <Submit className="small" pendingText="Menyimpan…">Simpan</Submit>
            </form>
          </>
        )}
      </div>

      <div className="panel" id="media">
        <div className="ph2">
          <h2>Generate gambar dan video</h2>
          <span className="muted num">{num(media.images)} gambar · {num(media.videos)} video · {num(media.models)} model 3D · {num(media.failed)} gagal · kunci penyedia {mediaProvider() ? "terpasang" : "belum diisi"}</span>
        </div>
        <div className={current && media.over ? "stat overdue" : "stat"}>{rp(media.spentUsd, kurs)}</div>
        {current && (
          <>
            <p className="muted">dari pagu {rp(media.budgetUsd, kurs)} per bulan, terpisah dari pagu AI teks di atas</p>
            <progress className="wide" max={media.budgetUsd} value={Math.min(media.spentUsd, media.budgetUsd)} aria-label="Pemakaian generate terhadap pagu bulan ini" />
            {media.over && <div className="alert err" style={{ marginTop: 14 }}>Pagu generate bulan ini udah habis.</div>}
            <form action={saveMediaBudget} className="row" style={{ marginTop: 18 }}>
              <label htmlFor="media-budget" style={{ margin: 0 }}>Pagu generate per bulan (Rp)</label>
              <input id="media-budget" name="budget" inputMode="numeric" required maxLength={15} defaultValue={idr(media.budgetUsd)} style={{ width: 150 }} />
              <Submit className="small" pendingText="Menyimpan…">Simpan</Submit>
            </form>
          </>
        )}
      </div>

      <div className="panel" id="kurs">
        <div className="ph2"><h2>Kurs</h2></div>
        <form action={saveKurs} className="row">
          <label htmlFor="kurs-idr" style={{ margin: 0 }}>Rp per 1 USD</label>
          <input id="kurs-idr" name="kurs" inputMode="numeric" required maxLength={8} defaultValue={String(kurs)} style={{ width: 120 }} />
          <Submit className="small" pendingText="Menyimpan…">Simpan</Submit>
        </form>
      </div>

      {usage.calls === 0 ? (
        <div className="panel"><Empty title="Belum ada pemakaian AI bulan ini" /></div>
      ) : (
        <>
          <div className="panel">
            <div className="ph2"><h2>Per fitur</h2></div>
            <UsageTable head="Fitur" rows={usage.byFeature} label={(k) => AI_FEATURE_LABELS[k] ?? k} kurs={kurs} />
          </div>
          <div className="panel">
            <div className="ph2"><h2>Per orang</h2></div>
            <UsageTable head="Nama" rows={usage.byUser} label={(k) => k} kurs={kurs} />
          </div>
        </>
      )}

      <div className="panel">
        <div className="ph2"><h2>Error terbaru</h2></div>
        {errors.length === 0 ? <Empty title="Aman, nggak ada error" /> : (
          <table className="rt">
            <thead><tr><th>Pesan</th><th>Fitur</th><th>Oleh</th><th>Waktu (WIB)</th></tr></thead>
            <tbody>
              {errors.map((e, i) => (
                <tr key={i}>
                  <td className="pri" style={{ overflowWrap: "anywhere" }}>{e.error || "-"}</td>
                  <td data-l="Fitur">{AI_FEATURE_LABELS[e.feature] ?? e.feature}</td>
                  <td data-l="Oleh">{e.user ?? <span className="muted">-</span>}</td>
                  <td data-l="Waktu (WIB)" className="num">{e.at}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </>
  );
}
