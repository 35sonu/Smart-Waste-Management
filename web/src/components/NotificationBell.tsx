import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Bell } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { api } from "../lib/api";
import { formatDate, type Notification } from "../lib/rewards";
import { Button } from "./ui";

/** Header bell: unread count, latest notifications, mark all read. Refreshes every minute. */
export default function NotificationBell() {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const q = useQuery({
    queryKey: ["notifications"],
    queryFn: () => api<{ notifications: Notification[]; unread: number }>("/api/notifications"),
    refetchInterval: 60_000,
  });
  const readAll = useMutation({
    mutationFn: () => api("/api/notifications/read-all", { method: "POST" }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["notifications"] }),
  });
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

  const unread = q.data?.unread ?? 0;
  return (
    <div className="relative" ref={box}>
      <Button
        variant="ghost"
        onClick={() => setOpen(!open)}
        aria-label={unread ? `Notifications, ${unread} unread` : "Notifications"}
        aria-expanded={open}
      >
        <Bell className="h-4 w-4" />
        {unread > 0 && (
          <span className="absolute right-1 top-1 grid h-4 min-w-4 place-items-center rounded-full bg-red-600 px-1 text-[10px] font-bold text-white">
            {unread > 9 ? "9+" : unread}
          </span>
        )}
      </Button>
      {open && (
        <div className="absolute right-0 z-30 mt-2 w-80 rounded-2xl border border-slate-200 bg-white p-2 shadow-lg dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between px-2 py-1">
            <p className="text-sm font-semibold">Notifications</p>
            {unread > 0 && (
              <button className="text-xs text-eco-700 underline" onClick={() => readAll.mutate()}>
                Mark all read
              </button>
            )}
          </div>
          <ul className="max-h-96 overflow-y-auto">
            {q.data?.notifications.length ? (
              q.data.notifications.map((n) => {
                const body = (
                  <>
                    <p className={`text-sm ${n.readAt ? "" : "font-semibold"}`}>{n.title}</p>
                    <p className="text-xs text-slate-600 dark:text-slate-400">{n.body}</p>
                    <p className="text-[11px] text-slate-400">{formatDate(n.createdAt, true)}</p>
                  </>
                );
                return (
                  <li key={n.id} className="rounded-xl px-2 py-2 hover:bg-slate-50 dark:hover:bg-slate-800">
                    {n.link ? (
                      <Link to={n.link} onClick={() => setOpen(false)} className="block">
                        {body}
                      </Link>
                    ) : (
                      body
                    )}
                  </li>
                );
              })
            ) : (
              <li className="px-2 py-4 text-sm text-slate-600 dark:text-slate-400">Nothing yet.</li>
            )}
          </ul>
        </div>
      )}
    </div>
  );
}
