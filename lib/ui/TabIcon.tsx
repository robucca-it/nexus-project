// Ikon tab bar HP. Dua keadaan diatur lewat CSS (nav.tabs di globals.css): biasa = garis dengan isi tipis,
// halaman aktif = penuh dengan rincian (.d) berwarna latar. `.b` = badan ikon, `.p` = bagian di luar badan.
const SHAPES = {
  home: <><path className="b" d="M10.2 3.7a2.9 2.9 0 0 1 3.6 0l5.1 4a4.3 4.3 0 0 1 1.6 3.4V16a5 5 0 0 1-5 5h-7a5 5 0 0 1-5-5v-4.9a4.3 4.3 0 0 1 1.6-3.4z" /><path className="d" d="M8.8 15.4c.9.8 2 1.2 3.2 1.2s2.3-.4 3.2-1.2" /></>,
  chat: <><path className="b" d="M12 3a9 9 0 1 1-4 17.06 1.6 1.6 0 0 0-1.1-.1l-2.3.7a1 1 0 0 1-1.25-1.25l.7-2.3a1.6 1.6 0 0 0-.1-1.1A9 9 0 0 1 12 3z" /><path className="d dot" d="M8.2 12h.01M12 12h.01M15.8 12h.01" /></>,
  tasks: <><rect className="b" x="3" y="3" width="18" height="18" rx="5.8" /><path className="d" d="m7 8.9 1.3 1.3 2.4-2.6M13.7 9h3.3M7 14.9l1.3 1.3 2.4-2.6M13.7 15h3.3" /></>,
  calendar: <><rect className="b" x="3" y="4.3" width="18" height="16.7" rx="5.3" /><path className="p" d="M8 2.6v3.2M16 2.6v3.2" /><path className="d" d="M3.8 9.7h16.4" /><path className="d dot" d="M8 13.5h.01M12 13.5h.01M16 13.5h.01M8 17.1h.01M12 17.1h.01" /></>,
} as const;

export type TabIconName = keyof typeof SHAPES;

export function TabIcon({ name }: { name: TabIconName }) {
  return (
    <svg className="ti" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {SHAPES[name]}
    </svg>
  );
}
