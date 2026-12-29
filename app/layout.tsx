import { pendingCount } from "@/lib/assistantChanges";
import { brandQueueCount } from "@/lib/brands";
import type { Metadata, Viewport } from "next";
import Link from "next/link";
import "./globals.css";
import { currentUser, isSuperAdmin } from "@/lib/auth";
import { logout } from "./actions";
import { Icon } from "@/lib/ui/Icon";
import { Avatar } from "@/lib/ui/Avatar";
import { avatarUrl } from "@/lib/avatars";
import { NavLinks, type NavItem } from "@/lib/ui/Nav";
import { MobileSidebar } from "@/lib/ui/MobileSidebar";
import { PushProvider } from "@/lib/ui/Push";
import { pushPublicKey } from "@/lib/push";
import { ScreenFit } from "@/lib/ui/ScreenFit";
import { CreateSheet } from "@/lib/ui/CreateSheet";
import { ThemeToggle } from "@/lib/ui/ThemeToggle";
import { SidebarToggle } from "@/lib/ui/SidebarToggle";
import { initScript } from "@/lib/ui/initScript";
import { AGENCY_CODES, type Agency } from "@/lib/config";
import { canAccess } from "@/lib/access";
import { maySeeSocial } from "@/lib/social";
import { sidebarFeatures } from "@/lib/features";
import { db } from "@/lib/db";
import { unreadByRoom } from "@/lib/teamChat";
import { UnreadProvider } from "@/lib/ui/ChatUnread";
import { AssistantFab } from "@/lib/ui/AssistantFab";
import { DropFiles } from "@/lib/ui/DropFiles";
import { LangProvider, LangToggle } from "@/lib/ui/Lang";
import { getT } from "@/lib/i18nServer";
import { m } from "@/lib/i18n";

// Urutan menu dari Hans (2026-12-22).
const NAV: NavItem[] = [
  { href: "/", label: "Dashboard", icon: "dashboard", color: "#0071e3" },
  { href: "/brands", label: m("Brand", "Brands"), icon: "brand", color: "#ff2d55" },
  { href: "/projects", label: m("Proyek", "Projects"), icon: "projects", color: "#ff9500" },
  { href: "/leads", label: m("Prospek & brief", "Leads & briefs"), icon: "leads", color: "#5856d6" },
  { href: "/tasks", label: m("Tugas saya", "My tasks"), icon: "tasks", color: "#28a745" },
  { href: "/kalender", label: m("Kalender", "Calendar"), icon: "calendar", color: "#ff3b30" },
  { href: "/invoice", label: m("Invoice", "Invoices"), icon: "receipt", color: "#ff9500" },
  { href: "/petty-cash", label: m("Kas kecil", "Petty cash"), icon: "wallet", color: "#00c7be" },
  { href: "/chat", label: m("Chat tim", "Team chat"), icon: "chats", color: "#34c759" },
  { href: "/asisten", label: "Sora", icon: "sparkle", color: "#5856d6" },
];
// Media sosial hanya untuk Studio Narta dan super admin; tempatnya setelah Kalender.
const SOCIAL: NavItem = { href: "/media-sosial", label: m("Media sosial", "Social media"), icon: "trend", color: "#ff2d55" };
// Antrean persetujuan usulan Sora dan kartu brand: hanya di sidebar admin (staf melihat usulannya di kartu chat).
const APPROVALS: NavItem = { href: "/persetujuan", label: m("Persetujuan", "Approvals"), icon: "check", color: "#34c759" };
const ADMIN: NavItem[] = [
  { href: "/karyawan", label: m("Karyawan", "Employees"), icon: "people", color: "#af52de" },
  { href: "/pemakaian-ai", label: m("Penggunaan AI", "AI usage"), icon: "sparkle", color: "#30b0c7" },
];
// Satu menu fitur untuk dua divisi: admin melihat semuanya, staf hanya fitur divisinya.
// Tiap tautan langsung membuka fiturnya (lihat app/fitur/[agency]/[slug]/route.ts).
// Menu fitur membuka /projects/<id>/<fitur>; di sidebar yang aktif menu fiturnya, bukan "Proyek".
const featureNav = (allowed: Agency[]): NavItem[] =>
  sidebarFeatures(allowed).map(({ feature: f, href }) => ({ href, label: f.label, icon: f.icon, color: f.color, match: `^/projects/\\d+/${f.slug}(/|$)` }));
const SIDEBAR_SLUGS = sidebarFeatures(AGENCY_CODES).map((s) => s.feature.slug);
const FEATURE_PATH = `^/projects/\\d+/(${SIDEBAR_SLUGS.join("|")})(/|$)`;
// Tab bar HP: empat menu harian (pilihan Hans 2026-12-22), urutan dan tombol + di tengah dari gambar referensinya (2026-12-23).
// Hanya ikon, tanpa tulisan (permintaan Hans 2026-12-23). Menu lengkap ada di sidebar HP, Sora di tombol bulat.
const TABS: { href: string; tab: NavItem["tab"] }[] = [{ href: "/", tab: "home" }, { href: "/chat", tab: "chat" }, { href: "/tasks", tab: "tasks" }, { href: "/kalender", tab: "calendar" }];

