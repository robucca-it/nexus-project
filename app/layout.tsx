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
import { ThemeToggle } from "@/lib/ui/ThemeToggle";
import { SidebarToggle } from "@/lib/ui/SidebarToggle";
import { initScript } from "@/lib/ui/initScript";
import { AGENCY_CODES, type Agency } from "@/lib/config";
import { canAccess } from "@/lib/access";
import { sidebarFeatures } from "@/lib/features";
import { db } from "@/lib/db";
import { unreadTotal } from "@/lib/teamChat";
import { AssistantFab } from "@/lib/ui/AssistantFab";

// Urutan menu dari Hans (2026-12-22).
const NAV: NavItem[] = [
  { href: "/", label: "Dashboard", icon: "dashboard", color: "#0071e3" },
  { href: "/brands", label: "Brand", icon: "brand", color: "#ff2d55" },
  { href: "/projects", label: "Proyek", icon: "projects", color: "#ff9500" },
  { href: "/leads", label: "Lead & brief", short: "Lead", icon: "leads", color: "#5856d6" },
  { href: "/tasks", label: "Tugas saya", short: "Tugas", icon: "tasks", color: "#28a745" },
  { href: "/kalender", label: "Kalender", icon: "calendar", color: "#ff3b30" },
  { href: "/invoice", label: "Invoice", icon: "receipt", color: "#ff9500" },
  { href: "/petty-cash", label: "Petty cash", icon: "wallet", color: "#00c7be" },
  { href: "/chat", label: "Chat", icon: "chats", color: "#34c759" },
  { href: "/asisten", label: "Sora", icon: "sparkle", color: "#5856d6" },
];
// Antrean persetujuan usulan Sora dan kartu brand: hanya di sidebar admin (staf melihat usulannya di kartu chat).
const APPROVALS: NavItem = { href: "/persetujuan", label: "Persetujuan", icon: "check", color: "#34c759" };
const ADMIN: NavItem[] = [
  { href: "/karyawan", label: "Karyawan", icon: "people", color: "#af52de" },
  { href: "/pemakaian-ai", label: "Pemakaian AI", icon: "sparkle", color: "#30b0c7" },
];
// Satu menu fitur untuk dua divisi: admin melihat semuanya, staf hanya fitur divisinya.
// Tiap tautan langsung membuka fiturnya (lihat app/fitur/[agency]/[slug]/route.ts).
// Menu fitur membuka /projects/<id>/<fitur>; di sidebar yang aktif menu fiturnya, bukan "Proyek".
const featureNav = (allowed: Agency[]): NavItem[] =>
  sidebarFeatures(allowed).map(({ feature: f, href }) => ({ href, label: f.label, icon: f.icon, color: f.color, match: `^/projects/\\d+/${f.slug}(/|$)` }));
const SIDEBAR_SLUGS = sidebarFeatures(AGENCY_CODES).map((s) => s.feature.slug);
const FEATURE_PATH = `^/projects/\\d+/(${SIDEBAR_SLUGS.join("|")})(/|$)`;
const ACCOUNT: NavItem = { href: "/akun", label: "Akun", icon: "account", color: "#8e8e93" };

export const metadata: Metadata = { title: "Narta Dev", robots: { index: false, follow: false } };
export const viewport: Viewport = { width: "device-width", initialScale: 1, viewportFit: "cover" };

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const user = await currentUser();
  // Tanda pesan chat belum dibaca; diperbarui setiap pindah halaman.
  const nav = user
    ? [
        ...NAV.map((it) => (it.href === "/chat" ? { ...it, badge: unreadTotal(db(), user) } : it)),
        ...(user.role === "admin" ? [{ ...APPROVALS, badge: pendingCount(db(), user) + brandQueueCount(db(), user), badgeLabel: "usulan menunggu" }] : []),
      ]
    : NAV;
  return (
    <html lang="id" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: initScript }} />
      </head>
      <body>
        {user && <div className="ambient" aria-hidden="true"><i /><i /><i /></div>}
        {user ? (
          <div className="shell">
            <a className="skip" href="#main">Langsung ke konten</a>
            <nav className="side" aria-label="Navigasi utama">
              {/* Label Workspace sebaris dengan tombol ciutkan, jadi menu mulai dari atas (permintaan Hans 2026-12-22). */}
              <div className="side-top">
                <div className="sec"><span className="lbl">Workspace</span></div>
                <SidebarToggle />
              </div>
              <NavLinks items={nav.map((it) => (it.href === "/projects" ? { ...it, unless: FEATURE_PATH } : it))} />
              <div className="side-grp" role="group" aria-label="Fitur">
                <div className="sec"><span className="lbl">Fitur</span></div>
                <NavLinks items={featureNav(AGENCY_CODES.filter((a) => canAccess(user, a)))} />
              </div>
              {isSuperAdmin(user) && (
                <>
                  <div className="sec"><span className="lbl">Admin</span></div>
                  <NavLinks items={ADMIN} />
                </>
              )}
              <div className="who">
                <Link href="/akun" className="me" title="Akun">
                  <Avatar name={user.name} photo={avatarUrl(user.id, user.avatar)} />
                  <span className="me-t"><b>{user.name}</b><span>{user.agency === "ALL" ? "Semua divisi" : user.agency}</span></span>
                </Link>
                <ThemeToggle />
                <form action={logout}>
                  <button className="ib" aria-label="Keluar" title="Keluar"><Icon name="logout" /></button>
                </form>
              </div>
            </nav>
            <header className="topbar">
              <ThemeToggle />
            </header>
            <main id="main">{children}</main>
            <nav className="tabs" aria-label="Navigasi utama">
              {/* Brand, Invoice, Petty cash, dan Asisten tidak masuk tab bar HP (sudah penuh): tiga yang pertama dibuka dari halaman Proyek, Asisten lewat tombol melayang. */}
              <NavLinks items={[...nav.filter((it) => it.href !== "/brands" && it.href !== "/asisten" && it.href !== "/persetujuan" && it.href !== "/invoice" && it.href !== "/petty-cash"), ACCOUNT]} compact />
            </nav>
            <AssistantFab />
          </div>
        ) : (
          <main className="bare" id="main">{children}</main>
        )}
      </body>
    </html>
  );
}
