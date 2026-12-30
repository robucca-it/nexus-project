import { after, test } from "node:test";
import assert from "./assertId.ts";
import { createServer } from "node:http";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deflateSync } from "node:zlib";
import PDFDocument from "pdfkit";
import sharp from "sharp";
import { DOC_CHUNK_BYTES, MAX_BRIEF_FILE_BYTES, MAX_DOC_BYTES, MAX_DOC_PAGES } from "../lib/briefFiles.ts";
import { diskFetch, pdfForm } from "../lib/diskUpload.ts";
import { DocGone, condensePdf, docDir, findDoc, pdfPages, prepareDocs, sweepDocs, writeChunk } from "../lib/docFiles.ts";
import { DriveError, dispositionName, downloadDrive, driveUrl, listDriveFolder, parseDriveFolder, parseDriveLink } from "../lib/gdrive.ts";

const root = mkdtempSync(join(tmpdir(), "narta-uji-dok-"));
after(() => rmSync(root, { recursive: true, force: true }));
const dir = await docDir(join(root, "dok"));
const own = { userId: 1, brandId: 7 };
const stream = (b: Uint8Array | string) => new Blob([b as BlobPart]).stream() as ReadableStream<Uint8Array>;
const doc = (name: string, data: Buffer) => {
  const path = join(root, name);
  writeFileSync(path, data);
  return { name, path, size: data.length };
};
const pdf = (pages: number, pad = 0) => Buffer.concat([Buffer.from("%PDF-1.4\n"), Buffer.alloc(pad, 32), Buffer.from(`2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count ${pages} >>\nendobj\n%%EOF\n`)]);

test("potongan disusun berurutan, bisa diulang, dan hanya milik pengunggah di brand itu", async () => {
  const a = await writeChunk(dir, own, { id: null, at: 0, total: 9 }, stream("abc"));
  assert.equal(a.size, 3);
  await writeChunk(dir, own, { id: a.id, at: 3, total: 9 }, stream("def"));
  // Jawaban potongan kedua hilang di jalan: browser mengirimnya lagi.
  await writeChunk(dir, own, { id: a.id, at: 3, total: 9 }, stream("def"));
  await assert.rejects(findDoc(dir, own, { id: a.id, name: "x.pdf", size: 9 }), DocGone, "belum lengkap");
  assert.equal((await writeChunk(dir, own, { id: a.id, at: 6, total: 9 }, stream("ghi"))).size, 9);
  const f = await findDoc(dir, own, { id: a.id, name: "x.pdf", size: 9 });
  assert.equal(readFileSync(f.path, "utf8"), "abcdefghi");
  await assert.rejects(findDoc(dir, { userId: 2, brandId: 7 }, { id: a.id, name: "x.pdf", size: 9 }), DocGone, "orang lain");
  await assert.rejects(findDoc(dir, { userId: 1, brandId: 8 }, { id: a.id, name: "x.pdf", size: 9 }), DocGone, "brand lain");
  await assert.rejects(findDoc(dir, own, { id: "../../etc/passwd", name: "x", size: 9 }), DocGone);
  await assert.rejects(writeChunk(dir, own, { id: a.id, at: 10, total: 20 }, stream("z")), DocGone, "ada potongan yang hilang");
});

test("potongan ditolak bila melebihi batas", async () => {
  await assert.rejects(writeChunk(dir, own, { id: null, at: 0, total: MAX_DOC_BYTES + 1 }, stream("a")), /maksimal 1 GB/);
  await assert.rejects(writeChunk(dir, own, { id: null, at: 0, total: 2 }, stream("abc")), /tidak valid/);
  await assert.rejects(writeChunk(dir, own, { id: null, at: 0, total: MAX_DOC_BYTES }, stream(new Uint8Array(DOC_CHUNK_BYTES + 1))), /tidak valid/);
  await assert.rejects(writeChunk(dir, own, { id: null, at: 5, total: 9 }, stream("a")), /tidak valid/);
  await assert.rejects(writeChunk(dir, own, { id: null, at: NaN, total: 9 }, stream("a")), /tidak valid/);
});

test("unggahan yang ditinggalkan disapu setelah dua jam", async () => {
  const d = await docDir(join(root, "sapu"));
  writeFileSync(join(d, "lama"), "x");
  writeFileSync(join(d, "baru"), "x");
  const old = Date.now() / 1000 - 3 * 3600;
  utimesSync(join(d, "lama"), old, old);
  await sweepDocs(d);
  assert.deepEqual(readdirSync(d), ["baru"]);
});

