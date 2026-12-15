import { useMutation } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { Link, Navigate, useLocation, useNavigate } from "react-router";
import { Alert, Button, Card, Field } from "../components/ui";
import { api } from "../lib/api";
import { useAuth } from "../lib/auth";
import type { Role, User } from "../lib/types";

/** Role-restricted page prefixes (mirrors the RequireAuth roles in App.tsx). */
const ROLE_PAGES: [string, Role[]][] = [
  ["/admin", ["admin"]],
  ["/collector", ["collector"]],
  ["/schedule", ["household"]],
  ["/rewards", ["household"]],
  ["/community", ["household"]],
  ["/hubs/check-in", ["household"]],
  ["/leaderboard", ["household", "admin"]],
];
const canVisit = (path: string, role: Role) =>
  ROLE_PAGES.every(([prefix, roles]) => !path.startsWith(prefix) || roles.includes(role));

export default function Login() {
  const { user, signIn } = useAuth();
  const navigate = useNavigate();
  const from = (useLocation().state as { from?: string } | null)?.from ?? "/dashboard";
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");

  const login = useMutation({
    mutationFn: () =>
      api<{ token: string; user: User }>("/api/auth/login", { method: "POST", body: { email, password } }),
    onSuccess: ({ token, user }) => {
      signIn(token, user);
      // Return to the page that asked for sign-in, unless this account's role can't open it.
      navigate(canVisit(from, user.role) ? from : "/dashboard", { replace: true });
    },
  });

  if (user) return <Navigate to={canVisit(from, user.role) ? from : "/dashboard"} replace />;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    login.mutate();
  };

  return (
    <div className="mx-auto max-w-md">
      <Card>
        <h1 className="mb-1 text-2xl font-bold">Sign in</h1>
        <p className="mb-6 text-sm text-slate-600 dark:text-slate-400">Welcome back to WasteWise.</p>
        <form onSubmit={submit} className="space-y-4" noValidate>
          {login.error && <Alert>{login.error.message}</Alert>}
          <Field
            label="Email"
            type="email"
            autoComplete="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
          <Field
            label="Password"
            type="password"
            autoComplete="current-password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
          <Button type="submit" className="w-full" disabled={login.isPending || !email || !password}>
            {login.isPending ? "Signing in…" : "Sign in"}
          </Button>
        </form>
        <p className="mt-6 text-center text-sm text-slate-600 dark:text-slate-400">
          New here?{" "}
          <Link to="/register" className="font-medium text-eco-700 hover:underline dark:text-eco-500">
            Create an account
          </Link>
        </p>
      </Card>
    </div>
  );
}
