"use client";

// Tampilan untuk mengubah benda di model 3D: ganti warna, bilah mode pindah, dan daftar perubahan.
import { useEffect, useMemo, useRef, useState } from "react";
import { fmtLen, kindOf, nameOf, sameKind, type Catalog } from "./benda3d";
import { edited, moveText, paintAt, paintColors, partName, repaint, type Edits, type Part } from "./edit3d";
import { Icon } from "./Icon";
import { useT } from "./Lang";
import type { HoldState, ModelHandle } from "./modelScene3d";
import type { Patch } from "./useModelEdits";
import { m } from "../i18n";

const lower = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);
export type Change = (patch: Patch, tag?: string) => void;

const PALETTE: [color: string, name: string][] = [
  ["#ffffff", m("Putih", "White")], ["#f3ecdc", m("Putih gading", "Ivory")], ["#e0cfae", m("Krem", "Cream")], ["#c9c9c6", m("Abu muda", "Light grey")], ["#8c8c88", m("Abu", "Grey")], ["#4a4a48", m("Abu tua", "Dark grey")], ["#1d1d1d", m("Hitam", "Black")], ["#c49a6c", m("Cokelat muda", "Light brown")],
  ["#8a5a36", m("Cokelat", "Brown")], ["#4e3424", m("Cokelat tua", "Dark brown")], ["#b9573a", m("Terakota", "Terracotta")], ["#b3261e", m("Merah", "Red")], ["#6d1f25", m("Merah marun", "Maroon")], ["#dba39a", m("Merah muda", "Pink")], ["#e07a2f", m("Jingga", "Orange")], ["#d9a62e", m("Kuning mustar", "Mustard")],
  ["#a3b29a", m("Hijau sage", "Sage green")], ["#6e7547", m("Hijau zaitun", "Olive green")], ["#2f4b3c", m("Hijau tua", "Dark green")], ["#3f8f8b", m("Toska", "Teal")], ["#2f6db5", m("Biru", "Blue")], ["#1f3350", m("Biru tua", "Navy")], ["#6b4e7d", m("Ungu", "Purple")],
];

/** Warna polos yang paling luas di model, supaya warna baru bisa disamakan dengan bahan yang sudah ada. */
function modelColors(c: Catalog): string[] {
  const area = new Map<string, number>();
  for (const it of c.items) for (const [i, a] of c.kinds[it.kind].mats) if (!c.mats[i].image && c.mats[i].source) area.set(c.mats[i].color.toLowerCase(), (area.get(c.mats[i].color.toLowerCase()) ?? 0) + a);
  return [...area].sort((p, q) => q[1] - p[1]).map(([color]) => color).filter((color) => !PALETTE.some((p) => p[0] === color)).slice(0, 8);
}