test("jumlah halaman PDF terbaca di berkas besar dan di object stream terkompresi", async () => {
  const big = doc("besar.pdf", pdf(42, 3 * 1024 * 1024 - 20)); // simpul halaman jatuh di batas potongan baca
  assert.equal(await pdfPages(big.path, big.size), 42);
  const z = deflateSync(Buffer.from("1 0 2 60 << /Type /Pages /Count 130 /Kids [5 0 R] >> << /Type /Page >>"));
  const packed = doc("rapat.pdf", Buffer.concat([Buffer.from(`%PDF-1.6\n1 0 obj\n<< /Type /ObjStm /N 2 /First 8 /Filter /FlateDecode /Length ${z.length} >>\nstream\r\n`), z, Buffer.from("\nendstream\nendobj\n%%EOF")]));
  assert.equal(await pdfPages(packed.path, packed.size), 130);
  const loose = doc("lepas.pdf", Buffer.from("%PDF-1.4\n<< /Type /Page >>\n<</Type/Page/Parent 2 0 R>>\n<< /Type /PageLabel >>\n"));
  assert.equal(await pdfPages(loose.path, loose.size), 2);
  const none = doc("gelap.pdf", Buffer.from("%PDF-1.6\n/ObjStm stream\nbukan zlib"));
  assert.equal(await pdfPages(none.path, none.size), null);
});

test("berkas disiapkan untuk AI: kecil ke memori, PDF besar tetap di disk, gambar besar diperkecil", async () => {
  const noise = Buffer.alloc(2800 * 2800 * 3);
  for (let i = 0; i < noise.length; i++) noise[i] = (i * 7919) % 251 ^ (i >> 7);
  const image = doc("foto.png", await sharp(noise, { raw: { width: 2800, height: 2800, channels: 3 } }).png({ compressionLevel: 0 }).toBuffer());
  assert.ok(image.size > MAX_BRIEF_FILE_BYTES);
  const small = doc("kecil.pdf", pdf(3)), big = doc("tebal.pdf", pdf(10, MAX_BRIEF_FILE_BYTES));
  const { files: [a, b, c] } = await prepareDocs([small, big, image]);
  assert.ok("data" in a && a.mime === "application/pdf");
  assert.ok("path" in b && b.path === big.path);
  assert.ok("data" in c && c.mime === "image/jpeg" && c.data.length <= MAX_BRIEF_FILE_BYTES);
  assert.equal((await sharp(c.data).metadata()).width, 2576);

  await assert.rejects(prepareDocs([doc("p1.pdf", pdf(MAX_DOC_PAGES)), small]), /berisi 103 halaman/);
  await assert.rejects(prepareDocs([doc("acak.pdf", Buffer.from([1, 2, 0, 3]))]), /Tidak dapat dibaca: acak.pdf/);
  await assert.rejects(prepareDocs([doc("rusak.png", Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(MAX_BRIEF_FILE_BYTES)]))]), /Tidak dapat dibaca: rusak.png/);
});

test("PDF di atas batas Files API diringkas: halaman, ukuran, dan warnanya tetap", async () => {
  const make = async (pages: string[]) => {
    const p = new PDFDocument({ autoFirstPage: false }), parts: Buffer[] = [];
    p.on("data", (c: Buffer) => parts.push(c));
    for (const color of pages) p.addPage({ size: [400, 200], margin: 0 }).rect(0, 0, 400, 200).fill(color);
    p.end();
    await new Promise((r) => p.on("end", r));
    return Buffer.concat(parts);
  };
  const dest = join(root, "ringkas.pdf");
  const small = await condensePdf(doc("sumber.pdf", await make(["#d02020", "#2020d0"])), dest);
  assert.deepEqual([small.name, small.path], ["sumber.pdf", dest]);
  assert.equal(await pdfPages(dest, small.size), 2);
  const raw = readFileSync(dest);
  assert.match(raw.toString("latin1"), /MediaBox \[0 0 400 200\]/);
  const at = raw.indexOf(Buffer.from([0xff, 0xd8, 0xff]));
  const page = sharp(raw.subarray(at, raw.indexOf("endstream", at)));
  assert.equal((await page.metadata()).width, 2576);
  const [r, g, b] = (await page.stats()).channels.map((c) => c.mean);
  assert.ok(r > 190 && g < 60 && b < 60, `halaman pertama merah: ${r} ${g} ${b}`);

  await assert.rejects(condensePdf(doc("panjang.pdf", await make(Array(MAX_DOC_PAGES + 1).fill("#fff"))), join(root, "r2.pdf")), /berisi 101 halaman/);
  await assert.rejects(condensePdf(doc("rusak.pdf", Buffer.from("%PDF-1.4\nbukan pdf")), join(root, "r3.pdf")), /"rusak.pdf" tidak dapat diproses/);
});

