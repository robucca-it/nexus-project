"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { fmtBytes } from "@/lib/util";
import { Icon } from "./Icon";
import { ActionCards, type Card } from "./ActionCards";
import { ChangeCards, type ChangeCard } from "./ChangeCards";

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
  /** Kartu usulan perubahan (menunggu persetujuan), dikelompokkan seperti `cards`. */
  changes?: Record<number, ChangeCard[]>;
  approve?: (fd: FormData) => Promise<void>;
  reject?: (fd: FormData) => Promise<void>;
  cancelChange?: (fd: FormData) => Promise<void>;
  /** Hanya di chat umum: lampirkan brief (PDF/gambar) atau tempel chat WA lalu jadikan lead. */
  lead?: { accept: string; maxFiles: number; maxFileBytes: number; maxTotalBytes: number };
};

// Tautan internal di jawaban (mis. "/leads/12") dibuat bisa diklik. Hanya jalur aplikasi sendiri.
const LINK_RE = /(\/(?:leads|projects)\/\d+(?:\/[a-z-]+)?)/g;
function withLinks(body: string) {
  return body.split(LINK_RE).map((part, i) => (i % 2 ? <Link key={i} href={part}>{part}</Link> : part));
}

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
export function AssistantChat({ chatId, projectId, brandId, messages, full, maxChars, me, placeholder, initialText, cards, run, cancel, changes, approve, reject, cancelChange, lead }: Props) {
  const router = useRouter();
  const [text, setText] = useState(initialText ?? "");
  const [pending, setPending] = useState<{ question: string; answer: string; status: string | null } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [files, setFiles] = useState<File[]>([]);
  const end = useRef<HTMLDivElement>(null);

  function pick(e: React.ChangeEvent<HTMLInputElement>) {
    if (!lead) return;
    const picked = Array.from(e.target.files ?? []);
    e.target.value = "";
    const types = lead.accept.split(",");
    const next = [...files];
    let problem: string | null = null;
    for (const f of picked) {
      if (!types.includes(f.type)) problem = `"${f.name}" bukan PDF, JPG, PNG, atau WebP.`;
      else if (f.size > lead.maxFileBytes) problem = `"${f.name}" terlalu besar (maks ${fmtBytes(lead.maxFileBytes)} per file).`;
      else if (next.length >= lead.maxFiles) problem = `Maks ${lead.maxFiles} file sekali kirim.`;
      else if (next.reduce((n, x) => n + x.size, 0) + f.size > lead.maxTotalBytes) problem = `Total file kebesaran (maks ${fmtBytes(lead.maxTotalBytes)}).`;
      else next.push(f);
    }
    setFiles(next);
    setError(problem);
  }

  async function makeLead() {
    const raw = text.trim();
    if (pending) return;
    if (files.length === 0 && raw.length < 20) {
      setError("Tempel chat WA (minimal 20 karakter) atau lampirin file brief.");
      return;
    }
    setError(null);
    const label = [raw ? (raw.length > 300 ? `${raw.slice(0, 300)}…` : raw) : null, files.length ? `Lampiran: ${files.map((f) => f.name).join(", ")}` : null].filter(Boolean).join("\n\n");
    setPending({ question: `Bikin lead\n\n${label}`, answer: "", status: files.length ? "Lagi baca file" : "Lagi baca chat" });
    const fd = new FormData();
    fd.set("raw", raw);
    if (chatId) fd.set("chat_id", String(chatId));
    for (const f of files) fd.append("files", f, f.name);
    let failed: string;
    try {
      const res = await fetch("/asisten/lead", { method: "POST", body: fd });
      const out = (await res.json().catch(() => null)) as { id?: number; chatId?: number; error?: string } | null;
      if (res.ok && out?.chatId) {
        if (chatId === null) router.replace(`/asisten?c=${out.chatId}`);
        else router.refresh();
        return;
      }
      failed = out?.error ?? "Lead-nya gagal dibuat. Coba lagi.";
    } catch {
      failed = navigator.onLine ? "Server lagi nggak bisa dihubungi. Coba lagi sebentar." : "Kamu lagi offline.";
    }
    setError(failed);
    setPending(null);
  }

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
        failed = ((await res.json().catch(() => null)) as { error?: string } | null)?.error ?? "Sora lagi nggak bisa dihubungi. Coba lagi sebentar.";
      } else {
        await readEvents(res, (ev) => {
          if (ev.t === "d" && ev.v) setPending((p) => (p ? { ...p, answer: p.answer + ev.v, status: null } : p));
          else if (ev.t === "tool") setPending((p) => (p ? { ...p, status: ev.v ?? null } : p));
          else if (ev.t === "done") doneChat = ev.chatId ?? null;
          else if (ev.t === "err") failed = ev.v ?? "Sora gagal jawab. Coba tanya lagi.";
        });
        // Aliran berakhir tanpa "done" atau "err": sambungan putus. Jawaban mungkin tetap tersimpan di server.
        if (doneChat === null && failed === null) failed = "Koneksi putus. Refresh buat cek jawabannya.";
      }
    } catch {
      failed = navigator.onLine ? "Sora lagi nggak bisa dihubungi. Coba lagi sebentar." : "Kamu lagi offline.";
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
            <span className="who">{m.role === "assistant" ? "Sora" : m.author ?? "Akun terhapus"}<span className="num"> · {m.at.slice(11)}</span></span>
            <div className="body">{m.role === "assistant" ? withLinks(m.body) : m.body}</div>
            {cards?.[m.id] && run && cancel && <ActionCards cards={cards[m.id]} run={run} cancel={cancel} />}
            {changes?.[m.id] && approve && reject && cancelChange && <ChangeCards cards={changes[m.id]} approve={approve} reject={reject} cancel={cancelChange} back="chat" />}
          </div>
        ))}
        {pending && (
          <>
            <div className="msg user"><span className="who">{me}</span><div className="body">{pending.question}</div></div>
            <div className="msg assistant" aria-busy={!pending.answer}>
              <span className="who">Sora</span>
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
          <label className="sr" htmlFor="chat-text">Pesan untuk Sora</label>
          <textarea id="chat-text" value={text} onChange={(e) => setText(e.target.value)} rows={2} maxLength={lead ? 20000 : maxChars} disabled={!!pending}
            placeholder={placeholder}
            onKeyDown={(e) => {
              // Enter mengirim hanya di perangkat ber-mouse; di layar sentuh Enter tetap baris baru (kirim lewat tombol).
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && window.matchMedia("(hover: hover) and (pointer: fine)").matches) { e.preventDefault(); void send(); }
            }} />
          <button className="ai" disabled={!!pending || !text.trim() || files.length > 0} aria-busy={!!pending || undefined}>
            {pending ? <span className="spin" aria-hidden="true" /> : <Icon name="sparkle" />}{pending ? "Lagi jawab…" : "Kirim"}
          </button>
          {lead && (
            <div className="chat-lead">
              <label className="btn ghost small" aria-disabled={!!pending || files.length >= lead.maxFiles}>
                <input type="file" multiple accept={lead.accept} onChange={pick} disabled={!!pending || files.length >= lead.maxFiles} />
                <Icon name="upload" />Lampirin brief
              </label>
              <button type="button" className="ghost small" disabled={!!pending} onClick={() => void makeLead()}>Jadikan lead</button>
              {files.length > 0 && (
                <ul className="upl-list pick">
                  {files.map((f, i) => (
                    <li key={`${f.name}:${f.size}:${i}`}>
                      <span className="upl-n" title={f.name}>{f.name}</span>
                      <span className="muted num">{fmtBytes(f.size)}</span>
                      <button type="button" className="ib" aria-label={`Lepas file: ${f.name}`} title="Lepas" disabled={!!pending} onClick={() => setFiles((xs) => xs.filter((_, k) => k !== i))}><Icon name="close" /></button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </form>
      )}
    </div>
  );
}
