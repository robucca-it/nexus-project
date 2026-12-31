"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { Making } from "../modelObjects";
import { AddedTools, AddObject, type PhotoPick, type Pick, type Source } from "./AddObject";
import { editsCsv, movable, moveText, paintColors, type Edits } from "./edit3d";
import { ChangesView, EditSummary, PaintView, type Change } from "./EditViews";
import { Icon } from "./Icon";
import { useT } from "./Lang";
import type { ModelHandle } from "./modelScene3d";
import { pointIn } from "./stageFull";
import type { ObjectTools } from "./useAdded";
import {
  fmtFact, fmtLen, fmtNum, groups, itemText, itemsCsv, kindOf, materialUse, materialsCsv, nameOf, placeOf, present, refState, refText, sameKind, seatsAt, sizeRows, sizeText,
  type Catalog, type Fact, type Material,
} from "./benda3d";
import { m, type T } from "../i18n";

/** Isi panel: rincian satu benda, ganti warnanya, satu bahan, atau daftar. `hits` = benda lain di titik yang sama, dari depan ke belakang. */
export type PanelView = { at: "item"; id: number; hits: number[] } | { at: "paint"; id: number } | { at: "material"; mat: number } | { at: "list" } | { at: "add" };
type Props = {
  catalog: Catalog; view: PanelView; back: boolean; all: boolean; walking: boolean; name: string; edits: Edits;
  /** Tersembunyi selama benda dipindah, supaya panggungnya lapang. */
  hidden: boolean;
  /** Halaman klien: hanya melihat. Ubah benda, unduh CSV, penilaian terhadap acuan, dan nama di file desain tidak tampil. */
  guest: boolean;
  handle(): ModelHandle | null; onOpen(v: PanelView): void; onBack(): void; onAll(on: boolean): void; onClose(): void;
  change: Change; load(): void; onHold(id: number): void;
  /** Benda tambahan: tingginya per nomor benda, dan cara mengubahnya. Tanpa `tools` = hanya melihat. */
  heights: Record<number, number>; tools?: ObjectTools; onAdd(p: Pick): Promise<string | null>;
  /** Benda dari foto: yang sedang dibuat, dan yang sudah jadi selama halaman ini terbuka. */
  making: Making[]; results: Source[]; onPhoto(p: PhotoPick): Promise<string | null>;
  onResize(id: number, height: number): Promise<void>; onRemove(id: number): Promise<void>;
};

const lower = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);