test("kiriman ke Files API: multipart utuh, dan jawaban galat tetap sampai", async () => {
  const seen: { body: Buffer; type: string }[] = [];
  let status = 200;
  const s = createServer((q, r) => {
    if (status === 413) return void r.writeHead(413, { "content-type": "application/json", connection: "close" }).end('{"error":1}');
    const c: Buffer[] = [];
    q.on("data", (d) => c.push(d));
    q.on("end", () => {
      seen.push({ body: Buffer.concat(c), type: q.headers["content-type"]! });
      r.setHeader("content-type", "application/json");
      r.end('{"id":"file_1"}');
    });
  });
  await new Promise<void>((ok) => s.listen(0, "127.0.0.1", ok));
  const url = `http://127.0.0.1:${(s.address() as { port: number }).port}/v1/files`;
  try {
    const f = doc("kirim.pdf", pdf(1, 300_000));
    const send = () => {
      const form = pdfForm(f.path, f.size, { expires_in_seconds: "3600" });
      return diskFetch(url, { method: "POST", body: form.body, headers: form.headers });
    };
    assert.deepEqual(await (await send()).json(), { id: "file_1" });
    const fd = await new Response(seen[0].body as BodyInit, { headers: { "content-type": seen[0].type } }).formData();
    assert.equal(fd.get("expires_in_seconds"), "3600");
    const part = fd.get("file") as File;
    assert.equal(part.type, "application/pdf");
    assert.ok(Buffer.from(await part.arrayBuffer()).equals(readFileSync(f.path)));
    status = 413;
    assert.equal((await send()).status, 413);
  } finally {
    s.closeAllConnections();
    s.close();
  }
});

const ID = "1l_5RK28JRL19wpT22B-DY9We3TVXnnQQ";
test("link Google Drive dikenali, link lain ditolak", () => {
  const ref = (s: string) => {
    const r = parseDriveLink(s);
    return r.ok ? [r.ref.kind, r.ref.id, r.ref.key] : r.error;
  };
  assert.deepEqual(ref(`https://drive.google.com/file/d/${ID}/view?usp=sharing`), ["file", ID, null]);
  assert.deepEqual(ref(` drive.google.com/file/u/1/d/${ID}/view?resourcekey=0-aB_c `), ["file", ID, "0-aB_c"]);
  assert.deepEqual(ref(`https://drive.google.com/open?id=${ID}`), ["file", ID, null]);
  assert.deepEqual(ref(`https://docs.google.com/document/d/${ID}/edit#heading=h.1`), ["document", ID, null]);
  assert.deepEqual(ref(`https://docs.google.com/presentation/d/${ID}/edit`), ["presentation", ID, null]);
  for (const bad of [`https://drive.google.com/drive/folders/${ID}`, "", "halo", "http://169.254.169.254/latest", `https://drive.google.com.jahat.id/file/d/${ID}`, `https://jahat@contoh.id/file/d/${ID}`, "https://drive.google.com/drive/my-drive", "https://docs.google.com/document/d/e/2PACX-abc/pub"])
    assert.match(String(ref(bad)), /harus berupa link file Google Drive/, bad);
  assert.equal(driveUrl({ kind: "presentation", id: ID, key: null }), `https://docs.google.com/presentation/d/${ID}/export/pdf`);
  assert.equal(driveUrl({ kind: "file", id: ID, key: "0-a" }), `https://drive.usercontent.google.com/download?id=${ID}&export=download&confirm=t&resourcekey=0-a`);
  assert.equal(dispositionName(`attachment; filename="a_b.pdf"; filename*=UTF-8''Profil%20%C3%A9.pdf`), "Profil é.pdf");
  assert.equal(dispositionName('attachment;filename="../x/Panduan.pdf"'), "Panduan.pdf");
  assert.equal(dispositionName(null), null);
});

