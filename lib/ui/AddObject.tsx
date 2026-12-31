"use client";

// Panel "Tambah benda" di penampil Model 3D: pilih atau unggah GLB, isi namanya dan tingginya, lalu letakkan. Dari foto,
// modelnya dibuat dulu dengan model AI yang dipilih, dan penampil meletakkannya begitu jadi (useAdded.ts).
import { useEffect, useRef, useState } from "react";
import { requestUpload } from "@/app/files/actions";
import { objectProblem } from "../model3d";
import type { Making } from "../modelObjects";
import { Icon, type IconName } from "./Icon";
import { useT } from "./Lang";
import type { ObjectTools } from "./useAdded";
import { confirmWithRetry, OFFLINE, putFile, UploadError } from "./uploadClient";

export type Source = { id: number; name: string; bytes: number };
export type Pick = { source: number; name: string; height: number };
export type PhotoPick = { photo: number; name: string; height: number; variant: string };
const PHOTO_TYPES = ["image/jpeg", "image/png", "image/webp"];
const title = (file: string) => file.replace(/\.glb$/i, "").replace(/[_-]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 80);
/** Angka dari kolom cm: koma atau titik desimal. null = belum sah. */
export const readCm = (text: string): number | null => {
  const n = Number(text.trim().replace(",", "."));
  return text.trim() && Number.isFinite(n) && n >= 1 && n <= 10_000 ? n : null;
};

type Chosen = { at: "glb"; id: number } | { at: "photo"; id: number; url: string };
export function AddObject({ tools, making, results, onAdd, onPhoto }: { tools: ObjectTools; making: Making[]; results: Source[]; onAdd(p: Pick): Promise<string | null>; onPhoto(p: PhotoPick): Promise<string | null> }) {
  const t = useT();
  const { projectId, photo } = tools;
  const [sent, setSent] = useState<Source[]>([]);
  const [picked, setPicked] = useState<Chosen | null>(null);
  const [name, setName] = useState("");
  const [height, setHeight] = useState("");
  const [variant, setVariant] = useState(photo?.variants[0]?.value ?? "");
  const [up, setUp] = useState<{ at: Chosen["at"]; pct: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const xhr = useRef<XMLHttpRequest | null>(null);
  useEffect(() => () => xhr.current?.abort(), []);
  const shown = picked?.at === "photo" ? picked.url : null;
  useEffect(() => () => { if (shown) URL.revokeObjectURL(shown); }, [shown]);
  const list = [...results, ...sent, ...tools.sources].filter((s, i, all) => all.findIndex((x) => x.id === s.id) === i), cm = readCm(height), off = up !== null || busy;

  const choose = (s: Source) => { setPicked({ at: "glb", id: s.id }); setName(title(s.name)); setError(null); };
  const upload = async (file: File, at: Chosen["at"]) => {
    setError(null);
    const max = at === "glb" ? tools.maxBytes : photo!.maxBytes;
    if (at === "glb" ? !/\.glb$/i.test(file.name) : !PHOTO_TYPES.includes(file.type))
      return setError(at === "glb" ? t("File harus .glb. Dari SketchUp atau Blender, ekspor ke GLB terlebih dahulu.", "The file must be .glb. Export it to GLB from SketchUp or Blender first.") : t("Foto harus JPG, PNG, atau WebP.", "The photo must be JPG, PNG, or WebP."));
    if (file.size > max) return setError(t(`File terlalu besar (maksimal ${t.bytes(max)}).`, `The file is too large (maximum ${t.bytes(max)}).`));
    const pct = (n: number) => setUp({ at, pct: n });
    pct(0);
    try {
      const wrong = at === "glb" ? await objectProblem(file) : null;
      if (wrong) throw new UploadError(wrong);
      const r = await requestUpload({ projectId, name: file.name, mime: file.type, size: file.size, model: at === "glb" });
      if (!r.ok) throw new UploadError(r.error);
      await putFile(r.put, file, pct, (x) => { xhr.current = x; });
      const c = await confirmWithRetry(r.id);
      if (!c.ok) throw new UploadError(c.error);
      if (at === "glb") {
        const s = { id: r.id, name: file.name, bytes: file.size };
        setSent((v) => [s, ...v]);
        choose(s);
      } else { setPicked({ at, id: r.id, url: URL.createObjectURL(file) }); setName(""); }
    } catch (e) {
      setError(t(e instanceof UploadError ? e.message : OFFLINE));
    }
    xhr.current = null;
    setUp(null);
  };
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!picked || !cm || off || !name.trim()) return;
    setBusy(true);
    setError(null);
    const what = { name: name.trim(), height: cm / 100 };
    const wrong = await (picked.at === "glb" ? onAdd({ source: picked.id, ...what }) : onPhoto({ photo: picked.id, variant, ...what }));
    setBusy(false);
    if (wrong) setError(t(wrong));
    else if (picked.at === "photo") { setPicked(null); setHeight(""); } // supaya foto yang sama tidak terkirim dan ditagih dua kali
  };
  const file = (at: Chosen["at"], icon: IconName, label: string, accept: string) => (
    <label className="btn small ghost" aria-disabled={off}>
      <input type="file" accept={accept} disabled={off} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void upload(f, at); }} />
      <Icon name={icon} />{up?.at === at ? `${up.pct}%` : label}
    </label>
  );
  return (
    <form className="bp-add" onSubmit={(e) => void submit(e)}>
      <div className="bp-from">
        {photo && file("photo", "photo", t("Dari foto", "From photo"), PHOTO_TYPES.join())}
        {file("glb", "upload", t("File .glb", ".glb file"), ".glb,model/gltf-binary")}
      </div>
      {making.map((x) => <p key={x.id} className="bp-note bp-making" role="status"><span className="spin" aria-hidden="true" />{t(`${x.name} sedang dibuat. Panel ini boleh ditutup.`, `${x.name} is being created. You can close this panel.`)}</p>)}
      {/* eslint-disable-next-line @next/next/no-img-element -- pratinjau dari komputer pengguna sendiri */}
      {shown ? <img className="bp-photo" src={shown} alt={t("Foto yang dipilih", "Selected photo")} /> : list.length > 0 && (
        <>
          <h4>{t("Model di proyek ini", "Models in this project")}</h4>
          <ul className="bp-list">
            {list.map((s) => (
              <li key={s.id}><button type="button" aria-pressed={picked?.id === s.id} disabled={off} onClick={() => choose(s)}>
                <Icon name="cube" /><span><b>{s.name}</b><small>{t.bytes(s.bytes)}</small></span>
              </button></li>
            ))}
          </ul>
        </>
      )}
      {picked && (
        <>
          <label>{t("Nama", "Name")}<input value={name} maxLength={80} required autoFocus={picked.at === "photo"} onChange={(e) => setName(e.target.value)} /></label>
          {picked.at === "photo" && photo && (
            <label>{t("Model AI · perkiraan biaya", "AI model · estimated cost")}
              <select value={variant} onChange={(e) => setVariant(e.target.value)}>{photo.variants.map((v) => <option key={v.value} value={v.value}>{v.label}</option>)}</select>
            </label>
          )}
          <label>{t("Tinggi (cm)", "Height (cm)")}<input value={height} inputMode="decimal" autoComplete="off" required autoFocus={picked.at === "glb"} onChange={(e) => setHeight(e.target.value)} /></label>
          <button type="submit" className="small bp-csv" disabled={!cm || !name.trim() || off}><Icon name="plus" />{busy ? t("Menyiapkan…", "Preparing…") : picked.at === "photo" ? t("Buat dan letakkan", "Create and place") : t("Letakkan", "Place")}</button>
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
