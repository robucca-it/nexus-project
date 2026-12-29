// PDF laporan klien: indikator, grafik per akun, dan konten terbaik digambar dari angka yang sama dengan web
// (lib/ui/ReportView.tsx). Selalu berbahasa Indonesia seperti isi laporannya.
import { seriesHex } from "./chartColors.ts";
import { REPORT_METRICS, metricPoints, reportKpis, type ClientReport, type Metric, type ReportData, type ReportSection } from "./clientReport.ts";
import type { InvoiceProfile } from "./invoices.ts";
import { makeT, pick } from "./i18n.ts";
import { BOLD, CW, INK, LABEL, MUTED, MX, Sheet, longDate } from "./pdfRender.ts";
import { niceTicks, tickLabels } from "./ticks.ts";

const t = makeT("id");
const nf = (n: number) => n.toLocaleString("id-ID");
const SOFT = "#f7f7f8", GRID = "#e6e7ea";
type Social = NonNullable<ReportData["social"]>;
type Account = Social["accounts"][number];

function kpis(s: Sheet, d: ReportData) {
  const list = reportKpis(d, t);
  if (!list.length) return;
  const gap = 8, w = (CW - gap * (list.length - 1)) / list.length, h = 74, y = s.y;
  s.need(h);
  list.forEach((k, n) => {
    const x = MX + n * (w + gap);
    s.doc.roundedRect(x, y, w, h, 7).fill(SOFT);
    s.at(k.label, x + 11, y + 11, w - 18, { size: 8.5, color: MUTED });
    const v = k.of === undefined ? nf(k.value) : `${nf(k.value)}/${nf(k.of)}`;
    let size = 20;
    while (size > 10 && s.width(v, { font: BOLD, size }) > w - 20) size--;
    s.at(v, x + 11, y + 26, w - 18, { font: BOLD, size, color: s.c.a });
    if (k.note) s.wrap(k.note, w - 18, { size: 7 }).slice(0, 2).forEach((l, i) => s.at(l, x + 11, y + 51 + i * 8.5, w - 18, { size: 7, color: MUTED }));
  });
  s.y = y + h + 18;
}

/** Grafik garis satu seri. Pengikut tidak dimulai dari nol: perubahannya kecil dibanding totalnya. */
function chart(s: Sheet, x: number, y: number, w: number, h: number, title: string, points: { date: string; value: number }[], color: string, fit: boolean) {
  s.at(title, x, y, w, { size: 8.5, color: MUTED });
  const values = points.map((p) => p.value);
  const ticks = niceTicks(fit ? Math.min(...values) : 0, Math.max(...values));
  const lo = ticks[0], hi = Math.max(lo + 1, ticks.at(-1)!);
  const labels = tickLabels(ticks, "id");
  const left = 8 + Math.max(26, ...labels.map((l) => s.width(l, { size: 7 }))), px = x + left, pw = w - left - 4, py = y + 19, ph = h - 19 - 14;
  const from = Date.parse(points[0].date), span = Math.max(1, Date.parse(points.at(-1)!.date) - from);
  const X = (p: { date: string }) => px + ((Date.parse(p.date) - from) / span) * pw;
  const Y = (v: number) => py + ph - ((v - lo) / (hi - lo)) * ph;
  ticks.forEach((k, i) => {
    s.doc.moveTo(px, Y(k)).lineTo(px + pw, Y(k)).lineWidth(0.5).stroke(GRID);
    s.at(labels[i], x, Y(k) - 3.5, left - 6, { size: 7, color: MUTED, align: "right" });
  });
  const line = points.map((p, i) => `${i ? "L" : "M"}${X(p).toFixed(2)} ${Y(p.value).toFixed(2)}`).join(" ");
  s.doc.save().fillOpacity(0.1).path(`${line} L${px + pw} ${py + ph} L${px} ${py + ph} Z`).fill(color).restore();
  s.doc.save().lineWidth(1.5).lineJoin("round").lineCap("round").path(line).stroke(color).restore();
  const end = points.at(-1)!;
  s.doc.circle(X(end), Y(end.value), 2.4).fill(color);
  s.at(t.date(points[0].date), px, py + ph + 5, 80, { size: 7, color: MUTED });
  s.at(t.date(end.date), px + pw - 80, py + ph + 5, 80, { size: 7, color: MUTED, align: "right" });
}

