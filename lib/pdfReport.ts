// PDF laporan klien: halaman pertama poster yang sama dengan web (lib/ui/ReportPoster.tsx), halaman berikutnya rincian
// akun, konten terbaik lainnya, dan teks yang tidak muat di poster. Selalu berbahasa Indonesia seperti isi laporannya.
import { readFileSync } from "node:fs";
import path from "node:path";
import { reportRange, type ClientReport } from "./clientReport.ts";
import type { InvoiceProfile } from "./invoices.ts";
import { makeT, pick } from "./i18n.ts";
import { LOGOS } from "./logo.ts";
import { Sheet, type TextOpt } from "./pdfRender.ts";
import { ART, ART_ARCH, ART_BLOCK, ART_JOINTS, ART_SHAPES } from "./posterArt.ts";
import {
  POST_TYPES, REPORT_METRICS, accountName, accountRank, accountShares, accountValue, postRate, posterText, reportInsights, reportKpis, reportMetrics, reportSeries, seriesLine, weekday, weekdayAverages,
  type Metric, type ReportSection, type ReportSocial, type ReportTop, type SeriesPoint,
} from "./reportStats.ts";
import { compact, niceTicks, tickLabels } from "./ticks.ts";

const t = makeT("id");
const nf = (n: number) => n.toLocaleString("id-ID");
const W = 595.28, H = 841.89, X = 34, CW = W - X * 2, FOOT = H - 46;
const PAPER = "#f2f2f0", INK = "#0c0c0d", MUTED = "#55565b", HAIR = "#d3d3d1", TRACK = "#dcdcdf", BLUE = "#1d4fd7", RED = "#b3261e";
const SHADES = [BLUE, "#7d9ff2", "#9b9ca3", "#c3d1f8", "#6d6e75", "#c4c5ca"];
const R = "Inter", M = "Inter-Medium", B = "Inter-Bold", XB = "Inter-ExtraBold";
const FILES: Record<string, number> = { [R]: 400, [M]: 500, [B]: 700, [XB]: 800 };

// Salinan .ttf dari @fontsource/inter: huruf gabungan (i, é) di berkas .woff2 tidak bisa ditanam pdfkit.
const file = (weight: number) => readFileSync(path.join(/* turbopackIgnore: true */ process.cwd(), "lib/fonts", `inter-latin-${weight}.ttf`));

type Images = Map<number, Buffer>;
type P = PDFKit.PDFDocument;

/** Baris teks, dipotong dengan titik tiga bila lebih dari `max` baris. */
function lines(s: Sheet, text: string, w: number, o: TextOpt, max = Infinity): string[] {
  const all = s.wrap(text, w, o);
  if (all.length <= max) return all;
  let last = all[max - 1];
  while (last && s.width(`${last}...`, o) > w) last = last.slice(0, -1);
  return [...all.slice(0, max - 1), `${last.trimEnd()}...`];
}
function para(s: Sheet, text: string, x: number, y: number, w: number, o: TextOpt & { size: number; lead: number }, max?: number): number {
  for (const l of lines(s, text, w, { font: R, ...o }, max)) { s.at(l, x, y, w, { font: R, color: INK, ...o }); y += o.lead; }
  return y;
}
const rule = (d: P, x: number, y: number, w: number, color = INK, h = 0.7) => d.rect(x, y, w, h).fill(color);
const bar = (d: P, x: number, y: number, w: number, h: number, part: number, color: string) => {
  d.roundedRect(x, y, w, h, h / 2).fill(TRACK);
  if (part > 0) d.roundedRect(x, y, Math.max(h, w * part), h, h / 2).fill(color);
};
const tri = (d: P, x: number, y: number, up: boolean) => (up ? d.polygon([x, y + 6.4], [x + 3.7, y], [x + 7.4, y + 6.4]) : d.polygon([x, y], [x + 7.4, y], [x + 3.7, y + 6.4])).fill(up ? BLUE : RED);
const tick = (d: P, x: number, y: number) => d.save().lineWidth(1.6).lineCap("round").lineJoin("round").moveTo(x, y + 3.6).lineTo(x + 2.8, y + 6.4).lineTo(x + 8, y).stroke(BLUE).restore();

