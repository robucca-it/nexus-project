"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { BendaPanel, type PanelView } from "./BendaPanel";
import { fmtLen, kindOf, materialUse, sameKind, type Catalog, type Span } from "./benda3d";
import { edited, movable, type Edits } from "./edit3d";
import { HoldBar } from "./EditViews";
import { Icon, type IconName } from "./Icon";
import type { HoldState, ModelHandle, TourState, View } from "./modelScene3d";
import { pointIn, useStageFull } from "./stageFull";
import { Toast } from "./Toast";
import { useAdded, type ObjectTools, type SavedObject } from "./useAdded";
import { useModelEdits, type SaveEdits } from "./useModelEdits";
import { useT } from "./Lang";
import { m } from "../i18n";

const VIEW_BTNS: { view: View; icon: IconName; label: string }[] = [
  { view: "third", icon: "walker", label: m("Orang ketiga", "Third person") },
  { view: "first", icon: "eye", label: m("Orang pertama", "First person") },
  { view: "top", icon: "plan", label: m("Tampak atas", "Top view") },
];
const PROMPTS = {
  open: m("Buka pintu", "Open door"),
  close: m("Tutup pintu", "Close door"),
  sit: m("Duduk", "Sit"),
  stand: m("Berdiri", "Stand up"),
};
const refuse: SaveEdits = async () => false;
const STICK_REACH = 0.33; // jarak dari tengah tuas sampai dorongan penuh, terhadap lebar tuas

type Phase = { at: "idle" } | { at: "loading"; pct: number | null } | { at: "ready" } | { at: "error"; message: string };
type TourPhase = "off" | "starting" | "on";

// Tuas jalan untuk layar sentuh: geser untuk berjalan, dorong penuh untuk berlari.
function Stick({ label, onMove }: { label: string; onMove(x: number, y: number): void }) {
  const knob = useRef<HTMLSpanElement>(null);
  const id = useRef<number | null>(null);
  const put = (x: number, y: number, reach: number) => {
    if (knob.current) knob.current.style.transform = `translate(${x * reach}px, ${y * reach}px)`;
    onMove(x, -y);
  };
  const track = (e: React.PointerEvent<HTMLDivElement>) => {
    const p = pointIn(e.currentTarget, e);
    const reach = p.w * STICK_REACH;
    let x = (p.x - p.w / 2) / reach, y = (p.y - p.h / 2) / reach;
    const len = Math.hypot(x, y);
    if (len > 1) { x /= len; y /= len; }
    put(x, y, reach);
  };
  const end = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerId !== id.current) return;
    id.current = null;
    put(0, 0, 0);
  };
  return (
    <div className="m3d-stick" role="group" aria-label={label}
      onPointerDown={(e) => { if (id.current !== null) return; id.current = e.pointerId; e.currentTarget.setPointerCapture(e.pointerId); track(e); }}
      onPointerMove={(e) => { if (e.pointerId === id.current) track(e); }}
      onPointerUp={end} onPointerCancel={end} onContextMenu={(e) => e.preventDefault()}>
      <span ref={knob} />
    </div>
  );
}

