import { test } from "node:test";
import sharp from "sharp";
import assert from "./assertId.ts";
import { CHART_MARK, getReport, projectReports, reportData, reportSections, sendReport, type DraftReport } from "../lib/clientReport.ts";
import type { ToolChat, ToolUser } from "../lib/assistantTools.ts";
import { createProject, openDb } from "../lib/db.ts";
import { makeT } from "../lib/i18n.ts";
import { chatPdfs, pdfHref, readPdf } from "../lib/pdfDocs.ts";
import { pdfFile, reportFile } from "../lib/pdfFile.ts";
import { accountName, accountRank, accountShares, posterText, reportInsights, reportKpis, reportSeries, weekdayAverages, type ReportAccount, type ReportData, type ReportSocial } from "../lib/reportStats.ts";
import { isInternal, reportThumb } from "../lib/reportThumb.ts";
import { clientAccounts, insertNumbers, performanceBlock, socialMonth } from "../lib/socialInsight.ts";
import { niceTicks, tickLabels } from "../lib/ticks.ts";

const NOW = new Date("2026-12-29T08:00:00Z");
const t = makeT("id");

function seed() {
  const conn = openDb(":memory:");
  const user = (name: string, agency: string): ToolUser => ({ id: Number(conn.prepare("INSERT INTO users (name, email, password_hash, agency, role) VALUES (?,?,'x',?,'staff')").run(name, `${name}@test.id`, agency).lastInsertRowid), name, agency: agency as "NRT" | "WPB", role: "staff" });
  const client = (name: string, agency: "NRT" | "WPB") => {
    const id = Number(conn.prepare("INSERT INTO clients (name) VALUES (?)").run(name).lastInsertRowid);
    return { id, p: createProject(conn, { agency, clientId: id, title: `SMM ${name}`, kind: "retainer", year: 2026 }) };
  };
  const a = client("Robucca", "NRT"), b = client("Villa", "WPB");
  const account = (platform: string, stats: object | null) => Number(conn.prepare("INSERT INTO social_accounts (repliz_id, platform, name, username, client_id, stats, stats_at) VALUES (?,?,'Robucca','robucca',?,?,?)")
    .run(platform, platform, a.id, stats && JSON.stringify(stats), stats && NOW.toISOString()).lastInsertRowid);
  const tt = account("tiktok", { followers: 1300, gained: 5, views: 99999, reach: null, interactions: 9 });
  account("instagram", { followers: 5000, gained: 4, views: 9000, reach: 4000, interactions: 300 });
  for (let d = 1; d <= 28; d++) conn.prepare("INSERT INTO social_days (account_id, date, followers, views, interactions) VALUES (?,?,?,?,?)").run(tt, `2026-12-${String(d).padStart(2, "0")}`, 1000 + d * 10, 100 * d, d);
  conn.prepare("INSERT INTO social_posts (account_id, post_id, type, caption, url, posted_at, views, interactions, stats_at) VALUES (?,?,?,?,?,?,?,?,?)").run(tt, "p1", "video", "Resep es kopi ☕\ngula aren", "https://t.test/1", "2026-12-14T03:00:00Z", 4200, 210, NOW.toISOString());
  conn.prepare("INSERT INTO tasks (project_id, title, status, due_date) VALUES (?, 'A', 'selesai', '2026-12-10'), (?, 'B', 'belum', '2026-12-20'), (?, 'C', 'selesai', '2026-11-20')").run(a.p.id, a.p.id, a.p.id);
  const chat = (u: ToolUser, projectId: number | null = null): ToolChat => {
    const chatId = Number(conn.prepare("INSERT INTO assistant_chats (project_id, title, created_by) VALUES (?, 'x', ?)").run(projectId, u.id).lastInsertRowid);
    const messageId = Number(conn.prepare("INSERT INTO assistant_messages (chat_id, role, body) VALUES (?, 'user', 'x')").run(chatId).lastInsertRowid);
    return { kind: projectId ? "proyek" : "umum", chatId, messageId, projectId, whatsapp: !projectId };
  };
  const report = (projectId: number, period: string, body: string, data: object | null = null) => Number(conn.prepare("INSERT INTO reports (project_id, period, body, data) VALUES (?,?,?,?)").run(projectId, period, body, data && JSON.stringify(data)).lastInsertRowid);
  return { conn, a, b, nadia: user("nadia", "NRT"), wawan: user("wawan", "WPB"), chat, report };
}