function art(s: Sheet, r: ClientReport, x: number, w: number, h: number) {
  const d = s.doc, k = w / ART.w;
  d.rect(x + ART_BLOCK.x * k, 0, ART_BLOCK.w * k, h - 1).fill("#161617");
  d.save().rect(x, 0, w, h).clip().translate(x + w - ART.w * k, h - ART.h * k).scale(k);
  d.path(ART_ARCH).clip();
  for (const a of ART_SHAPES) d.path(a.d).fill(d.linearGradient(...a.g).stop(0, a.from).stop(1, a.to));
  for (const j of ART_JOINTS) d.path(j.d).lineWidth(0.6).strokeOpacity(0.7).stroke(j.color);
  d.restore();
  const logo = LOGOS[r.agency], lw = r.agency === "NRT" ? 24 : 84;
  d.save().translate(W - 26 - lw, 26).scale(lw / logo.w);
  for (const p of logo.parts) d.path(p.d).fill("#fff", "even-odd");
  d.restore();
}

function hero(s: Sheet, r: ClientReport, lead: string | null): number {
  const d = s.doc, tw = 300, name = r.client.toUpperCase();
  const eye: TextOpt = { font: B, size: 7.5, spacing: 2 };
  const shown = lines(s, name, tw - 40, eye, 1)[0], ew = s.width(shown, eye);
  s.at(shown, X, 32, tw, eye);
  rule(d, X + ew + 10, 35.5, Math.max(20, tw - ew - 10));
  const big: TextOpt = { font: XB, size: 50, spacing: -2.4 };
  let y = 46;
  for (const l of r.data.social ? ["Statistik", "Media Sosial"] : ["Laporan", "Bulanan"]) { s.at(l, X - 2, y, 400, { ...big, color: INK }); y += 48; }
  y += 16;
  s.at(t.month(r.period), X, y, tw, { font: R, size: 15, color: MUTED });
  y += 26;
  rule(d, X, y, 32, INK, 1.8);
  y += 12;
  if (lead) y = para(s, lead, X, y, 290, { size: 9.5, lead: 14 });
  const h = Math.max(236, y + 12);
  art(s, r, W - 214, 214, h);
  return h;
}

function kpis(s: Sheet, r: ClientReport, y: number): number {
  const list = reportKpis(r.data, t);
  if (!list.length) return y;
  const w = CW / Math.max(list.length, 2), o = (size: number): TextOpt => ({ font: XB, size, spacing: -size * 0.045 });
  // Satu ukuran untuk semua angka: yang terpanjang harus muat di kolomnya.
  let size = 29;
  while (size > 14 && list.some((k) => s.width(k.text, o(size)) > w - 20)) size--;
  let end = y;
  const cells = list.map((k, n) => {
    const x = X + n * w + (n ? 12 : 0), cw = w - (n ? 20 : 10);
    s.at(k.label, x, y, cw, { font: R, size: 9 });
    s.at(k.text, x - 0.5, y + 12 + (29 - size) / 2, cw + 8, { ...o(size), color: INK });
    let cy = y + 50;
    if (k.change) { tri(s.doc, x, cy + 1.5, k.change.up); s.at(k.change.text, x + 11, cy, cw, { font: B, size: 8.5, color: k.change.up ? BLUE : RED }); cy += 13; }
    if (k.note) cy = para(s, k.note, x, cy, cw, { size: 7.5, lead: 9.5, color: MUTED }, 2);
    end = Math.max(end, cy);
    return X + n * w;
  });
  cells.slice(1).forEach((x) => rule(s.doc, x, y + 1, 0.7, INK, end - y - 3));
  rule(s.doc, X, end + 9, CW, INK, 1.2);
  return end + 10;
}