// manifest + appleWebApp: "Tambahkan ke Layar Utama" membuka aplikasi layar penuh tanpa bilah browser.
export const metadata: Metadata = {
  title: "Back Office", robots: { index: false, follow: false },
  manifest: "/manifest.webmanifest",
  icons: { icon: "/icons/tab-64.png", apple: "/icons/apple-180.png" },
  appleWebApp: { capable: true, title: "Back Office", statusBarStyle: "default" },
};
export const viewport: Viewport = {
  width: "device-width", initialScale: 1, viewportFit: "cover",
  themeColor: [{ media: "(prefers-color-scheme: light)", color: "#f4f2fc" }, { media: "(prefers-color-scheme: dark)", color: "#000000" }],
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const t = await getT();
  const user = await currentUser();
  const nav = user
    ? [
        ...NAV.flatMap((it) => (it.href === "/kalender" && maySeeSocial(user) ? [it, SOCIAL] : [it])),
        ...(user.role === "admin" ? [{ ...APPROVALS, badge: pendingCount(db(), user) + brandQueueCount(db(), user), badgeLabel: m("usulan menunggu persetujuan", "suggestions pending approval") }] : []),
      ]
    : NAV;
  const allowed = user ? AGENCY_CODES.filter((a) => canAccess(user, a)) : [];
  const tabs = TABS.flatMap(({ href, tab }) => nav.filter((it) => it.href === href).map((it) => ({ ...it, tab })));
  // Dipakai dua kali: sidebar desktop dan sidebar HP.
  const menu = user && (
    <>
      <NavLinks items={nav.map((it) => (it.href === "/projects" ? { ...it, unless: FEATURE_PATH } : it))} />
      <div className="side-grp" role="group" aria-label={t("Fitur", "Features")}>
        <div className="sec"><span className="lbl">{t("Fitur", "Features")}</span></div>
        <NavLinks items={featureNav(allowed)} />
      </div>
      {isSuperAdmin(user) && (
        <>
          <div className="sec"><span className="lbl">Admin</span></div>
          <NavLinks items={ADMIN} />
        </>
      )}
    </>
  );
  // `lang`: tombol bahasa hanya di kaki sidebar HP; di desktop tempatnya di atas, di sebelah tombol ciutkan.
  const who = (lang: boolean) => user && (
    <div className="who">
      <Link href="/akun" className="me" title={t("Akun", "Account")}>
        <Avatar name={user.name} photo={avatarUrl(user.id, user.avatar)} />
        <span className="me-t"><b>{user.name}</b><span>{user.agency === "ALL" ? t("Semua divisi", "All divisions") : user.agency}</span></span>
      </Link>
      {lang && <LangToggle />}
      <ThemeToggle />
      <form action={logout}>
        <button className="ib" aria-label={t("Keluar", "Sign out")} title={t("Keluar", "Sign out")}><Icon name="logout" /></button>
      </form>
    </div>
  );
  return (
    <html lang={t.lang} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: initScript }} />
      </head>
      <body>
        <LangProvider lang={t.lang}>
        {user && <div className="ambient" aria-hidden="true"><i /><i /><i /></div>}
        {user ? (
          <UnreadProvider initial={unreadByRoom(db(), user)}>
          <PushProvider publicKey={pushPublicKey(db())}>
          <div className="shell">
            <a className="skip" href="#main">{t("Langsung ke konten utama", "Skip to main content")}</a>
            <nav className="side" aria-label={t("Navigasi utama", "Main navigation")}>
              {/* Label Workspace sebaris dengan tombol ciutkan, jadi menu mulai dari atas (permintaan Hans 2026-12-22). */}
              <div className="side-top">
                <div className="sec"><span className="lbl">Workspace</span></div>
                <div className="side-acts"><LangToggle /><SidebarToggle /></div>
              </div>
              {menu}
              {who(false)}
            </nav>
            <MobileSidebar badge={nav.find((it) => it.href === "/persetujuan")?.badge}>
              <nav className="side" aria-label={t("Menu lengkap", "Full menu")}>
                <div className="sec"><span className="lbl">Workspace</span></div>
                {menu}
              </nav>
              {who(true)}
            </MobileSidebar>
            <main id="main">{children}</main>
            <div className="dock">
              <nav className="tabs" aria-label={t("Menu utama", "Main menu")}>
                <NavLinks items={tabs.slice(0, 2)} compact />
                <CreateSheet invoice={allowed.length > 0} />
                <NavLinks items={tabs.slice(2)} compact />
              </nav>
            </div>
            <AssistantFab />
            <ScreenFit />
            <DropFiles />
          </div>
          </PushProvider>
          </UnreadProvider>
        ) : (
          <main className="bare" id="main">{children}</main>
        )}
        </LangProvider>
      </body>
    </html>
  );
}
