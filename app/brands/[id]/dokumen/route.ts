import { rm } from "node:fs/promises";
import { z } from "zod";
import { currentUser } from "@/lib/auth";
import { AiError, dropRemoteFile, extractBrandCards, uploadPdf } from "@/lib/ai";
import { MAX_AI_FILE_BYTES, MAX_DOC_BYTES, MAX_DOC_FILES, type BriefFile, type ReadFile, type RemoteFile } from "@/lib/briefFiles";
import { brandContext, getBrand, saveDocumentCards } from "@/lib/brands";
import { db } from "@/lib/db";
import { DocError, DocGone, TOTAL_TOO_LARGE, assertRoom, condensePdf, docDir, findDoc, prepareDocs, sweepDocs, tempDoc, type Doc } from "@/lib/docFiles";
import { cleanFileName } from "@/lib/files";
import { DriveError, downloadDrive, parseDriveLink, type DriveRef } from "@/lib/gdrive";
import { m, plural } from "@/lib/i18n";

// Kartu brand dari dokumen: AI membaca company profile, brand guideline, font, atau file brand lain dan menyusun
// kartu yang langsung resmi. File diunggah lebih dulu lewat ./unggah, atau diunduh server dari link Google
// Drive (isi folder didaftar lewat ./folder); isinya hanya diteruskan ke layanan AI lalu dihapus. Nama dan halamannya dicatat sebagai sumber kartu.
// Jawaban: satu JSON per baris. { step } berulang selama bekerja (juga menjaga sambungan tetap hidup), lalu
// { message } atau { error, gone? }; gone = unggahan sudah hilang, kirim ulang filenya. Pekerjaan tetap
// diselesaikan walau browser menutup sambungan.

