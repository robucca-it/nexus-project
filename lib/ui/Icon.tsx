// Ikon garis 24x24 (gaya SF Symbols sederhana). Warna mengikuti currentColor / --c.
const PATHS = {
  mail: <><rect x="2.5" y="4.5" width="19" height="15" rx="3" /><path d="m3.5 6 7 5.6a2.4 2.4 0 0 0 3 0l7-5.6" /></>,
  lock: <><rect x="4.5" y="10" width="15" height="11" rx="2.5" /><path d="M7.5 10V7a4.5 4.5 0 0 1 9 0v3M12 14.5v2" /></>,
  eye: <><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z" /><circle cx="12" cy="12" r="3" /></>,
  eyeOff: <path d="M3 3l18 18M6 6.9A18 18 0 0 0 2 12s3.5 7 10 7c1.5 0 2.9-.4 4.1-1M10 5.2A10 10 0 0 1 12 5c6.5 0 10 7 10 7a18 18 0 0 1-2.5 3.5M10 10a3 3 0 0 0 4 4" />,
  arrowRight: <path d="M3 12h18m-7-7 7 7-7 7" />,
  dashboard: <><rect x="3" y="3" width="7.5" height="7.5" rx="2" /><rect x="13.5" y="3" width="7.5" height="7.5" rx="2" /><rect x="3" y="13.5" width="7.5" height="7.5" rx="2" /><rect x="13.5" y="13.5" width="7.5" height="7.5" rx="2" /></>,
  tasks: <><circle cx="12" cy="12" r="9" /><path d="m8 12.2 2.8 2.8L16.2 9.5" /></>,
  leads: <path d="M20.5 11.6a8.4 8.4 0 0 1-12.3 7.5L3.5 20.5l1.4-4.5A8.4 8.4 0 1 1 20.5 11.6z" />,
  projects: <path d="M3 7.5A2.5 2.5 0 0 1 5.5 5h3.8l2.2 2.2h7A2.5 2.5 0 0 1 21 9.7v7.8a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 17.5z" />,
  people: <><circle cx="9" cy="8" r="3.5" /><path d="M2.5 20a6.5 6.5 0 0 1 13 0" /><path d="M16 4.6a3.5 3.5 0 0 1 0 6.8" /><path d="M18 14a6.5 6.5 0 0 1 3.5 6" /></>,
  account: <><circle cx="12" cy="12" r="9" /><circle cx="12" cy="10" r="3" /><path d="M6.2 18.4a6.8 6.8 0 0 1 11.6 0" /></>,
  logout: <><path d="M14 4h3.5A2.5 2.5 0 0 1 20 6.5v11a2.5 2.5 0 0 1-2.5 2.5H14" /><path d="M10 8l-4 4 4 4M6 12h9" /></>,
  bell: <><path d="M6 10a6 6 0 0 1 12 0c0 4 1.7 5.4 1.7 6.3 0 .5-.4.7-.9.7H5.2c-.5 0-.9-.2-.9-.7C4.3 15.4 6 14 6 10z" /><path d="M9.8 20.2a2.6 2.6 0 0 0 4.4 0" /></>,
  more: <path d="M12 5.5h.01M12 12h.01M12 18.5h.01" strokeWidth={2.6} />,
  plus: <path d="M12 5v14M5 12h14" />,
  back: <path d="m14.5 5.5-6.5 6.5 6.5 6.5" />,
  chevron: <path d="m9.5 5.5 6.5 6.5-6.5 6.5" />,
  edit: <><path d="M4 20l1-4.2L16.4 4.4a1.9 1.9 0 0 1 2.7 0l.5.5a1.9 1.9 0 0 1 0 2.7L8.2 19z" /><path d="m14.5 6.3 3.2 3.2" /></>,
  brush: <><path d="M20.3 3.7a2 2 0 0 0-2.9 0L9.5 11.8l2.7 2.7 8.1-7.9a2 2 0 0 0 0-2.9z" /><path d="M9.2 13.6c-2.2-.3-3.8 1-4.1 3.1-.2 1.5-.8 2.4-2.1 3 1.3.8 6.9 1.6 8.3-1.4.5-1.1.4-2.4-.4-3.3" /></>,
  undo: <><path d="M8.5 5 4 9.5 8.5 14" /><path d="M4 9.5h10a5.5 5.5 0 0 1 0 11H9" /></>,
  trash: <><path d="M4.5 7h15M9.5 7V5h5v2" /><path d="M6.5 7l1 12.5h9l1-12.5" /></>,
  ratio: <><rect x="3" y="5.5" width="18" height="13" rx="2.5" /><path d="M7 12.5V9.5h3M17 11.5v3h-3" /></>,
  upload: <><path d="M12 15.5V4.5m0 0L7.5 9M12 4.5 16.5 9" /><path d="M4.5 15.5v2A2.5 2.5 0 0 0 7 20h10a2.5 2.5 0 0 0 2.5-2.5v-2" /></>,
  download: <><path d="M12 4.5v11m0 0L7.5 11M12 15.5l4.5-4.5" /><path d="M4.5 15.5v2A2.5 2.5 0 0 0 7 20h10a2.5 2.5 0 0 0 2.5-2.5v-2" /></>,
  link: <><path d="M10 14a4.5 4.5 0 0 0 6.4 0l3-3a4.5 4.5 0 0 0-6.4-6.4l-1.2 1.2" /><path d="M14 10a4.5 4.5 0 0 0-6.4 0l-3 3a4.5 4.5 0 0 0 6.4 6.4l1.2-1.2" /></>,
  unlink: <><path d="M10 14a4.5 4.5 0 0 0 6.4 0l3-3a4.5 4.5 0 0 0-6.4-6.4l-1.2 1.2" /><path d="M14 10a4.5 4.5 0 0 0-6.4 0l-3 3a4.5 4.5 0 0 0 6.4 6.4l1.2-1.2" /><path d="M4 4l16 16" /></>,
  smile: <path stroke="none" fill="currentColor" fillRule="evenodd" d="M12 2.5a9.5 9.5 0 1 0 0 19 9.5 9.5 0 0 0 0-19ZM8.6 7.6a1.5 1.7 0 1 1 0 3.4 1.5 1.7 0 0 1 0-3.4Zm6.8 0a1.5 1.7 0 1 1 0 3.4 1.5 1.7 0 0 1 0-3.4ZM6.4 13h11.2c0 3-2.4 5.3-5.6 5.3S6.4 16 6.4 13Z" />,
  pin: <path d="M9 3.5h6l-.8 6.2 3.3 3v1.8h-11v-1.8l3.3-3zM12 14.5v6" />,
  close: <path d="M6.5 6.5l11 11M17.5 6.5l-11 11" />,
  menu: <path d="M4 7h16M4 12h16M4 17h10" />,
  filter: <path d="M4.5 5.5h15l-5.7 7v4.9l-3.6 1.9v-6.8z" />,
  calendar: <><rect x="3.5" y="5" width="17" height="15.5" rx="3" /><path d="M3.5 10h17M8 3v4M16 3v4" /></>,
  check: <path d="m5.5 12.5 4.2 4.2 8.8-9.2" />,
  sparkle: <path d="M12 3.5l1.9 5.1 5.1 1.9-5.1 1.9L12 17.5l-1.9-5.1L5 10.5l5.1-1.9zM18.5 15.5l.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8z" />,
  drawing: <><path d="M14 3.5H7A2.5 2.5 0 0 0 4.5 6v12A2.5 2.5 0 0 0 7 20.5h10a2.5 2.5 0 0 0 2.5-2.5V9z" /><path d="M14 3.5V9h5.5M8.5 13h7M8.5 16.5h4.5" /></>,
  video: <><rect x="2.5" y="6" width="13" height="12" rx="2.5" /><path d="m15.5 10.5 6-3.5v10l-6-3.5" /></>,
  clock: <><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3.5 2" /></>,
  sound: <><path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z" /><path d="M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11" /></>,
  photo: <><rect x="3" y="4.5" width="18" height="15" rx="3" /><circle cx="8.5" cy="9.5" r="1.8" /><path d="m21 15.5-5-5-9.5 9" /></>,
  cube: <><path d="M12 2.8 20 7.3v9.4l-8 4.5-8-4.5V7.3z" /><path d="M4 7.3l8 4.5 8-4.5M12 11.8v9.4" /></>,
  pano: <><circle cx="12" cy="12" r="9" /><ellipse cx="12" cy="12" rx="9" ry="3.5" /><path d="M12 3c2.5 2.5 3.8 5.5 3.8 9s-1.3 6.5-3.8 9" /></>,
  wallet: <><path d="M4 7.5A2.5 2.5 0 0 1 6.5 5H18v3" /><path d="M4 7.5v10A2.5 2.5 0 0 0 6.5 20h12a1.5 1.5 0 0 0 1.5-1.5V10a1.5 1.5 0 0 0-1.5-1.5H6.5A2.5 2.5 0 0 1 4 7.5z" /><circle cx="16" cy="14.25" r="1.2" /></>,
  receipt: <><path d="M6 3h12v18l-3-1.8-3 1.8-3-1.8L6 21z" /><path d="M9 8h6M9 11.5h6M9 15h3.5" /></>,
  post: <><rect x="3.5" y="3.5" width="17" height="17" rx="4.5" /><circle cx="12" cy="12" r="3.8" /><path d="M16.8 7.2h.01" /></>,
  slides: <><rect x="3" y="4" width="18" height="12" rx="2.5" /><path d="M12 16v4M8.5 20h7" /></>,
  chat: <><path d="M20.5 11.6a8.4 8.4 0 0 1-12.3 7.5L3.5 20.5l1.4-4.5A8.4 8.4 0 1 1 20.5 11.6z" /><path d="M8.5 11.8h.01M12 11.8h.01M15.5 11.8h.01" /></>,
  brand: <><path d="M3.5 12.2V5A1.5 1.5 0 0 1 5 3.5h7.2l8.4 8.4a1.6 1.6 0 0 1 0 2.2l-6.5 6.5a1.6 1.6 0 0 1-2.2 0z" /><circle cx="8.3" cy="8.3" r="1.6" /></>,
  chats: <><path d="M15.5 9.5a6 6 0 0 1-8.8 5.3L3 16l1-3.2A6 6 0 1 1 15.5 9.5z" /><path d="M9.6 17.2a6 6 0 0 0 7.7 1.6L21 20l-1-3.2a6 6 0 0 0-2.6-8.3" /></>,
  walker: <><circle cx="13" cy="4.5" r="2" /><path d="M9 21l2.2-5.2M15.5 21l-1.3-5-3-2.8 1-5 3.2 3 2.8.8M11.2 8.2 8 9.8 7.2 13" /></>,
  plan: <><rect x="3.5" y="3.5" width="17" height="17" rx="2" /><path d="M3.5 10h6M12.5 10h8M12.5 10v4.5M12.5 17.5v3" /></>,
  expand: <path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" />,
  shrink: <path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5" />,
  jump: <path d="M12 17V5m0 0-5 5m5-5 5 5M7 20.5h10" />,
} as const;

export type IconName = keyof typeof PATHS;

export function Icon({ name }: { name: IconName }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {PATHS[name]}
    </svg>
  );
}