function save(text: string, name: string) {
  const url = URL.createObjectURL(new Blob([text], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
const slug = (s: string) => s.replace(/\.glb$/i, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "model";

function Swatch({ mat }: { mat: Material }) {
  return <span className="bp-sw" aria-hidden="true" style={mat.image ? { backgroundImage: `url(${mat.image})` } : { background: mat.color, opacity: mat.opacity !== undefined ? Math.max(0.35, mat.opacity) : 1 }} />;
}

// Benda yang dipilih, sendirian dan bisa diputar.
function Preview({ id, version, label, handle }: { id: number; version: unknown; label: string; handle(): ModelHandle | null }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const turn = useRef({ yaw: 0.65, pitch: 0.42 });
  const drag = useRef<{ x: number; y: number } | null>(null);
  const frame = useRef(0);
  const paint = () => {
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(() => {
      const el = ref.current;
      if (!el || !el.clientWidth) return;
      const k = Math.min(window.devicePixelRatio || 1, 2), w = Math.round(el.clientWidth * k), h = Math.round(el.clientHeight * k);
      if (el.width !== w || el.height !== h) { el.width = w; el.height = h; }
      handle()?.preview(id, el, turn.current.yaw, turn.current.pitch);
    });
  };
  useEffect(() => {
    turn.current = { yaw: 0.65, pitch: 0.42 };
    paint();
    const ro = new ResizeObserver(paint);
    if (ref.current) ro.observe(ref.current);
    return () => { ro.disconnect(); cancelAnimationFrame(frame.current); };
  }, [id]); // eslint-disable-line react-hooks/exhaustive-deps -- paint hanya memakai ref dan id
  useEffect(paint, [version]); // eslint-disable-line react-hooks/exhaustive-deps -- warna baru, arah pandangnya tetap
  const at = (e: React.PointerEvent<HTMLCanvasElement>) => pointIn(e.currentTarget, e);
  return (
    <canvas ref={ref} className="bp-view" role="img" aria-label={label}
      onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); const p = at(e); drag.current = { x: p.x, y: p.y }; }}
      onPointerMove={(e) => {
        if (!drag.current) return;
        const p = at(e);
        turn.current.yaw -= (p.x - drag.current.x) * 0.01;
        turn.current.pitch = Math.min(1.5, Math.max(-1.5, turn.current.pitch + (p.y - drag.current.y) * 0.01));
        drag.current = { x: p.x, y: p.y };
        paint();
      }}
      onPointerUp={() => { drag.current = null; }} onPointerCancel={() => { drag.current = null; }} />
  );
}

function FactRow({ f, t, guest }: { f: Fact; t: T; guest: boolean }) {
  const state = guest ? null : refState(f);
  return (
    <div className="bp-row">
      <dt>{t(f.label)}</dt>
      <dd>
        {fmtFact(f, t.lang)}
        {state && (
          <small className={state === "in" ? "ok" : "off"}>
            {state === "in" ? t("Sesuai acuan", "Within reference") : state === "low" ? t("Di bawah acuan", "Below reference") : t("Di atas acuan", "Above reference")}{" "}{refText(f, t.lang)}
          </small>
        )}
      </dd>
    </div>
  );
}

function ItemView({ catalog: c, id, hits, all, walking, edits, handle, onOpen, onAll, change, onHold, guest, heights, onResize, onRemove }: Props & { id: number; hits: number[] }) {
  const t = useT();
  const it = c.items[id - 1], k = kindOf(c, id);
  const same = useMemo(() => sameKind(c, id), [c, id]);
  const total = useMemo(() => new Map(materialUse(c).map((u) => [u.mat, u])), [c]);
  const [copied, setCopied] = useState(false);
  const edit = edits[id], gone = (o: number) => edits[o]?.move !== undefined;
  // Jarak di file desain tidak berlaku lagi setelah benda ini atau meja lain dipindah.
  const stale = (f: Fact) => (f.unit === "people+bench" && gone(id)) || f.unit === "cm" && Object.keys(edits).some((o) => gone(Number(o)) && c.items[Number(o) - 1]?.facts.some((x) => x.label === f.label));
  const at = same.indexOf(id), facts = [...it.facts.filter((f) => !stale(f)), ...k.facts];
  const sources = guest ? [] : [...new Set(facts.flatMap((f) => (f.ref && f.src ? [t(f.src)] : [])))];
  const next = hits[hits.indexOf(id) + 1];
  const seats = seatsAt(c, id);
  const perFloor = c.floors.map((f, i) => ({ name: t(f.name), n: same.filter((o) => c.items[o - 1].floor === i).length })).filter((f) => f.n);
  const open = (o: number, go = false) => { onOpen({ at: "item", id: o, hits: [] }); if (go) handle()?.goTo(o); };
  const gap = (cm: number) => (cm < 1 ? t("menempel", "touching") : fmtLen(cm, t.lang));
  const copy = async () => {
    try {
      const colors = edit ? paintColors(edit) : [];
      await navigator.clipboard.writeText([itemText(c, id, t.lang), edit?.move && moveText(edit.move, t.lang), colors.length && `${t("Warna baru", "New colour")}: ${colors.join(", ")}`].filter(Boolean).join("\n"));
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch { /* izin papan klip ditolak: tombol tetap seperti semula */ }
  };
  const others: { id: number; label?: string; cm: number }[] = [
    ...(it.table ? [{ id: it.table, label: t("Mejanya", "Its table"), cm: -1 }] : []),
    ...(gone(id) ? [] : [...it.near.filter(([o]) => !gone(o)).map(([o, cm]) => ({ id: o, cm })), ...(it.wall ? [{ id: it.wall[0], cm: it.wall[1] }] : [])]),
  ];
  return (
    <>
      <Preview id={id} version={edit?.paint} label={t(`Pratinjau ${lower(t(k.name))}, seret untuk memutar`, `Preview of ${lower(t(k.name))}, drag to rotate`)} handle={handle} />
      <div className="bp-acts">
        <button type="button" className="small ghost" onClick={() => handle()?.goTo(id)}><Icon name={walking ? "walker" : "near"} />{walking ? t("Datangi", "Go there") : t("Dekati", "Zoom in")}</button>
        {next !== undefined && <button type="button" className="small ghost" onClick={() => onOpen({ at: "item", id: next, hits })}><Icon name="behind" />{t("Di belakangnya", "Behind it")}</button>}
        {!guest && <button type="button" className="small ghost" onClick={() => void copy()}><Icon name={copied ? "check" : "copy"} />{copied ? t("Tersalin", "Copied") : t("Salin", "Copy")}</button>}
      </div>
      {!guest && <div className="bp-acts">
        <button type="button" className="small ghost" onClick={() => { onAll(false); onOpen({ at: "paint", id }); }}><Icon name="brush" />{t("Ganti warna", "Change colour")}</button>
        {movable(c, id) && <button type="button" className="small ghost" onClick={() => onHold(id)}><Icon name="move" />{t("Pindahkan", "Move")}</button>}
      </div>}
      {!guest && heights[id] !== undefined && <AddedTools key={id} height={heights[id]} onResize={(h) => onResize(id, h)} onRemove={() => onRemove(id)} />}
      {edit && !guest && (
        <div className="bp-same bp-edit">
          <span><EditSummary edits={edits} id={id} /></span>
          <button type="button" className="small ghost" onClick={() => change([[id, null]])}><Icon name="undo" />{t("Kembalikan", "Restore")}</button>
        </div>
      )}
      {same.length > 1 && (
        <div className="bp-same">
          <button type="button" className="ib" aria-label={t("Benda serupa sebelumnya", "Previous identical object")} onClick={() => open(same[(at - 1 + same.length) % same.length], true)}><Icon name="back" /></button>
          <span>{t(`${at + 1} dari ${same.length}`, `${at + 1} of ${same.length}`)}</span>
          <button type="button" className="ib" aria-label={t("Benda serupa berikutnya", "Next identical object")} onClick={() => open(same[(at + 1) % same.length], true)}><Icon name="chevron" /></button>
          <button type="button" className="small ghost" aria-pressed={all} onClick={() => onAll(!all)}><Icon name="marks" />{t("Tandai semua", "Mark all")}</button>
        </div>
      )}
      <h4>{t("Ukuran", "Size")}</h4>
      <dl>
        {sizeRows(k).map((r) => <div className="bp-row" key={r.label}><dt>{t(r.label)}</dt><dd>{fmtLen(r.cm, t.lang)}</dd></div>)}
        {k.shape !== "flat" && Math.abs(it.base) >= 2 && (
          <div className="bp-row"><dt>{it.base > 0 ? t("Tinggi dari lantai", "Height above floor") : t("Tertanam di bawah lantai", "Sunk below floor")}</dt><dd>{fmtLen(Math.abs(it.base), t.lang)}</dd></div>
        )}
      </dl>
      {facts.length > 0 && (
        <>
          <h4>{t("Rincian", "Details")}</h4>
          <dl>{facts.map((f) => <FactRow key={f.label} f={f} t={t} guest={guest} />)}</dl>
          {sources.length > 0 && <p className="bp-note">{t("Acuan", "Reference")}: {sources.join("; ")}.</p>}
        </>
      )}
      {k.mats.length > 0 && (
        <>
          <h4>{t("Bahan", "Materials")}</h4>
          <ul className="bp-list">
            {k.mats.map(([i, area]) => {
              const b = c.mats[i], u = total.get(i);
              const info = [
                b.tile && t(`motif ${fmtNum(b.tile[0], t.lang)} × ${fmtNum(b.tile[1], t.lang)} cm`, `pattern ${fmtNum(b.tile[0], t.lang)} × ${fmtNum(b.tile[1], t.lang)} cm`),
                !b.image && b.color.toUpperCase(), b.opacity !== undefined && t(`tembus pandang ${Math.round((1 - b.opacity) * 100)}%`, `${Math.round((1 - b.opacity) * 100)}% transparent`),
                u && u.items.length > 1 && t(`total ${fmtNum(u.area, t.lang, 1)} m² di ${u.items.length} benda`, `total ${fmtNum(u.area, t.lang, 1)} m² on ${u.items.length} objects`),
              ].filter(Boolean).join(" · ");
              return (
                <li key={i}><button type="button" onClick={() => onOpen({ at: "material", mat: i })}>
                  <Swatch mat={b} /><span><b>{t(b.name)}</b>{info && <small>{info}</small>}</span><em>{area < 0.01 ? "< 0" + (t.lang === "id" ? "," : ".") + "01" : fmtNum(area, t.lang)} m²</em>
                </button></li>
              );
            })}
          </ul>
          {k.more > 0 && <p className="bp-note">{t(`Ditambah ${k.more} bahan lain pada bagian kecil.`, `Plus ${k.more} more on small parts.`)}</p>}
        </>
      )}
      {(others.length > 0 || seats.length > 0) && (
        <>
          <h4>{t("Di sekitarnya", "Nearby")}</h4>
          <ul className="bp-list">
            {seats.map((o) => <li key={`s${o}`}><button type="button" onClick={() => open(o)}><span><b>{t(nameOf(c, o))}</b><small>{t("Memakai meja ini", "Uses this table")}</small></span></button></li>)}
            {others.map((o) => <li key={o.id}><button type="button" onClick={() => open(o.id)}><span><b>{t(nameOf(c, o.id))}</b>{o.label && <small>{o.label}</small>}</span>{o.cm >= 0 && <em>{gap(o.cm)}</em>}</button></li>)}
          </ul>
        </>
      )}
      <h4>{t("Keterangan", "Information")}</h4>
      <dl>
        {k.note && <div className="bp-row wide"><dt>{t("Catatan", "Note")}</dt><dd>{t(k.note)}</dd></div>}
        <div className="bp-row"><dt>{t("Jumlah yang sama", "Identical objects")}</dt><dd>{same.length}{perFloor.length > 0 && same.length > 1 && <small>{perFloor.map((f) => `${f.n} ${t("di", "on")} ${lower(f.name)}`).join(", ")}</small>}</dd></div>
        {!guest && k.source && <div className="bp-row"><dt>{t("Nama di file desain", "Name in design file")}</dt><dd>{k.source}</dd></div>}
        {!guest && <div className="bp-row"><dt>{t("Nomor benda", "Object number")}</dt><dd>{id}</dd></div>}
      </dl>
      {!guest && k.guessed && <p className="bp-note">{t("File desain tidak menamai benda ini. Namanya ditentukan dari bentuknya.", "The design file does not name this object. Its name is based on its shape.")}</p>}
      {c.rough && <p className="bp-note">{t("Ukuran mengikuti skala di file model.", "Sizes follow the scale in the model file.")}</p>}
    </>
  );
}

function MaterialView({ catalog: c, mat, onOpen, guest }: Props & { mat: number }) {
  const t = useT();
  const b = c.mats[mat];
  const use = useMemo(() => materialUse(c).find((u) => u.mat === mat), [c, mat]);
  const rows = useMemo(() => {
    const out = new Map<string, { name: string; first: number; n: number; area: number }>();
    for (const id of use?.items ?? []) {
      const k = kindOf(c, id), area = k.mats.find(([i]) => i === mat)![1], r = out.get(k.name);
      if (r) { r.n++; r.area += area; } else out.set(k.name, { name: k.name, first: id, n: 1, area });
    }
    return [...out.values()].sort((p, q) => q.area - p.area);
  }, [c, mat, use]);
  return (
    <>
      <div className="bp-mat" style={b.image ? { backgroundImage: `url(${b.image})` } : { background: b.color }} />
      <dl>
        <div className="bp-row"><dt>{t("Luas total di model", "Total area in model")}</dt><dd>{fmtNum(use?.area ?? 0, t.lang)} m²</dd></div>
        <div className="bp-row"><dt>{t("Dipakai pada", "Used on")}</dt><dd>{t(`${use?.items.length ?? 0} benda`, `${use?.items.length ?? 0} objects`)}</dd></div>
        {b.tile && <div className="bp-row"><dt>{t("Ukuran motif", "Pattern size")}</dt><dd>{fmtNum(b.tile[0], t.lang)} × {fmtNum(b.tile[1], t.lang)} cm</dd></div>}
        <div className="bp-row"><dt>{b.image ? t("Warna rata-rata", "Average colour") : t("Warna", "Colour")}</dt><dd>{b.color.toUpperCase()}</dd></div>
        {b.opacity !== undefined && <div className="bp-row"><dt>{t("Tembus pandang", "Transparency")}</dt><dd>{Math.round((1 - b.opacity) * 100)}%</dd></div>}
        {!guest && b.source && <div className="bp-row"><dt>{t("Nama di file desain", "Name in design file")}</dt><dd>{b.source}</dd></div>}
      </dl>
      <h4>{t("Benda yang memakainya", "Objects using it")}</h4>
      <ul className="bp-list">
        {rows.map((r) => <li key={r.name}><button type="button" onClick={() => onOpen({ at: "item", id: r.first, hits: [] })}><span><b>{t(r.name)}</b>{r.n > 1 && <small>{t(`${r.n} benda`, `${r.n} objects`)}</small>}</span><em>{fmtNum(r.area, t.lang)} m²</em></button></li>)}
      </ul>
    </>
  );
}

function ListView({ catalog: c, name, view, edits, handle, onOpen, onAll, change, load, guest }: Props) {
  const t = useT();
  const [picked, setTab] = useState<"items" | "mats" | "edits">("items");
  const changed = guest ? 0 : Object.keys(edits).length, tab = picked === "edits" && !changed ? "items" : picked;
  const [text, setText] = useState("");
  const [floor, setFloor] = useState<number | null>(null);
  const [cat, setCat] = useState<number | null>(null);
  const [wide, setWide] = useState<string | null>(null); // kelompok yang dibuka per ukuran
  const found = useMemo(() => groups(c, { text, floor, cat }, t.lang), [c, text, floor, cat, t.lang]);
  const mats = useMemo(() => materialUse(c), [c]);
  const matsShown = mats.filter((u) => `${t(c.mats[u.mat].name)} ${c.mats[u.mat].source ?? ""}`.toLowerCase().includes(text.trim().toLowerCase()));
  const count = found.reduce((n, g) => n + g.items.length, 0);
  const seats = c.seats.reduce((n, s) => n + s.seats, 0);
  const show = (ids: number[]) => { onOpen({ at: "item", id: ids[0], hits: [] }); onAll(ids.length > 1); handle()?.goTo(ids[0]); };
  const pickValue = (v: string) => (v === "" ? null : Number(v));
  return (
    <>
      <div className="m3d-tabs" role="group" aria-label={t("Isi daftar", "List contents")}>
        <button type="button" aria-pressed={tab === "items"} onClick={() => setTab("items")}>{t("Benda", "Objects")} {present(c).length}</button>
        <button type="button" aria-pressed={tab === "mats"} onClick={() => setTab("mats")}>{t("Bahan", "Materials")} {mats.length}</button>
        {changed > 0 && <button type="button" aria-pressed={tab === "edits"} onClick={() => setTab("edits")}>{t("Perubahan", "Changes")} {changed}</button>}
      </div>
      {tab === "edits" && <ChangesView catalog={c} edits={edits} active={view.at === "list"} handle={handle} change={change} load={load} onOpen={(id) => show([id])}
        onCsv={() => save(editsCsv(c, edits, (id) => handle()?.parts([id]).get(id) ?? [], t.lang), `${slug(name)}-${t("perubahan", "changes")}.csv`)} />}
      {tab !== "edits" && <input type="search" value={text} onChange={(e) => setText(e.target.value)} placeholder={tab === "items" ? t("Cari nama, bahan, atau ruang", "Search name, material, or room") : t("Cari bahan", "Search materials")} aria-label={t("Cari", "Search")} />}
      {tab === "items" ? (
        <>
          {(c.floors.length > 1 || c.cats.length > 1) && (
            <div className="bp-pick">
              {c.floors.length > 1 && (
                <select value={floor ?? ""} onChange={(e) => setFloor(pickValue(e.target.value))} aria-label={t("Lantai", "Floor")}>
                  <option value="">{t("Semua lantai", "All floors")}</option>
                  {c.floors.map((f, i) => <option key={f.name} value={i}>{t(f.name)}</option>)}
                </select>
              )}
              {c.cats.length > 1 && (
                <select value={cat ?? ""} onChange={(e) => setCat(pickValue(e.target.value))} aria-label={t("Kategori", "Category")}>
                  <option value="">{t("Semua kategori", "All categories")}</option>
                  {c.cats.map((n, i) => <option key={n} value={i}>{t(n)}</option>)}
                </select>
              )}
            </div>
          )}
          {seats > 0 && !text && cat === null && (
            <p className="bp-note">{t("Tempat duduk", "Seats")}: {floor === null
              ? `${seats} (${c.seats.map((s) => `${s.seats} ${t("di", "on")} ${lower(t(c.floors[s.floor].name))}`).join(", ")})`
              : c.seats.find((s) => s.floor === floor)?.seats ?? 0}</p>
          )}
          {found.length === 0 && <p className="bp-note">{t("Tidak ada benda yang cocok.", "No matching objects.")}</p>}
          {found.map((g, i) => (
            <div key={g.key}>
              {(i === 0 || found[i - 1].cat !== g.cat) && c.cats.length > 1 && <h4>{t(c.cats[g.cat])}</h4>}
              <ul className="bp-list">
                <li><button type="button" aria-expanded={g.kinds.length > 1 ? wide === g.key : undefined} onClick={() => (g.kinds.length > 1 ? setWide(wide === g.key ? null : g.key) : show(g.items))}>
                  <span><b>{t(g.name)}</b><small>{g.kinds.length === 1 ? sizeText(c.kinds[g.kinds[0]], t.lang) : t(`${g.kinds.length} ukuran`, `${g.kinds.length} sizes`)}</small></span><em>{g.items.length}</em>
                </button></li>
                {wide === g.key && g.kinds.map((k) => {
                  const ids = g.items.filter((id) => c.items[id - 1].kind === k);
                  return <li key={k} className="bp-sub"><button type="button" onClick={() => show(ids)}><span><b>{sizeText(c.kinds[k], t.lang)}</b><small>{placeOf(c, c.items[ids[0] - 1]).map((x) => t(x)).join(" · ")}</small></span><em>{ids.length}</em></button></li>;
                })}
              </ul>
            </div>
          ))}
        </>
      ) : tab === "mats" && (
        <ul className="bp-list">
          {matsShown.map((u) => <li key={u.mat}><button type="button" onClick={() => onOpen({ at: "material", mat: u.mat })}>
            <Swatch mat={c.mats[u.mat]} /><span><b>{t(c.mats[u.mat].name)}</b><small>{t(`${u.items.length} benda`, `${u.items.length} ${u.items.length === 1 ? "object" : "objects"}`)}</small></span><em>{fmtNum(u.area, t.lang, 1)} m²</em>
          </button></li>)}
        </ul>
      )}
      {!guest && tab !== "edits" && <button type="button" className="small ghost bp-csv" onClick={() => (tab === "items"
        ? save(itemsCsv(c, found.flatMap((g) => g.items), t.lang), `${slug(name)}-${t("benda", "objects")}.csv`)
        : save(materialsCsv(c, t.lang), `${slug(name)}-${t("bahan", "materials")}.csv`))}>
        <Icon name="download" />{tab === "items" ? t(`Unduh CSV (${count} benda)`, `Download CSV (${count} objects)`) : t(`Unduh CSV (${mats.length} bahan)`, `Download CSV (${mats.length} materials)`)}
      </button>}
    </>
  );
}

export function BendaPanel(p: Props) {
  const t = useT();
  const { catalog: c, view } = p;
  const box = useRef<HTMLElement>(null), body = useRef<HTMLDivElement>(null);
  const key = view.at === "item" ? `i${view.id}` : view.at === "paint" ? `p${view.id}` : view.at === "material" ? `m${view.mat}` : view.at === "add" ? "a" : "l";
  useEffect(() => { body.current?.scrollTo(0, 0); }, [key]);
  // Gambar 3D bergeser ke sisa ruang di samping panel, supaya benda yang dipilih tidak tertutup.
  const { handle, onClose } = p;
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === "Escape" && !e.defaultPrevented) onClose(); };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [onClose]);
  useEffect(() => {
    const el = box.current, h = handle();
    if (!el || !h) return;
    const fit = () => {
      const sheet = el.offsetWidth > (el.offsetParent?.clientWidth ?? 0) * 0.8;
      h.aside(sheet ? 0 : el.offsetWidth, sheet ? el.offsetHeight : 0);
    };
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => { ro.disconnect(); h.aside(0, 0); };
  }, [handle]);
  const it = view.at === "item" || view.at === "paint" ? c.items[view.id - 1] : null;
  const title = it ? nameOf(c, it.id) : view.at === "material" ? c.mats[view.mat].name : view.at === "add" ? m("Tambah benda", "Add object") : m("Daftar benda", "Object list");
  const sub = view.at === "paint" ? t("Ganti warna", "Change colour") : it ? [c.cats.length > 1 ? c.cats[kindOf(c, it.id).cat] : null, ...placeOf(c, it).slice(0, p.edits[it.id]?.move ? 1 : 2)].filter((x): x is string => Boolean(x)).map((x) => t(x)).join(" · ") : view.at === "material" ? t("Bahan", "Material") : "";
  return (
    <section className="bp" hidden={p.hidden} ref={box} aria-label={t("Detail benda", "Object details")}>
      <header>
        {p.back && <button type="button" className="ib" aria-label={t("Kembali", "Back")} onClick={p.onBack}><Icon name="back" /></button>}
        <div aria-live="polite"><h3>{t(title)}</h3>{sub && <p>{sub}</p>}</div>
        <button type="button" className="ib" aria-label={t("Tutup", "Close")} onClick={p.onClose}><Icon name="close" /></button>
      </header>
      <div className="bp-body" ref={body}>
        {/* Daftar tetap terpasang supaya pencariannya tidak hilang saat kembali dari rincian. */}
        <div hidden={view.at !== "list"}><ListView {...p} /></div>
        {view.at === "item" && <ItemView {...p} id={view.id} hits={view.hits} />}
        {view.at === "add" && p.tools && <AddObject tools={p.tools} making={p.making} results={p.results} onAdd={p.onAdd} onPhoto={p.onPhoto} />}
        {view.at === "paint" && <PaintView key={view.id} catalog={c} id={view.id} edits={p.edits} every={p.all} onEvery={p.onAll} handle={p.handle} change={p.change} />}
        {view.at === "material" && <MaterialView {...p} mat={view.mat} />}
      </div>
    </section>
  );
}