/** Garis dengan bidang ber-gradien. small = versi kecil tanpa sumbu untuk rincian akun. */
function line(s: Sheet, p: SeriesPoint[], fit: boolean, x: number, y: number, w: number, h: number, small = false, marks: string[] = []) {
  const d = s.doc, values = p.map((q) => q.value);
  const ticks = niceTicks(fit ? Math.min(...values) : 0, Math.max(...values)), labels = tickLabels(ticks, "id");
  const lo = ticks[0], hi = Math.max(lo + 1, ticks.at(-1)!);
  const left = small ? 0 : Math.max(...labels.map((l) => s.width(l, { font: R, size: 7.5 }))) + 8, px = x + left, pw = w - left - 4;
  const from = Date.parse(p[0].date), span = Math.max(1, Date.parse(p.at(-1)!.date) - from);
  const at = (q: SeriesPoint): [number, number] => [px + ((Date.parse(q.date) - from) / span) * pw, y + h - ((q.value - lo) / (hi - lo)) * h];
  if (!small) ticks.forEach((k, i) => { const ty = y + h - ((k - lo) / (hi - lo)) * h; rule(d, px, ty, pw, HAIR, 0.6); s.at(labels[i], x, ty - 4, left - 8, { font: R, size: 7.5, color: MUTED, align: "right" }); });
  const path = p.map((q, i) => `${i ? "L" : "M"}${at(q).map((n) => n.toFixed(2)).join(" ")}`).join(" ");
  d.save().path(`${path} L${px + pw} ${y + h} L${px} ${y + h} Z`).fill(d.linearGradient(0, y, 0, y + h).stop(0, BLUE, small ? 0.2 : 0.34).stop(1, BLUE, 0.03)).restore();
  d.save().lineWidth(small ? 1.2 : 2).lineJoin("round").lineCap("round").path(path).stroke(BLUE).restore();
  for (const q of p) if (marks.includes(q.date)) d.circle(...at(q), 2.6).lineWidth(1.4).fillAndStroke(PAPER, BLUE);
  const [ex, ey] = at(p.at(-1)!);
  d.circle(ex, ey, small ? 2 : 3.8).fill(BLUE);
  if (small) return;
  const tip = compact(p.at(-1)!.value, "id"), tw = s.width(tip, { font: B, size: 8 }) + 14;
  d.roundedRect(ex - tw + 5, ey - 23, tw, 14, 7).lineWidth(0.6).fillAndStroke("#fff", HAIR);
  s.at(tip, ex - tw + 5, ey - 20.6, tw, { font: B, size: 8, align: "center" });
  const n = Math.min(5, p.length);
  for (let i = 0; i < n; i++) { const q = p[Math.round((i * (p.length - 1)) / (n - 1))], qx = at(q)[0]; s.at(t.date(q.date), i === 0 ? px : i === n - 1 ? px + pw - 60 : qx - 30, y + h + 6, 60, { font: R, size: 7.5, color: MUTED, align: i === 0 ? "left" : i === n - 1 ? "right" : "center" }); }
}

function growth(s: Sheet, m: ReportSocial, x: number, y: number, w: number): number {
  const k = reportMetrics(m)[0] as Metric | undefined;
  s.at(!k || k === "followers" ? "Pertumbuhan pengikut" : `${pick(REPORT_METRICS[k], "id")} harian`, x, y, w, { font: XB, size: 14, spacing: -0.35 });
  if (!k) return para(s, "Belum ada angka harian untuk digambar.", x, y + 20, w, { size: 8.5, lead: 11.5, color: MUTED });
  const g = reportSeries(m, k);
  const cy = para(s, `${seriesLine(g.points, k, t, (d) => t.date(d))}${m.accounts.length > 1 ? ` ${g.accounts.map((i) => accountName(m, i)).join(", ")}.` : ""}`, x, y + 20, w, { size: 8.5, lead: 11.5, color: MUTED }, 2);
  const marks = m.top.slice(0, 5).map((p) => p.date);
  line(s, g.points, k === "followers", x, cy + 26, w, 104, false, marks);
  if (g.points.some((p) => marks.includes(p.date))) { s.doc.circle(x + 3, cy + 156, 2.4).lineWidth(1.3).stroke(BLUE); s.at("Tanggal konten terbaik terbit", x + 11, cy + 152, w, { font: R, size: 7.5, color: MUTED }); }
  return cy + 164;
}

