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

const NAV: NavItem[] = [
  { href: "/", label: "Dashboard", icon: "dashboard", color: "#0071e3" },
  { href: "/tasks", label: "Tugas saya", short: "Tugas", icon: "tasks", color: "#28a745" },
  { href: "/kalender", label: "Kalender", icon: "calendar", color: "#ff3b30" },
  { href: "/leads", label: "Lead & brief", short: "Lead", icon: "leads", color: "#5856d6" },
  { href: "/projects", label: "Proyek", icon: "projects", color: "#ff9500" },
];
const ADMIN: NavItem[] = [
  { href: "/karyawan", label: "Karyawan", icon: "people", color: "#af52de" },
  { href: "/pemakaian-ai", label: "Pemakaian AI", icon: "sparkle", color: "#30b0c7" },
];
const ACCOUNT: NavItem = { href: "/akun", label: "Akun", icon: "account", color: "#8e8e93" };

export const metadata: Metadata = { title: "Narta Dev", robots: { index: false, follow: false } };
export const viewport: Viewport = { width: "device-width", initialScale: 1, viewportFit: "cover" };

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const user = await currentUser();
  return (
    <html lang="id" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: initScript }} />
      </head>
      <body>
        {user ? (
          <div className="shell">
            <a className="skip" href="#main">Lewati ke konten</a>
            <nav className="side" aria-label="Navigasi utama">
              <div className="side-top">
                <Link href="/" className="brand" title="Narta Dev"><span className="logo" aria-hidden="true">N</span><span className="lbl">Narta Dev</span></Link>
                <SidebarToggle />
              </div>
              <div className="sec"><span className="lbl">Ruang kerja</span></div>
              <NavLinks items={NAV} />
              {isSuperAdmin(user) && (
                <>
                  <div className="sec"><span className="lbl">Admin</span></div>
                  <NavLinks items={ADMIN} />
                </>
              )}
              <div className="who">
                <Link href="/akun" className="me" title="Akun dan ganti password">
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
              <Link href="/" className="brand"><span className="logo" aria-hidden="true">N</span>Narta Dev</Link>
              <ThemeToggle />
            </header>
            <main id="main">{children}</main>
            <nav className="tabs" aria-label="Navigasi utama">
              <NavLinks items={[...NAV, ACCOUNT]} compact />
            </nav>
          </div>
        ) : (
          <main className="bare" id="main">{children}</main>
        )}
      </body>
    </html>
  );
}
