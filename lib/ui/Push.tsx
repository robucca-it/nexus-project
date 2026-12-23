"use client";

import { createContext, useContext, useEffect, useMemo, useState } from "react";
import { Icon } from "./Icon";
import { useT } from "./Lang";
import { unreadSum, useUnread } from "./ChatUnread";
import { m } from "../i18n";

// Notifikasi chat di perangkat ini (server: lib/push.ts, penerima: public/sw.js).
// "pasang" = iPhone/iPad: Apple hanya mengizinkan notifikasi untuk aplikasi yang ada di Layar Utama.
type State = "memuat" | "tidak-didukung" | "pasang" | "mati" | "nyala" | "ditolak";
type Push = { state: State; busy: boolean; error: string | null; on: () => Promise<void>; off: () => Promise<void> };

const Ctx = createContext<Push>({ state: "memuat", busy: false, error: null, on: async () => {}, off: async () => {} });

const FAILED = m("Notifikasi tidak dapat diaktifkan. Coba lagi beberapa saat lagi.", "Notifications could not be turned on. Try again shortly.");
const HIDDEN = "narta-push-hide";

const supported = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
const isApple = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Mac/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
const bytes = (key: string) => Uint8Array.from(atob(key.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
const sameKey = (a: ArrayBuffer | null, b: Uint8Array) => !a || (a.byteLength === b.length && new Uint8Array(a).every((x, i) => x === b[i]));

async function save(sub: PushSubscription, hello: boolean): Promise<void> {
  const { endpoint, keys } = sub.toJSON();
  const r = await fetch("/notifikasi", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ endpoint, keys, hello }) });
  if (!r.ok) throw new Error(((await r.json().catch(() => null)) as { error?: string } | null)?.error ?? FAILED);
}

export function PushProvider({ publicKey, children }: { publicKey: string; children: React.ReactNode }) {
  const [state, setState] = useState<State>("memuat");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Saat dibuka dan setiap kembali ke aplikasi: cocokkan dengan izin yang sebenarnya, dan daftarkan ulang langganan
  // (akun lain masuk di perangkat ini, kata sandi diganti, atau kunci server berubah).
  useEffect(() => {
    let stop = false;
    const sync = async () => {
      if (document.visibilityState !== "visible") return;
      const now = async (): Promise<State> => {
        if (!supported()) return isApple() ? "pasang" : "tidak-didukung";
        if (Notification.permission === "denied") return "ditolak";
        const reg = await navigator.serviceWorker.register("/sw.js", { updateViaCache: "none" });
        const sub = await reg.pushManager.getSubscription();
        if (Notification.permission !== "granted" || !sub) return "mati";
        if (!sameKey(sub.options.applicationServerKey, bytes(publicKey))) {
          await sub.unsubscribe();
          return "mati";
        }
        await save(sub, false).catch(() => {}); // jaringan putus sesaat: dicoba lagi saat aplikasi dibuka berikutnya
        return "nyala";
      };
      const s = await now().catch((): State => "tidak-didukung");
      if (!stop) setState(s);
    };
    void sync();
    document.addEventListener("visibilitychange", sync);
    return () => { stop = true; document.removeEventListener("visibilitychange", sync); };
  }, [publicKey]);

  // Angka di ikon aplikasi mengikuti pesan belum dibaca, dan notifikasi ruang yang sudah dibaca ditarik.
  const { rooms } = useUnread();
  const total = unreadSum(rooms);
  const waiting = Object.keys(rooms).sort().join();
  useEffect(() => {
    if ("setAppBadge" in navigator) void (total > 0 ? navigator.setAppBadge(total) : navigator.clearAppBadge()).catch(() => {});
    if (state !== "nyala") return;
    void navigator.serviceWorker.ready
      .then((reg) => reg.getNotifications())
      .then((list) => { for (const n of list) if (n.data?.room && !waiting.split(",").includes(n.data.room)) n.close(); })
      .catch(() => {});
  }, [total, waiting, state]);

  const value = useMemo<Push>(() => {
    const run = async (work: () => Promise<State>) => {
      setBusy(true);
      setError(null);
      try {
        setState(await work());
      } catch (e) {
        setError(e instanceof Error && e.message.includes("\u001e") ? e.message : FAILED); // hanya kalimat buatan kita, bukan pesan browser
      } finally {
        setBusy(false);
      }
    };
    return {
      state, busy, error,
      on: () => run(async () => {
        // Izin diminta paling dulu: Safari hanya menerimanya langsung dari sentuhan.
        const answer = await Notification.requestPermission();
        if (answer !== "granted") return answer === "denied" ? "ditolak" : "mati";
        await navigator.serviceWorker.register("/sw.js", { updateViaCache: "none" });
        const reg = await navigator.serviceWorker.ready;
        const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes(publicKey) });
        try {
          await save(sub, true);
        } catch (e) {
          await sub.unsubscribe().catch(() => {});
          throw e;
        }
        return "nyala";
      }),
      off: () => run(async () => {
        await (await (await navigator.serviceWorker.ready).pushManager.getSubscription())?.unsubscribe();
        await fetch("/notifikasi", { method: "DELETE" });
        return "mati";
      }),
    };
  }, [state, busy, error, publicKey]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

