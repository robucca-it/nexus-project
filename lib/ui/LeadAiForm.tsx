"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { fmtBytes } from "@/lib/util";
import { Icon } from "./Icon";

type Props = { accept: string; maxFiles: number; maxFileBytes: number; maxTotalBytes: number };

// Lead baru lewat AI: tempel chat, lampirkan PDF/gambar brief, atau keduanya. Dikirim dengan fetch
// supaya chat dan berkas yang sudah dipilih tidak hilang bila AI gagal.
export function LeadAiForm({ accept, maxFiles, maxFileBytes, maxTotalBytes }: Props) {
  const router = useRouter();
  const [raw, setRaw] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const types = accept.split(",");

  function pick(e: React.ChangeEvent<HTMLInputElement>) {
    const picked = Array.from(e.target.files ?? []);
    e.target.value = "";
    if (picked.length === 0) return;
    const next = [...files];
    let problem: string | null = null;
    for (const f of picked) {
      if (!types.includes(f.type)) problem = `"${f.name}" bukan PDF, JPG, PNG, atau WebP.`;
      else if (f.size > maxFileBytes) problem = `"${f.name}" terlalu besar (maks ${fmtBytes(maxFileBytes)} per berkas).`;
      else if (next.length >= maxFiles) problem = `Maksimal ${maxFiles} berkas sekali kirim.`;
      else if (next.reduce((n, x) => n + x.size, 0) + f.size > maxTotalBytes) problem = `Total berkas terlalu besar (maks ${fmtBytes(maxTotalBytes)}).`;
      else next.push(f);
    }
    setFiles(next);
    setError(problem);
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (pending) return;
    if (files.length === 0 && raw.trim().length < 20) {
      setError("Tempel isi chat WhatsApp (minimal 20 karakter) atau lampirkan berkas brief.");
      return;
    }
    setError(null);
    setPending(true);
    const fd = new FormData();
    fd.set("raw", raw);
    for (const f of files) fd.append("files", f, f.name);
    let failed: string;
    try {
      const res = await fetch("/leads/ekstrak", { method: "POST", body: fd });
      const out = (await res.json().catch(() => null)) as { id?: number; error?: string } | null;
      if (res.ok && out?.id) {
        router.push(`/leads/${out.id}?ok=${encodeURIComponent("Lead dibuat oleh AI. Periksa dan koreksi sebelum dipakai.")}`);
        return; // tombol tetap terkunci sampai halaman berpindah
      }
      failed = out?.error ?? "Gagal membuat lead. Coba lagi.";
    } catch {
      failed = navigator.onLine ? "Server tidak bisa dihubungi. Coba lagi." : "Tidak ada koneksi internet.";
    }
    setError(failed);
    setPending(false);
  }

  return (
    <form onSubmit={submit} noValidate>
      <h2>Dari chat atau berkas <span className="tag ai">AI</span></h2>
      <label htmlFor="raw">Percakapan dengan calon klien</label>
      <textarea id="raw" name="raw" rows={6} maxLength={20000} value={raw} onChange={(e) => setRaw(e.target.value)} disabled={pending}
        placeholder="[10.12 09:14] Bu Sari: Halo kak, saya mau tanya paket sosmed untuk coffee shop saya di Malang..." />
      <div className="upl">
        <div className="row">
          <label className="btn ghost" aria-disabled={pending || files.length >= maxFiles}>
            <input type="file" multiple accept={accept} onChange={pick} disabled={pending || files.length >= maxFiles} />
            <Icon name="upload" />Lampirkan PDF atau gambar
          </label>
          <span className="muted">Brief PDF, tangkapan layar chat, atau foto catatan. Maks {maxFiles} berkas, {fmtBytes(maxFileBytes)} per berkas.</span>
        </div>
        {files.length > 0 && (
          <ul className="upl-list pick">
            {files.map((f, i) => (
              <li key={`${f.name}:${f.size}:${i}`}>
                <span className="upl-n" title={f.name}>{f.name}</span>
                <span className="muted num">{fmtBytes(f.size)}</span>
                <button type="button" className="ib" aria-label={`Lepas berkas: ${f.name}`} title="Lepas" disabled={pending} onClick={() => setFiles((xs) => xs.filter((_, k) => k !== i))}><Icon name="close" /></button>
              </li>
            ))}
          </ul>
        )}
      </div>
      {error && <div className="alert err" role="alert">{error}</div>}
      <p className="muted">AI mengisi brief dan daftar pertanyaan yang belum terjawab. Hasilnya draf, periksa sebelum dipakai. Berkas hanya dibaca AI dan tidak disimpan di aplikasi.</p>
      <div className="actions">
        <button className="ai" disabled={pending} aria-busy={pending || undefined}>
          {pending ? <span className="spin" aria-hidden="true" /> : <Icon name="sparkle" />}{pending ? (files.length > 0 ? "AI membaca berkas" : "AI membaca chat") : "Ekstrak brief dengan AI"}
        </button>
      </div>
    </form>
  );
}
