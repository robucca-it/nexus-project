"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { autoGrow } from "./autoGrow";
import { Bubble, ChatDay } from "./Bubble";
import { Icon } from "./Icon";
import { REACTIONS } from "../config";
import type { Quote, RoomState, TeamImage, TeamMessage, Unread } from "../teamChat";
import { useUnread } from "./ChatUnread";
import { ImagePreview } from "./ImagePreview";
import { MsgMenu, useHold, type MsgAction } from "./MsgMenu";
import { MsgDialog, PinBar, QuoteCard, Reactions, ReadersDialog, Ticks } from "./MsgParts";
import { useT } from "./Lang";
import { CHAT_IMAGE_TYPES, useChatImages } from "./useChatImages";
import { Toast } from "./Toast";

const FAST = 3000; // tab terlihat
const SLOW = 20000; // tab di latar belakang
const IDLE = 2 * 60_000;
const ACTIVITY = ["pointerdown", "pointermove", "keydown", "wheel", "touchmove"] as const;

// Gambar di dalam bubble. Tempatnya dipesan dari ukuran aslinya supaya log tidak melompat saat gambar selesai dimuat.
function Pictures({ images }: { images: TeamImage[] }) {
  const t = useT();
  const one = images.length === 1;
  return (
    <span className={one ? "pics" : "pics many"}>
      {images.map((g) => {
        const w = g.width ?? 240, h = g.height ?? 240;
        const width = Math.max(120, Math.round(w * Math.min(1, 320 / w, 340 / h)));
        return (
          <ImagePreview key={g.id} src={`/chat/gambar/${g.id}`} thumb={g.thumb ? `/chat/gambar/${g.id}?kecil=1` : undefined} alt={g.name || t("Gambar", "Image")}
            style={one ? { width, aspectRatio: Math.min(3, Math.max(0.4, w / h)) } : undefined} />
        );
      })}
    </span>
  );
}

