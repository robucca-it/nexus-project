"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Icon } from "@/lib/ui/Icon";
import { PickedFiles } from "@/lib/ui/PickedFiles";
import { addFiles, type FileLimits } from "@/lib/ui/pickFiles";
import { useT } from "@/lib/ui/Lang";
import { Toast } from "@/lib/ui/Toast";

/** Pilih company profile atau brand guideline, lalu Sora menyusun kartu yang menunggu persetujuan. */
export function DocCards({ brandId, done, limits }: { brandId: number; /** Halaman tujuan setelah kartu tersusun. */ done: string; limits: FileLimits }) {
  const t = useT();
  const router = useRouter();
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function pick(e: React.ChangeEvent<HTMLInputElement>) {
    const r = addFiles(files, Array.from(e.target.files ?? []), limits);
    e.target.value = "";
    setFiles(r.files);
    setError(r.problem);
  }

  async function send() {
    if (busy || !files.length) return;
    setError(null);
    setBusy(true);
    const fd = new FormData();
    for (const f of files) fd.append("files", f, f.name);
    let failed: string;
    try {
      const res = await fetch(`/brands/${brandId}/dokumen`, { method: "POST", body: fd });
      const out = (await res.json().catch(() => null)) as { message?: string; error?: string } | null;
      if (res.ok && out?.message) {
        router.push(`${done}?ok=${encodeURIComponent(out.message)}`);
        router.refresh();
        setFiles([]);
        setBusy(false);
        return;
      }
      failed = out?.error ?? t("Kartu gagal disusun. Silakan coba lagi.", "The cards could not be drafted. Please try again.");
    } catch {
      failed = navigator.onLine ? t("Server tidak dapat dihubungi. Coba lagi beberapa saat lagi.", "The server is unavailable. Try again shortly.") : t("Anda sedang luring.", "You are offline.");
    }
    setError(failed);
    setBusy(false);
  }

  const full = files.length >= limits.maxFiles;
  return (
    <div>
      {error && <Toast onClose={() => setError(null)}>{t(error)}</Toast>}
      <div className="bm-doc">
        <label className="btn ghost small" aria-disabled={busy || full}>
          <input type="file" multiple accept={limits.accept} onChange={pick} disabled={busy || full} />
          <Icon name="upload" />{t("Pilih file", "Select files")}
        </label>
        <span className="muted">{t("PDF atau gambar, maksimal ", "PDF or images, up to ")}{limits.maxFiles}{t(" file", " files")}</span>
      </div>
      {files.length > 0 && (
        <>
          <PickedFiles files={files} disabled={busy} onRemove={(i) => setFiles((xs) => xs.filter((_, k) => k !== i))} />
          <div className="actions">
            <button type="button" className="ai" disabled={busy} aria-busy={busy || undefined} onClick={() => void send()}>
              {busy ? <span className="spin" aria-hidden="true" /> : <Icon name="sparkle" />}{busy ? t("Membaca dokumen…", "Reading document…") : t("Susun kartu", "Draft cards")}
            </button>
          </div>
        </>
      )}
    </div>
  );
}