function accounts(s: Sheet, m: ReportSocial, x: number, y: number, w: number): number {
  const d = s.doc, rank = accountRank(m), share = accountShares(m, reportMetrics(m)[0] ?? "followers");
  const rows = [...share.rows].sort((a, b) => rank[a.account] - rank[b.account]), lead = rows.reduce((a, b) => (b.pct > a.pct ? b : a));
  s.at("Akun", x, y, w, { font: XB, size: 14, spacing: -0.35 });
  s.at(`Bagian ${pick(REPORT_METRICS[share.metric], "id").toLowerCase()} tiap akun.`, x, y + 20, w, { font: R, size: 8.5, color: MUTED });
  const r = 24, cx = x + 31, cy = y + 71, seen = rows.filter((q) => q.pct > 0);
  let a = -Math.PI / 2;
  for (const q of seen) {
    const sweep = (q.pct / 100) * Math.PI * 2, gap = seen.length > 1 ? 0.05 : 0;
    d.save().lineWidth(12).strokeColor(SHADES[Math.min(rank[q.account], 5)]);
    if (seen.length === 1) d.circle(cx, cy, r).stroke();
    else {
      const from = a + gap / 2, to = a + Math.max(gap, sweep - gap / 2);
      d.path(`M${cx + r * Math.cos(from)} ${cy + r * Math.sin(from)} A${r} ${r} 0 ${to - from > Math.PI ? 1 : 0} 1 ${cx + r * Math.cos(to)} ${cy + r * Math.sin(to)}`).stroke();
    }
    d.restore();
    a += sweep;
  }
  s.at(`${Math.round(lead.pct)}%`, cx - 20, cy - 8, 40, { font: XB, size: 11.5, spacing: -0.3, align: "center" });
  s.at(m.accounts[lead.account].platform, cx - 20, cy + 5, 40, { font: R, size: 5.5, align: "center" });
  const show = rows.length > 5 ? rows.slice(0, 4) : rows, lx = x + 74, step = Math.min(15, 62 / Math.max(1, show.length));
  let ly = cy - ((show.length + (show.length < rows.length ? 1 : 0)) * step) / 2 + 2;
  for (const q of show) {
    d.circle(lx + 3, ly + 5, 3).fill(SHADES[Math.min(rank[q.account], 5)]);
    s.at(lines(s, accountName(m, q.account), w - 74 - 40, { font: R, size: 8.5 }, 1)[0], lx + 12, ly, w - 74, { font: R, size: 8.5 });
    s.at(q.value === null ? "-" : `${Math.round(q.pct)}%`, lx, ly, w - 74, { font: B, size: 8.5, align: "right" });
    ly += step;
  }
  if (show.length < rows.length) s.at(`${rows.length - show.length} akun lainnya`, lx + 12, ly, w - 74, { font: R, size: 8, color: MUTED });
  const week = weekdayAverages(m, reportMetrics(m)[0] ?? "views");
  if (!week) return cy + 40;
  s.at(`Rata-rata ${pick(REPORT_METRICS[week.metric], "id").toLowerCase()} per hari`, x, cy + 42, w, { font: B, size: 8.5 });
  const max = Math.max(...week.avg);
  let wy = cy + 56;
  week.avg.forEach((v, i) => {
    const on = i === week.best;
    s.at(weekday(i, t), x, wy, 40, { font: on ? B : R, size: 7.8 });
    bar(d, x + 40, wy + 2.4, w - 82, 4.6, v / max, on ? BLUE : "#a9bdf3");
    s.at(compact(v, "id"), x, wy, w, { font: on ? B : R, size: 7.8, align: "right" });
    wy += 11.4;
  });
  return wy;
}

function shot(s: Sheet, img: Buffer | undefined, x: number, y: number, w: number, h: number, radius: number) {
  const d = s.doc;
  d.save().roundedRect(x, y, w, h, radius).clip();
  if (img) d.image(img, x, y, { cover: [w, h], align: "center", valign: "center" });
  else d.rect(x, y, w, h).fill(d.linearGradient(x, y, x + w * 0.3, y + h).stop(0, "#8fb0dc").stop(0.52, "#c5d3e6").stop(1, "#85868b"));
  d.restore();
}

