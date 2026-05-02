import React, { createContext, useContext } from "react";

interface MockUser {
  id: number;
  email: string;
  isAdmin?: boolean;
}

interface AuthContextValue {
  user: MockUser | null;
  token: string | null;
  isLoading?: boolean;
}

const Ctx = createContext<AuthContextValue>({ user: null, token: null, isLoading: false });

export function MockAuthProvider({
  user,
  token,
  isLoading = false,
  children,
}: {
  user: MockUser | null;
  token: string | null;
  isLoading?: boolean;
  children: React.ReactNode;
}) {
  return <Ctx.Provider value={{ user, token, isLoading }}>{children}</Ctx.Provider>;
}

export function useAuth(): AuthContextValue {
  return useContext(Ctx);
}
