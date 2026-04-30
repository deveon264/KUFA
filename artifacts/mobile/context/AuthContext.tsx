import React, { createContext, useContext, useState, useEffect, useCallback, useRef } from "react";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { API_BASE } from "@/constants/api";
import {
  getExpoPushToken,
  registerPushTokenWithServer,
  unregisterPushTokenWithServer,
} from "@/lib/pushNotifications";

const PUSH_TOKEN_STORAGE_KEY = "kufa_push_token";

interface User {
  id: number;
  name: string;
  email: string;
  phone: string;
  city?: string | null;
  profilePhoto?: string | null;
  isVerified: boolean;
  rating?: number | null;
  reviewCount?: number;
  listingsCount: number;
  savedCount: number;
  createdAt: string;
}

interface AuthContextType {
  user: User | null;
  token: string | null;
  isLoading: boolean;
  login: (email: string, password: string) => Promise<void>;
  register: (data: { name: string; email: string; password: string; phone: string; city?: string }) => Promise<void>;
  logout: () => Promise<void>;
  updateUser: (user: User) => void;
  refreshProfile: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType | null>(null);

async function apiFetch<T>(path: string, options: RequestInit = {}): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      ...options.headers,
    },
  });
  const text = await res.text();
  let data: unknown;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  if (!res.ok) {
    const errMsg = (data && typeof data === "object" && "error" in data)
      ? (data as { error: string }).error
      : `Request failed (${res.status})`;
    throw new Error(errMsg);
  }
  return data as T;
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const lastRegisteredUserIdRef = useRef<number | null>(null);

  useEffect(() => {
    loadStoredAuth();
  }, []);

  // Register an Expo push token with the server whenever an authenticated
  // user is present. Re-runs if the user id changes (different account on
  // the same device).
  useEffect(() => {
    if (!user || !token) {
      lastRegisteredUserIdRef.current = null;
      return;
    }
    if (lastRegisteredUserIdRef.current === user.id) return;
    lastRegisteredUserIdRef.current = user.id;

    let cancelled = false;
    (async () => {
      try {
        const expoToken = await getExpoPushToken();
        if (cancelled || !expoToken) return;
        await registerPushTokenWithServer(expoToken);
        await AsyncStorage.setItem(PUSH_TOKEN_STORAGE_KEY, expoToken);
      } catch (err) {
        console.warn("Push token registration failed:", err);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [user, token]);

  const loadStoredAuth = async () => {
    try {
      const storedToken = await AsyncStorage.getItem("kufa_token");
      const storedUser = await AsyncStorage.getItem("kufa_user");
      if (storedToken && storedUser) {
        setToken(storedToken);
        setUser(JSON.parse(storedUser));
      }
    } catch (e) {
      console.error("Failed to load auth:", e);
    } finally {
      setIsLoading(false);
    }
  };

  const handleLogin = useCallback(async (email: string, password: string) => {
    const data = await apiFetch<{ token: string; user: User }>("/auth/login", {
      method: "POST",
      body: JSON.stringify({ email, password }),
    });
    await AsyncStorage.setItem("kufa_token", data.token);
    await AsyncStorage.setItem("kufa_user", JSON.stringify(data.user));
    setToken(data.token);
    setUser(data.user);
  }, []);

  const handleRegister = useCallback(async (regData: { name: string; email: string; password: string; phone: string; city?: string }) => {
    const data = await apiFetch<{ token: string; user: User }>("/auth/register", {
      method: "POST",
      body: JSON.stringify(regData),
    });
    await AsyncStorage.setItem("kufa_token", data.token);
    await AsyncStorage.setItem("kufa_user", JSON.stringify(data.user));
    setToken(data.token);
    setUser(data.user);
  }, []);

  const logout = useCallback(async () => {
    const storedPushToken = await AsyncStorage.getItem(PUSH_TOKEN_STORAGE_KEY);
    if (storedPushToken) {
      // Best-effort: tell the server to drop this device's push token so
      // the previous user stops receiving notifications on it. We do this
      // before clearing the auth token so the request is authenticated.
      await unregisterPushTokenWithServer(storedPushToken);
      await AsyncStorage.removeItem(PUSH_TOKEN_STORAGE_KEY);
    }
    await AsyncStorage.removeItem("kufa_token");
    await AsyncStorage.removeItem("kufa_user");
    lastRegisteredUserIdRef.current = null;
    setToken(null);
    setUser(null);
  }, []);

  const updateUser = useCallback((updatedUser: User) => {
    setUser(updatedUser);
    AsyncStorage.setItem("kufa_user", JSON.stringify(updatedUser));
  }, []);

  const refreshProfile = useCallback(async () => {
    if (!token) return;
    try {
      const data = await apiFetch<User>("/users/me", {
        headers: { Authorization: `Bearer ${token}` },
      });
      updateUser(data);
    } catch (e) {
      console.error("Failed to refresh profile:", e);
    }
  }, [token, updateUser]);

  return (
    <AuthContext.Provider value={{ user, token, isLoading, login: handleLogin, register: handleRegister, logout, updateUser, refreshProfile }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
}
