import { ChevronDown, Leaf, LogOut, Moon, Sun, UserRound } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Link, NavLink, Outlet, useLocation } from "react-router";
import { useAuth } from "../lib/auth";
import { useTheme } from "../lib/theme";
import type { Role } from "../lib/types";
import NotificationBell from "./NotificationBell";
import { Button } from "./ui";

/** Main navigation by role (kept short so it fits; profile is the user icon, staff pages are in the Admin menu). */
const NAV: { to: string; label: string; roles: Role[] }[] = [
  { to: "/dashboard", label: "Dashboard", roles: ["household", "collector"] },
  { to: "/admin/analytics", label: "Analytics", roles: ["admin"] },
  { to: "/schedule", label: "Pickups", roles: ["household"] },
  { to: "/collector", label: "My route", roles: ["collector"] },
  { to: "/sort", label: "Sorting Assistant", roles: ["household", "collector", "admin"] },
  { to: "/hubs", label: "Hubs", roles: ["household", "collector", "admin"] },
  { to: "/rewards", label: "Rewards", roles: ["household"] },
  { to: "/community", label: "Community", roles: ["household"] },
];
const ADMIN_MENU = [
  { to: "/admin/routes", label: "Routes" },
  { to: "/admin/hubs", label: "Manage hubs" },
  { to: "/admin/rewards", label: "Rewards and reports" },
  { to: "/admin/users", label: "Users" },
  { to: "/leaderboard", label: "Leaderboard" },
];
const linkClass = (active: boolean) =>
  `shrink-0 whitespace-nowrap rounded-lg px-3 py-1.5 text-sm font-medium ${active ? "bg-eco-50 text-eco-700 dark:bg-eco-900/40 dark:text-eco-500" : "text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"}`;

function AdminMenu() {
  const [open, setOpen] = useState(false);
  const { pathname } = useLocation();
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);
  const active = ADMIN_MENU.some((m) => pathname.startsWith(m.to));
  return (
    <div className="relative" ref={box}>
      <button
        className={`${linkClass(active)} inline-flex items-center gap-1`}
        aria-expanded={open}
        aria-haspopup="menu"
        onClick={() => setOpen(!open)}
      >
        Admin <ChevronDown className="h-3.5 w-3.5" />
      </button>
      {open && (
        <div
          role="menu"
          className="absolute left-0 z-30 mt-2 w-52 rounded-xl border border-slate-200 bg-white p-1 shadow-lg dark:border-slate-800 dark:bg-slate-900"
        >
          {ADMIN_MENU.map((m) => (
            <NavLink
              key={m.to}
              to={m.to}
              role="menuitem"
              onClick={() => setOpen(false)}
              className={({ isActive }) => `block ${linkClass(isActive)}`}
            >
              {m.label}
            </NavLink>
          ))}
        </div>
      )}
    </div>
  );
}

export default function Layout() {
  const { user, signOut } = useAuth();
  const { theme, toggle } = useTheme();
  // The hub map is public, so signed-out visitors see it too.
  const links = user ? NAV.filter((n) => n.roles.includes(user.role)) : NAV.filter((n) => n.to === "/hubs");

  return (
    <div className="flex min-h-screen flex-col">
      <header className="sticky top-0 z-20 border-b border-slate-200 bg-white/85 backdrop-blur dark:border-slate-800 dark:bg-slate-950/85">
        <div className="mx-auto flex h-16 max-w-6xl items-center gap-4 px-4">
          <Link to="/" className="flex shrink-0 items-center gap-2 font-bold">
            <span className="grid h-8 w-8 place-items-center rounded-lg bg-eco-600 text-white">
              <Leaf className="h-5 w-5" />
            </span>
            WasteWise
          </Link>
          <nav
            className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto [scrollbar-width:none]"
            aria-label="Main"
          >
            {links.map((l) => (
              <NavLink key={l.to} to={l.to} className={({ isActive }) => linkClass(isActive)}>
                {l.label}
              </NavLink>
            ))}
          </nav>
          {user?.role === "admin" && <AdminMenu />}
          <Button variant="ghost" onClick={toggle} aria-label={`Switch to ${theme === "dark" ? "light" : "dark"} mode`}>
            {theme === "dark" ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </Button>
          {user ? (
            <div className="flex shrink-0 items-center gap-2">
              <NotificationBell />
              <Link
                to="/profile"
                className="flex items-center gap-1.5 whitespace-nowrap rounded-lg px-2 py-1.5 text-sm hover:bg-slate-100 dark:hover:bg-slate-800"
                title="Your profile"
              >
                <UserRound className="h-4 w-4 text-slate-400" aria-hidden />
                <span className="sr-only">Your profile:</span>
                <span className="hidden xl:inline">{user.name}</span>
                <span className="hidden rounded-full bg-slate-100 px-2 py-0.5 text-xs capitalize text-slate-600 xl:inline dark:bg-slate-800 dark:text-slate-300">
                  {user.role}
                </span>
              </Link>
              <Button variant="ghost" onClick={signOut} aria-label="Sign out">
                <LogOut className="h-4 w-4" />
              </Button>
            </div>
          ) : (
            <div className="flex gap-2">
              <Link to="/login">
                <Button variant="secondary">Sign in</Button>
              </Link>
              <Link to="/register" className="hidden sm:block">
                <Button>Create account</Button>
              </Link>
            </div>
          )}
        </div>
      </header>
      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-8">
        <Outlet />
      </main>
      <footer className="border-t border-slate-200 py-6 text-center text-xs text-slate-600 dark:text-slate-400 dark:border-slate-800">
        WasteWise · smart waste management for cities ·{" "}
        <Link to="/status" className="underline">
          system status
        </Link>
      </footer>
    </div>
  );
}