const BODY = `Ringkasan\nBulan ini berjalan baik.\n\nKonten terbit\n- Promo\n- Resep\n\nPerforma media sosial\n${CHART_MARK}\n\nKonten resep paling banyak direspons.\n\nRencana bulan depan\n1. Lanjutkan seri resep.\n2. Foto menu baru.`;

test("teks laporan: judul, daftar, dan grafik yang naik ke bawah Ringkasan", () => {
  const s = reportSections(BODY, true);
  assert.deepEqual(s.map((x) => [x.title, x.chart]), [["Ringkasan", false], ["Performa media sosial", true], ["Konten terbit", false], ["Rencana bulan depan", false]]);
  assert.deepEqual(s[1].blocks, [{ t: "paragraf", text: "Konten resep paling banyak direspons." }]);
  assert.deepEqual(s[2].blocks, [{ t: "daftar", items: ["Promo", "Resep"], numbered: false }]);
  assert.deepEqual(s[3].blocks, [{ t: "daftar", items: ["Lanjutkan seri resep.", "Foto menu baru."], numbered: true }]);
  // Penanda dihapus tim: grafiknya tetap di bagiannya. Tanpa bagian itu, dibuatkan.
  assert.equal(reportSections(BODY.replace(CHART_MARK, ""), true)[1].chart, true);
  assert.deepEqual(reportSections("Ringkasan\nBaik.\n\nKendala\nTidak ada.", true).map((x) => x.title), ["Ringkasan", "Performa media sosial", "Kendala"]);
  assert.deepEqual(reportSections("Hanya satu kalimat.", true).map((x) => [x.title, x.chart]), [[null, false], ["Performa media sosial", true]]);
  // Tanpa data media sosial tidak ada grafik dan penandanya tidak tampil.
  assert.ok(!JSON.stringify(reportSections(BODY, false)).includes("Grafik"));
  assert.deepEqual(reportSections("", false), []);
});

test("laporan lama: daftar angka di teks diganti grafik, tulisan lainnya utuh", () => {
  const s = seed();
  const block = performanceBlock(socialMonth(s.conn, clientAccounts(s.conn, s.nadia, s.a.id), "2026-12", NOW)!);
  const old = insertNumbers("Ringkasan\nBaik.\n\nPerforma media sosial\n[ANGKA]\n\nResep paling disukai.\n\nKendala\nHujan.", block);
  assert.ok(old.includes("- Pengikut:"));
  const sections = reportSections(old, true);
  assert.deepEqual(sections.map((x) => x.title), ["Ringkasan", "Performa media sosial", "Kendala"]);
  assert.deepEqual(sections[1], { title: "Performa media sosial", chart: true, blocks: [{ t: "paragraf", text: "Resep paling disukai." }] });
});

test("indikator: akun tanpa angka tidak dihitung nol dan rentang 30 hari disebut", () => {
  const s = seed();
  const d = reportData(s.conn, s.nadia, { ...s.a.p, agency: "NRT", client_id: s.a.id }, "2026-12", NOW);
  assert.deepEqual(d.tasks, { done: 1, total: 2 });
  const k = Object.fromEntries(reportKpis(d, t).map((x) => [x.key, x]));
  assert.deepEqual([k.followers.value, k.followers.change, k.followers.note], [1280, { up: true, text: "+270 (26,7%)" }, "1 dari 2 akun"]);
  assert.deepEqual([k.views.value, k.views.change, k.views.note], [40600 + 9000, null, "Instagram: 30 hari terakhir"]);
  assert.equal(k.rate.text, `${((706 / 49600) * 100).toFixed(1).replace(".", ",")}%`);
  assert.deepEqual(reportKpis({ tasks: { done: 1, total: 2 }, social: null }, t).map((x) => x.text), ["1/2"]);
  assert.equal(d.social!.top[0].caption, "Resep es kopi ☕ gula aren");
  assert.equal(d.social!.accounts.find((a) => a.platform === "TikTok")!.daily.length, 28);
  assert.equal(reportData(s.conn, s.wawan, { id: s.b.p.id, agency: "WPB", client_id: s.b.id }, "2026-12", NOW).social, null);
});