// Ruang chat tim: pesan baru diambil dengan polling singkat; kirim lewat POST /chat/pesan.
export function TeamChat({ room, roomLabel, initial, state, maxChars, canAttach }: { room: string; roomLabel: string; initial: TeamMessage[]; state: RoomState; maxChars: number; canAttach: boolean }) {
  const t = useT();
  const [messages, setMessages] = useState(initial);
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ id: number; anchor: HTMLElement; touch: boolean; react: boolean } | null>(null);
  const [replyId, setReplyId] = useState<number | null>(null);
  const [panel, setPanel] = useState<{ id: number; kind: "info" | "reaksi" } | null>(null);
  const [pins, setPins] = useState(state.pins);
  const [read, setRead] = useState(state.read); // pesan sampai id ini sudah dibaca semua anggota lain
  const [recalling, setRecalling] = useState(0);
  const pics = useChatImages(room);
  const { setRooms } = useUnread();
  const log = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  const lastId = useRef(initial.length ? initial[initial.length - 1].id : 0);
  const firstId = useRef(initial[0]?.id ?? 0); // 0 = ruangnya masih kosong saat dibuka
  const rev = useRef(state.rev);
  const goal = useRef(0); // pesan lama yang akan dituju begitu termuat
  const stick = useRef(true); // ikut turun hanya bila pembaca memang di dasar log

  const merge = useCallback((incoming: TeamMessage[]) => {
    if (!incoming.length) return;
    setMessages((cur) => {
      const seen = new Set(cur.map((m) => m.id));
      const add = incoming.filter((m) => !seen.has(m.id));
      return add.length ? [...cur, ...add].sort((a, b) => a.id - b.id) : cur;
    });
  }, []);

  // Pesan yang berubah (ditarik, diberi reaksi, disematkan) diganti di layar yang sudah menampilkannya.
  const replace = useCallback((changed: TeamMessage[]) => {
    if (!changed.length) return;
    const byId = new Map(changed.map((m) => [m.id, m]));
    setMessages((cur) => cur.map((m) => byId.get(m.id) ?? m));
  }, []);

  const show = (el: Element) => {
    el.scrollIntoView({ block: "center" });
    el.querySelector(".body")?.animate([{ boxShadow: "0 0 0 4px var(--link)" }, { boxShadow: "0 0 0 4px transparent" }], { duration: 1600, easing: "ease-in" });
  };

  useEffect(() => { if (replyId !== null) box.current?.focus(); }, [replyId]);

  useLayoutEffect(() => autoGrow(box.current), [text]);

  useLayoutEffect(() => {
    const el = log.current;
    if (!el) return;
    const target = goal.current ? document.getElementById(`pesan-${goal.current}`) : null;
    if (target) {
      goal.current = 0;
      show(target);
    } else if (stick.current) el.scrollTop = el.scrollHeight;
  }, [messages]);

  // Papan ketik, baris gambar pilihan, dan kotak tulis yang meninggi mengecilkan log: tetap di dasar.
  useEffect(() => {
    const el = log.current;
    if (!el) return;
    const seen = new ResizeObserver(() => { if (stick.current) el.scrollTop = el.scrollHeight; });
    seen.observe(el);
    return () => seen.disconnect();
  }, []);

  useEffect(() => {
    let stop = false;
    let timer: ReturnType<typeof setTimeout>;
    // "Sedang di sini" = jendela aktif dan baru disentuh; tab yang ditinggal terbuka tidak menahan notifikasi di HP.
    let active = Date.now();
    const touch = () => { active = Date.now(); };
    const tick = async () => {
      try {
        // Hanya ditandai sudah dibaca bila tab ini memang sedang dilihat.
        const seen = document.visibilityState === "visible" ? (document.hasFocus() && Date.now() - active < IDLE ? "&seen=1&here=1" : "&seen=1") : "";
        const r = await fetch(`/chat/pesan?r=${encodeURIComponent(room)}&after=${lastId.current}&from=${firstId.current}&rev=${rev.current}${seen}`, { cache: "no-store" });
        if (r.ok && !stop) {
          const j = (await r.json()) as { messages: TeamMessage[]; changed: TeamMessage[]; unread: Unread } & RoomState;
          merge(j.messages);
          // Hanya maju lewat polling: id pesan sendiri bisa melompati pesan rekan yang belum sempat diambil.
          lastId.current = Math.max(lastId.current, ...j.messages.map((m) => m.id));
          replace(j.changed);
          rev.current = j.rev;
          setPins((cur) => (JSON.stringify(cur) === JSON.stringify(j.pins) ? cur : j.pins));
          setRead(j.read);
          setRooms(j.unread);
        }
      } catch {
        // Jaringan putus sesaat: coba lagi di putaran berikutnya.
      }
      if (!stop) timer = setTimeout(tick, document.visibilityState === "visible" ? FAST : SLOW);
    };
    const wake = () => { if (document.visibilityState === "visible") { touch(); clearTimeout(timer); void tick(); } };
    void tick(); // langsung: pesan yang baru dibuka segera hilang dari angka belum dibaca
    document.addEventListener("visibilitychange", wake);
    for (const e of ACTIVITY) addEventListener(e, touch, { passive: true });
    return () => {
      stop = true;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", wake);
      for (const e of ACTIVITY) removeEventListener(e, touch);
    };
  }, [room, merge, replace, setRooms]);

  // Gambar yang gagal harus dilepas dulu, supaya tidak hilang diam-diam dari pesan.
  const ready = !sending && !pics.busy && !pics.items.some((i) => i.state === "gagal") && (text.trim() !== "" || pics.items.length > 0);

  const send = async () => {
    const body = text.trim();
    const images = pics.items.flatMap((i) => (i.state === "siap" && i.id ? [i.id] : []));
    if (!ready) return;
    setSending(true);
    setError(null);
    try {
      const r = await fetch("/chat/pesan", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ r: room, text: body, images, reply: reply?.id ?? null }) });
      const j = (await r.json().catch(() => null)) as { message?: TeamMessage; error?: string } | null;
      if (!r.ok || !j?.message) throw new Error(j?.error ?? t("Pesan gagal terkirim. Silakan coba lagi.", "The message could not be sent. Please try again."));
      stick.current = true;
      merge([j.message]);
      setText("");
      setReplyId(null);
      pics.sent(images);
    } catch (e) {
      setError(e instanceof Error && e.message !== "Failed to fetch" ? e.message : t("Tidak dapat terhubung ke server. Coba lagi beberapa saat lagi.", "Could not connect to the server. Try again shortly."));
    } finally {
      setSending(false);
    }
  };

  const recall = async (id: number) => {
    if (!window.confirm(t("Tarik pesan ini? Isi dan gambarnya dihapus untuk semua anggota ruang dan tidak dapat dikembalikan.", "Unsend this message? Its text and images are deleted for everyone in the room and cannot be restored."))) return;
    setRecalling(id);
    setError(null);
    try {
      const r = await fetch(`/chat/pesan?id=${id}`, { method: "DELETE" });
      const j = (await r.json().catch(() => null)) as { message?: TeamMessage; error?: string } | null;
      if (r.ok && j?.message) replace([j.message]);
      else setError(j?.error ?? t("Pesan gagal ditarik. Silakan coba lagi.", "The message could not be unsent. Please try again."));
    } catch {
      setError(t("Tidak dapat terhubung ke server. Coba lagi beberapa saat lagi.", "Could not connect to the server. Try again shortly."));
    } finally {
      setRecalling(0);
    }
  };

  const copy = async (body: string) => {
    try {
      await navigator.clipboard.writeText(body);
    } catch {
      setError(t("Pesan gagal disalin. Silakan coba lagi.", "The message could not be copied. Please try again."));
    }
  };

  const change = async (what: { id: number; emoji: string | null } | { id: number; pin: boolean }) => {
    setError(null);
    try {
      const r = await fetch("/chat/pesan", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(what) });
      const j = (await r.json().catch(() => null)) as { message?: TeamMessage; pins?: Quote[]; error?: string } | null;
      if (r.ok && j?.message && j.pins) {
        replace([j.message]);
        setPins(j.pins);
      } else setError(j?.error ?? t("Perubahan gagal disimpan. Silakan coba lagi.", "The change could not be saved. Please try again."));
    } catch {
      setError(t("Tidak dapat terhubung ke server. Coba lagi beberapa saat lagi.", "Could not connect to the server. Try again shortly."));
    }
  };

  // Lompat ke pesan yang dibalas atau disematkan; pesan lama yang belum ada di layar diambil dulu.
  const jump = async (id: number) => {
    stick.current = false;
    const el = document.getElementById(`pesan-${id}`);
    if (el) return show(el);
    try {
      const r = await fetch(`/chat/pesan?r=${encodeURIComponent(room)}&back=${id}&from=${firstId.current}`, { cache: "no-store" });
      const j = (await r.json().catch(() => null)) as { messages?: TeamMessage[] } | null;
      if (!j?.messages?.length) return setError(t("Pesan itu tidak dapat dibuka.", "That message could not be opened."));
      goal.current = id;
      firstId.current = j.messages[0].id;
      merge(j.messages);
    } catch {
      setError(t("Tidak dapat terhubung ke server. Coba lagi beberapa saat lagi.", "Could not connect to the server. Try again shortly."));
    }
  };

  const reply = messages.find((m) => m.id === replyId && !m.recalled);

  // Kosong = pesannya tidak punya menu (sudah atau sedang ditarik). Dengan sentuhan, reaksi tampil langsung di atas menu.
  const canAct = (m: TeamMessage) => !m.recalled && recalling !== m.id;
  const actionsFor = (m: TeamMessage, anchor: HTMLElement, touch: boolean): MsgAction[] => [
    { label: t("Balas", "Reply"), run: () => setReplyId(m.id) },
    ...(touch ? [] : [{ label: t("Reaksi", "React"), run: () => openMenu(anchor, false, true) }]),
    { label: m.pinned ? t("Lepas sematan", "Unpin") : t("Sematkan", "Pin"), run: () => void change({ id: m.id, pin: !m.pinned }) },
    ...(m.body ? [{ label: t("Salin", "Copy"), run: () => void copy(m.body) }] : []),
    ...(m.mine ? [{ label: t("Info", "Info"), run: () => setPanel({ id: m.id, kind: "info" }) }, { label: t("Tarik pesan", "Unsend"), run: () => void recall(m.id), split: true }] : []),
  ];
  const closeMenu = useCallback(() => setMenu(null), []);
  const openMenu = (anchor: HTMLElement, touch: boolean, react = false) => setMenu({ id: Number(anchor.id.slice("pesan-".length)), anchor, touch, react });
  const hold = useHold((msg) => openMenu(msg, true));
  const picked = menu && messages.find((m) => m.id === menu.id && canAct(m));
  const opened = panel && messages.find((m) => m.id === panel.id && !m.recalled);
  const mineOn = (m: TeamMessage) => m.reactions.find((x) => x.mine)?.emoji ?? null;
  const react = (m: TeamMessage, emoji: string) => void change({ id: m.id, emoji: mineOn(m) === emoji ? null : emoji });

  let prev: TeamMessage | null = null;
  return (
    <div className="chat">
      {pins.length > 0 && <PinBar pins={pins} onOpen={(id) => void jump(id)} />}
      <div className="chat-log" ref={log} role="log" aria-live="polite" aria-label={t(`Pesan di ${roomLabel}`, `Messages in ${roomLabel}`)}
        {...hold}
        onScroll={(e) => { const el = e.currentTarget; stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60; }}>
        {messages.length === 0 ? <div className="empty muted">{t("Belum ada pesan.", "No messages yet.")}</div> : messages.map((m) => {
          const newDay = m.day !== prev?.day;
          // Seperti aplikasi pesan: pesan berurutan dari orang yang sama digabung; nama hanya di pesan pertama, foto dan ekor di pesan terakhir.
          const first = newDay || m.authorId !== prev?.authorId || m.authorId === null;
          prev = m;
          return [
            newDay ? <ChatDay key={`d${m.day}`}>{t.day(m.day)}</ChatDay> : null,
            <Bubble key={m.id} id={`pesan-${m.id}`} name={m.author ?? t("Akun dihapus", "Deleted account")} photo={m.photo} mine={m.mine} first={first}
              media={m.images.length > 0 && <Pictures images={m.images} />} time={m.time} dateTime={`${m.day}T${m.time}`}
              text={m.recalled ? <i className="gone">{m.mine ? t("Anda menarik pesan ini", "You unsent this message") : t("Pesan ini ditarik", "This message was unsent")}</i> : m.body}
              busy={recalling === m.id}
              quote={m.reply && <QuoteCard q={m.reply} onOpen={() => void jump(m.reply!.id)} />}
              tag={m.pinned && <Icon name="pin" />} stamp={m.mine && !m.recalled && <Ticks read={m.id <= read} />}
              foot={canAct(m) && (
                <>
                  {m.reactions.length > 0 && <Reactions list={m.reactions} onOpen={() => setPanel({ id: m.id, kind: "reaksi" })} />}
                  <button type="button" className={menu?.id === m.id && !menu.react ? "msg-more on" : "msg-more"} aria-haspopup="menu" aria-expanded={menu?.id === m.id && !menu.react}
                    onClick={(e) => openMenu(e.currentTarget.closest<HTMLElement>(".msg")!, false)} aria-label={t(`Pilihan pesan pukul ${m.time.replace(":", ".")}`, `Options for message from ${m.time}`)}>
                    <Icon name="chevron" />
                  </button>
                  <button type="button" className={menu?.id === m.id && menu.react ? "msg-emo on" : "msg-emo"} aria-haspopup="menu" aria-expanded={menu?.id === m.id && menu.react}
                    onClick={(e) => openMenu(e.currentTarget.closest<HTMLElement>(".msg")!, false, true)} aria-label={t(`Beri reaksi pada pesan pukul ${m.time.replace(":", ".")}`, `React to message from ${m.time}`)}>
                    <Icon name="smile" />
                  </button>
                </>
              )} />,
          ];
        })}
      </div>
      {menu && picked && (
        <MsgMenu key={`${menu.id}-${menu.react}`} anchor={menu.anchor} touch={menu.touch} start={menu.react && !picked.mine} label={t("Pilihan pesan", "Message options")} onClose={closeMenu}
          actions={menu.react ? [] : actionsFor(picked, menu.anchor, menu.touch)}
          emoji={menu.react || menu.touch ? { list: REACTIONS, mine: mineOn(picked), pick: (e) => react(picked, e) } : undefined} />
      )}
      {panel?.kind === "info" && opened && <ReadersDialog id={opened.id} onClose={() => setPanel(null)} />}
      {panel?.kind === "reaksi" && opened && opened.reactions.length > 0 && (
        <MsgDialog title={t("Reaksi", "Reactions")} onClose={() => setPanel(null)}>
          <ul>
            {opened.reactions.map((r, i) => (
              <li key={i}><span className="rx-e">{r.emoji}</span><span>{r.mine ? t("Anda", "You") : r.name}</span>
                {r.mine && <button type="button" className="ghost small" onClick={() => { setPanel(null); void change({ id: opened.id, emoji: null }); }}>{t("Hapus", "Remove")}</button>}</li>
            ))}
          </ul>
        </MsgDialog>
      )}
      {(error ?? pics.problem) && <Toast on={error ?? pics.problem} onClose={() => setError(null)}>{t(error ?? pics.problem ?? "")}</Toast>}
      {pics.items.length > 0 && (
        <ul className="tc-pics" aria-label={t("Gambar yang akan dikirim", "Images to send")}>
          {pics.items.map((i) => (
            <li key={i.key} className={i.state === "gagal" ? "err" : undefined} title={i.state === "gagal" ? undefined : i.name}>
              {/* eslint-disable-next-line @next/next/no-img-element -- pratinjau lokal (object URL) */}
              {i.preview && <img src={i.preview} alt={i.name} />}
              {i.state === "unggah" && <span className="tc-pct num" role="progressbar" aria-valuenow={i.pct} aria-valuemin={0} aria-valuemax={100} aria-label={t(`Mengunggah ${i.name}`, `Uploading ${i.name}`)}>{i.pct}%</span>}
              {i.state === "gagal" && <span className="tc-err" role="alert">{t(i.error ?? "")}</span>}
              <button type="button" onClick={() => pics.remove(i.key)} aria-label={t(`Lepas gambar: ${i.name}`, `Remove image: ${i.name}`)} title={t("Lepas", "Remove")}><Icon name="close" /></button>
            </li>
          ))}
        </ul>
      )}
      {reply && (
        <div className="rbar">
          <QuoteCard q={{ id: reply.id, author: reply.author, mine: reply.mine, body: reply.body, image: reply.images[0] ?? null, recalled: false }} />
          <button type="button" className="ib" onClick={() => setReplyId(null)} aria-label={t("Batal membalas", "Cancel reply")}><Icon name="close" /></button>
        </div>
      )}
      <form className={canAttach ? "chat-form att" : "chat-form"} onSubmit={(e) => { e.preventDefault(); void send(); }}>
        {canAttach && (
          <label className="icsel batt-btn" title={t("Kirim gambar", "Send images")}>
            <Icon name="photo" />
            <input type="file" multiple accept={CHAT_IMAGE_TYPES} aria-label={t("Kirim gambar", "Send images")}
              onChange={(e) => { const files = Array.from(e.target.files ?? []); e.target.value = ""; pics.add(files); }} />
          </label>
        )}
        <label className="sr" htmlFor="team-text">{t("Pesan untuk ", "Message ")}{roomLabel}</label>
        <textarea id="team-text" ref={box} rows={1} value={text} maxLength={maxChars} placeholder={t("Tulis pesan…", "Write a message…")}
          onChange={(e) => setText(e.target.value)}
          onPaste={(e) => {
            // Tangkapan layar yang ditempel. Salinan dari Word/Excel juga membawa gambar, tetapi yang dimaksud teksnya.
            const files = Array.from(e.clipboardData.files);
            if (!canAttach || files.length === 0 || e.clipboardData.types.includes("text/plain")) return;
            e.preventDefault();
            pics.add(files);
          }}
          onKeyDown={(e) => { if (e.key === "Escape" && reply) { e.preventDefault(); setReplyId(null); } if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send(); } }} />
        <button disabled={!ready} aria-busy={sending || undefined}>
          {sending ? <span className="spin" aria-hidden="true" /> : <Icon name="arrowRight" />}<span className="sl">{t("Kirim", "Send")}</span>
        </button>
      </form>
    </div>
  );
}