function best(s: Sheet, m: ReportSocial, p: ReportTop, images: Images, x: number, y: number, w: number): number {
  const d = s.doc, a = m.accounts[p.account];
  s.at("Konten terbaik", x, y, w, { font: XB, size: 14, spacing: -0.35 });
  s.at("Interaksi tertinggi bulan ini.", x, y + 20, w, { font: R, size: 8.5, color: MUTED });
  const top = y + 37, iw = 82, ih = 100;
  shot(s, p.post === undefined ? undefined : images.get(p.post), x, top, iw, ih, 9);
  const type = p.type && POST_TYPES[p.type] ? pick(POST_TYPES[p.type], "id") : a.platform, tw = s.width(type, { font: B, size: 7 }) + 12;
  d.roundedRect(x + 6, top + 6, tw, 13, 6.5).fill(INK);
  s.at(type, x + 12, top + 8.6, tw, { font: B, size: 7, color: "#fff" });
  const all = ([["suka", p.likes], ["komentar", p.comments], ["dibagikan", p.shares], ["disimpan", p.saves]] as [string, number | null | undefined][]).filter(([, v]) => v != null);
  const stats = all.length ? all : ([["interaksi", p.interactions], ["tayangan", p.views]] as [string, number | null][]).filter(([, v]) => v !== null);
  const sx = x + iw + 14, sw = (w - iw - 14) / 2;
  stats.forEach(([label, v], n) => {
    const cx = sx + (n % 2) * sw, cy = top + Math.floor(n / 2) * 34;
    s.at(compact(v!, "id"), cx, cy, sw, { font: XB, size: 14, spacing: -0.5 });
    s.at(label, cx, cy + 17, sw, { font: R, size: 8.5, color: MUTED });
  });
  const rate = postRate(p, t);
  if (rate) { s.at(rate, sx, top + 74, 90, { font: XB, size: 17, spacing: -0.7 }); s.at("tingkat interaksi", sx + s.width(rate, { font: XB, size: 17, spacing: -0.7 }) + 6, top + 81, 120, { font: R, size: 8.5 }); }
  const cy = para(s, p.caption || "Tanpa caption", x, top + ih + 9, w, { font: M, size: 9, lead: 12 }, 2);
  s.at(`${a.platform}, ${t.date(p.date)}`, x, cy + 1, w, { font: R, size: 8, color: MUTED });
  if (p.url) d.link(x, top, w, cy + 12 - top, p.url);
  return cy + 13;
}

function insights(s: Sheet, r: ClientReport, note: string | null, next: string[] | null, x: number, y: number, w: number): number {
  const list = reportInsights(r.data, t);
  let cy = y;
  if (note || list.length) { s.at("Poin utama", x, y, w, { font: XB, size: 14, spacing: -0.35 }); cy += 23; }
  if (note) cy = para(s, note, x, cy, w, { size: 9, lead: 12.5 }) + 4;
  for (const i of list) { tick(s.doc, x, cy + 2.6); cy = para(s, i.text, x + 17, cy, w - 17, { size: 9, lead: 12.5 }) + 4.5; }
  if (!next) return cy;
  const o = { font: R, size: 8.8, lead: 12.4 }, items = next.map((n, i) => lines(s, next.length > 1 ? `${i + 1}. ${n}` : n, w - 24, o));
  const h = 33 + items.flat().length * o.lead - 4;
  s.doc.roundedRect(x, cy + 3, w, h, 8).lineWidth(0.9).fillAndStroke("#fff", INK);
  s.at("Langkah berikutnya", x + 12, cy + 12, w, { font: B, size: 8.8 });
  items.flat().forEach((l, i) => s.at(l, x + 12, cy + 25.5 + i * o.lead, w - 24, o));
  return cy + 3 + h;
}