test("angka laporan tidak berubah setelah disimpan; divisi lain tidak bisa membukanya", async () => {
  const s = seed();
  const data = reportData(s.conn, s.nadia, { ...s.a.p, agency: "NRT", client_id: s.a.id }, "2026-12", NOW);
  const id = s.report(s.a.p.id, "2026-12", BODY, data);
  s.conn.exec("UPDATE social_days SET views=views*9");
  assert.deepEqual(getReport(s.conn, s.nadia, id)!.data, data);
  assert.equal(getReport(s.conn, s.wawan, id), null);
  assert.deepEqual(projectReports(s.conn, s.wawan, s.a.p.id), []);
  assert.equal(await reportFile(s.conn, s.wawan, id), null);
  const f = (await reportFile(s.conn, s.nadia, id))!;
  assert.equal(f.name, "Laporan Robucca Desember 2026.pdf");
  assert.equal(f.body.subarray(0, 5).toString(), "%PDF-");
  // Laporan tanpa media sosial (WP Build) tetap jadi PDF.
  assert.ok((await reportFile(s.conn, s.wawan, s.report(s.b.p.id, "2026-12", "Ringkasan\nBaik.")))!.body.length > 1000);
});

test("pdf_laporan: laporan yang ada dikirim apa adanya, yang belum ada disusun sekali", async () => {
  const s = seed();
  let drafts = 0;
  const draft: DraftReport = async (conn, _u, projectId, period) => {
    drafts++;
    s.report(projectId, period, BODY);
    return { stray: ["35%"] };
  };
  const c = s.chat(s.nadia), code = s.a.p.code;
  const first = await sendReport(s.conn, s.nadia, c, { kode_proyek: code }, NOW, draft);
  assert.equal(first.error, false);
  assert.match(first.text, /"Laporan Robucca Desember 2026" sudah jadi dan dikirim sebagai file/);
  assert.match(first.text, /belum ditinjau.*35%/);
  const again = await sendReport(s.conn, s.nadia, c, { kode_proyek: code, bulan: "2026-12" }, NOW, draft);
  assert.ok(!/belum ditinjau|belum diisi/.test(again.text));
  assert.equal(drafts, 1);
  const rows = chatPdfs(s.conn, c.chatId);
  assert.equal(rows.length, 2);
  assert.match(pdfHref(rows[0]), /^\/laporan\/\d+\/pdf$/);
  assert.equal((await pdfFile(s.conn, s.nadia, rows[0]))!.name, "Laporan Robucca Desember 2026.pdf");
  assert.ok(readPdf(s.conn, c, rows[0].id).ok);
});

test("pdf_laporan: akses, isian, dan grup WhatsApp", async () => {
  const s = seed();
  const never: DraftReport = async () => assert.fail("tidak boleh menyusun laporan");
  const run = (u: ToolUser, c: ToolChat, input: object) => sendReport(s.conn, u, c, input, NOW, never);
  const code = s.a.p.code;
  assert.match((await run(s.wawan, s.chat(s.wawan), { kode_proyek: code })).text, /tidak ditemukan/);
  assert.match((await run(s.nadia, s.chat(s.nadia), {})).text, /kode_proyek/);
  assert.match((await run(s.nadia, s.chat(s.nadia), { kode_proyek: code, bulan: "Desember" })).text, /YYYY-MM/);
  assert.match((await run(s.nadia, s.chat(s.nadia), { kode_proyek: code, bulan: "2027-01" })).text, /belum berjalan/);
  const other = createProject(s.conn, { agency: "NRT", clientId: s.b.id, title: "Lain", kind: "retainer", year: 2026 });
  assert.match((await run(s.nadia, s.chat(s.nadia, s.a.p.id), { kode_proyek: other.code })).text, /proyek lain/);
  const g = s.chat(s.nadia);
  s.conn.prepare("INSERT INTO wa_group_chats (user_id, group_jid, chat_id) VALUES (?, 'g@g.us', ?)").run(s.nadia.id, g.chatId);
  assert.match((await run(s.nadia, g, { kode_proyek: code })).text, /Di grup/);
  s.report(s.a.p.id, "2026-11", "Performa media sosial\n[isi data insight]");
  assert.match((await run(s.nadia, s.chat(s.nadia), { kode_proyek: code, bulan: "2026-11" })).text, /belum diisi.*\[isi data insight\]/);
  s.report(s.a.p.id, "2026-12", BODY);
  assert.equal((await run(s.nadia, g, { kode_proyek: code })).error, false);
});

