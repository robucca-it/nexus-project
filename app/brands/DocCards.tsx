"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { DOC_CHUNK_BYTES } from "@/lib/briefFiles";
import { m } from "@/lib/i18n";
import { Icon } from "@/lib/ui/Icon";
import { addFiles, addFolder, leftOut, type FileLimits } from "@/lib/ui/pickFiles";
import { useT } from "@/lib/ui/Lang";
import { Toast } from "@/lib/ui/Toast";

type Item = { key: number; file: File; /** Terisi setelah semua potongannya sampai di server. */ id?: string } | { key: number; link: string; /** Nama file, bila berasal dari folder. */ name: string | null };
type Stage = { step: "unggah"; pct: number } | { step: "drive" | "baca" };

class SendError extends Error {}
const TRIES = 4;
const LOST = m("Server tidak dapat dihubungi. Coba lagi beberapa saat lagi.", "The server is unavailable. Try again shortly.");
const GONE = m("Unggahan sudah tidak tersedia. Coba lagi.", "The upload is no longer available. Try again.");

/** Kirim satu file potong demi potong. Potongan yang gagal karena koneksi diulang; onSent = byte yang sudah sampai. */
async function upload(url: string, file: File, onSent: (bytes: number) => void): Promise<string> {
  let id: string | null = null;
  for (let at = 0; at < file.size;) {
    const q = new URLSearchParams({ at: String(at), total: String(file.size), ...(id ? { id } : {}) });
    const chunk = file.slice(at, at + DOC_CHUNK_BYTES);
    for (let attempt = 1; ; attempt++) {
      const res = await fetch(`${url}/unggah?${q}`, { method: "PUT", body: chunk }).catch(() => null);
      const out = (await res?.json().catch(() => null)) as { id?: string; size?: number; error?: string } | null | undefined;
      if (res?.ok && out?.id && out.size === at + chunk.size) {
        id = out.id;
        at = out.size;
        break;
      }
      if (res && res.status < 500 && !res.ok) throw new SendError(out?.error ?? LOST);
      if (attempt === TRIES) throw new SendError(out?.error ?? LOST);
      await new Promise((r) => setTimeout(r, attempt * 2000));
    }
    onSent(at);
  }
  return id!;
}

