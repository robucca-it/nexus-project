// Unduh file dari link Google Drive yang aksesnya "Siapa saja yang memiliki link", tanpa akun Google.
// Alamat yang dihubungi selalu disusun dari id di dalam link, dan pengalihan hanya diikuti ke host Google di
// bawah, jadi link dari pengguna tidak bisa mengarahkan server ke alamat lain.
import { createWriteStream } from "node:fs";
import { rm } from "node:fs/promises";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { DOC_EXTENSIONS } from "./briefFiles.ts";
import { cleanFileName } from "./files.ts";
import { m } from "./i18n.ts";

export type DriveRef = { kind: "file" | "document" | "presentation" | "spreadsheets"; id: string; key: string | null };
export class DriveError extends Error {}

const HOSTS = /^(drive|docs|drive\.usercontent)\.google\.com$|^[a-z0-9-]+(\.[a-z0-9-]+)*\.googleusercontent\.com$/;
const ID = /^[A-Za-z0-9_-]{10,200}$/;
const TIMEOUT_MS = 15 * 60_000;
const MAX_HOPS = 5;

const PRIVATE = m('Link Google Drive tidak dapat dibuka. Ubah aksesnya menjadi "Siapa saja yang memiliki link", lalu coba lagi.', 'The Google Drive link could not be opened. Set its access to "Anyone with the link", then try again.');
const BUSY = m("Google Drive tidak dapat dihubungi. Coba lagi beberapa saat lagi.", "Google Drive could not be reached. Try again shortly.");
const QUOTA = m("Google membatasi unduhan file ini karena terlalu sering dibuka. Coba lagi besok, atau unggah filenya langsung.", "Google is limiting downloads of this file because it has been opened too often. Try again tomorrow, or upload the file directly.");

/** Kenali link Google Drive, Docs, Slides, atau Sheets. */
export function parseDriveLink(raw: string): { ok: true; ref: DriveRef } | { ok: false; error: string } {
  const bad = { ok: false as const, error: m("Link harus berupa link file Google Drive.", "The link must be a Google Drive file link.") };
  const text = raw.trim();
  const full = /^https?:\/\//i.test(text) ? text : `https://${text}`;
  if (!URL.canParse(full)) return bad;
  const u = new URL(full);
  if (u.hostname !== "drive.google.com" && u.hostname !== "docs.google.com" && u.hostname !== "drive.usercontent.google.com") return bad;
  // Link dari akun kedua di browser memuat /u/1/.
  const path = u.pathname.replace(/\/u\/\d+(?=\/)/, "");
  const at = /^\/(file|document|presentation|spreadsheets)\/d\/([^/]+)/.exec(path);
  const id = at?.[2] ?? u.searchParams.get("id") ?? "";
  // /d/e/... = halaman "Publikasikan ke web", bukan id file.
  if (!ID.test(id)) return bad;
  const key = u.searchParams.get("resourcekey");
  return { ok: true, ref: { kind: (at?.[1] as DriveRef["kind"]) ?? "file", id, key: key && /^[A-Za-z0-9_-]{1,100}$/.test(key) ? key : null } };
}

export type DriveFolder = { id: string; key: string | null };

/** Id folder bila link-nya link folder Google Drive, selain itu null. */
export function parseDriveFolder(raw: string): DriveFolder | null {
  const text = raw.trim();
  const full = /^https?:\/\//i.test(text) ? text : `https://${text}`;
  if (!URL.canParse(full)) return null;
  const u = new URL(full);
  if (u.hostname !== "drive.google.com") return null;
  const id = /\/folders\/([^/]+)/.exec(u.pathname)?.[1] ?? (/^\/(embedded)?folderview$/.test(u.pathname) ? u.searchParams.get("id") : null);
  const key = u.searchParams.get("resourcekey");
  return id && ID.test(id) ? { id, key: key && /^[A-Za-z0-9_-]{1,100}$/.test(key) ? key : null } : null;
}

export type DriveEntry = { name: string; link: string };
/** Subfolder ikut dibuka sampai sebanyak ini. */
const MAX_FOLDERS = 30;
const LIST_TIMEOUT_MS = 60_000;
const READABLE = new RegExp(`\\.(${DOC_EXTENSIONS.join("|")})$`, "i");
const ENTITY: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const plain = (s: string) => s.replace(/<[^>]*>/g, "").replace(/&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|(amp|lt|gt|quot|apos));/gi, (all, d, x, n) => {
  if (n) return ENTITY[n.toLowerCase()];
  const c = d ? Number(d) : parseInt(x, 16);
  return c <= 0x10ffff ? String.fromCodePoint(c) : all;
}).trim();

/**
 * Isi folder yang aksesnya "Siapa saja yang memiliki link", termasuk subfoldernya. Google hanya menyediakan
 * daftar resmi lewat kunci API, jadi yang dibaca adalah halaman folder untuk disematkan di situs lain. Bila Google
 * mengubah halaman itu, pengguna mendapat pesan untuk menempel link tiap filenya. skipped = nama file yang jenisnya
 * tidak bisa dibaca; partial = ada subfolder yang tidak dibuka.
 */
