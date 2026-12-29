// Mode pindah di penampil 3D: benda diseret di atas lantai, diputar, dinaikkan, atau digeser sedikit demi sedikit lewat
// keyboard. Barang di atasnya dan kursi yang dipilih ikut. Letaknya baru disimpan setelah pengguna menekan Selesai.
import * as THREE from "three";
import { kindOf, seatsAt } from "./benda3d.ts";
import { carry, gap, level, movable, placed, rests, tidy, type Edits, type Move } from "./edit3d.ts";
import type { Editor } from "./editor3d";
import type { Box, Inspector } from "./inspect3d";
import { pointIn } from "./stageFull.ts";

/** `move` = letak benda utama terhadap file desain. `near` = benda atau dinding terdekat; 0 cm = bersentuhan atau bertumpuk. */
export type HoldState = { move: Move | undefined; near: { id: number; cm: number } | null };
export type Mover = {
  readonly on: boolean;
  /** `seats` = kursi yang ikut. */
  start(lead: number, seats: number[], edits: Edits, tell: (s: HoldState) => void, end: (save: boolean) => void): void;
  /** Mengganti kursi yang ikut di tengah jalan. */
  seats(ids: number[]): void;
  turn(rad: number): void;
  lift(metres: number): void;
  /** Keluar dari mode pindah. Hasilnya letak baru semua benda yang tersentuh. */
  stop(): [number, Move | undefined][];
  dispose(): void;
};
type Ctx = {
  canvas: HTMLCanvasElement; camera: THREE.Camera; inspector: Inspector; editor: Editor; unit: number;
  /** Benar bila sinar sudah murah (indeks tabrakan siap), jadi boleh dihitung di setiap gambar. */
  quick(): boolean;
  changed(): void;
};

const NUDGE = 0.05, NUDGE_BIG = 0.25, TURN = Math.PI / 12;
const CLIMB = 0.25, FLOOR_CLIMB = 0.6, DROP = 1.2, TOUCHING = 0.06;
const DOWN = new THREE.Vector3(0, -1, 0), UP = new THREE.Vector3(0, 1, 0);
const isField = (el: EventTarget | null) => el instanceof HTMLElement && /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName);
const isButton = (el: EventTarget | null) => el instanceof HTMLElement && el.tagName === "BUTTON";

