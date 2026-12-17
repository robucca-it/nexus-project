"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Icon } from "./Icon";
import { ActionCards, type Card } from "./ActionCards";

export type ChatLine = { id: number; role: "user" | "assistant"; author: string | null; body: string; at: string };

type Props = {
  chatId: number | null;
  /** Konteks untuk chat baru (diabaikan server bila chatId terisi). Keduanya null = chat umum. */
  projectId: number | null;
  brandId: number | null;
  messages: ChatLine[];
  full: boolean;
  maxChars: number;
  me: string;
  placeholder: string;
  /** Isi awal kolom tulis (mis. dari tautan "Minta Asisten" di halaman). */
  initialText?: string;
  /** Kartu draf, dikelompokkan per id pesan tempat kartu ditampilkan di bawahnya. */
  cards?: Record<number, Card[]>;
  run?: (fd: FormData) => Promise<void>;
  cancel?: (fd: FormData) => Promise<void>;
};

/** Baca aliran Server-Sent Events dari respons fetch dan panggil onEvent untuk tiap data JSON. */
async function readEvents(res: Response, onEvent: (ev: { t: string; v?: string; chatId?: number }) => void) {
  const reader = res.body!.getReader();
  const dec = new TextDecoder();
  let buf = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let cut: number;
    while ((cut = buf.indexOf("\n\n")) >= 0) {
      const line = buf.slice(0, cut);
      buf = buf.slice(cut + 2);
      if (line.startsWith("data: ")) onEvent(JSON.parse(line.slice(6)));
    }
  }
}

// Percakapan dengan Asisten. Pesan yang sudah tersimpan datang dari server (props);
// komponen ini hanya memegang giliran yang sedang berjalan, lalu meminta server memuat ulang.
export function AssistantChat({ chatId, projectId, brandId, messages, full, maxChars, me, placeholder, initialText, cards, run, cancel }: Props) {
  const router = useRouter();
  const [text, setText] = useState(initialText ?? "");
  const [pending, setPending] = useState<{ question: string; answer: string; status: string | null } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const end = useRef<HTMLDivElement>(null);

  useEffect(() => {
    end.current?.scrollIntoView({ block: "end" });
  }, [messages.length, pending?.answer]);

  async function send() {
    const question = text.trim();
    if (!question || pending) return;
    setError(null);
    setPending({ question, answer: "", status: null });
    setText("");
    let doneChat: number | null = null;
    let failed: string | null = null;
    try {
      const res = await fetch("/asisten/kirim", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chatId, projectId, brandId, text: question }),
      });
      if (!res.ok || !res.body) {
        failed = ((await res.json().catch(() => null)) as { error?: string } | null)?.error ?? "Asisten lagi nggak bisa dihubungi. Coba lagi sebentar.";
      } else {
        await readEvents(res, (ev) => {
          if (ev.t === "d" && ev.v) setPending((p) => (p ? { ...p, answer: p.answer + ev.v, status: null } : p));
          else if (ev.t === "tool") setPending((p) => (p ? { ...p, status: ev.v ?? null } : p));
          else if (ev.t === "done") doneChat = ev.chatId ?? null;
          else if (ev.t === "err") failed = ev.v ?? "Asisten gagal jawab. Coba tanya lagi.";
        });
        // Aliran berakhir tanpa "done" atau "err": sambungan putus. Jawaban mungkin tetap tersimpan di server.
        if (doneChat === null && failed === null) failed = "Koneksi putus. Refresh buat cek jawabannya.";
      }
    } catch {
      failed = navigator.onLine ? "Asisten lagi nggak bisa dihubungi. Coba lagi sebentar." : "Kamu lagi offline.";
    }
    if (failed !== null) {
      // Pesan tidak tersimpan di server: kembalikan ke kolom tulis supaya tidak perlu mengetik ulang.
      setError(failed);
      setText(question);
      setPending(null);
      return;
    }
    // Muat ulang dari server (halaman memberi key baru, jadi keadaan lokal ini ikut dibuang).
    if (chatId === null && doneChat !== null) router.replace(`/asisten?c=${doneChat}`);
    else router.refresh();
  }

  return (
    <div className="chat">
      <div className="chat-log" role="log" aria-live="polite" aria-label="Chat dengan asisten">
        {messages.length === 0 && !pending && (
          <div className="empty">
            <b>Mau bahas apa?</b>
          </div>
        )}
        {messages.map((m) => (
          <div key={m.id} className={`msg ${m.role}`}>
            <span className="who">{m.role === "assistant" ? "Asisten" : m.author ?? "Akun terhapus"}<span className="num"> · {m.at.slice(11)}</span></span>
            <div className="body">{m.body}</div>
            {cards?.[m.id] && run && cancel && <ActionCards cards={cards[m.id]} run={run} cancel={cancel} />}
          </div>
        ))}
        {pending && (
          <>
            <div className="msg user"><span className="who">{me}</span><div className="body">{pending.question}</div></div>
            <div className="msg assistant" aria-busy={!pending.answer}>
              <span className="who">Asisten</span>
              <div className="body">
                {pending.answer}
                {(!pending.answer || pending.status) && <span className="typing">{pending.answer ? "\n" : ""}{pending.status ?? "Lagi mikir"}<i /><i /><i /></span>}
              </div>
            </div>
          </>
        )}
        <div ref={end} />
      </div>
      {error && <div className="alert err" role="alert">{error}</div>}
      {full ? (
        <p className="muted chat-full">Chat ini udah penuh. Lanjut di chat baru.</p>
      ) : (
        <form className="chat-form" onSubmit={(e) => { e.preventDefault(); void send(); }}>
          <label className="sr" htmlFor="chat-text">Pesan untuk asisten</label>
          <textarea id="chat-text" value={text} onChange={(e) => setText(e.target.value)} rows={2} maxLength={maxChars} required disabled={!!pending}
            placeholder={placeholder}
            onKeyDown={(e) => {
              // Enter mengirim hanya di perangkat ber-mouse; di layar sentuh Enter tetap baris baru (kirim lewat tombol).
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && window.matchMedia("(hover: hover) and (pointer: fine)").matches) { e.preventDefault(); void send(); }
            }} />
          <button className="ai" disabled={!!pending || !text.trim()} aria-busy={!!pending || undefined}>
            {pending ? <span className="spin" aria-hidden="true" /> : <Icon name="sparkle" />}{pending ? "Lagi jawab…" : "Kirim"}
          </button>
        </form>
      )}
    </div>
  );
}