export async function listDriveFolder(folder: DriveFolder, fetchFn: typeof fetch = fetch): Promise<{ files: DriveEntry[]; skipped: string[]; partial: boolean }> {
  const signal = AbortSignal.timeout(LIST_TIMEOUT_MS);
  const queue = [folder], seen = new Set([folder.id]), files = new Map<string, DriveEntry>();
  const skipped: string[] = [];
  let partial = false;
  for (let i = 0; i < queue.length; i++) {
    const u = new URL(`https://drive.google.com/embeddedfolderview?id=${queue[i].id}`);
    if (queue[i].key) u.searchParams.set("resourcekey", queue[i].key!);
    let status: number, html: string;
    try {
      const r = await fetchFn(u.toString(), { redirect: "manual", signal });
      status = r.status;
      html = await r.text();
    } catch (e) {
      throw new DriveError(BUSY, { cause: e });
    }
    if (status !== 200) {
      if (status === 429 || status >= 500) throw new DriveError(BUSY);
      if (i === 0) throw new DriveError(PRIVATE);
      partial = true; // subfolder yang aksesnya dibatasi sendiri
      continue;
    }
    if (!html.includes("flip-entries")) throw new DriveError(m("Isi folder Google Drive tidak dapat dibaca. Tempel link tiap filenya.", "The Google Drive folder could not be read. Paste the link of each file."));
    for (const part of html.split('class="flip-entry"').slice(1)) {
      const link = plain(/<a\s[^>]*href="([^"]*)"/.exec(part)?.[1] ?? "");
      const name = plain(/class="flip-entry-title"[^>]*>([\s\S]*?)<\/div>/.exec(part)?.[1] ?? "").slice(0, 200) || "Google Drive";
      const sub = parseDriveFolder(link);
      if (sub) {
        if (seen.has(sub.id)) continue;
        seen.add(sub.id);
        if (queue.length < MAX_FOLDERS) queue.push(sub);
        else partial = true;
        continue;
      }
      const f = parseDriveLink(link);
      if (f.ok && (f.ref.kind !== "file" || READABLE.test(name) || /\/16\/type\/(application\/pdf|image\/(jpeg|png|webp))"/.test(part))) files.set(f.ref.id, { name, link });
      else skipped.push(name);
    }
  }
  // Gambar di akhir: bila daftarnya dipotong, dokumen yang didahulukan.
  const image = (f: DriveEntry) => Number(/\.(jpe?g|png|webp|gif|tiff?|avif)$/i.test(f.name));
  return { files: [...files.values()].sort((a, b) => image(a) - image(b)), skipped, partial };
}

export function driveUrl(r: DriveRef): string {
  const u = r.kind === "file"
    ? new URL(`https://drive.usercontent.google.com/download?id=${r.id}&export=download&confirm=t`)
    : new URL(r.kind === "presentation" ? `https://docs.google.com/presentation/d/${r.id}/export/pdf` : `https://docs.google.com/${r.kind}/d/${r.id}/export?format=pdf`);
  if (r.key) u.searchParams.set("resourcekey", r.key);
  return u.toString();
}

/** Nama file dari Content-Disposition: filename* (UTF-8) lebih dulu, lalu filename biasa. */
export function dispositionName(h: string | null): string | null {
  const star = /filename\*\s*=\s*UTF-8''([^;]+)/i.exec(h ?? "")?.[1];
  if (star) {
    try {
      return cleanFileName(decodeURIComponent(star.trim()));
    } catch { /* pakai filename biasa */ }
  }
  return cleanFileName(/filename\s*=\s*"([^"]*)"/i.exec(h ?? "")?.[1]);
}

async function open(fetchFn: typeof fetch, ref: DriveRef, signal: AbortSignal): Promise<Response> {
  let url = driveUrl(ref);
  for (let hop = 0; hop <= MAX_HOPS; hop++) {
    const r = await fetchFn(url, { redirect: "manual", signal });
    if (r.status < 300 || r.status >= 400) return r;
    await r.body?.cancel().catch(() => {});
    const next = new URL(r.headers.get("location") ?? "", url);
    // Dialihkan ke halaman masuk Google = file tidak dibagikan ke umum.
    if (next.protocol !== "https:" || next.port || !HOSTS.test(next.hostname)) throw new DriveError(PRIVATE);
    url = next.toString();
  }
  throw new DriveError(BUSY);
}

/** Unduh ke `dest`. Ukuran dicek sambil mengalir; berkas dihapus bila gagal. */
export async function downloadDrive(ref: DriveRef, dest: string, maxBytes: number, tooLarge: string, fetchFn: typeof fetch = fetch): Promise<{ name: string; size: number }> {
  const signal = AbortSignal.timeout(TIMEOUT_MS);
  try {
    const r = await open(fetchFn, ref, signal);
    if (!r.ok || !r.body || /^text\/html/i.test(r.headers.get("content-type") ?? "")) {
      const page = r.ok ? (await r.text()).slice(0, 5000) : (await r.body?.cancel().catch(() => {}), "");
      if (/quota exceeded/i.test(page)) throw new DriveError(QUOTA);
      throw new DriveError(r.status === 429 || r.status >= 500 ? BUSY : PRIVATE);
    }
    if (Number(r.headers.get("content-length")) > maxBytes) {
      await r.body.cancel().catch(() => {});
      throw new DriveError(tooLarge);
    }
    let size = 0;
    const limit = new Transform({
      transform(chunk: Buffer, _enc, done) {
        size += chunk.length;
        done(size > maxBytes ? new DriveError(tooLarge) : null, chunk);
      },
    });
    await pipeline(Readable.fromWeb(r.body as import("node:stream/web").ReadableStream), limit, createWriteStream(dest, { flags: "wx", mode: 0o600 }));
    return { name: dispositionName(r.headers.get("content-disposition")) ?? "Google Drive", size };
  } catch (e) {
    await rm(dest, { force: true }).catch(() => {});
    if (e instanceof DriveError) throw e;
    throw new DriveError(BUSY, { cause: e });
  }
}