export function createMover({ canvas, camera, inspector, editor, unit, quick, changed }: Ctx): Mover {
  let lead = 0, on = false, chairs: number[] = [], load: number[] = [], edits: Edits = {};
  let d: Move = [0, 0, 0, 0], pivot: [number, number] = [0, 0], sink: number | null = null, stackable = new Set<number>(), touched = new Set<number>(), mates = new Set<number>();
  let tell: (s: HoldState) => void = () => {}, end: (save: boolean) => void = () => {};
  let frame = 0, told = 0;
  const seen = new Set<number>(); // semua yang pernah ikut, supaya bisa dikembalikan
  const ray = new THREE.Raycaster(), a = new THREE.Vector3(), b = new THREE.Vector3(), local = new THREE.Ray(), bounds = new THREE.Box3();

  const members = () => [lead, ...load, ...chairs];
  const now = (id: number): Move | undefined => { const base = editor.base(id); return base ? tidy(carry(base, edits[id]?.move, pivot, d)) : undefined; };
  const boxNow = (): Box | null => inspector.box(lead);
  const built = (id: number) => id > 0 && !movable(inspector.catalog, id);
  const ground = (id: number) => built(id) && kindOf(inspector.catalog, id).shape === "flat";

  // ---- berdiri di atas lantai
  const under = (box: Box, x: number, z: number): number | null => {
    const own = new Set(members()), base = box.center[1] - box.size[1] / 2;
    // Lantai yang lebih tinggi boleh dinaiki; benda lain hanya bila hampir setinggi alasnya, supaya kursi tidak naik ke bangku.
    const hit = inspector.stock.probe(a.set(x, base + FLOOR_CLIMB * unit, z), DOWN, (FLOOR_CLIMB + DROP) * unit, (id, p) => !own.has(id) && (ground(id) || p.y <= base + CLIMB * unit));
    return hit ? hit.point.y : null;
  };
  const settle = () => {
    const box = boxNow();
    if (sink === null || !box) return;
    const c = Math.cos(box.angle), s = Math.sin(box.angle), spots: [number, number][] = [[0, 0]];
    if (quick()) for (const i of [-0.4, 0.4]) for (const j of [-0.4, 0.4]) spots.push([i * box.size[0], j * box.size[2]]);
    const tops = spots.flatMap(([u, v]) => under(box, box.center[0] + u * c + v * s, box.center[2] - u * s + v * c) ?? []);
    if (tops.length) d[1] += Math.max(...tops) + sink - (box.center[1] - box.size[1] / 2);
  };

  // ---- jarak ke sekitarnya
  const nearest = (): HoldState["near"] => {
    const box = boxNow(), own = new Set(members());
    if (!box) return null;
    let best: HoldState["near"] = null;
    const take = (id: number, cm: number) => { if (!best || cm < best.cm) best = { id, cm }; };
    for (const id of stackable) {
      if (own.has(id) || mates.has(id) || touched.has(id)) continue;
      const other = inspector.box(id);
      if (other && level(box, other)) take(id, gap(box, other));
    }
    if (quick()) for (const [along, half, across] of [[0, box.size[0] / 2, box.size[2]], [Math.PI / 2, box.size[2] / 2, box.size[0]]]) for (const flip of [0, Math.PI]) for (const side of [-0.4, 0, 0.4]) {
      const way = b.set(1, 0, 0).applyAxisAngle(UP, box.angle + along + flip), from = a.set(way.z, 0, -way.x).multiplyScalar(side * across).add(local.origin.fromArray(box.center));
      const hit = inspector.stock.probe(from, way, half + 5 * unit, built);
      if (hit) take(hit.id, Math.max(0, hit.distance - half) * 100);
    }
    return best;
  };

  const show = (last: boolean) => {
    for (const id of members()) editor.move(id, now(id));
    settle();
    for (const id of members()) editor.move(id, now(id));
    inspector.mark(lead, [...load, ...chairs], undefined, true);
    changed();
    const time = performance.now();
    if (last || time - told > 120) { told = time; tell({ move: now(lead), near: nearest() }); }
  };
  const soon = () => { frame ||= requestAnimationFrame(() => { frame = 0; if (on) show(false); }); };
  const finish = () => { cancelAnimationFrame(frame); frame = 0; if (on) show(true); };

  // ---- menyeret
  let drag: { pointer: number; at: THREE.Vector3; from: Move; far: number } | null = null;
  const aim = (e: PointerEvent) => {
    const at = pointIn(canvas, e);
    camera.updateMatrixWorld();
    ray.setFromCamera(new THREE.Vector2((at.x / at.w) * 2 - 1, 1 - (at.y / at.h) * 2), camera);
    return ray.ray;
  };
  /** Titik kena pada kotak benda. Kotaknya dilebihkan sedikit supaya benda kecil dan berkaki tipis mudah dipegang. */
  const grip = (line: THREE.Ray, box: Box): THREE.Vector3 | null => {
    const slack = Math.max(0.03 * unit, line.origin.distanceTo(a.fromArray(box.center)) * 0.012);
    local.origin.copy(line.origin).sub(a).applyAxisAngle(UP, -box.angle);
    local.direction.copy(line.direction).applyAxisAngle(UP, -box.angle);
    bounds.max.fromArray(box.size).multiplyScalar(0.5).addScalar(slack);
    bounds.min.copy(bounds.max).negate();
    const hit = local.intersectBox(bounds, new THREE.Vector3());
    return hit && hit.applyAxisAngle(UP, box.angle).add(a.fromArray(box.center));
  };
  const down = (e: PointerEvent) => {
    if (!on || e.target !== canvas) return; // di luar mode pindah semua seretan milik kamera
    if (drag) return e.stopPropagation(); // jari kedua selama menyeret diabaikan
    if (e.button !== 0) return;
    const line = aim(e);
    let at: THREE.Vector3 | null = null;
    for (const id of members()) {
      const box = inspector.box(id), p = box && grip(line, box);
      if (p && (!at || p.distanceTo(line.origin) < at.distanceTo(line.origin))) at = p;
    }
    if (!at) return; // di luar bendanya: seretan memutar pandangan seperti biasa
    e.stopPropagation();
    e.preventDefault();
    canvas.focus({ preventScroll: true });
    try { canvas.setPointerCapture(e.pointerId); } catch { /* penunjuk sudah lepas */ }
    drag = { pointer: e.pointerId, at, from: [...d], far: Math.max(at.distanceTo(line.origin) * 4, 12 * unit) };
  };
  const slide = (e: PointerEvent) => {
    if (e.target !== canvas || !drag) return;
    e.stopPropagation();
    if (e.pointerId !== drag.pointer) return;
    const line = aim(e), t = (drag.at.y - line.origin.y) / line.direction.y;
    if (!(t > 0 && t < drag.far)) return; // sejajar lantai atau ke langit: tidak ada titik tujuannya
    line.at(t, a);
    d = [drag.from[0] + a.x - drag.at.x, d[1], drag.from[2] + a.z - drag.at.z, d[3]];
    soon();
  };
  const lift = (e: PointerEvent) => {
    if (!drag || e.pointerId !== drag.pointer) return;
    e.stopPropagation();
    drag = null;
    finish();
  };

  const nudge = (right: number, away: number, step: number) => {
    // Panah mengikuti arah pandang, dibulatkan ke arah sisi bendanya supaya tetap sejajar.
    const along = editor.base(lead)?.angle ?? 0, view = camera.getWorldDirection(a), quarter = Math.PI / 2;
    const facing = Math.round((Math.atan2(-view.x, -view.z) - along) / quarter) * quarter + along;
    const way = b.set(right, 0, -away).applyAxisAngle(UP, facing).multiplyScalar(step * unit);
    d = [d[0] + way.x, d[1], d[2] + way.z, d[3]];
    finish();
  };
  const turn = (rad: number) => { d = [d[0], d[1], d[2], d[3] + rad]; finish(); };
  const raise = (metres: number) => { sink = null; d = [d[0], d[1] + metres * unit, d[2], d[3]]; finish(); };
  const key = (e: KeyboardEvent) => {
    if (!on || isField(e.target) || e.altKey || e.ctrlKey || e.metaKey) return;
    const step = e.shiftKey ? NUDGE_BIG : NUDGE;
    if (e.code === "ArrowUp") nudge(0, 1, step);
    else if (e.code === "ArrowDown") nudge(0, -1, step);
    else if (e.code === "ArrowLeft") nudge(-1, 0, step);
    else if (e.code === "ArrowRight") nudge(1, 0, step);
    else if (e.code === "PageUp") raise(NUDGE);
    else if (e.code === "PageDown") raise(-NUDGE);
    else if (e.code === "KeyR") turn(e.shiftKey ? TURN : -TURN);
    else if (e.code === "Escape") end(false);
    else if (e.code === "Enter" && !isButton(e.target)) end(true);
    else return;
    e.preventDefault();
    e.stopImmediatePropagation(); // tombol yang sama di tur berarti berjalan atau membuka pintu
  };
  const stage = canvas.parentElement ?? canvas;
  stage.addEventListener("pointerdown", down, true);
  stage.addEventListener("pointermove", slide, true);
  stage.addEventListener("pointerup", lift, true);
  stage.addEventListener("pointercancel", lift, true);
  window.addEventListener("keydown", key, true);

  const join = (ids: number[]) => {
    for (const id of chairs) if (!ids.includes(id)) editor.move(id, edits[id]?.move);
    chairs = ids.filter((id) => id !== lead && !load.includes(id));
    for (const id of chairs) seen.add(id);
  };
  const stop = () => {
    cancelAnimationFrame(frame);
    frame = 0;
    drag = null;
    on = false;
    canvas.classList.remove("moving");
    const own = new Set(members());
    return [...seen].map((id): [number, Move | undefined] => [id, own.has(id) ? now(id) : edits[id]?.move]);
  };
  return {
    get on() { return on; },
    start(id, seats, current, onTell, onEnd) {
      const c = inspector.catalog, floor = c.items[id - 1].floor;
      lead = id;
      edits = current;
      tell = onTell;
      end = onEnd;
      d = [0, 0, 0, 0];
      chairs = [];
      load = [];
      seen.clear();
      seen.add(id);
      stackable = new Set(c.items.filter((it) => it.id !== id && it.floor === floor && movable(c, it.id)).map((it) => it.id));
      inspector.measure([id, ...stackable]);
      const box = boxNow();
      if (!box) return;
      pivot = [box.center[0], box.center[2]];
      load = [...stackable].filter((o) => { const other = inspector.box(o); return other !== null && rests(box, other); });
      for (const o of load) seen.add(o);
      // Kursi memang masuk ke bawah meja, begitu juga yang sudah bersentuhan di desainnya: tidak perlu diperingatkan.
      const isSeat = (o: number) => c.items[o - 1].table !== undefined;
      mates = isSeat(id) ? new Set(c.items.flatMap((it) => it.table ?? [])) : new Set(seatsAt(c, id).length ? c.items.flatMap((it) => (isSeat(it.id) ? [it.id] : [])) : []);
      touched = new Set([...stackable].filter((o) => { const other = inspector.box(o); return other !== null && level(box, other) && gap(box, other) < 1; }));
      join(seats);
      on = true;
      const base = box.center[1] - box.size[1] / 2, top = under(box, box.center[0], box.center[2]);
      sink = top !== null && Math.abs(base - top) <= TOUCHING * unit ? base - top : null;
      canvas.classList.add("moving");
      show(true);
    },
    seats(ids) { if (on) { join(ids); finish(); } },
    turn(rad) { if (on) turn(rad); },
    lift(metres) { if (on) raise(metres); },
    stop,
    dispose() {
      stop();
      stage.removeEventListener("pointerdown", down, true);
      stage.removeEventListener("pointermove", slide, true);
      stage.removeEventListener("pointerup", lift, true);
      stage.removeEventListener("pointercancel", lift, true);
      window.removeEventListener("keydown", key, true);
    },
  };
}
