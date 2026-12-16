import { requireSuperAdmin } from "@/lib/auth";
import { db } from "@/lib/db";
import { aiStatus } from "@/lib/ai";
import { AI_FEATURE_LABELS, budgetState, fmtUsd, monthUsage, recentErrors, type UsageRow } from "@/lib/aiUsage";
import { Flash, type SearchParams } from "@/lib/ui/Flash";
import { Empty, PageHeader } from "@/lib/ui/Page";
import { Submit } from "@/lib/ui/Submit";
import { mediaUsage } from "@/lib/media";
import { mediaProvider } from "@/lib/mediaProvider";
import { saveAiBudget, saveMediaBudget } from "./actions";

export const metadata = { title: "Pemakaian AI · Narta Dev" };

const num = (n: number) => n.toLocaleString("id-ID");
const monthName = (m: string) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString("id-ID", { month: "long", year: "numeric", timeZone: "UTC" });

function UsageTable({ head, rows, label }: { head: string; rows: UsageRow[]; label: (key: string) => string }) {
  return (
    <table className="rt">
      <thead><tr><th>{head}</th><th>Panggilan</th><th>Gagal</th><th>Token masuk</th><th>Token keluar</th><th>Perkiraan biaya</th></tr></thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.key}>
            <td className="pri">{label(r.key)}</td>
            <td data-l="Panggilan" className="num">{num(r.calls)}</td>
            <td data-l="Gagal" className={r.failed ? "num overdue" : "num"}>{num(r.failed)}</td>
            <td data-l="Token masuk" className="num">{num(r.input)}{r.cacheRead > 0 && <span className="muted"> ({num(r.cacheRead)} dari cache)</span>}</td>
            <td data-l="Token keluar" className="num">{num(r.output)}</td>
            <td data-l="Perkiraan biaya" className="num">{fmtUsd(r.usd)}</td>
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
  return (
    <>
      <PageHeader title="Pemakaian AI" icon="sparkle" color="#30b0c7" sub={`Model ${status.model} · kunci API ${status.keySet ? "terpasang" : "belum diisi"}`}>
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
        <div className={current && budget.over ? "stat overdue" : "stat"}>{fmtUsd(usage.usd)}</div>
        {current && (
          <>
            <p className="muted">dari pagu {fmtUsd(budget.budgetUsd)} per bulan</p>
            <progress className="wide" max={budget.budgetUsd} value={Math.min(budget.spentUsd, budget.budgetUsd)} aria-label="Pemakaian terhadap pagu bulan ini" />
            {budget.over && <div className="alert err" style={{ marginTop: 14 }}>Pagu bulan ini sudah tercapai. Semua tombol AI ditolak sampai pagu dinaikkan atau bulan berganti.</div>}
            <form action={saveAiBudget} className="row" style={{ marginTop: 18 }}>
              <label htmlFor="budget" style={{ margin: 0 }}>Pagu per bulan (USD)</label>
              <input id="budget" name="budget" inputMode="decimal" required maxLength={8} defaultValue={String(budget.budgetUsd)} style={{ width: 120 }} />
              <Submit className="small" pendingText="Menyimpan">Simpan pagu</Submit>
            </form>
          </>
        )}
        <p className="muted" style={{ marginTop: 14 }}>Angka ini perkiraan: token yang tercatat dikali harga daftar per model. Tagihan resmi ada di Claude Console.</p>
      </div>

      <div className="panel" id="media">
        <div className="ph2">
          <h2>Generate gambar dan video</h2>
          <span className="muted num">{num(media.images)} gambar · {num(media.videos)} video · {num(media.failed)} gagal · kunci penyedia {mediaProvider() ? "terpasang" : "belum diisi"}</span>
        </div>
        <div className={current && media.over ? "stat overdue" : "stat"}>{fmtUsd(media.spentUsd)}</div>
        {current && (
          <>
            <p className="muted">dari pagu {fmtUsd(media.budgetUsd)} per bulan, terpisah dari pagu AI teks di atas</p>
            <progress className="wide" max={media.budgetUsd} value={Math.min(media.spentUsd, media.budgetUsd)} aria-label="Pemakaian generate terhadap pagu bulan ini" />
            {media.over && <div className="alert err" style={{ marginTop: 14 }}>Pagu generate bulan ini sudah tercapai. Permintaan baru ditolak sampai pagu dinaikkan atau bulan berganti.</div>}
            <form action={saveMediaBudget} className="row" style={{ marginTop: 18 }}>
              <label htmlFor="media-budget" style={{ margin: 0 }}>Pagu generate per bulan (USD)</label>
              <input id="media-budget" name="budget" inputMode="decimal" required maxLength={8} defaultValue={String(media.budgetUsd)} style={{ width: 120 }} />
              <Submit className="small" pendingText="Menyimpan">Simpan pagu generate</Submit>
            </form>
          </>
        )}
        <p className="muted" style={{ marginTop: 14 }}>Angka ini jumlah perkiraan harga yang diberikan penyedia saat tiap permintaan dikirim; permintaan yang gagal atau dibatalkan tidak dihitung. Tagihan resmi dan sisa saldo ada di dasbor penyedia (fal.ai).</p>
      </div>

      {usage.calls === 0 ? (
        <div className="panel"><Empty title="Belum ada pemakaian AI">Belum ada tombol AI yang dipakai pada bulan ini.</Empty></div>
      ) : (
        <>
          <div className="panel">
            <div className="ph2"><h2>Per fitur</h2></div>
            <UsageTable head="Fitur" rows={usage.byFeature} label={(k) => AI_FEATURE_LABELS[k] ?? k} />
          </div>
          <div className="panel">
            <div className="ph2"><h2>Per orang</h2></div>
            <UsageTable head="Nama" rows={usage.byUser} label={(k) => k} />
          </div>
        </>
      )}

      <div className="panel">
        <div className="ph2"><h2>Kegagalan terbaru</h2></div>
        {errors.length === 0 ? <Empty title="Tidak ada kegagalan tercatat" /> : (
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
