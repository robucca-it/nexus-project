"use client";

import { useState, useTransition } from "react";
import { cutout } from "@/lib/avatarCutout";
import { Avatar } from "./Avatar";
import { useT } from "./Lang";
import { m } from "../i18n";
import { Toast } from "./Toast";

const OUT = 256; // px, PNG transparan

async function prepare(file: File): Promise<Blob> {
  if (file.size > 20 * 1024 * 1024) throw new Error(m("Ukuran file melebihi batas (maksimal 20 MB).", "The file is too large (maximum 20 MB)."));
  let bmp: ImageBitmap;
  try {
    bmp = await createImageBitmap(file);
  } catch {
    throw new Error(m("Gambar tidak dapat dibaca. Gunakan PNG, JPG, atau WebP.", "The image could not be read. Use PNG, JPG, or WebP."));
  }
  const k = Math.min(1, 1024 / Math.max(bmp.width, bmp.height));
  const w = Math.max(1, Math.round(bmp.width * k)), h = Math.max(1, Math.round(bmp.height * k));
  const src = Object.assign(document.createElement("canvas"), { width: w, height: h });
  const sctx = src.getContext("2d", { willReadFrequently: true })!;
  sctx.drawImage(bmp, 0, 0, w, h);
  bmp.close();
  const img = sctx.getImageData(0, 0, w, h);
  const box = cutout(img.data, w, h);
  if (!box) throw new Error(m("Gambar kosong.", "The image is empty."));
  sctx.putImageData(img, 0, 0);
  const sq = Object.assign(document.createElement("canvas"), { width: box.side, height: box.side });
  sq.getContext("2d")!.drawImage(src, -box.x, -box.y);
  const out = Object.assign(document.createElement("canvas"), { width: OUT, height: OUT });
  const octx = out.getContext("2d")!;
  octx.imageSmoothingQuality = "high";
  octx.drawImage(sq, 0, 0, OUT, OUT);
  return new Promise((res, rej) => out.toBlob((b) => (b ? res(b) : rej(new Error(m("Gagal memproses gambar.", "The image could not be processed.")))), "image/png"));
}

export function AvatarUpload({ name, photo, upload, remove, children }: {
  name: string;
  children?: React.ReactNode;
  photo: string | null;
  upload: (fd: FormData) => Promise<void>;
  remove: () => Promise<void>;
}) {
  const t = useT();
  const [draft, setDraft] = useState<{ blob: Blob; url: string } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [pending, start] = useTransition();

  async function pick(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0];
    e.target.value = "";
    if (!f) return;
    setErr(null);
    setBusy(true);
    try {
      const blob = await prepare(f);
      setDraft((d) => { if (d) URL.revokeObjectURL(d.url); return { blob, url: URL.createObjectURL(blob) }; });
    } catch (x) {
      setErr(x instanceof Error ? x.message : t("Gagal memproses gambar.", "The image could not be processed."));
    } finally {
      setBusy(false);
    }
  }

  const save = () => start(async () => {
    const fd = new FormData();
    fd.append("photo", draft!.blob, "avatar.png");
    await upload(fd);
  });

  return (
    <div className="avup">
      <Avatar name={name} photo={draft?.url ?? photo} />
      {children}
      <div className="hint">
        <div className="row">
          <label className={`btn small${draft ? " ghost" : ""}`} aria-disabled={busy || pending}>
            <input type="file" accept="image/png,image/jpeg,image/webp,image/heic" onChange={pick} disabled={busy || pending} />
            {busy ? t("Memproses…", "Processing…") : draft ? t("Pilih gambar lain", "Choose another image") : t("Pilih gambar", "Choose image")}
          </label>
          {draft && <button type="button" className="small" onClick={save} disabled={pending}>{pending ? t("Menyimpan…", "Saving…") : t("Simpan foto", "Save photo")}</button>}
          {draft && <button type="button" className="small ghost" onClick={() => { URL.revokeObjectURL(draft.url); setDraft(null); }} disabled={pending}>{t("Batal", "Cancel")}</button>}
          {!draft && photo && <button type="button" className="small ghost" onClick={() => start(() => remove())} disabled={pending}>{pending ? t("Menghapus…", "Deleting…") : t("Hapus foto", "Delete photo")}</button>}
        </div>
        {err && <Toast onClose={() => setErr(null)}>{t(err)}</Toast>}
      </div>
    </div>
  );
}
