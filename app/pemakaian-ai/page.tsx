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
import { getT, pageTitle } from "@/lib/i18nServer";
import { m } from "@/lib/i18n";

export const generateMetadata = pageTitle(m("Penggunaan AI", "AI Usage"));


async function UsageTable({ head, rows, label, kurs }: { head: string; rows: UsageRow[]; label: (key: string) => string; kurs: number }) {
  const t = await getT();
  return (
    <table className="rt">
      <thead><tr><th>{head}</th><th>{t("Permintaan", "Requests")}</th><th>{t("Gagal", "Failed")}</th><th>{t("Token masuk", "Input tokens")}</th><th>{t("Token keluar", "Output tokens")}</th><th>{t("Estimasi biaya", "Estimated cost")}</th></tr></thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.key}>
            <td className="pri">{label(r.key)}</td>
            <td data-l={t("Permintaan", "Requests")} className="num">{r.calls.toLocaleString(t.locale)}</td>
            <td data-l={t("Gagal", "Failed")} className={r.failed ? "num overdue" : "num"}>{r.failed.toLocaleString(t.locale)}</td>
            <td data-l={t("Token masuk", "Input tokens")} className="num">{r.input.toLocaleString(t.locale)}{r.cacheRead > 0 && <span className="muted"> ({r.cacheRead.toLocaleString(t.locale)}{t(" cache)", " cached)")}</span>}</td>
            <td data-l={t("Token keluar", "Output tokens")} className="num">{r.output.toLocaleString(t.locale)}</td>
            <td data-l={t("Estimasi biaya", "Estimated cost")} className="num">{rp(r.usd, kurs)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export default async function AiUsagePage({ searchParams }: { searchParams: SearchParams }) {
  const t = await getT();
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
      <PageHeader wide title={t("Penggunaan AI", "AI usage")} icon="sparkle" color="#30b0c7" sub={t(`Model ${status.model} · Kunci API ${status.keySet ? "aktif" : "belum diatur"}`, `Model ${status.model} · API key ${status.keySet ? "active" : "not set"}`)}>
        <form method="get" className="row" style={{ flexWrap: "nowrap" }}>
          <label className="sr" htmlFor="bulan">{t("Bulan", "Month")}</label>
          <input id="bulan" type="month" name="bulan" defaultValue={asked} max={budget.month} style={{ flex: 1, minWidth: 180 }} />
          <button className="ghost small">{t("Tampilkan", "View")}</button>
        </form>
      </PageHeader>
      <Flash searchParams={searchParams} />

      <div className="panel">
        <div className="ph2">
          <h2>{t.month(asked)}</h2>
          <span className="muted num">{usage.calls.toLocaleString(t.locale)}{t(" permintaan · ", usage.calls === 1 ? " request · " : " requests · ")}{usage.failed.toLocaleString(t.locale)}{t(" gagal", " failed")}</span>
        </div>
        <div className={current && budget.over ? "stat overdue" : "stat"}>{rp(usage.usd, kurs)}</div>
        {current && (
          <>
            <p className="muted">{t("dari batas ", "of a limit of ")}{rp(budget.budgetUsd, kurs)}{t(" per bulan", " per month")}</p>
            <progress className="wide" max={budget.budgetUsd} value={Math.min(budget.spentUsd, budget.budgetUsd)} aria-label={t("Penggunaan AI terhadap batas anggaran bulan ini", "AI usage against this month's budget limit")} />
            {budget.over && <div className="alert err" style={{ marginTop: 14 }}>{t("Batas anggaran bulan ini telah tercapai. AI dinonaktifkan hingga batas dinaikkan atau bulan berganti.", "This month's budget limit has been reached. AI is disabled until the limit is raised or the month ends.")}</div>}
            <form action={saveAiBudget} className="row" style={{ marginTop: 18 }}>
              <label htmlFor="budget" style={{ margin: 0 }}>{t("Batas anggaran per bulan (Rp)", "Monthly budget limit (Rp)")}</label>
              <input id="budget" name="budget" inputMode="numeric" required maxLength={15} defaultValue={idr(budget.budgetUsd)} style={{ width: 150 }} />
              <Submit className="small" pendingText={t("Menyimpan…", "Saving…")}>{t("Simpan", "Save")}</Submit>
            </form>
          </>
        )}
      </div>

      <div className="panel" id="media">
        <div className="ph2">
          <h2>{t("Pembuatan gambar dan video", "Image and video generation")}</h2>
          <span className="muted num">{media.images.toLocaleString(t.locale)}{t(" gambar · ", media.images === 1 ? " image · " : " images · ")}{media.videos.toLocaleString(t.locale)}{t(" video · ", media.videos === 1 ? " video · " : " videos · ")}{media.models.toLocaleString(t.locale)}{t(" model 3D · ", media.models === 1 ? " 3D model · " : " 3D models · ")}{media.failed.toLocaleString(t.locale)}{t(" gagal · kunci penyedia ", " failed · provider key ")}{mediaProvider() ? t("terpasang", "configured") : t("belum diatur", "not set")}</span>
        </div>
        <div className={current && media.over ? "stat overdue" : "stat"}>{rp(media.spentUsd, kurs)}</div>
        {current && (
          <>
            <p className="muted">{t("dari batas ", "of a limit of ")}{rp(media.budgetUsd, kurs)}{t(" per bulan, terpisah dari batas anggaran AI teks di atas", " per month, separate from the text AI limit above")}</p>
            <progress className="wide" max={media.budgetUsd} value={Math.min(media.spentUsd, media.budgetUsd)} aria-label={t("Penggunaan media terhadap batas anggaran bulan ini", "Media usage against this month's budget limit")} />
            {media.over && <div className="alert err" style={{ marginTop: 14 }}>{t("Batas anggaran media bulan ini telah tercapai.", "This month's media budget limit has been reached.")}</div>}
            <form action={saveMediaBudget} className="row" style={{ marginTop: 18 }}>
              <label htmlFor="media-budget" style={{ margin: 0 }}>{t("Batas anggaran media per bulan (Rp)", "Monthly media budget limit (Rp)")}</label>
              <input id="media-budget" name="budget" inputMode="numeric" required maxLength={15} defaultValue={idr(media.budgetUsd)} style={{ width: 150 }} />
              <Submit className="small" pendingText={t("Menyimpan…", "Saving…")}>{t("Simpan", "Save")}</Submit>
            </form>
          </>
        )}
      </div>

      <div className="panel" id="kurs">
        <div className="ph2"><h2>{t("Nilai tukar", "Exchange rate")}</h2></div>
        <form action={saveKurs} className="row">
          <label htmlFor="kurs-idr" style={{ margin: 0 }}>Rupiah per 1 USD</label>
          <input id="kurs-idr" name="kurs" inputMode="numeric" required maxLength={8} defaultValue={String(kurs)} style={{ width: 120 }} />
          <Submit className="small" pendingText={t("Menyimpan…", "Saving…")}>{t("Simpan", "Save")}</Submit>
        </form>
      </div>

      {usage.calls === 0 ? (
        <div className="panel"><Empty title={t("Belum ada penggunaan AI bulan ini", "No AI usage this month")} /></div>
      ) : (
        <>
          <div className="panel">
            <div className="ph2"><h2>{t("Per fitur", "By feature")}</h2></div>
            <UsageTable head={t("Fitur", "Feature")} rows={usage.byFeature} label={(k) => t(AI_FEATURE_LABELS[k] ?? k)} kurs={kurs} />
          </div>
          <div className="panel">
            <div className="ph2"><h2>{t("Per pengguna", "By user")}</h2></div>
            <UsageTable head={t("Nama", "Name")} rows={usage.byUser} label={(k) => k} kurs={kurs} />
          </div>
        </>
      )}

      <div className="panel">
        <div className="ph2"><h2>{t("Kesalahan terbaru", "Recent errors")}</h2></div>
        {errors.length === 0 ? <Empty title={t("Tidak ada kesalahan", "No errors")} /> : (
          <table className="rt">
            <thead><tr><th>{t("Pesan", "Message")}</th><th>{t("Fitur", "Feature")}</th><th>{t("Oleh", "User")}</th><th>{t("Waktu (WIB)", "Time (WIB)")}</th></tr></thead>
            <tbody>
              {errors.map((e, i) => (
                <tr key={i}>
                  <td className="pri" style={{ overflowWrap: "anywhere" }}>{t(e.error || "-")}</td>
                  <td data-l={t("Fitur", "Feature")}>{t(AI_FEATURE_LABELS[e.feature] ?? e.feature)}</td>
                  <td data-l={t("Oleh", "User")}>{e.user ?? <span className="muted">-</span>}</td>
                  <td data-l={t("Waktu (WIB)", "Time (WIB)")} className="num">{e.at}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </>
  );
}