const heading = (s: Sheet, text: string, need = 60) => { room(s, need); s.at(text, X, s.y, CW, { font: XB, size: 14, spacing: -0.35 }); s.y += 24; };
/** Pindah halaman bila sisa ruangnya kurang; halaman baru memakai kertas yang sama. */
function room(s: Sheet, h: number) {
  if (s.y + h <= FOOT - 10) return;
  sheet(s);
}
function sheet(s: Sheet) {
  s.doc.addPage().rect(0, 0, W, H).fill(PAPER);
  s.y = 40;
}

function details(s: Sheet, m: ReportSocial, images: Images) {
  if (m.accounts.length > 1) {
    heading(s, "Rincian akun", 90);
    const cols = [CW * 0.29, CW * 0.13, CW * 0.14, CW * 0.13, CW * 0.1], cx = cols.reduce<number[]>((a, w) => [...a, a.at(-1)! + w], [X]);
    ["Akun", "Pengikut", "Tayangan", "Interaksi", "Konten"].forEach((h, i) => s.at(h, cx[i], s.y, cols[i] - 6, { font: R, size: 8, color: MUTED, align: i ? "right" : "left" }));
    s.at("Tren harian", cx[5] + 14, s.y, 100, { font: R, size: 8, color: MUTED });
    s.y += 14;
    m.accounts.forEach((a, i) => {
      room(s, 40);
      rule(s.doc, X, s.y, CW, HAIR, 0.6);
      s.at(a.platform, X, s.y + 9, cols[0], { font: B, size: 9.5 });
      s.at(lines(s, a.handle, cols[0] - 8, { font: R, size: 8 }, 1)[0], X, s.y + 21, cols[0], { font: R, size: 8, color: MUTED });
      (["followers", "views", "interactions"] as Metric[]).forEach((k, n) => {
        const v = accountValue(a, k), sum = k === "views" || k === "interactions" ? a[k] : null;
        s.at(v === null ? "-" : nf(v), cx[n + 1], s.y + 9, cols[n + 1] - 6, { font: B, size: 9.5, align: "right" });
        const sub = k === "followers" ? (a.followers?.change ? `${a.followers.change > 0 ? "+" : "-"}${nf(Math.abs(a.followers.change))}` : "") : sum ? (sum.days < m.days ? `${sum.days} dari ${m.days} hari` : "") : v === null ? "" : "30 hari terakhir";
        s.at(sub, cx[n + 1] - 10, s.y + 21, cols[n + 1] + 4, { font: R, size: 7, color: MUTED, align: "right" });
      });
      s.at(nf(a.posts.count), cx[4], s.y + 9, cols[4] - 6, { font: B, size: 9.5, align: "right" });
      const k = (["views", "reach", "followers"] as Metric[]).find((q) => reportSeries(m, q, i).points.length > 1);
      if (k) line(s, reportSeries(m, k, i).points, k === "followers", cx[5] + 14, s.y + 8, W - X - cx[5] - 14, 22, true);
      s.y += 38;
    });
    s.y += 18;
  }
  const more = m.top.slice(1, 5);
  if (!more.length) return;
  heading(s, "Konten terbaik lainnya", 70);
  const max = Math.max(1, m.top[0].interactions);
  for (const [n, p] of more.entries()) {
    room(s, 52);
    shot(s, p.post === undefined ? undefined : images.get(p.post), X, s.y, 40, 40, 6);
    s.at(lines(s, p.caption || "Tanpa caption", CW - 190, { font: M, size: 9.5 }, 1)[0], X + 52, s.y + 2, CW, { font: M, size: 9.5 });
    s.at(`${accountName(m, p.account)}, ${t.date(p.date)}`, X + 52, s.y + 15, CW, { font: R, size: 8, color: MUTED });
    bar(s.doc, X + 52, s.y + 30, CW - 190, 5, p.interactions / max, BLUE);
    s.at(`${nf(p.interactions)} interaksi`, X, s.y + 2, CW, { font: B, size: 9.5, align: "right" });
    s.at([p.views === null ? null : `${nf(p.views)} tayangan`, postRate(p, t)].filter(Boolean).join(", "), X, s.y + 15, CW, { font: R, size: 8, color: MUTED, align: "right" });
    if (p.url) s.doc.link(X, s.y, CW, 40, p.url);
    s.y += n === more.length - 1 ? 58 : 50;
  }
}

