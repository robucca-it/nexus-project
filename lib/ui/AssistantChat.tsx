"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Icon } from "./Icon";

export type ChatLine = { id: number; role: "user" | "assistant"; author: string | null; body: string; at: string };

type Props = { projectId: number; chatId: number | null; messages: ChatLine[]; full: boolean; maxChars: number; me: string };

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

// Percakapan dengan asisten proyek. Pesan yang sudah tersimpan datang dari server (props);
// komponen ini hanya memegang giliran yang sedang berjalan, lalu meminta server memuat ulang.
export function AssistantChat({ projectId, chatId, messages, full, maxChars, me }: Props) {
  const router = useRouter();
  const [text, setText] = useState("");
  const [pending, setPending] = useState<{ question: string; answer: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const end = useRef<HTMLDivElement>(null);

  useEffect(() => {
    end.current?.scrollIntoView({ block: "end" });
  }, [messages.length, pending?.answer]);

  async function send() {
    const question = text.trim();
    if (!question || pending) return;
    setError(null);
    setPending({ question, answer: "" });
    setText("");
    let doneChat: number | null = null;
    let failed: string | null = null;
    try {
      const res = await fetch(`/projects/${projectId}/asisten/kirim`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chatId, text: question }),
      });
      if (!res.ok || !res.body) {
        failed = ((await res.json().catch(() => null)) as { error?: string } | null)?.error ?? "Asisten tidak bisa dihubungi. Coba lagi.";
      } else {
        await readEvents(res, (ev) => {
          if (ev.t === "d" && ev.v) setPending((p) => (p ? { ...p, answer: p.answer + ev.v } : p));
          else if (ev.t === "done") doneChat = ev.chatId ?? null;
          else if (ev.t === "err") failed = ev.v ?? "Asisten gagal menjawab. Coba lagi.";
        });
        // Aliran berakhir tanpa "done" atau "err": sambungan putus. Jawaban mungkin tetap tersimpan di server.
        if (doneChat === null && failed === null) failed = "Sambungan terputus sebelum jawaban selesai. Muat ulang halaman untuk melihat apakah jawabannya sudah tersimpan.";
      }
    } catch {
      failed = navigator.onLine ? "Asisten tidak bisa dihubungi. Coba lagi." : "Tidak ada koneksi internet.";
    }
    if (failed !== null) {
      // Pesan tidak tersimpan di server: kembalikan ke kolom tulis supaya tidak perlu mengetik ulang.
      setError(failed);
      setText(question);
      setPending(null);
      return;
    }
    // Muat ulang dari server (halaman memberi key baru, jadi keadaan lokal ini ikut dibuang).
    if (chatId === null && doneChat !== null) router.replace(`/projects/${projectId}/asisten?c=${doneChat}`);
    else router.refresh();
  }

  return (
    <div className="chat">
      <div className="chat-log" role="log" aria-live="polite" aria-label="Percakapan dengan asisten">
        {messages.length === 0 && !pending && (
          <div className="empty">
            <b>Mulai diskusi tentang proyek ini</b>
            <p>Mis. minta ide konsep, sudut pandang lain untuk brief, daftar pertanyaan ke klien, atau urutan langkah kerja.</p>
          </div>
        )}
        {messages.map((m) => (
          <div key={m.id} className={`msg ${m.role}`}>
            <span className="who">{m.role === "assistant" ? "Asisten" : m.author ?? "Akun terhapus"}<span className="num"> · {m.at.slice(11)}</span></span>
            <div className="body">{m.body}</div>
          </div>
        ))}
        {pending && (
          <>
            <div className="msg user"><span className="who">{me}</span><div className="body">{pending.question}</div></div>
            <div className="msg assistant" aria-busy={!pending.answer}>
              <span className="who">Asisten</span>
              <div className="body">{pending.answer || <span className="typing">Sedang berpikir<i /><i /><i /></span>}</div>
            </div>
          </>
        )}
        <div ref={end} />
      </div>
      {error && <div className="alert err" role="alert">{error}</div>}
      {full ? (
        <p className="muted chat-full">Percakapan ini sudah mencapai batas panjang. Mulai percakapan baru untuk melanjutkan.</p>
      ) : (
        <form className="chat-form" onSubmit={(e) => { e.preventDefault(); void send(); }}>
          <label className="sr" htmlFor="chat-text">Pesan untuk asisten</label>
          <textarea id="chat-text" value={text} onChange={(e) => setText(e.target.value)} rows={2} maxLength={maxChars} required disabled={!!pending}
            placeholder="Tulis pertanyaan atau minta ide"
            onKeyDown={(e) => {
              // Enter mengirim hanya di perangkat ber-mouse; di layar sentuh Enter tetap baris baru (kirim lewat tombol).
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && window.matchMedia("(hover: hover) and (pointer: fine)").matches) { e.preventDefault(); void send(); }
            }} />
          <button className="ai" disabled={!!pending || !text.trim()} aria-busy={!!pending || undefined}>
            {pending ? <span className="spin" aria-hidden="true" /> : <Icon name="sparkle" />}{pending ? "Menjawab" : "Kirim"}
          </button>
        </form>
      )}
    </div>
  );
}
