import React, { createContext, useContext } from "react";

interface MockUser {
  id: number;
  email: string;
}

interface AuthContextValue {
  user: MockUser | null;
  token: string | null;
}

const Ctx = createContext<AuthContextValue>({ user: null, token: null });

export function MockAuthProvider({
  user,
  token,
  children,
}: {
  user: MockUser | null;
  token: string | null;
  children: React.ReactNode;
}) {
  return <Ctx.Provider value={{ user, token }}>{children}</Ctx.Provider>;
}

export function useAuth(): AuthContextValue {
  return useContext(Ctx);
}