// Penampil satu model GLB. `auto` = langsung memuat; model besar menunggu tombol supaya kuota
// dan memori HP tidak habis tanpa diminta. Ganti model dengan mengganti `key` komponen ini.
// `edits` = warna dan letak benda yang sudah diubah tim, disimpan lewat `save` terpisah dari filenya.
// Tanpa `save` = halaman klien: hanya melihat, tanpa ubah benda, unduh CSV, dan catatan kerja tim.
// `extra` = ukuran unduhan benda tambahannya. `objects` = benda tambahan dari GLB lain, `tools` = menambah, mengubah tinggi, dan menghapusnya.
export function ModelViewer({ src, name, bytes, extra = 0, auto, edits: saved, save, objects = [], tools }: { src: string; name: string; bytes: number; extra?: number; auto: boolean; edits: Edits; save?: SaveEdits; objects?: SavedObject[]; tools?: ObjectTools }) {
  const t = useT();
  const guest = !save;
  const stage = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const handle = useRef<ModelHandle | null>(null);
  const [started, setStarted] = useState(auto);
  const [phase, setPhase] = useState<Phase>(auto ? { at: "loading", pct: null } : { at: "idle" });
  const [tour, setTour] = useState<TourPhase>("off");
  const [state, setState] = useState<TourState>({ view: "third", prompt: null, collide: true, doors: 0 });
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [stack, setStack] = useState<PanelView[]>([]); // yang terakhir = yang tampil, sisanya untuk tombol Kembali
  const [all, setAll] = useState(false);
  const [ruler, setRuler] = useState<{ points: number; span: Span | null } | null>(null);
  const [floor, setFloor] = useState<number | null>(null);
  const [floors, setFloors] = useState<Catalog["floors"]>([]);
  const { full, turned, toggle, exit } = useStageFull(stage);
  const view = stack.at(-1) ?? null;
  const getHandle = useCallback(() => handle.current, []);
  const recatalog = () => setCatalog((c) => c && (handle.current?.catalog() ?? null));
  const { making, made, results, make, taken, tell, heights, notice, bring, saveAll, place, settle, resize, remove } = useAdded(objects, tools, save ?? refuse, getHandle, recatalog);
  const { edits, get, change, undo, canUndo, failed, retry, load, adopt, forget } = useModelEdits(saved, getHandle, saveAll);
  const [hold, setHold] = useState<{ id: number; seats: number[]; along: boolean; state: HoldState | null } | null>(null);

  const focus = () => canvas.current?.focus({ preventScroll: true });
  const kindAt = (v: PanelView | null) => (v?.at === "item" ? catalog?.items[v.id - 1]?.kind : undefined);
  const open = (v: PanelView) => {
    if (kindAt(v) === undefined || kindAt(v) !== kindAt(view)) setAll(false);
    // Berpindah antarbenda tidak menumpuk: Kembali selalu menuju daftar atau bahan asalnya.
    setStack((s) => [...(v.at === "item" ? s.filter((x) => x.at !== "item") : v.at === "list" ? [] : s), v].slice(-6));
  };
  const close = () => { setStack([]); setAll(false); };
  const showList = () => {
    if (view?.at === "list") return close();
    setCatalog(handle.current?.catalog() ?? null);
    open({ at: "list" });
  };
  const toggleRuler = () => {
    if (ruler) { handle.current?.ruler(null); return setRuler(null); }
    close();
    handle.current?.ruler((s) => fmtLen(s.total, t.lang));
    setRuler({ points: 0, span: null });
  };

  const endHold = (lead: number, keep: boolean) => {
    const all = handle.current?.drop() ?? [];
    setHold(null);
    const isNew = settle(lead, keep, all.find(([id]) => id === lead)?.[1]), at = isNew ? all.filter(([id]) => id !== lead) : all;
    if (isNew) { if (keep) setStack([{ at: "item", id: lead, hits: [] }]); else setStack([{ at: "add" }]); }
    const next = at.map(([id, move]): [number, ReturnType<typeof edited>] => [id, edited({ paint: get(id)?.paint, move: keep ? move : get(id)?.move })]);
    const moved = next.filter(([id, e]) => JSON.stringify(e?.move) !== JSON.stringify(get(id)?.move));
    handle.current?.edit(next);
    change(moved);
  };
  const startHold = (id: number) => {
    const h = handle.current;
    if (!h) return;
    const catalog = h.catalog(); // benda yang baru ditambahkan belum ada di katalog milik panel
    if (!catalog) return;
    // Bangku menerus dipakai beberapa meja sekaligus, jadi hanya kursi milik meja ini yang ikut.
    const seats = catalog.items.filter((o) => o.table === id && movable(catalog, o.id)).map((o) => o.id);
    setAll(false);
    setHold({ id, seats, along: seats.length > 0, state: null });
    h.hold(id, seats, edits, (state) => setHold((v) => v && { ...v, state }), (keep) => endHold(id, keep));
  };
  const showAdd = () => {
    if (view?.at === "add") return close();
    setCatalog(handle.current?.catalog() ?? null);
    open({ at: "add" });
  };
  const addObject = async (pick: Parameters<typeof place>[0]): Promise<string | null> => {
    if (ruler) { handle.current?.ruler(null); setRuler(null); }
    try {
      const id = await place(pick);
      setCatalog(handle.current?.catalog() ?? null);
      startHold(id);
      focus();
      return null;
    } catch (e) {
      return (e instanceof Error && e.message) || m("Benda gagal disiapkan. Coba lagi.", "The object could not be prepared. Try again.");
    }
  };
  // Benda dari foto langsung diletakkan begitu jadi, setelah benda yang sedang digeser selesai.
  const next = phase.at === "ready" && tour !== "starting" && !hold ? made[0] : undefined, placing = useRef(false);
  useEffect(() => {
    if (!next || placing.current) return;
    placing.current = true;
    void addObject({ source: next.source, name: next.name, height: next.height }).then((wrong) => {
      placing.current = false;
      taken(next.job);
      if (wrong) tell(wrong); else tell(m(`${next.name} sudah jadi. Geser ke tempatnya, lalu klik Selesai.`, `${next.name} is ready. Drag it into place, then click Done.`), "ok");
    });
  });
  const removeObject = async (id: number) => {
    if (!window.confirm(t("Hapus benda ini dari model untuk semua anggota tim? Filenya tetap ada di proyek.", "Delete this object from the model for the whole team? Its file stays in the project."))) return;
    if (!(await remove(id))) return;
    forget(id);
    setStack((s) => s.filter((v) => !("id" in v) || v.id !== id));
  };

  const enter = async () => {
    if (!handle.current || tour !== "off") return;
    setTour("starting");
    try {
      await handle.current.tour(true);
      setTour("on");
    } catch {
      setTour("off"); // gagal menyiapkan tur: tombol tidak boleh macet di "Menyiapkan tur"
    }
  };
  const leave = () => {
    if (hold) endHold(hold.id, true);
    exit();
    setStack([]);
    setAll(false);
    void handle.current?.tour(false);
    setTour("off");
  };

  useEffect(() => {
    if (!started || !canvas.current) return;
    let gone = false;
    const el = canvas.current;
    import("./modelScene3d")
      .then(({ mountModel }) => {
        if (gone) return;
        handle.current = mountModel(el, src, {
          onProgress: (loaded, total) => setPhase({ at: "loading", pct: total > 0 ? Math.min(99, Math.floor((loaded / total) * 100)) : bytes > 0 ? Math.min(99, Math.floor((loaded / bytes) * 100)) : null }),
          onReady: () => { load(); setPhase({ at: "ready" }); setFloors(handle.current?.floors() ?? []); void bring(adopt); },
          onError: (message) => setPhase({ at: "error", message }),
          onTour: setState,
          onPick: (ids) => {
            if (!ids.length) { setStack([]); setAll(false); return; }
            setCatalog(handle.current?.catalog() ?? null);
            setAll(false);
            setStack([{ at: "item", id: ids[0], hits: ids }]);
          },
          onMeasure: (points, span) => setRuler({ points, span }),
          onFloor: setFloor,
        });
      })
      .catch(() => { if (!gone) setPhase({ at: "error", message: m("Model 3D gagal dimuat. Periksa koneksi, lalu muat ulang halaman.", "The 3D model could not be loaded. Check your connection and reload the page.") }); });
    return () => {
      gone = true;
      handle.current?.dispose();
      handle.current = null;
    };
  }, [started, src, bytes, load, bring, adopt]);

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const el = e.target instanceof HTMLElement ? e.target : null;
      if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || e.code !== "KeyZ" || hold || (el && el !== document.body && !stage.current?.contains(el)) || el?.matches("input:not([type=checkbox], [type=color], [type=file])")) return;
      e.preventDefault();
      undo();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [undo, hold]);

  // Sorotan di model mengikuti isi panel.
  useEffect(() => {
    const h = handle.current;
    if (!h || !catalog || hold) return; // selama memindah, sorotannya mengikuti benda yang digeser (mover3d.ts)
    if (view?.at === "paint") h.mark(view.id, all ? sameKind(catalog, view.id) : [], undefined, true);
    else if (view?.at === "item") {
      const k = kindOf(catalog, view.id), size = (cm: number | null) => (cm === null ? null : fmtLen(cm, t.lang));
      h.mark(view.id, all ? sameKind(catalog, view.id) : [], k.round ? [`Ø ${size(k.size[0])}`, null, size(k.size[2])] : [size(k.size[0]), size(k.size[1]), size(k.size[2])]);
    } else if (view?.at === "material") h.mark(null, materialUse(catalog).find((u) => u.mat === view.mat)?.items ?? []);
    else h.mark(null);
  }, [view, all, catalog, t, hold, edits]);

  const on = tour === "on";
  const ready = phase.at === "ready";
  const fullLabel = full ? t("Keluar layar penuh", "Exit full screen") : t("Layar penuh", "Full screen");
  return (
    <div className="m3d">
      <div className={full ? "m3d-stage full" : "m3d-stage"} ref={stage}>
        <div className="m3d-turn" data-turn={turned ? "" : undefined}>
          <canvas ref={canvas} aria-label={t(`Model 3D: ${name}`, `3D model: ${name}`)} role="img" tabIndex={0} />
          {tour === "starting" && <p className="m3d-wait" role="status">{t("Menyiapkan tur…", "Preparing the tour…")}</p>}
          {ready && tour !== "starting" && (
            <div className="m3d-hud">
              {on ? (
                <div className="m3d-views" role="group" aria-label={t("Sudut pandang", "Camera view")}>
                  {VIEW_BTNS.map((b) => (
                    <button key={b.view} type="button" aria-label={t(b.label)} title={t(b.label)} aria-pressed={state.view === b.view} onClick={() => { handle.current?.view(b.view); focus(); }}>
                      <Icon name={b.icon} />
                    </button>
                  ))}
                </div>
              ) : floors.length > 1 ? (
                <div className="m3d-views m3d-floors" role="group" aria-label={t("Lantai yang ditampilkan", "Floor shown")}>
                  <button type="button" aria-pressed={floor === null} onClick={() => handle.current?.floor(null)}>{t("Semua", "All")}</button>
                  {floors.map((f, i) => <button key={f.name} type="button" aria-label={t(f.name)} title={t(f.name)} aria-pressed={floor === i} onClick={() => handle.current?.floor(i)}>{i + 1}</button>)}
                </div>
              ) : <span />}
              <div className="m3d-views">
                {canUndo && <button type="button" disabled={hold !== null} aria-label={t("Urungkan", "Undo")} title={t("Urungkan", "Undo")} onClick={() => { undo(); if (on) focus(); }}><Icon name="undo" /></button>}
                <button type="button" disabled={hold !== null} aria-label={t("Daftar benda", "Object list")} title={t("Daftar benda", "Object list")} aria-pressed={view?.at === "list"} onClick={showList}><Icon name="list" /></button>
                {tools && <button type="button" disabled={hold !== null} aria-label={t("Tambah benda", "Add object")} title={t("Tambah benda", "Add object")} aria-pressed={view?.at === "add"} onClick={showAdd}>{making.length ? <span className="spin" /> : <Icon name="plus" />}</button>}
                <button type="button" disabled={hold !== null} aria-label={t("Alat ukur", "Measure")} title={t("Alat ukur", "Measure")} aria-pressed={ruler !== null} onClick={() => { toggleRuler(); if (on) focus(); }}><Icon name="ruler" /></button>
                <button type="button" aria-label={fullLabel} title={fullLabel} onClick={() => { toggle(); if (on) focus(); }}><Icon name={full ? "shrink" : "expand"} /></button>
                {on && <button type="button" aria-label={t("Keluar tur", "Exit tour")} title={t("Keluar tur", "Exit tour")} onClick={leave}><Icon name="close" /></button>}
              </div>
            </div>
          )}
          {failed && <p className="m3d-rule m3d-fail" role="alert"><span>{t("Perubahan belum tersimpan.", "Changes are not saved.")}</span><button type="button" className="small ghost" onClick={retry}>{t("Coba lagi", "Try again")}</button></p>}
          {notice && <Toast kind={notice.kind} on={notice.at}>{t(notice.text)}</Toast>}
          {ruler && !failed && (
            <p className="m3d-rule" role="status">
              {ruler.span
                ? <><b>{fmtLen(ruler.span.total, t.lang)}</b><span>{t("mendatar", "horizontal")} {fmtLen(ruler.span.flat, t.lang)}</span><span>{t("beda tinggi", "height difference")} {fmtLen(ruler.span.rise, t.lang)}</span></>
                : ruler.points === 1 ? t("Ketuk titik kedua", "Tap the second point") : t("Ketuk titik pertama", "Tap the first point")}
            </p>
          )}
          {ready && view && catalog && (
            <BendaPanel guest={guest} catalog={catalog} view={view} back={stack.length > 1} all={all} walking={on} name={name} edits={edits} hidden={hold !== null} handle={getHandle} change={change} load={load} onHold={startHold}
              tools={tools} heights={heights} making={making} results={results} onAdd={addObject} onPhoto={make} onResize={(id, height) => resize(id, height, get(id))} onRemove={removeObject}
              onOpen={open} onAll={setAll} onClose={() => { close(); if (on) focus(); }} onBack={() => { setAll(false); setStack((s) => s.slice(0, -1)); }} />
          )}
          {hold && catalog && (
            <HoldBar catalog={catalog} id={hold.id} state={hold.state} seats={hold.seats.length} along={hold.along} handle={getHandle} onTool={focus} onEnd={(keep) => { endHold(hold.id, keep); if (on) focus(); }}
              onAlong={(along) => { setHold({ ...hold, along }); handle.current?.holdSeats(along ? hold.seats : []); }} />
          )}
          {on && (
            <>
              {state.prompt && !hold && (
                <button type="button" className="m3d-prompt" onClick={() => { handle.current?.act(); focus(); }}>
                  <kbd>E</kbd>{t(PROMPTS[state.prompt])}
                </button>
              )}
              <Stick label={t("Tuas jalan", "Walk stick")} onMove={(x, y) => handle.current?.stick(x, y)} />
              <button type="button" className="m3d-jump" aria-label={t("Lompat", "Jump")} onClick={() => handle.current?.jump()} onContextMenu={(e) => e.preventDefault()}><Icon name="jump" /></button>
            </>
          )}
          {!ready && (
            <div className="m3d-over" role="status">
              {phase.at === "idle" && (
                <>
                  <p>{t("Ukuran model ", "Model size ")}{t.bytes(bytes + extra)}.</p>
                  <button type="button" className="small" onClick={() => { setPhase({ at: "loading", pct: null }); setStarted(true); }}>{t("Buka model", "Open model")}</button>
                </>
              )}
              {phase.at === "loading" && <p>{t("Memuat", "Loading")}{phase.pct !== null ? ` ${phase.pct}%` : ""}…</p>}
              {phase.at === "error" && <p className="m3d-err">{t(phase.message)}</p>}
            </div>
          )}
        </div>
      </div>
      {ready && (
        <div className="m3d-bar">
          {guest ? (
            // Klien: tanpa kalimat petunjuk (Hans 2026-12-30). Di komputer tombol papan ketik tetap disebut, karena tidak ada tuas di layar.
            on && <span className="muted hint-key">{t("WASD berjalan · Shift berlari · Spasi melompat · E pintu atau duduk", "WASD walk · Shift run · Space jump · E door or sit")}</span>
          ) : hold ? (
            <span className="muted">
              <span className="hint-key">{t("Panah menggeser 5 cm (dengan Shift 25 cm), R memutar, Page Up dan Page Down menaikkan atau menurunkan, Enter selesai, Esc batal.", "Arrow keys nudge 5 cm (25 cm with Shift), R rotates, Page Up and Page Down raise or lower, Enter finishes, Esc cancels.")}</span>
              <span className="hint-touch">{t("Seret di luar benda untuk memutar pandangan.", "Drag outside the object to turn the view.")}</span>
            </span>
          ) : on ? (
            <span className="muted">
              <span className="hint-key">{t("WASD untuk berjalan, Shift berlari, Spasi melompat, E membuka pintu atau duduk, V mengganti pandangan. Klik benda untuk melihat detailnya, klik dua kali lantai untuk pindah ke sana.", "WASD to walk, Shift to run, Space to jump, E to open a door or sit, V to change the view. Click an object for its details, double-click the floor to move there.")}</span>
              <span className="hint-touch">{t("Geser tuas untuk berjalan (dorong penuh untuk berlari), seret layar untuk menoleh, ketuk benda untuk melihat detailnya, ketuk dua kali lantai untuk pindah ke sana.", "Slide the stick to walk (push fully to run), drag the screen to look around, tap an object for its details, double-tap the floor to move there.")}</span>
              {!state.collide && <> {t("Model ini terlalu besar untuk tabrakan dinding, jadi avatar dapat menembusnya.", "This model is too large for wall collision, so the avatar can pass through walls.")}</>}
              {state.collide && state.doors === 0 && <> {t("Pintu dapat dibuka bila komponennya bernama Pintu atau Door.", "Doors open when their component is named Pintu or Door.")}</>}
            </span>
          ) : (
            <span className="muted">{t("Seret untuk memutar, gulir untuk memperbesar, ketuk benda untuk melihat detailnya.", "Drag to rotate, scroll to zoom, tap an object for its details.")}</span>
          )}
          <span className="m3d-acts">
            {on
              ? !guest && <button type="button" className="small ghost" onClick={leave}>{t("Keluar tur", "Exit tour")}</button>
              : <button type="button" className="small" disabled={tour === "starting"} onClick={() => void enter()}><Icon name="walker" />{t("Tur 3D", "3D tour")}</button>}
            <button type="button" className="small ghost" onClick={() => { handle.current?.reset(); if (on) focus(); }}>{on ? t("Ke titik awal", "Back to start") : t("Atur ulang", "Reset")}</button>
          </span>
        </div>
      )}
    </div>
  );
}