export function PaintView({ catalog: c, id, edits, every, onEvery, handle, change }: {
  catalog: Catalog; id: number; edits: Edits; every: boolean; onEvery(on: boolean): void; handle(): ModelHandle | null; change: Change;
}) {
  const t = useT();
  const parts = useMemo(() => handle()?.parts([id]).get(id) ?? [], [handle, id]);
  const same = useMemo(() => sameKind(c, id), [c, id]);
  const own = useMemo(() => modelColors(c), [c]);
  const [at, setAt] = useState<number | null>(null);
  const part = at === null ? null : parts[at], list = edits[id]?.paint;
  const current = part ? paintAt(list, part.keys[0]) : list?.length === 1 && list[0][0] === "" ? list[0] : undefined;
  const [grain, setGrain] = useState(true);
  const keep = current ? current[2] : grain;
  const turn = useRef(0); // satu kali membuka pemilih warna = satu langkah urungkan
  const paint = (color: string | null, motif = keep, tag?: string) => {
    const ids = every ? same : [id], all = handle()?.parts(ids);
    if (!all) return;
    change(ids.map((o) => {
      const mine = all.get(o)!, target = part && (mine.find((p) => (part.mat === null ? p.keys[0] === part.keys[0] : p.mat === part.mat)) ?? null);
      if (part && !target) return [o, edits[o] ?? null]; // benda ini tidak punya bagian itu
      return [o, edited({ move: edits[o]?.move, paint: repaint(edits[o]?.paint, mine, target, color, motif) })];
    }), tag);
  };
  const cell = (color: string, label: string) => (
    <button key={color} type="button" className="bp-dot" style={{ background: color }} aria-label={label} title={label} aria-pressed={current?.[1] === color} onClick={() => paint(color)} />
  );
  const shade = (p: Part) => paintAt(list, p.keys[0])?.[1] ?? (p.mat === null ? p.color : c.mats[p.mat].color);
  return (
    <>
      {same.length > 1 && (
        <div className="m3d-tabs" role="group" aria-label={t("Benda yang diwarnai", "Objects to colour")}>
          <button type="button" aria-pressed={!every} onClick={() => onEvery(false)}>{t("Benda ini", "This object")}</button>
          <button type="button" aria-pressed={every} onClick={() => onEvery(true)}>{t(`Semua serupa (${same.length})`, `All identical (${same.length})`)}</button>
        </div>
      )}
      {parts.length > 1 && (
        <>
          <h4>{t("Bagian", "Part")}</h4>
          <ul className="bp-list">
            <li><button type="button" aria-pressed={at === null} onClick={() => setAt(null)}>
              <span className="bp-sw bp-mix" aria-hidden="true">{parts.slice(0, 4).map((p) => <i key={p.keys[0]} style={{ background: shade(p) }} />)}</span><span><b>{t("Seluruh benda", "Whole object")}</b></span>
            </button></li>
            {parts.map((p, i) => {
              const now = paintAt(list, p.keys[0]), mat = p.mat === null ? undefined : c.mats[p.mat];
              return (
                <li key={p.keys[0]}><button type="button" aria-pressed={at === i} onClick={() => setAt(i)}>
                  <span className="bp-sw" aria-hidden="true" style={!now && mat?.image ? { backgroundImage: `url(${mat.image})` } : { background: shade(p) }} /><span><b>{t(partName(c, p))}</b>{now && <small>{now[1].toUpperCase()}</small>}</span>
                </button></li>
              );
            })}
          </ul>
        </>
      )}
      <h4>{t("Warna", "Colour")}</h4>
      <div className="bp-dots">
        {PALETTE.map(([color, name]) => cell(color, t(name)))}
        <label className="bp-dot bp-any" title={t("Warna lain", "Other colour")}>
          <Icon name="plus" />
          <input type="color" aria-label={t("Warna lain", "Other colour")} value={current?.[1] ?? part?.color ?? "#8c8c88"} onClick={() => { turn.current++; }} onChange={(e) => paint(e.target.value.toLowerCase(), keep, `warna-${turn.current}`)} />
        </label>
      </div>
      {own.length > 0 && (
        <>
          <h4>{t("Warna di model ini", "Colours in this model")}</h4>
          <div className="bp-dots">{own.map((color) => cell(color, color.toUpperCase()))}</div>
        </>
      )}
      {(part ? part.image : parts.some((p) => p.image)) && (
        <label className="bp-check"><input type="checkbox" checked={keep} onChange={(e) => { setGrain(e.target.checked); if (current) paint(current[1], e.target.checked); }} />{t("Pertahankan motif bahan", "Keep the material pattern")}</label>
      )}
      {(part ? current : list) && <button type="button" className="small ghost bp-csv" onClick={() => paint(null)}><Icon name="undo" />{t("Kembalikan warna asli", "Restore original colour")}</button>}
    </>
  );
}

/** Ringkasan perubahan satu benda: letak dan warna barunya. */
export function EditSummary({ edits, id }: { edits: Edits; id: number }) {
  const t = useT();
  const e = edits[id];
  if (!e) return null;
  const colors = paintColors(e);
  return (
    <>
      {e.move && moveText(e.move, t.lang)}
      {e.move && colors.length > 0 && " · "}
      {colors.length > 0 && <>{e.move ? t("warna baru", "new colour") : t("Warna baru", "New colour")} </>}
      {colors.length > 0 && <span className="bp-tints" role="img" aria-label={colors.join(", ")}>{colors.slice(0, 6).map((color) => <i key={color} style={{ background: color }} />)}</span>}
    </>
  );
}