/** Pilih company profile atau brand guideline, atau tempel link Google Drive; AI menyusun kartunya. */
export function DocCards({ brandId, limits }: { brandId: number; limits: FileLimits }) {
  const t = useT();
  const router = useRouter();
  const [items, setItems] = useState<Item[]>([]);
  const [link, setLink] = useState("");
  const [stage, setStage] = useState<Stage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const seq = useRef(0);
  const [listing, setListing] = useState(false);
  const busy = stage !== null || listing;

  // Menutup tab saat mengunggah membatalkan unggahan: minta konfirmasi browser dulu.
  const uploading = stage?.step === "unggah";
  useEffect(() => {
    if (!uploading) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [uploading]);

  function pick(e: React.ChangeEvent<HTMLInputElement>, add = addFiles) {
    const current = items.flatMap((x) => ("file" in x ? [x.file] : []));
    const r = add(current, Array.from(e.target.files ?? []), { ...limits, maxFiles: limits.maxFiles - (items.length - current.length) });
    e.target.value = "";
    setItems([...items, ...r.files.slice(current.length).map((file) => ({ key: ++seq.current, file }))]);
    setError(r.problem);
  }

  async function addLink(e: React.FormEvent) {
    e.preventDefault();
    const text = link.trim();
    if (!text) return;
    if (!/^(https?:\/\/)?(drive|docs)\.google\.com\//i.test(text)) return setError(m("Link harus berupa link Google Drive.", "The link must be a Google Drive link."));
    const has = (l: string) => items.some((x) => "link" in x && x.link === l);
    setError(null);
    if (!/\/folders\/|folderview\?/i.test(text)) {
      if (!has(text)) setItems([...items, { key: ++seq.current, link: text, name: null }]);
      return setLink("");
    }
    setListing(true);
    try {
      const res = await fetch(`/brands/${brandId}/dokumen/folder`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ link: text }) });
      const out = (await res.json()) as { files?: { name: string; link: string }[]; skipped?: string[]; partial?: boolean; error?: string };
      if (!out.files) setError(out.error ?? LOST);
      else {
        const fresh = out.files.filter((f) => !has(f.link));
        const fit = fresh.slice(0, limits.maxFiles - items.length);
        setItems([...items, ...fit.map((f) => ({ key: ++seq.current, link: f.link, name: f.name }))]);
        setError(leftOut(out.skipped ?? [], fresh.length - fit.length, limits) ?? (out.partial ? m("Sebagian subfolder tidak dapat dibuka.", "Some subfolders could not be opened.") : null));
        setLink("");
      }
    } catch {
      setError(navigator.onLine ? LOST : m("Anda sedang luring.", "You are offline."));
    }
    setListing(false);
  }

  async function run(): Promise<string> {
    const url = `/brands/${brandId}/dokumen`;
    const files = items.filter((x) => "file" in x);
    const total = files.reduce((n, x) => n + x.file.size, 0);
    let sent = 0;
    const ready: { id: string; name: string; size: number }[] = [];
    for (const x of files) {
      const base = sent;
      let id = x.id;
      if (!id) {
        setStage({ step: "unggah", pct: Math.floor((base / total) * 100) });
        id = await upload(url, x.file, (n) => setStage({ step: "unggah", pct: Math.floor(((base + n) / total) * 100) }));
        setItems((xs) => xs.map((y) => (y.key === x.key ? { ...y, id } : y)));
      }
      sent += x.file.size;
      ready.push({ id, name: x.file.name, size: x.file.size });
    }
    const links = items.flatMap((x) => ("link" in x ? [{ url: x.link, name: x.name }] : []));
    setStage({ step: links.length ? "drive" : "baca" });
    const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ files: ready, links }) });
    if (!res.ok || !res.body) throw new SendError(((await res.json().catch(() => null)) as { error?: string } | null)?.error ?? LOST);
    const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
    for (let rest = ""; ;) {
      const { done: end, value } = await reader.read();
      rest += value ?? "";
      const lines = rest.split("\n");
      rest = lines.pop()!;
      for (const l of lines) {
        const out = JSON.parse(l) as { step?: "drive" | "baca"; message?: string; error?: string; gone?: boolean };
        if (out.message) return out.message;
        if (out.gone) setItems((xs) => xs.map((x) => ("file" in x ? { key: x.key, file: x.file } : x)));
        if (out.error) throw new SendError(out.gone ? GONE : out.error);
        if (out.step) setStage({ step: out.step });
      }
      if (end) throw new SendError(LOST);
    }
  }

  async function send() {
    if (busy || !items.length) return;
    setError(null);
    try {
      const message = await run();
      router.push(`/brands/${brandId}?isi=1&ok=${encodeURIComponent(message)}`);
      router.refresh();
      setItems([]);
    } catch (e) {
      setError(e instanceof SendError ? e.message : navigator.onLine ? LOST : m("Anda sedang luring.", "You are offline."));
    }
    setStage(null);
  }

  const full = items.length >= limits.maxFiles;
  const label = !stage ? t("Susun kartu", "Draft cards")
    : stage.step === "unggah" ? t(`Mengunggah ${stage.pct}%`, `Uploading ${stage.pct}%`)
    : stage.step === "drive" ? t("Mengunduh dari Google Drive…", "Downloading from Google Drive…")
    : t("Membaca dokumen…", "Reading document…");
  return (
    <div>
      {error && <Toast onClose={() => setError(null)}>{t(error)}</Toast>}
      <div className="bm-doc">
        <label className="btn ghost small" aria-disabled={busy || full}>
          <input type="file" multiple accept={limits.accept} onChange={pick} disabled={busy || full} />
          <Icon name="upload" />{t("Pilih file", "Select files")}
        </label>
        <label className="btn ghost small" aria-disabled={busy || full}>
          <input type="file" multiple webkitdirectory="" onChange={(e) => pick(e, addFolder)} disabled={busy || full} />
          <Icon name="projects" />{t("Pilih folder", "Select a folder")}
        </label>
        <span className="muted">{t("PDF, gambar, font, Office, teks, AI, PSD. Maksimal ", "PDF, images, fonts, Office, text, AI, PSD. Up to ")}{limits.maxFiles}{t(" file, total ", " files, ")}{t.bytes(limits.maxTotalBytes)}{t("", " in total")}</span>
      </div>
      <form className="bm-gd" onSubmit={addLink}>
        <input type="text" inputMode="url" autoComplete="off" maxLength={2000} value={link} onChange={(e) => setLink(e.target.value)} disabled={busy || full}
          placeholder={t("Link file atau folder Drive", "Drive file or folder link")} aria-label={t("Link Google Drive", "Google Drive link")} />
        <button type="submit" className="ghost small" disabled={busy || full || !link.trim()} aria-busy={listing || undefined}>{listing ? t("Membuka folder…", "Opening folder…") : t("Tambah", "Add")}</button>
      </form>
      {items.length > 0 && (
        <>
          <ul className="upl-list pick">
            {items.map((x) => {
              const name = "file" in x ? x.file.name : x.name ?? x.link;
              return (
                <li key={x.key}>
                  <span className="upl-n" title={name}>{name}</span>
                  <span className="muted num">{"file" in x ? t.bytes(x.file.size) : "Google Drive"}</span>
                  <button type="button" className="ib" aria-label={t(`Lepas file: ${name}`, `Remove file: ${name}`)} title={t("Lepas", "Remove")} disabled={busy} onClick={() => setItems((xs) => xs.filter((y) => y.key !== x.key))}><Icon name="close" /></button>
                </li>
              );
            })}
          </ul>
          <div className="actions">
            <button type="button" className="ai" disabled={busy} aria-busy={stage !== null || undefined} onClick={() => void send()}>
              {stage ? <span className="spin" aria-hidden="true" /> : <Icon name="sparkle" />}{label}
            </button>
          </div>
        </>
      )}
    </div>
  );
}
