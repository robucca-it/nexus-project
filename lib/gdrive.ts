// Unduh file dari link Google Drive yang aksesnya "Siapa saja yang memiliki link", tanpa akun Google.
// Alamat yang dihubungi selalu disusun dari id di dalam link, dan pengalihan hanya diikuti ke host Google di
// bawah, jadi link dari pengguna tidak bisa mengarahkan server ke alamat lain.
import { createWriteStream } from "node:fs";
import { rm } from "node:fs/promises";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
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
  if (/\/folders\//.test(path)) return { ok: false, error: m("Link folder belum didukung. Salin link tiap filenya.", "Folder links are not supported. Copy the link of each file.") };
  const at = /^\/(file|document|presentation|spreadsheets)\/d\/([^/]+)/.exec(path);
  const id = at?.[2] ?? u.searchParams.get("id") ?? "";
  // /d/e/... = halaman "Publikasikan ke web", bukan id file.
  if (!ID.test(id)) return bad;
  const key = u.searchParams.get("resourcekey");
  return { ok: true, ref: { kind: (at?.[1] as DriveRef["kind"]) ?? "file", id, key: key && /^[A-Za-z0-9_-]{1,100}$/.test(key) ? key : null } };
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