const Input = z.object({
  files: z.array(z.object({ id: z.string(), name: z.string(), size: z.number().int().positive() })),
  links: z.array(z.object({ url: z.string().max(2000), name: z.string().max(200).nullable() })),
});
type Step = "drive" | "baca";
const PULSE_MS = 10_000;
const fail = (status: number, error: string) => Response.json({ error }, { status });

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await currentUser();
  if (!user) return fail(401, m("Sesi Anda telah berakhir. Muat ulang halaman, lalu masuk kembali.", "Your session has expired. Reload the page and sign in again."));
  if ((req.headers.get("sec-fetch-site") ?? "same-origin") !== "same-origin") return fail(403, m("Permintaan ditolak.", "Request denied."));
  const id = Number((await params).id);
  const conn = db();
  const brand = Number.isSafeInteger(id) ? getBrand(conn, user, id) : null;
  if (!brand) return fail(404, m("Brand tidak ditemukan.", "Brand not found."));
  const context = brandContext(conn, user, id);
  if (!context) return fail(400, m("Brand ini sudah diarsipkan.", "This brand is archived."));
  const input = Input.safeParse(await req.json().catch(() => null));
  if (!input.success) return fail(400, m("Permintaan tidak valid.", "Invalid request."));
  const { files, links } = input.data;
  if (files.length + links.length === 0) return fail(400, m("Pilih dokumen terlebih dahulu.", "Select a document first."));
  if (files.length + links.length > MAX_DOC_FILES) return fail(400, m(`Maksimal ${MAX_DOC_FILES} file per pengiriman.`, `Maximum ${MAX_DOC_FILES} files per submission.`));
  const refs: { ref: DriveRef; name: string | null }[] = [];
  for (const l of links) {
    const r = parseDriveLink(l.url);
    if (!r.ok) return fail(400, r.error);
    refs.push({ ref: r.ref, name: l.name });
  }

  async function work(step: (s: Step) => void): Promise<string> {
    const dir = await docDir();
    const temp: string[] = [], remote: RemoteFile[] = [];
    try {
      const docs: Doc[] = [];
      for (const f of files) docs.push(await findDoc(dir, { userId: user!.id, brandId: id }, { ...f, name: cleanFileName(f.name)?.slice(0, 120) ?? "berkas" }));
      const uploaded = docs.map((d) => d.path);
      if (refs.length) {
        step("drive");
        await sweepDocs(dir);
      }
      for (const { ref, name } of refs) {
        const room = MAX_DOC_BYTES - docs.reduce((n, d) => n + d.size, 0);
        await assertRoom(dir, room);
        const path = tempDoc(dir);
        temp.push(path);
        const got = await downloadDrive(ref, path, room, TOTAL_TOO_LARGE).catch((e) => {
          // File dari folder: sebutkan yang mana supaya bisa dilepas dari daftar.
          throw name && e instanceof DriveError && e.message !== TOTAL_TOO_LARGE ? new DriveError(m(`"${name}": ${e.message}`, `"${name}": ${e.message}`)) : e;
        });
        docs.push({ name: got.name.slice(0, 120), path, size: got.size });
      }
      step("baca");
      const ready: (BriefFile | ReadFile | RemoteFile)[] = [];
      const { files: prepared, unread, cut } = await prepareDocs(docs);
      for (const d of prepared) {
        if (!("path" in d)) ready.push(d);
        else {
          let pdf: Doc = d;
          if (d.size > MAX_AI_FILE_BYTES) {
            const small = tempDoc(dir);
            temp.push(small);
            pdf = await condensePdf(d, small);
          }
          const r = await uploadPdf(pdf);
          remote.push(r);
          ready.push(r);
        }
      }
      const { cards } = await extractBrandCards({ brandName: brand!.name, brand: context!.text, files: ready }, user!.id);
      await Promise.all(uploaded.map((p) => rm(p, { force: true })));
      if (cards.length === 0) throw new DocError(m("Dokumen ini tidak memuat informasi brand.", "This document contains no brand information."));
      const saved = saveDocumentCards(conn, user!, id, cards.map((c) => ({
        category: c.category,
        body: c.body,
        source: `${ready[c.file - 1]?.name ?? ready.map((f) => f.name).join(", ")}${c.pages ? `, hlm. ${c.pages}` : ""}`,
      })));
      const made = saved.created + saved.revised;
      const some = (xs: string[]) => xs.slice(0, 3).join(", ") + (xs.length > 3 ? m(` dan ${xs.length - 3} lainnya`, ` and ${xs.length - 3} more`) : "");
      const skipped = [
        saved.skipped.length ? m(` Dilewati: ${saved.skipped.join(", ")}.`, ` Skipped: ${saved.skipped.join(", ")}.`) : "",
        unread.length ? m(` Tidak dapat dibaca: ${some(unread)}.`, ` Could not be read: ${some(unread)}.`) : "",
        cut.length ? m(` Hanya bagian awal yang dibaca: ${some(cut)}.`, ` Only the beginning was read: ${some(cut)}.`) : "",
      ].join("");
      if (!made) throw new DocError(m(`Tidak ada kartu baru dari dokumen ini.${skipped}`, `No new cards from this document.${skipped}`));
      return m(`${made} kartu ditambahkan ke isi brand.${skipped}`, `${made} ${plural(made, "card")} added to the brand content.${skipped}`);
    } finally {
      await Promise.all([...temp.map((p) => rm(p, { force: true })), ...remote.map(dropRemoteFile)]);
    }
  }

  const enc = new TextEncoder();
  let open = true;
  const body = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (o: object) => {
        if (open) controller.enqueue(enc.encode(`${JSON.stringify(o)}\n`));
      };
      let now: Step = refs.length ? "drive" : "baca";
      const pulse = setInterval(() => send({ step: now }), PULSE_MS);
      try {
        send({ message: await work((s) => { now = s; send({ step: s }); }) });
      } catch (e) {
        const known = e instanceof AiError || e instanceof DocError || e instanceof DriveError;
        if (!known) console.error("[kartu dari dokumen]", e);
        send({ error: known ? e.message : m("Layanan AI sedang mengalami gangguan. Coba lagi beberapa saat lagi.", "The AI service is temporarily unavailable. Try again shortly."), gone: e instanceof DocGone || undefined });
      } finally {
        clearInterval(pulse);
        if (open) controller.close();
        open = false;
      }
    },
    cancel() {
      open = false;
    },
  });
  return new Response(body, { headers: { "content-type": "application/x-ndjson; charset=utf-8", "cache-control": "no-store, no-transform" } });
}