export function ChangesView({ catalog: c, edits, active, handle, change, load, onOpen, onCsv }: {
  catalog: Catalog; edits: Edits; active: boolean; handle(): ModelHandle | null; change: Change; load(): void; onOpen(id: number): void; onCsv(): void;
}) {
  const t = useT();
  const [plain, setPlain] = useState(false);
  const ids = Object.keys(edits).map(Number);
  // Membandingkan dengan desain asli hanya selama daftar ini terbuka; setelah itu perubahannya tampil lagi.
  useEffect(() => {
    if (!plain || !active) return;
    handle()?.edit(Object.keys(edits).map((id) => [Number(id), null]));
    return load;
  }, [plain, active, edits, handle, load]);
  return (
    <>
      <div className="bp-acts">
        <button type="button" className="small ghost" aria-pressed={plain} onClick={() => setPlain(!plain)}><Icon name="eye" />{t("Lihat desain asli", "Show original design")}</button>
        <button type="button" className="small ghost" onClick={() => { if (window.confirm(t(`Kembalikan ${ids.length} benda ke desain asli untuk semua anggota tim?`, `Restore ${ids.length} objects to the original design for the whole team?`))) { setPlain(false); change(ids.map((id) => [id, null])); } }}><Icon name="undo" />{t("Kembalikan semua", "Restore all")}</button>
      </div>
      <ul className="bp-list">
        {ids.map((id) => <li key={id}><button type="button" onClick={() => onOpen(id)}><span><b>{t(nameOf(c, id))}</b><small><EditSummary edits={edits} id={id} /></small></span></button></li>)}
      </ul>
      <button type="button" className="small ghost bp-csv" onClick={onCsv}><Icon name="download" />{t(`Unduh CSV (${ids.length} benda)`, `Download CSV (${ids.length} objects)`)}</button>
    </>
  );
}

/** Bilah di bawah panggung selama satu benda dipindah. */
export function HoldBar({ catalog: c, id, state, seats, along, onAlong, handle, onTool, onEnd }: {
  catalog: Catalog; id: number; state: HoldState | null; seats: number; along: boolean; onAlong(on: boolean): void; handle(): ModelHandle | null;
  /** Mengembalikan fokus ke kanvas, supaya Enter berarti selesai dan bukan mengulang tombol terakhir. */
  onTool(): void; onEnd(save: boolean): void;
}) {
  const t = useT();
  const near = state?.near;
  const bar = useRef<HTMLDivElement>(null);
  // Gambar 3D bergeser ke atas supaya benda yang dipindah tidak tertutup bilah ini.
  useEffect(() => {
    const el = bar.current, h = handle();
    if (!el || !h) return;
    const ro = new ResizeObserver(() => h.aside(0, el.offsetHeight));
    ro.observe(el);
    return () => { ro.disconnect(); h.aside(0, 0); };
  }, [handle]);
  const tool = (icon: "turnLeft" | "turnRight" | "up" | "down", label: string, run: () => void) => <button type="button" className="ib" aria-label={label} title={label} onClick={(e) => { run(); if (e.detail) onTool(); }}><Icon name={icon} /></button>;
  return (
    <div className="m3d-hold" ref={bar} role="group" aria-label={t("Pindahkan benda", "Move object")}>
      <p role="status">
        <b>{t(kindOf(c, id).name)}</b>
        <span>{state?.move ? moveText(state.move, t.lang) : t("Seret benda untuk memindahkannya", "Drag the object to move it")}</span>
        {near && <span className={near.cm < 1 ? "off" : undefined}>{near.cm < 1 ? t(`Bersentuhan dengan ${lower(t(nameOf(c, near.id)))}`, `Touching ${lower(t(nameOf(c, near.id)))}`) : t(`Jarak ke ${lower(t(nameOf(c, near.id)))} ${fmtLen(Math.round(near.cm), t.lang)}`, `${fmtLen(Math.round(near.cm), t.lang)} from ${lower(t(nameOf(c, near.id)))}`)}</span>}
      </p>
      <div>
        {tool("turnLeft", t("Putar 15° ke kiri", "Rotate 15° left"), () => handle()?.turn(Math.PI / 12))}
        {tool("turnRight", t("Putar 15° ke kanan", "Rotate 15° right"), () => handle()?.turn(-Math.PI / 12))}
        {tool("up", t("Naikkan 5 cm", "Raise 5 cm"), () => handle()?.lift(0.05))}
        {tool("down", t("Turunkan 5 cm", "Lower 5 cm"), () => handle()?.lift(-0.05))}
        {seats > 0 && <label className="bp-check"><input type="checkbox" checked={along} onChange={(e) => { onAlong(e.target.checked); onTool(); }} />{t(`Kursi ikut (${seats})`, `Move seats too (${seats})`)}</label>}
        <button type="button" className="small ghost" onClick={() => onEnd(false)}>{t("Batal", "Cancel")}</button>
        <button type="button" className="small" onClick={() => onEnd(true)}>{t("Selesai", "Done")}</button>
      </div>
    </div>
  );
}
