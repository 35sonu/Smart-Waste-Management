import { useMutation, useQuery } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { Link, Navigate, useSearchParams } from "react-router";
import { Alert, Button, Card, Field, Select } from "../components/ui";
import { api, fieldErrors } from "../lib/api";
import { useAuth } from "../lib/auth";
import type { Area, User } from "../lib/types";

export default function Register() {
  const { user, signIn } = useAuth();
  const [params] = useSearchParams();
  const [form, setForm] = useState({
    name: "",
    email: "",
    password: "",
    areaId: "",
    referralCode: params.get("ref") ?? "",
  });
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) =>
    setForm((f) => ({ ...f, [k]: e.target.value }));

  const areas = useQuery({
    queryKey: ["areas"],
    queryFn: () => api<{ areas: Area[] }>("/api/areas").then((r) => r.areas),
  });
  const register = useMutation({
    mutationFn: () =>
      api<{ token: string; user: User }>("/api/auth/register", {
        method: "POST",
        body: { ...form, areaId: form.areaId || undefined, referralCode: form.referralCode || undefined },
      }),
    onSuccess: ({ token, user }) => signIn(token, user),
  });

  // Also covers the moment right after sign-up, when the user is set before navigate() runs.
  if (user) return <Navigate to="/dashboard" replace />;
  const errors = fieldErrors(register.error);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    register.mutate();
  };

  return (
    <div className="mx-auto max-w-md">
      <Card>
        <h1 className="mb-1 text-2xl font-bold">Create your account</h1>
        <p className="mb-6 text-sm text-slate-600 dark:text-slate-400">Book pickups, sort smarter and earn rewards.</p>
        <form onSubmit={submit} className="space-y-4" noValidate>
          {register.error && !Object.keys(errors).length && <Alert>{register.error.message}</Alert>}
          <Field
            label="Full name"
            autoComplete="name"
            required
            value={form.name}
            onChange={set("name")}
            error={errors.name}
          />
          <Field
            label="Email"
            type="email"
            autoComplete="email"
            required
            value={form.email}
            onChange={set("email")}
            error={errors.email}
          />
          <Field
            label="Password"
            type="password"
            autoComplete="new-password"
            required
            value={form.password}
            onChange={set("password")}
            error={errors.password}
            hint="At least 8 characters, with a letter and a number."
          />
          <Select label="Your area" value={form.areaId} onChange={set("areaId")}>
            <option value="">Choose later</option>
            {areas.data?.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}, {a.city}
              </option>
            ))}
          </Select>
          <Field
            label="Referral code (optional)"
            value={form.referralCode}
            onChange={set("referralCode")}
            error={errors.referralCode}
            maxLength={8}
          />
          <Button type="submit" className="w-full" disabled={register.isPending}>
            {register.isPending ? "Creating account…" : "Create account"}
          </Button>
        </form>
        <p className="mt-6 text-center text-sm text-slate-600 dark:text-slate-400">
          Already have an account?{" "}
          <Link to="/login" className="font-medium text-eco-700 hover:underline dark:text-eco-500">
            Sign in
          </Link>
        </p>
      </Card>
    </div>
  );
}
