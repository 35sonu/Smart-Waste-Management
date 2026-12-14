import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { api, setUnauthorizedHandler, tokenStore } from "./api";
import type { User } from "./types";

interface AuthState {
  user: User | null;
  loading: boolean;
  signIn: (token: string, user: User) => void;
  signOut: () => void;
}

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const [token, setToken] = useState(tokenStore.get());

  const me = useQuery({
    queryKey: ["me", token],
    queryFn: () => api<{ user: User }>("/api/auth/me").then((r) => r.user),
    enabled: Boolean(token),
    staleTime: 60_000,
    retry: false,
  });

  const signOut = useCallback(() => {
    tokenStore.clear();
    setToken(null);
    qc.clear();
  }, [qc]);

  const signIn = useCallback(
    (newToken: string, user: User) => {
      tokenStore.set(newToken);
      qc.setQueryData(["me", newToken], user);
      setToken(newToken);
    },
    [qc],
  );

  useEffect(() => setUnauthorizedHandler(signOut), [signOut]);

  const value = useMemo<AuthState>(
    () => ({ user: token ? (me.data ?? null) : null, loading: Boolean(token) && me.isPending, signIn, signOut }),
    [token, me.data, me.isPending, signIn, signOut],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside AuthProvider");
  return ctx;
}