const HOW = {
  pasang: m("Buka menu Bagikan di Safari, pilih Tambah ke Layar Utama, lalu buka Back Office dari ikonnya dan aktifkan notifikasi di sana.", "Open the Share menu in Safari, choose Add to Home Screen, then open Back Office from its icon and turn on notifications there."),
  ditolak: m("Notifikasi diblokir. Izinkan Back Office di pengaturan notifikasi perangkat atau browser Anda.", "Notifications are blocked. Allow Back Office in your device or browser notification settings."),
  "tidak-didukung": m("Browser ini tidak mendukung notifikasi.", "This browser does not support notifications."),
};

/** Halaman Akun: status dan sakelar notifikasi chat di perangkat ini. */
export function PushPanel() {
  const t = useT();
  const { state, busy, error, on, off } = useContext(Ctx);
  return (
    <section className="panel" id="notifikasi" aria-label={t("Notifikasi chat", "Chat notifications")}>
      <h2>{t("Notifikasi chat", "Chat notifications")}</h2>
      {state === "nyala" && <p>{t("Aktif di perangkat ini.", "On for this device.")}</p>}
      {(state === "pasang" || state === "ditolak" || state === "tidak-didukung") && <p className="muted">{t(HOW[state])}</p>}
      {error && <div className="alert err" role="alert">{t(error)}</div>}
      {(state === "mati" || state === "nyala") && (
        <div className="actions">
          <button type="button" className={state === "nyala" ? "ghost small" : undefined} disabled={busy} aria-busy={busy || undefined} onClick={() => void (state === "nyala" ? off() : on())}>
            {state === "nyala" ? t("Nonaktifkan", "Turn off") : busy ? t("Mengaktifkan…", "Turning on…") : t("Aktifkan notifikasi", "Turn on notifications")}
          </button>
        </div>
      )}
    </section>
  );
}

/** Dashboard HP: ajakan mengaktifkan, sampai diaktifkan atau ditutup. */
export function PushCard() {
  const t = useT();
  const { state, busy, error, on } = useContext(Ctx);
  const [hidden, setHidden] = useState(false);
  if (hidden || (state !== "mati" && state !== "pasang") || localStorage.getItem(HIDDEN)) return null;
  return (
    <section className="panel push-c m-only" aria-label={t("Notifikasi chat", "Chat notifications")}>
      <i className="chip-i" style={{ "--c": "#28a745" } as React.CSSProperties}><Icon name="bell" /></i>
      <div>
        <b>{t("Notifikasi chat", "Chat notifications")}</b>
        <p className="muted">{state === "pasang" ? t(HOW.pasang) : t("Terima pesan tim meski aplikasi sedang tertutup.", "Get team messages even when the app is closed.")}</p>
        {error && <p className="overdue" role="alert">{t(error)}</p>}
        {state === "mati" && <button type="button" className="small" disabled={busy} aria-busy={busy || undefined} onClick={() => void on()}>{busy ? t("Mengaktifkan…", "Turning on…") : t("Aktifkan", "Turn on")}</button>}
      </div>
      <button type="button" className="ib" aria-label={t("Tutup", "Close")} onClick={() => { localStorage.setItem(HIDDEN, "1"); setHidden(true); }}><Icon name="close" /></button>
    </section>
  );
}