function account(s: Sheet, a: Account, days: number, color: string) {
  const has = (k: Metric) => metricPoints(a, k).length > 1;
  const daily = (["views", "reach", "interactions"] as const).find(has);
  const shown: Metric[] = [...(daily ? [daily] : []), ...(has("followers") ? ["followers" as const] : [])];
  const part = (n: number) => (n < days ? `${n} dari ${days} hari tercatat` : "bulan ini");
  const window = a.window ? `30 hari sampai ${t.date(a.window.until)}` : "";
  const cell = (key: "views" | "interactions"): [string | null, string] => {
    const v = a[key]?.total ?? a.window?.[key] ?? null;
    return [v === null ? null : nf(v), a[key] ? part(a[key].days) : window];
  };
  const f = a.followers;
  const cells: [string, string | null, string][] = [
    ["Pengikut", f && nf(f.value), f ? (f.change === null ? `per ${t.date(f.date)}` : f.change === 0 ? "tidak berubah" : `${f.change > 0 ? "naik" : "turun"} ${nf(Math.abs(f.change))}`) : ""],
    ["Tayangan", ...cell("views")], ["Interaksi", ...cell("interactions")],
    ["Konten terbit", nf(a.posts.count), a.posts.interactions === null ? "" : `${nf(a.posts.interactions)} interaksi`],
  ];
  const ch = shown.length ? 118 : 0;
  s.need(20 + 46 + ch + 14);
  s.doc.circle(MX + 4, s.y + 6, 4).fill(color);
  s.at(`${a.platform} ${a.handle}`, MX + 14, s.y, CW, { font: BOLD, size: 10.5 });
  s.y += 20;
  const w = CW / 4;
  cells.forEach(([label, value, sub], n) => {
    const x = MX + n * w;
    s.at(label, x, s.y, w - 6, { size: 8, color: MUTED });
    s.at(value ?? "-", x, s.y + 11, w - 6, { font: BOLD, size: 13 });
    if (value !== null && sub) s.at(sub, x, s.y + 28, w - 6, { size: 7.5, color: MUTED });
  });
  s.y += 46;
  const gap = 18, cw = (CW - gap * (shown.length - 1)) / Math.max(1, shown.length);
  shown.forEach((k, n) => chart(s, MX + n * (cw + gap), s.y, cw, ch - 8, `${pick(REPORT_METRICS[k], "id")} per hari`, metricPoints(a, k), color, k === "followers"));
  s.y += ch + 14;
}

function top(s: Sheet, { top: posts, accounts }: Social) {
  if (!posts.length) return;
  s.need(24 + 32 * Math.min(2, posts.length));
  s.at("Konten dengan interaksi tertinggi", MX, s.y, CW, { font: BOLD, size: 10.5 });
  s.y += 20;
  const max = Math.max(1, posts[0].interactions), room = CW - 150;
  for (const p of posts) {
    s.need(32);
    const lines = s.wrap(p.caption || "Tanpa caption", CW - 130, { size: 9.5 });
    s.at(lines.length > 1 ? `${lines[0]}...` : lines[0], MX, s.y, CW - 110, { size: 9.5, color: INK });
    s.at(`${accounts[p.account].platform}, ${t.date(p.date)}`, MX, s.y + 0.5, CW, { size: 8, color: MUTED, align: "right" });
    if (p.url) s.doc.link(MX, s.y - 2, CW, 28, p.url);
    const w = Math.max(3, (p.interactions / max) * room);
    s.doc.roundedRect(MX, s.y + 14.5, w, 7, 2).fill(seriesHex(p.account));
    s.at(`${nf(p.interactions)} interaksi${p.views === null ? "" : `, ${nf(p.views)} tayangan`}`, MX + w + 7, s.y + 13.5, 150, { size: 8, color: MUTED });
    s.y += 32;
  }
  s.y += 4;
}

function text(s: Sheet, sec: ReportSection) {
  for (const b of sec.blocks) {
    if (b.t === "paragraf") s.flow(b.text, { size: 10, lead: 15 });
    else b.items.forEach((it, n) => {
      s.need(15);
      s.at(b.numbered ? `${n + 1}.` : "•", MX + 4, s.y, 20, { size: 10, color: s.c.a2, font: BOLD });
      s.flow(it, { x: MX + 24, w: CW - 24, size: 10, lead: 15 });
      s.y += 2;
    });
    s.y += 8;
  }
}

export function reportPdf(r: ClientReport, profile: InvoiceProfile): Promise<Buffer> {
  const l = LABEL.id;
  const s = new Sheet(r.agency, profile, `Laporan ${r.client} ${t.month(r.period)}`);
  s.head("Laporan bulanan", t.month(r.period), null);
  s.meta(l, r.client, r.project === r.client ? null : r.project, [["Periode", t.month(r.period)], [l.date, longDate(r.created, "id-ID")]]);
  kpis(s, r.data);
  for (const sec of r.sections) {
    if (sec.title) {
      s.y += 4;
      s.need(sec.chart ? 200 : 48); // judul tidak tertinggal sendirian di dasar halaman
      s.flow(sec.title, { font: BOLD, size: 12.5, color: s.c.a, lead: 17 });
      s.y += 5;
    }
    if (sec.chart && r.data.social) {
      const { accounts, days, takenAt } = r.data.social;
      accounts.forEach((a, i) => account(s, a, days, seriesHex(i)));
      top(s, r.data.social);
      if (takenAt) { s.need(14); s.at(`Sumber: statistik platform, diambil ${longDate(takenAt, "id-ID")}.`, MX, s.y, CW, { size: 8, color: MUTED }); s.y += 20; }
    }
    text(s, sec);
  }
  return s.end(l.page);
}