function section(s: Sheet, sec: ReportSection) {
  const flow = (text: string, x: number, w: number) => { for (const l of s.wrap(text, w, { font: R, size: 9.5 })) { room(s, 14); s.at(l, x, s.y, w, { font: R, size: 9.5 }); s.y += 14; } };
  if (sec.title) heading(s, sec.title, 48);
  for (const b of sec.blocks) {
    if (b.t === "paragraf") flow(b.text, X, CW * 0.86);
    else b.items.forEach((it, n) => { room(s, 14); s.at(b.numbered ? `${n + 1}.` : "•", X, s.y, 18, { font: B, size: 9.5, color: BLUE }); flow(it, X + 18, CW * 0.86 - 18); s.y += 2; });
    s.y += 6;
  }
  s.y += 12;
}

export function reportPdf(r: ClientReport, profile: InvoiceProfile, images: Images = new Map()): Promise<Buffer> {
  const s = new Sheet(r.agency, profile, `Laporan ${r.client} ${t.month(r.period)}`, true);
  for (const [name, weight] of Object.entries(FILES)) s.doc.registerFont(name, file(weight));
  const text = posterText(r.sections), m = r.data.social, d = s.doc;
  d.rect(0, 0, W, H).fill(PAPER);
  let y = kpis(s, r, hero(s, r, text.lead) + 16);
  if (m) {
    y += 16;
    const lw = CW * 0.585, end = Math.max(growth(s, m, X, y, lw - 18), accounts(s, m, X + lw + 18, y, CW - lw - 18));
    rule(d, X + lw, y, 0.9, INK, end - y);
    rule(d, X, end + 12, CW);
    y = end + 28;
  } else y += 18;
  // Baris terakhir poster. Bila catatan atau langkahnya terlalu panjang untuk sisa halaman, barisnya pindah utuh.
  const lw = m?.top.length ? CW * 0.47 : 0, ix = lw ? X + lw + 18 : X, iw = lw ? CW - lw - 18 : CW;
  const tall = 23 + (text.note ? s.wrap(text.note, iw, { font: R, size: 9 }).length * 12.5 + 4 : 0) + reportInsights(r.data, t).reduce((h, i) => h + s.wrap(i.text, iw - 17, { font: R, size: 9 }).length * 12.5 + 4.5, 0)
    + (text.next ? 36 + text.next.reduce((h, n) => h + s.wrap(`1. ${n}`, iw - 24, { font: R, size: 8.8 }).length * 12.4, 0) : 0);
  if (y + Math.max(tall, lw ? 188 : 0) > FOOT - 6) { sheet(s); y = s.y; }
  const end = Math.max(lw ? best(s, m!, m!.top[0], images, X, y, lw - 18) : y, insights(s, r, text.note, text.next, ix, y, iw));
  if (lw) rule(d, X + lw, y, 0.9, INK, end - y);
  s.y = end + 26;
  if (m && (m.accounts.length > 1 || m.top.length > 1)) { room(s, 150); details(s, m, images); }
  for (const sec of text.rest) section(s, sec);
  const pages = d.bufferedPageRange().count;
  for (let i = 0; i < pages; i++) {
    d.switchToPage(i);
    rule(d, X, FOOT, CW);
    s.at(`Laporan bulanan ${r.client}`, X, FOOT + 9, CW, { font: B, size: 8.5 });
    if (m?.takenAt) s.at(`Sumber: statistik platform, diambil ${t.date(m.takenAt, true)}.`, X, FOOT + 21, CW, { font: R, size: 7.5, color: MUTED });
    s.at(reportRange(r, t), X, FOOT + 9, CW, { font: R, size: 8.5, align: "right" });
    if (pages > 1) s.at(`${i + 1}/${pages}`, X, FOOT + 21, CW, { font: R, size: 7.5, color: MUTED, align: "right" });
  }
  return s.done();
}
