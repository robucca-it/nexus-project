"use client";

// Panel "Tambah benda" di penampil Model 3D: pilih atau unggah GLB, isi namanya dan tingginya, lalu letakkan.
import { useEffect, useRef, useState } from "react";
import { requestUpload } from "@/app/files/actions";
import { Icon } from "./Icon";
import { useT } from "./Lang";
import { confirmWithRetry, OFFLINE, putFile, UploadError } from "./uploadClient";

export type Source = { id: number; name: string; bytes: number };
export type Pick = { source: number; name: string; height: number };
const title = (file: string) => file.replace(/\.glb$/i, "").replace(/[_-]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 80);
/** Angka dari kolom cm: koma atau titik desimal. null = belum sah. */
export const readCm = (text: string): number | null => {
  const n = Number(text.trim().replace(",", "."));
  return text.trim() && Number.isFinite(n) && n >= 1 && n <= 10_000 ? n : null;
};

export function AddObject({ projectId, sources, maxBytes, onAdd }: { projectId: number; sources: Source[]; maxBytes: number; onAdd(p: Pick): Promise<string | null> }) {
  const t = useT();
  const [sent, setSent] = useState<Source[]>([]);
  const [picked, setPicked] = useState<number | null>(null);
  const [name, setName] = useState("");
  const [height, setHeight] = useState("");
  const [pct, setPct] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const xhr = useRef<XMLHttpRequest | null>(null);
  useEffect(() => () => xhr.current?.abort(), []);
  const list = [...sent, ...sources.filter((s) => !sent.some((x) => x.id === s.id))], cm = readCm(height);

  const choose = (s: Source) => { setPicked(s.id); setName(title(s.name)); setError(null); };
  const upload = async (file: File) => {
    setError(null);
    if (!/\.glb$/i.test(file.name)) return setError(t("File harus .glb. Dari SketchUp atau Blender, ekspor ke GLB terlebih dahulu.", "The file must be .glb. Export it to GLB from SketchUp or Blender first."));
    if (file.size > maxBytes) return setError(t(`File benda terlalu besar (maksimal ${t.bytes(maxBytes)}).`, `The object file is too large (maximum ${t.bytes(maxBytes)}).`));
    setPct(0);
    try {
      const r = await requestUpload({ projectId, name: file.name, mime: file.type, size: file.size, model: true });
      if (!r.ok) throw new UploadError(r.error);
      await putFile(r.put, file, setPct, (x) => { xhr.current = x; });
      const c = await confirmWithRetry(r.id);
      if (!c.ok) throw new UploadError(c.error);
      const s = { id: r.id, name: file.name, bytes: file.size };
      setSent((v) => [s, ...v]);
      choose(s);
    } catch (e) {
      setError(t(e instanceof UploadError ? e.message : OFFLINE));
    }
    xhr.current = null;
    setPct(null);
  };
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (picked === null || !cm || busy) return;
    setBusy(true);
    setError(null);
    const wrong = await onAdd({ source: picked, name: name.trim() || t("Benda tambahan", "Added object"), height: cm / 100 });
    setBusy(false);
    if (wrong) setError(t(wrong));
  };
  return (
    <form className="bp-add" onSubmit={(e) => void submit(e)}>
      <label className="btn small ghost bp-csv" aria-disabled={pct !== null || busy}>
        <input type="file" accept=".glb,model/gltf-binary" disabled={pct !== null || busy} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void upload(f); }} />
        <Icon name="upload" />{pct === null ? t("Unggah file .glb", "Upload .glb file") : t(`Mengunggah ${pct}%`, `Uploading ${pct}%`)}
      </label>
      {list.length > 0 && (
        <>
          <h4>{t("Model di proyek ini", "Models in this project")}</h4>
          <ul className="bp-list">
            {list.map((s) => (
              <li key={s.id}><button type="button" aria-pressed={picked === s.id} disabled={busy} onClick={() => choose(s)}>
                <Icon name="cube" /><span><b>{s.name}</b><small>{t.bytes(s.bytes)}</small></span>
              </button></li>
            ))}
          </ul>
        </>
      )}
      {picked !== null && (
        <>
          <label>{t("Nama", "Name")}<input value={name} maxLength={80} onChange={(e) => setName(e.target.value)} /></label>
          <label>{t("Tinggi (cm)", "Height (cm)")}<input value={height} inputMode="decimal" autoComplete="off" required autoFocus onChange={(e) => setHeight(e.target.value)} /></label>
          <button type="submit" className="small bp-csv" disabled={!cm || busy}><Icon name="plus" />{busy ? t("Menyiapkan…", "Preparing…") : t("Letakkan", "Place")}</button>
        </>
      )}
      {error && <p className="bp-note err-text" role="alert">{error}</p>}
    </form>
  );
}

/** Tinggi dan tombol hapus benda tambahan, di panel rincian bendanya. */
export function AddedTools({ height, onResize, onRemove }: { height: number; onResize(metres: number): Promise<void>; onRemove(): Promise<void> }) {
  const t = useT();
  const now = String(Math.round(height * 1000) / 10).replace(".", t.lang === "id" ? "," : ".");
  const [text, setText] = useState(now);
  const [seen, setSeen] = useState(now);
  if (seen !== now) { setSeen(now); setText(now); }
  const [busy, setBusy] = useState(false);
  const cm = readCm(text);
  const run = async (job: () => Promise<void>) => { setBusy(true); await job(); setBusy(false); };
  return (
    <form className="bp-size" onSubmit={(e) => { e.preventDefault(); if (cm && !busy) void run(() => onResize(cm / 100)); }}>
      <label>{t("Tinggi (cm)", "Height (cm)")}<input value={text} inputMode="decimal" autoComplete="off" onChange={(e) => setText(e.target.value)} /></label>
      <button type="submit" className="small ghost" disabled={busy || !cm || text === now}>{t("Ubah", "Change")}</button>
      <button type="button" className="small ghost danger" disabled={busy} onClick={() => void run(onRemove)}><Icon name="trash" />{t("Hapus", "Delete")}</button>
    </form>
  );
}
