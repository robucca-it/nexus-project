"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Avatar, colorOf } from "./Avatar";
import { Icon } from "./Icon";
import type { TeamMessage } from "../teamChat";

const FAST = 3000; // tab terlihat
const SLOW = 20000; // tab di latar belakang

function dayLabel(day: string): string {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("id-ID", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
}

// Ruang chat tim: pesan baru diambil dengan polling singkat; kirim lewat POST /chat/pesan.
export function TeamChat({ room, roomLabel, initial, maxChars }: { room: string; roomLabel: string; initial: TeamMessage[]; maxChars: number }) {
  const [messages, setMessages] = useState(initial);
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const log = useRef<HTMLDivElement>(null);
  const lastId = useRef(initial.length ? initial[initial.length - 1].id : 0);
  const stick = useRef(true); // ikut turun hanya bila pembaca memang di dasar log

  const merge = useCallback((incoming: TeamMessage[]) => {
    if (!incoming.length) return;
    setMessages((cur) => {
      const seen = new Set(cur.map((m) => m.id));
      const add = incoming.filter((m) => !seen.has(m.id));
      return add.length ? [...cur, ...add].sort((a, b) => a.id - b.id) : cur;
    });
    lastId.current = Math.max(lastId.current, ...incoming.map((m) => m.id));
  }, []);

  useLayoutEffect(() => {
    const el = log.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [messages]);

  useEffect(() => {
    let stop = false;
    let timer: ReturnType<typeof setTimeout>;
    const tick = async () => {
      try {
        const r = await fetch(`/chat/pesan?r=${encodeURIComponent(room)}&after=${lastId.current}`, { cache: "no-store" });
        if (r.ok) merge(((await r.json()) as { messages: TeamMessage[] }).messages);
      } catch {
        // Jaringan putus sesaat: coba lagi di putaran berikutnya.
      }
      if (!stop) timer = setTimeout(tick, document.visibilityState === "visible" ? FAST : SLOW);
    };
    const wake = () => { if (document.visibilityState === "visible") { clearTimeout(timer); void tick(); } };
    timer = setTimeout(tick, FAST);
    document.addEventListener("visibilitychange", wake);
    return () => { stop = true; clearTimeout(timer); document.removeEventListener("visibilitychange", wake); };
  }, [room, merge]);

  const send = async () => {
    const body = text.trim();
    if (!body || sending) return;
    setSending(true);
    setError(null);
    try {
      const r = await fetch("/chat/pesan", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ r: room, text: body }) });
      const j = (await r.json().catch(() => null)) as { message?: TeamMessage; error?: string } | null;
      if (!r.ok || !j?.message) throw new Error(j?.error ?? "Pesannya gagal terkirim. Coba kirim lagi.");
      stick.current = true;
      merge([j.message]);
      setText("");
    } catch (e) {
      setError(e instanceof Error && e.message !== "Failed to fetch" ? e.message : "Nggak bisa nyambung ke server. Coba lagi sebentar.");
    } finally {
      setSending(false);
    }
  };

  let prev: TeamMessage | null = null;
  return (
    <div className="chat">
      <div className="chat-log" ref={log} role="log" aria-live="polite" aria-label={`Pesan di ${roomLabel}`}
        onScroll={(e) => { const el = e.currentTarget; stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60; }}>
        {messages.length === 0 ? <div className="empty muted">Belum ada chat di sini.</div> : messages.map((m) => {
          const newDay = m.day !== prev?.day;
          // Seperti aplikasi pesan: pesan berurutan dari orang yang sama digabung; nama, foto, dan ekor hanya di pesan pertama.
          const first = newDay || m.authorId !== prev?.authorId || m.authorId === null;
          prev = m;
          const name = m.author ?? "Akun terhapus";
          return [
            newDay ? <div className="chat-day" key={`d${m.day}`}><span>{dayLabel(m.day)}</span></div> : null,
            <div key={m.id} className={`msg tmsg ${m.mine ? "user" : "assistant"}${first ? " first" : ""}`}>
              {!m.mine && (first ? <Avatar name={name} photo={m.photo} /> : <span className="av-gap" aria-hidden="true" />)}
              <div className="body">
                {!m.mine && first && <span className="who" style={{ "--c": colorOf(name) } as React.CSSProperties}>{name}</span>}
                <span className="txt">{m.body}</span>
                <span className="tm-gap" aria-hidden="true" />
                <time className="tm num" dateTime={`${m.day}T${m.time}`}>{m.time}</time>
              </div>
            </div>,
          ];
        })}
      </div>
      {error && <div className="alert err" role="alert">{error}</div>}
      <form className="chat-form" onSubmit={(e) => { e.preventDefault(); void send(); }}>
        <label className="sr" htmlFor="team-text">Pesan untuk {roomLabel}</label>
        <textarea id="team-text" value={text} maxLength={maxChars} placeholder="Tulis pesan…"
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send(); } }} />
        <button disabled={sending || !text.trim()} aria-busy={sending || undefined}>
          {sending ? <span className="spin" aria-hidden="true" /> : <Icon name="arrowRight" />}<span className="sl">Kirim</span>
        </button>
      </form>
    </div>
  );
}