test("angka sumbu", () => {
  assert.deepEqual(niceTicks(0, 2800), [0, 1000, 2000, 3000]);
  assert.deepEqual(tickLabels([0, 5000, 12_500, 1_200_000], "id"), ["0", "5.000", "12,5 rb", "1,2 jt"]);
  assert.deepEqual(tickLabels([10_000, 12_500], "en"), ["10K", "12.5K"]);
  assert.deepEqual(tickLabels([12_800, 12_850, 12_900], "id"), ["12.800", "12.850", "12.900"]); // tidak dibulatkan
});

const days = (n: number, f: (i: number) => Partial<ReportAccount["daily"][number]>) => Array.from({ length: n }, (_, i) => ({ date: `2026-12-${String(i + 1).padStart(2, "0")}`, followers: null, views: null, reach: null, interactions: null, ...f(i) }));
const acc = (platform: string, o: Partial<ReportAccount>): ReportAccount => ({ platform, handle: "@x", followers: null, views: null, interactions: null, window: null, daily: [], posts: { count: 0, interactions: 0 }, ...o } as ReportAccount);
const social = (accounts: ReportAccount[], top: ReportSocial["top"] = []): ReportSocial => ({ days: 28, takenAt: null, accounts, top });

test("dibanding bulan lalu: rata-rata harian, dan hanya bila harinya cukup", () => {
  const change = (nowDays: number, prevDays: number | null) => reportKpis({ tasks: { done: 0, total: 0 }, social: social([acc("TikTok", { views: { total: 120 * nowDays, days: nowDays }, prev: { views: prevDays === null ? null : { total: 100 * prevDays, days: prevDays }, interactions: null } })]) }, t)[0].change;
  assert.deepEqual(change(10, 30), { up: true, text: "+20%" });
  assert.equal(change(6, 30), null);
  assert.equal(change(10, 19), null);
  assert.equal(change(10, null), null);
});

test("garis gabungan hanya memakai hari yang tercatat di semua akunnya", () => {
  const s = social([acc("A", { daily: days(20, () => ({ views: 10 })) }), acc("B", { daily: days(20, (i) => ({ views: i === 3 ? null : 5 })) }), acc("C", { daily: days(4, () => ({ views: 1000 })) })]);
  const all = reportSeries(s, "views");
  assert.deepEqual(all.accounts, [0, 1]); // C hanya 4 hari: tidak memotong garisnya
  assert.equal(all.points.length, 19);
  assert.ok(all.points.every((p) => p.value === 15));
  assert.equal(reportSeries(s, "views", 2).points.length, 4);
  assert.deepEqual(reportSeries(s, "reach"), { points: [], accounts: [] });
});

test("bagian akun, warna tetap, dan hari terkuat", () => {
  const s = social([
    acc("A", { followers: { value: 100, date: "2026-12-28", since: "2026-12-01", change: null }, interactions: { total: 30, days: 28 }, daily: days(28, (i) => ({ views: i % 7 === 0 ? 50 : 10 })) }),
    acc("B", { followers: { value: 300, date: "2026-12-28", since: "2026-12-01", change: -4 }, interactions: { total: 10, days: 28 } }), acc("C", {}),
  ] as ReportAccount[]);
  assert.deepEqual(accountShares(s, "followers").rows.map((r) => [r.value, r.pct]), [[100, 25], [300, 75], [null, 0]]);
  assert.equal(accountShares(s, "reach").metric, "followers"); // jangkauan tidak dijumlah, tayangan tidak ada
  assert.deepEqual(accountRank(s), [1, 0, 2]);
  assert.deepEqual([accountName(s, 0), accountName({ ...s, accounts: [s.accounts[0], s.accounts[0]] }, 1)], ["A", "A @x"]);
  assert.deepEqual([weekdayAverages(s, "followers")!.metric, weekdayAverages(s, "followers")!.best], ["views", 1]); // 1 Des 2026 = Selasa
  assert.equal(weekdayAverages(social([acc("A", { daily: days(13, () => ({ views: 1 })) })]), "views"), null);
  assert.deepEqual(reportInsights({ tasks: { done: 1, total: 2 }, social: s }, t).slice(0, 3).map((x) => x.text), ["Pengikut B berkurang 4 menjadi 300.", "A menyumbang 75% dari seluruh interaksi.", "Selasa adalah hari terkuat, rata-rata 50 tayangan."]);
});

