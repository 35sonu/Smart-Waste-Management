import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Copy, Flame, Gift, KeyRound } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Alert, Button, Card, Field, Select } from "../components/ui";
import { api, fieldErrors, tokenStore } from "../lib/api";
import { useAuth } from "../lib/auth";
import type { Area, User } from "../lib/types";

function ProfileForm({ user }: { user: User }) {
  const qc = useQueryClient();
  const [name, setName] = useState(user.name);
  const [areaId, setAreaId] = useState(user.area?.id ?? "");
  const areas = useQuery({
    queryKey: ["areas"],
    queryFn: () => api<{ areas: Area[] }>("/api/areas").then((r) => r.areas),
  });
  const save = useMutation({
    mutationFn: () => api<{ user: User }>("/api/users/me", { method: "PATCH", body: { name, areaId: areaId || null } }),
    onSuccess: ({ user }) => qc.setQueryData(["me", tokenStore.get()], user),
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    save.mutate();
  };
  return (
    <form onSubmit={submit} className="space-y-4">
      {save.isSuccess && <Alert tone="success">Profile saved.</Alert>}
      {save.error && !fieldErrors(save.error).name && <Alert>{save.error.message}</Alert>}
      <Field
        label="Full name"
        value={name}
        onChange={(e) => setName(e.target.value)}
        error={fieldErrors(save.error).name}
      />
      <Field label="Email" value={user.email} disabled hint="Contact an admin to change your email." />
      <Select label="Area" value={areaId} onChange={(e) => setAreaId(e.target.value)}>
        <option value="">Not set</option>
        {areas.data?.map((a) => (
          <option key={a.id} value={a.id}>
            {a.name}
          </option>
        ))}
      </Select>
      <Button type="submit" disabled={save.isPending}>
        {save.isPending ? "Saving…" : "Save changes"}
      </Button>
    </form>
  );
}

function PasswordForm() {
  const { signIn, user } = useAuth();
  const [currentPassword, setCurrent] = useState("");
  const [newPassword, setNew] = useState("");
  const change = useMutation({
    mutationFn: () =>
      api<{ token: string }>("/api/users/me/password", { method: "POST", body: { currentPassword, newPassword } }),
    onSuccess: ({ token }) => {
      // Other sessions are now signed out; this one keeps working with the fresh token.
      signIn(token, user!);
      setCurrent("");
      setNew("");
    },
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    change.mutate();
  };
  const errors = fieldErrors(change.error);
  return (
    <form onSubmit={submit} className="space-y-4">
      {change.isSuccess && <Alert tone="success">Password changed. Other devices have been signed out.</Alert>}
      {change.error && !errors.newPassword && <Alert>{change.error.message}</Alert>}
      <Field
        label="Current password"
        type="password"
        autoComplete="current-password"
        value={currentPassword}
        onChange={(e) => setCurrent(e.target.value)}
      />
      <Field
        label="New password"
        type="password"
        autoComplete="new-password"
        value={newPassword}
        onChange={(e) => setNew(e.target.value)}
        error={errors.newPassword}
        hint="At least 8 characters, with a letter and a number."
      />
      <Button type="submit" variant="secondary" disabled={change.isPending || !currentPassword || !newPassword}>
        <KeyRound className="h-4 w-4" /> Change password
      </Button>
    </form>
  );
}

export default function Profile() {
  const { user } = useAuth();
  const [copied, setCopied] = useState(false);
  if (!user) return null;
  const inviteLink = `${window.location.origin}/register?ref=${user.referralCode}`;
  const copy = async () => {
    await navigator.clipboard?.writeText(inviteLink);
    setCopied(true);
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Your profile</h1>
        <p className="text-sm text-slate-600 dark:text-slate-400">
          Member since {new Date(user.createdAt).toLocaleDateString(undefined, { month: "long", year: "numeric" })}
        </p>
      </div>
      {user.role === "household" && (
        <div className="grid gap-4 sm:grid-cols-3">
          <Card>
            <p className="text-xs uppercase tracking-wide text-slate-600 dark:text-slate-400">Eco level</p>
            <p className="mt-1 text-xl font-semibold text-eco-700 dark:text-eco-500">{user.level?.name ?? "—"}</p>
          </Card>
          <Card>
            <p className="flex items-center gap-1 text-xs uppercase tracking-wide text-slate-600 dark:text-slate-400">
              <Flame className="h-3.5 w-3.5" /> Streak
            </p>
            <p className="mt-1 text-xl font-semibold">
              {user.streakDays} day{user.streakDays === 1 ? "" : "s"}
            </p>
          </Card>
          <Card>
            <p className="flex items-center gap-1 text-xs uppercase tracking-wide text-slate-600 dark:text-slate-400">
              <Gift className="h-3.5 w-3.5" /> Invite friends
            </p>
            <div className="mt-1 flex items-center gap-2">
              <code className="text-xl font-semibold tracking-widest">{user.referralCode}</code>
              <Button variant="ghost" onClick={copy} aria-label="Copy invite link">
                <Copy className="h-4 w-4" />
              </Button>
            </div>
            {copied && <p className="text-xs text-eco-700">Invite link copied</p>}
          </Card>
        </div>
      )}
      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <h2 className="mb-4 font-semibold">Details</h2>
          <ProfileForm user={user} />
        </Card>
        <Card>
          <h2 className="mb-4 font-semibold">Password</h2>
          <PasswordForm />
        </Card>
      </div>
    </div>
  );
}
