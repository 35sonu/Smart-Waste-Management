import { Leaf, LogOut, Moon, Sun, UserRound } from "lucide-react";
import { Link, NavLink, Outlet } from "react-router";
import { useAuth } from "../lib/auth";
import { useTheme } from "../lib/theme";
import type { Role } from "../lib/types";
import NotificationBell from "./NotificationBell";
import { Button } from "./ui";

/** Navigation by role. */
const NAV: { to: string; label: string; roles: Role[] }[] = [
  { to: "/dashboard", label: "Dashboard", roles: ["household", "collector"] },
  { to: "/admin/analytics", label: "Analytics", roles: ["admin"] },
  { to: "/schedule", label: "Pickups", roles: ["household"] },
  { to: "/hubs", label: "Hubs", roles: ["household", "collector", "admin"] },
  { to: "/sort", label: "Sorting Assistant", roles: ["household", "collector", "admin"] },
  { to: "/rewards", label: "Rewards", roles: ["household"] },
  { to: "/community", label: "Community", roles: ["household"] },
  { to: "/leaderboard", label: "Leaderboard", roles: ["household", "admin"] },
  { to: "/profile", label: "Profile", roles: ["household", "collector", "admin"] },
  { to: "/collector", label: "My route", roles: ["collector"] },
  { to: "/admin/routes", label: "Routes", roles: ["admin"] },
  { to: "/admin/hubs", label: "Manage hubs", roles: ["admin"] },
  { to: "/admin/rewards", label: "Manage rewards", roles: ["admin"] },
  { to: "/admin/users", label: "Users", roles: ["admin"] },
];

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
          <nav className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto" aria-label="Main">
            {links.map((l) => (
              <NavLink
                key={l.to}
                to={l.to}
                className={({ isActive }) =>
                  `shrink-0 whitespace-nowrap rounded-lg px-3 py-1.5 text-sm font-medium ${isActive ? "bg-eco-50 text-eco-700 dark:bg-eco-900/40 dark:text-eco-500" : "text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"}`
                }
              >
                {l.label}
              </NavLink>
            ))}
          </nav>
          <Button variant="ghost" onClick={toggle} aria-label={`Switch to ${theme === "dark" ? "light" : "dark"} mode`}>
            {theme === "dark" ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </Button>
          {user ? (
            <div className="flex shrink-0 items-center gap-2">
              <NotificationBell />
              <span className="hidden items-center gap-1.5 whitespace-nowrap text-sm xl:flex">
                <UserRound className="h-4 w-4 text-slate-400" />
                {user.name}
                <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs capitalize text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                  {user.role}
                </span>
              </span>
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
      <footer className="border-t border-slate-200 py-6 text-center text-xs text-slate-500 dark:border-slate-800">
        WasteWise · smart waste management for cities ·{" "}
        <Link to="/status" className="underline">
          system status
        </Link>
      </footer>
    </div>
  );
}