test("folder Google Drive: isi dan subfolder didaftar, jenis lain dilewati", async () => {
  assert.deepEqual(parseDriveFolder(`https://drive.google.com/drive/u/0/folders/${ID}?usp=sharing&resourcekey=0-x`), { id: ID, key: "0-x" });
  assert.deepEqual(parseDriveFolder(`drive.google.com/folderview?id=${ID}`), { id: ID, key: null });
  for (const bad of ["", `https://drive.google.com/file/d/${ID}/view`, `https://jahat.id/drive/folders/${ID}`, "https://drive.google.com/drive/folders/x"]) assert.equal(parseDriveFolder(bad), null, bad);

  // Bentuk halaman disalin dari jawaban Google (30 Des 2026).
  const row = (href: string, title: string, mime = "") => `<div class="flip-entry" id="entry-x" tabindex="0" role="link"><div class="flip-entry-info"><a href="${href}" target="_blank"><div class="flip-entry-list-icon"><img src="https://drive-thirdparty.googleusercontent.com/16/type/${mime}" alt=""/></div><div class="flip-entry-title">${title}</div></a></div></div>`;
  const file = (n: string) => `https://drive.google.com/file/d/${n}/view?usp=drive_web`;
  const page = (...rows: string[]) => `<html><body class="flip-embedded"><div class="flip-entries">${rows.join("")}</div></body></html>`;
  const asked: string[] = [];
  const pages: Record<string, [number, string]> = {
    [ID]: [200, page(
      row(file("gambar_00001"), "Logo.PNG"), row(file("dokumen_0001"), "Profil &amp; nilai &#39;24.pdf"), row(file("klip_0000001"), "klip.mp4", "video/mp4"),
      row(file("tanpaext_001"), "Panduan", "application/pdf"), row("https://docs.google.com/presentation/d/slide_000001/edit?usp=drive_web", "Pitch"),
      row("https://drive.google.com/drive/folders/subfolder_01", "Foto"), row("https://drive.google.com/drive/folders/tertutup_01", "Rahasia"), row(`https://drive.google.com/drive/folders/${ID}`, "Melingkar"),
    )],
    subfolder_01: [200, page(row(file("dokumen_0001"), "Profil.pdf"), row(file("gambar_00002"), "a.jpg"))],
    tertutup_01: [401, "masuk"],
  };
  const fake = (async (u: string) => {
    const id = new URL(u).searchParams.get("id")!;
    asked.push(id);
    return new Response(pages[id][1], { status: pages[id][0] });
  }) as unknown as typeof fetch;
  const r = await listDriveFolder({ id: ID, key: null }, fake);
  assert.deepEqual(r.files.map((f) => f.name), ["Profil.pdf", "Panduan", "Pitch", "Logo.PNG", "a.jpg"]);
  assert.ok(r.files.every((f) => parseDriveLink(f.link).ok));
  assert.deepEqual([r.skipped, r.partial], [["klip.mp4"], true]);
  assert.deepEqual(asked, [ID, "subfolder_01", "tertutup_01"]);

  const fails = (status: number, body: string) => listDriveFolder({ id: ID, key: null }, (async () => new Response(body, { status })) as unknown as typeof fetch);
  await assert.rejects(fails(404, "x"), /Siapa saja yang memiliki link/);
  await assert.rejects(fails(503, "x"), /tidak dapat dihubungi/);
  await assert.rejects(fails(200, "<html>halaman baru</html>"), /Tempel link tiap filenya/);
});

test("unduhan Google Drive: pengalihan hanya ke host Google, file tertutup dan terlalu besar ditolak", async () => {
  const ref = { kind: "file" as const, id: ID, key: null };
  const run = async (answers: Response[], max = 100) => {
    const asked: string[] = [];
    const dest = join(root, `unduh-${Math.random()}`);
    const fake = (async (u: string) => (asked.push(String(u)), answers.shift()!)) as unknown as typeof fetch;
    try {
      const r = await downloadDrive(ref, dest, max, "terlalu besar", fake);
      return { r, asked, text: readFileSync(dest, "utf8") };
    } catch (e) {
      assert.ok(e instanceof DriveError);
      assert.ok(!existsSync(dest), "sisa unduhan dihapus");
      return { error: e.message, asked };
    }
  };
  const go = (location: string) => new Response(null, { status: 302, headers: { location } });
  const file = (body: string, h: Record<string, string> = {}) => new Response(body, { headers: { "content-type": "application/pdf", "content-disposition": 'attachment; filename="Profil.pdf"', ...h } });
  const html = (body: string, status = 200) => new Response(body, { status, headers: { "content-type": "text/html; charset=utf-8" } });

  const ok = await run([go("https://doc-0s-abc.googleusercontent.com/x"), file("%PDF-1")]);
  assert.deepEqual([ok.r, ok.text], [{ name: "Profil.pdf", size: 6 }, "%PDF-1"]);
  for (const to of ["https://accounts.google.com/ServiceLogin", "http://drive.google.com/x", "https://127.0.0.1/", "https://googleusercontent.com.jahat.id/", "https://drive.google.com:8443/"]) {
    const r = await run([go(to), file("rahasia")]);
    assert.match(r.error!, /Siapa saja yang memiliki link/, to);
    assert.equal(r.asked.length, 1, "alamat itu tidak dihubungi");
  }
  assert.match((await run([html("Error 404", 404)])).error!, /Siapa saja yang memiliki link/);
  assert.match((await run([html("<title>Google Drive - Quota exceeded</title>")])).error!, /terlalu sering dibuka/);
  assert.match((await run([html("x", 503)])).error!, /tidak dapat dihubungi/);
  assert.equal((await run([file("x".repeat(101))])).error, "terlalu besar");
  assert.equal((await run([file("x", { "content-length": "999" })])).error, "terlalu besar");
  assert.match((await run(Array.from({ length: 9 }, () => go("https://drive.google.com/lagi")))).error!, /tidak dapat dihubungi/);
});