test("teks poster: yang pendek ditempatkan, yang panjang tetap utuh di bawah", () => {
  const p = posterText(reportSections(BODY, true));
  assert.deepEqual([p.lead, p.note, p.next], ["Bulan ini berjalan baik.", "Konten resep paling banyak direspons.", ["Lanjutkan seri resep.", "Foto menu baru."]]);
  assert.deepEqual(p.rest.map((x) => x.title), ["Konten terbit"]);
  const long = posterText(reportSections(BODY.replace("Bulan ini berjalan baik.", "Panjang sekali. ".repeat(30)).replace("Foto menu baru.", "x ".repeat(100)), true));
  assert.deepEqual([long.lead, long.next, long.rest.map((x) => x.title)], [null, null, ["Ringkasan", "Konten terbit", "Rencana bulan depan"]]);
});

test("laporan yang disimpan sebelum desain poster tetap terbuka di web dan PDF", async () => {
  const s = seed();
  const data = JSON.parse(JSON.stringify(reportData(s.conn, s.nadia, { ...s.a.p, agency: "NRT", client_id: s.a.id }, "2026-12", NOW))) as ReportData;
  for (const a of data.social!.accounts) delete a.prev;
  data.social!.top = data.social!.top.map(({ caption, account, date, url, views, interactions }) => ({ caption, account, date, url, views, interactions }));
  const id = s.report(s.a.p.id, "2026-12", BODY, data);
  assert.equal(getReport(s.conn, s.nadia, id)!.data.social!.top[0].post, 1); // dicari lewat tautannya
  assert.ok((await reportFile(s.conn, s.nadia, id))!.body.length > 5000);
});

test("gambar konten: hanya milik laporan ini, disimpan sekali, alamat dalam ditolak", async () => {
  const s = seed();
  const id = s.report(s.a.p.id, "2026-12", BODY, reportData(s.conn, s.nadia, { ...s.a.p, agency: "NRT", client_id: s.a.id }, "2026-12", NOW));
  s.conn.exec("UPDATE social_posts SET thumbnail='https://cdn.test/a.jpg'; INSERT INTO social_posts (account_id, post_id, type, posted_at, thumbnail) VALUES (2, 'lain', 'image', '2026-11-01', 'https://cdn.test/b.jpg')");
  const r = getReport(s.conn, s.nadia, id)!, png = await sharp({ create: { width: 900, height: 600, channels: 3, background: "#123456" } }).png().toBuffer();
  let calls = 0;
  const get = async (url: string) => { calls++; assert.equal(url, "https://cdn.test/a.jpg"); return png; };
  assert.equal(await reportThumb(s.conn, r, 2, get), null);
  const image = (await reportThumb(s.conn, r, 1, get))!;
  assert.deepEqual([(await sharp(image).metadata()).format, (await sharp(image).metadata()).width], ["jpeg", 560]);
  assert.deepEqual(await reportThumb(s.conn, r, 1, get), image);
  assert.equal(calls, 1);
  for (const ip of ["127.0.0.1", "10.1.2.3", "172.16.0.1", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "::1", "fe80::1", "fd00::1", "::ffff:10.0.0.1"]) assert.equal(isInternal(ip), true, ip);
  for (const ip of ["31.13.95.63", "2a03:2880:f10c::1", "172.32.0.1"]) assert.equal(isInternal(ip), false, ip);
});
