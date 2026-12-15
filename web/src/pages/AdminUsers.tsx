import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Search } from "lucide-react";
import { useDeferredValue, useState } from "react";
import { Alert, Button, Card, Spinner } from "../components/ui";
import { api } from "../lib/api";
import { useAuth } from "../lib/auth";
import type { Role } from "../lib/types";

interface Row {
  id: string;
  name: string;
  email: string;
  role: Role;
  isActive: boolean;
  isSeed: boolean;
  createdAt: string;
  area: string | null;
}
interface ListResponse {
  users: Row[];
  total: number;
  page: number;
  pageSize: number;
}

const ROLES: Role[] = ["household", "collector", "admin"];

export default function AdminUsers() {
  const qc = useQueryClient();
  const { user: me } = useAuth();
  const [search, setSearch] = useState("");
  const [role, setRole] = useState<Role | "">("");
  const [page, setPage] = useState(1);
  const q = useDeferredValue(search);

  const params = new URLSearchParams({ page: String(page), pageSize: "20" });
  if (q) params.set("search", q);
  if (role) params.set("role", role);
  const list = useQuery({
    queryKey: ["admin-users", params.toString()],
    queryFn: () => api<ListResponse>(`/api/users?${params}`),
    placeholderData: keepPreviousData,
  });
  const update = useMutation({
    mutationFn: ({ id, body }: { id: string; body: Partial<Pick<Row, "role" | "isActive">> }) =>
      api(`/api/users/${id}`, { method: "PATCH", body }),
    onSettled: () => qc.invalidateQueries({ queryKey: ["admin-users"] }),
  });

  const pages = list.data ? Math.max(1, Math.ceil(list.data.total / list.data.pageSize)) : 1;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Users</h1>
        <p className="text-sm text-slate-600 dark:text-slate-400">{list.data ? `${list.data.total} accounts` : " "}</p>
      </div>
      <Card className="p-4">
        <div className="flex flex-wrap gap-3">
          <label className="relative min-w-60 flex-1">
            <span className="sr-only">Search users</span>
            <Search className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
            <input
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder="Search name or email"
              className="w-full rounded-xl border border-slate-300 bg-white py-2 pl-9 pr-3 text-sm dark:border-slate-700 dark:bg-slate-950"
            />
          </label>
          <select
            aria-label="Filter by role"
            value={role}
            onChange={(e) => {
              setRole(e.target.value as Role | "");
              setPage(1);
            }}
            className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
          >
            <option value="">All roles</option>
            {ROLES.map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
          </select>
        </div>
      </Card>
      {update.error && <Alert>{update.error.message}</Alert>}
      {list.isPending ? (
        <Spinner />
      ) : list.error ? (
        <Alert>{list.error.message}</Alert>
      ) : list.data.users.length === 0 ? (
        <Alert tone="info">No users match your filters.</Alert>
      ) : (
        <Card className="overflow-x-auto p-0">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-200 text-xs uppercase text-slate-600 dark:text-slate-400 dark:border-slate-800">
              <tr>
                <th className="px-4 py-3">Name</th>
                <th className="px-4 py-3">Area</th>
                <th className="px-4 py-3">Role</th>
                <th className="px-4 py-3">Status</th>
              </tr>
            </thead>
            <tbody>
              {list.data.users.map((u) => {
                const self = u.id === me?.id;
                return (
                  <tr key={u.id} className="border-b border-slate-100 last:border-0 dark:border-slate-800">
                    <td className="px-4 py-3">
                      <div className="font-medium">
                        {u.name}
                        {u.isSeed && (
                          <span className="ml-2 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-amber-800 dark:bg-amber-900/40 dark:text-amber-300">
                            seed
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-slate-600 dark:text-slate-400">{u.email}</div>
                    </td>
                    <td className="px-4 py-3 text-slate-600 dark:text-slate-300">{u.area ?? "—"}</td>
                    <td className="px-4 py-3">
                      <select
                        aria-label={`Role for ${u.name}`}
                        value={u.role}
                        disabled={self || update.isPending}
                        onChange={(e) => update.mutate({ id: u.id, body: { role: e.target.value as Role } })}
                        className="rounded-lg border border-slate-300 bg-white px-2 py-1 text-sm capitalize disabled:opacity-60 dark:border-slate-700 dark:bg-slate-950"
                      >
                        {ROLES.map((r) => (
                          <option key={r} value={r}>
                            {r}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="px-4 py-3">
                      <Button
                        variant={u.isActive ? "secondary" : "primary"}
                        disabled={self || update.isPending}
                        onClick={() => update.mutate({ id: u.id, body: { isActive: !u.isActive } })}
                        className="px-3 py-1"
                      >
                        {u.isActive ? "Deactivate" : "Reactivate"}
                      </Button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </Card>
      )}
      {pages > 1 && (
        <div className="flex items-center justify-end gap-2 text-sm">
          <Button variant="secondary" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
            Previous
          </Button>
          <span>
            Page {page} of {pages}
          </span>
          <Button variant="secondary" disabled={page >= pages} onClick={() => setPage((p) => p + 1)}>
            Next
          </Button>
        </div>
      )}
    </div>
  );
}
