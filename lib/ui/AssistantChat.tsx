"use client";

import { Fragment, useEffect, useLayoutEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { autoGrow } from "./autoGrow";
import { Bubble, ChatDay } from "./Bubble";
import { Icon } from "./Icon";
import { ActionCards, type Card } from "./ActionCards";
import { ChangeCards, type ChangeCard } from "./ChangeCards";
import { PdfCards, type PdfCard } from "./PdfCards";
import { SketchCards, type SketchCard } from "./SketchCards";
import { PickedFiles } from "./PickedFiles";
import { addFiles, type FileLimits } from "./pickFiles";
import { useT } from "./Lang";

export type ChatLine = { id: number; role: "user" | "assistant"; author: string | null; photo: string | null; mine: boolean; body: string; day: string; time: string };

type Props = {
  chatId: number | null;
  /** Konteks untuk chat baru (diabaikan server bila chatId terisi). Keduanya null = chat umum. */
  projectId: number | null;
  brandId: number | null;
  messages: ChatLine[];
  full: boolean;
  maxChars: number;
  placeholder: string;
  /** Isi awal kolom tulis (mis. dari tautan "Minta Asisten" di halaman). */
  initialText?: string;
  /** Kartu draf, dikelompokkan per id pesan tempat kartu ditampilkan di bawahnya. */
  cards?: Record<number, Card[]>;
  run?: (fd: FormData) => Promise<void>;
  cancel?: (fd: FormData) => Promise<void>;
  /** PDF buatan Sora, dikelompokkan seperti `cards`. */
  pdfs?: Record<number, PdfCard[]>;
  sketches?: Record<number, SketchCard[]>;
  /** Kartu usulan perubahan (menunggu persetujuan), dikelompokkan seperti `cards`. */
  changes?: Record<number, ChangeCard[]>;
  approve?: (fd: FormData) => Promise<void>;
  reject?: (fd: FormData) => Promise<void>;
  cancelChange?: (fd: FormData) => Promise<void>;
  /** Batas lampiran (PDF/gambar) yang dibaca Sora. */
  limits: FileLimits;
  /** Hanya di chat umum: jadikan chat WA yang ditempel atau brief terlampir sebuah lead. */
  lead?: boolean;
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
export function AssistantChat({ chatId, projectId, brandId, messages, full, maxChars, placeholder, initialText, cards, run, cancel, pdfs, sketches, changes, approve, reject, cancelChange, limits, lead }: Props) {
  const t = useT();
  const router = useRouter();
  const [text, setText] = useState(initialText ?? "");
  const [pending, setPending] = useState<{ question: string; answer: string; status: string | null } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [files, setFiles] = useState<File[]>([]);
  const end = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLTextAreaElement>(null);

  useLayoutEffect(() => autoGrow(box.current), [text]);

  function pick(e: React.ChangeEvent<HTMLInputElement>) {
    const r = addFiles(files, Array.from(e.target.files ?? []), limits);
    e.target.value = "";
    setFiles(r.files);
    setError(r.problem);
  }

  async function makeLead() {
    const raw = text.trim();
    if (pending) return;
    if (files.length === 0 && raw.length < 20) {
      setError(t("Tempel percakapan WhatsApp (minimal 20 karakter) atau lampirkan file brief.", "Paste a WhatsApp conversation (at least 20 characters) or attach a brief file."));
      return;
    }
    setError(null);
    const label = [raw ? (raw.length > 300 ? `${raw.slice(0, 300)}…` : raw) : null, files.length ? t(`Lampiran: ${files.map((f) => f.name).join(", ")}`, `Attachments: ${files.map((f) => f.name).join(", ")}`) : null].filter(Boolean).join("\n\n");
    setPending({ question: t(`Buat prospek\n\n${label}`, `Create lead\n\n${label}`), answer: "", status: files.length ? t("Membaca file", "Reading files") : t("Membaca percakapan", "Reading conversation") });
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
      failed = out?.error ?? t("Prospek gagal dibuat. Silakan coba lagi.", "The lead could not be created. Please try again.");
    } catch {
      failed = navigator.onLine ? t("Server tidak dapat dihubungi. Coba lagi beberapa saat lagi.", "The server is unavailable. Try again shortly.") : t("Anda sedang luring.", "You are offline.");
    }
    setError(failed);
    setPending(null);
  }

  useEffect(() => {
    end.current?.scrollIntoView({ block: "end" });
  }, [messages.length, pending?.answer]);

  async function send() {
    const question = text.trim();
    const sent = files;
    if ((!question && !sent.length) || pending) return;
    setError(null);
    const label = sent.length ? t(`Lampiran: ${sent.map((f) => f.name).join(", ")}`, `Attachments: ${sent.map((f) => f.name).join(", ")}`) : null;
    setPending({ question: [question, label].filter(Boolean).join("\n\n"), answer: "", status: sent.length ? t("Membaca file", "Reading files") : null });
    setText("");
    setFiles([]);
    let doneChat: number | null = null;
    let failed: string | null = null;
    try {
      const data = JSON.stringify({ chatId, projectId, brandId, text: question });
      const fd = new FormData();
      fd.set("data", data);
      for (const f of sent) fd.append("files", f, f.name);
      const res = await fetch("/asisten/kirim", sent.length ? { method: "POST", body: fd } : { method: "POST", headers: { "Content-Type": "application/json" }, body: data });
      if (!res.ok || !res.body) {
        failed = ((await res.json().catch(() => null)) as { error?: string } | null)?.error ?? t("Sora tidak dapat dihubungi. Coba lagi beberapa saat lagi.", "Sora is unavailable. Try again shortly.");
      } else {
        await readEvents(res, (ev) => {
          if (ev.t === "d" && ev.v) setPending((p) => (p ? { ...p, answer: p.answer + ev.v, status: null } : p));
          else if (ev.t === "tool") setPending((p) => (p ? { ...p, status: ev.v ? t(ev.v) : null } : p));
          else if (ev.t === "done") doneChat = ev.chatId ?? null;
          else if (ev.t === "err") failed = ev.v ?? t("Sora gagal menjawab. Silakan coba lagi.", "Sora could not respond. Please try again.");
        });
        // Aliran berakhir tanpa "done" atau "err": sambungan putus. Jawaban mungkin tetap tersimpan di server.
        if (doneChat === null && failed === null) failed = t("Koneksi terputus. Muat ulang halaman untuk melihat jawaban.", "The connection was lost. Reload the page to see the response.");
      }
    } catch {
      failed = navigator.onLine ? t("Sora tidak dapat dihubungi. Coba lagi beberapa saat lagi.", "Sora is unavailable. Try again shortly.") : t("Anda sedang luring.", "You are offline.");
    }
    if (failed !== null) {
      // Pesan tidak tersimpan di server: kembalikan ke kolom tulis supaya tidak perlu mengetik ulang.
      setError(failed);
      setText(question);
      setFiles(sent);
      setPending(null);
      return;
    }
    // Muat ulang dari server (halaman memberi key baru, jadi keadaan lokal ini ikut dibuang).
    if (chatId === null && doneChat !== null) router.replace(`/asisten?c=${doneChat}`);
    else router.refresh();
  }

  return (
    <div className="chat">
      <div className="chat-log" role="log" aria-live="polite" aria-label={t("Percakapan dengan Sora", "Conversation with Sora")}>
        {messages.length === 0 && !pending && (
          <div className="empty">
            <b>{t("Apa yang ingin Anda bahas?", "How can Sora help?")}</b>
          </div>
        )}
        {messages.map((m, i) => {
          const prev = messages[i - 1];
          const newDay = m.day !== prev?.day;
          return (
            <Fragment key={m.id}>
              {newDay && <ChatDay>{t.day(m.day)}</ChatDay>}
              <Bubble name={m.role === "assistant" ? "Sora" : m.author ?? t("Akun dihapus", "Deleted account")} ai={m.role === "assistant"} photo={m.photo} mine={m.mine}
                first={newDay || m.role !== prev?.role || m.author === null || m.author !== prev.author} text={m.role === "assistant" ? withLinks(m.body) : m.body} time={m.time} dateTime={`${m.day}T${m.time}`} />
              {(sketches?.[m.id] || pdfs?.[m.id] || cards?.[m.id] || changes?.[m.id]) && (
                <div className="msg tmsg assistant under">
                  <span className="av-gap" aria-hidden="true" />
                  <div className="under-c">
                    {sketches?.[m.id] && <SketchCards cards={sketches[m.id]} />}
                    {pdfs?.[m.id] && <PdfCards cards={pdfs[m.id]} />}
                    {cards?.[m.id] && run && cancel && <ActionCards cards={cards[m.id]} run={run} cancel={cancel} />}
                    {changes?.[m.id] && approve && reject && cancelChange && <ChangeCards cards={changes[m.id]} approve={approve} reject={reject} cancel={cancelChange} back="chat" />}
                  </div>
                </div>
              )}
            </Fragment>
          );
        })}
        {pending && (
          <>
            <Bubble name="" mine text={pending.question} />
            <Bubble name="Sora" ai busy={!pending.answer} text={
              <>
                {pending.answer}
                {(!pending.answer || pending.status) && <span className="typing">{pending.answer ? "\n" : ""}{pending.status ?? t("Sedang berpikir", "Thinking")}<i /><i /><i /></span>}
              </>
            } />
          </>
        )}
        <div ref={end} />
      </div>
      {error && <div className="alert err" role="alert">{t(error)}</div>}
      {full ? (
        <p className="muted chat-full">{t("Percakapan ini telah mencapai batas. Lanjutkan di percakapan baru.", "This conversation has reached its limit. Continue in a new one.")}</p>
      ) : (
        <form className="chat-form bar" onSubmit={(e) => { e.preventDefault(); void send(); }}>
          {files.length > 0 && <PickedFiles files={files} disabled={!!pending} onRemove={(i) => setFiles((xs) => xs.filter((_, k) => k !== i))} />}
          <label className="icsel batt-btn" title={t("Lampirkan file (PDF atau gambar)", "Attach files (PDF or images)")} aria-disabled={!!pending || files.length >= limits.maxFiles}>
            <Icon name="upload" />
            <input type="file" multiple accept={limits.accept} onChange={pick} disabled={!!pending || files.length >= limits.maxFiles} aria-label={t("Lampirkan file (PDF atau gambar)", "Attach files (PDF or images)")} />
          </label>
          <div className="chat-say">
            <label className="sr" htmlFor="chat-text">{t("Pesan untuk Sora", "Message Sora")}</label>
            <textarea id="chat-text" ref={box} value={text} onChange={(e) => setText(e.target.value)} rows={1} maxLength={lead ? 20000 : maxChars} disabled={!!pending}
              placeholder={placeholder}
              onKeyDown={(e) => {
                // Enter mengirim hanya di perangkat ber-mouse; di layar sentuh Enter tetap baris baru (kirim lewat tombol).
                if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && window.matchMedia("(hover: hover) and (pointer: fine)").matches) { e.preventDefault(); void send(); }
              }} />
            {lead && (
              <button type="button" className="ghost" disabled={!!pending} onClick={() => void makeLead()} title={t("Buat prospek dari chat atau brief", "Create a lead from a chat or brief")}>
                <Icon name="leads" /><span className="sl">{t("Buat prospek", "Create lead")}</span>
              </button>
            )}
            <button disabled={!!pending || (!text.trim() && !files.length)} aria-busy={!!pending || undefined}>
              {pending ? <span className="spin" aria-hidden="true" /> : <Icon name="arrowRight" />}<span className="sl">{t("Kirim", "Send")}</span>
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
