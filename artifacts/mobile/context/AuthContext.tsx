import React, { createContext, useContext, useState, useEffect, useCallback } from "react";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { login as apiLogin, register as apiRegister, getMyProfile } from "@workspace/api-client-react";

interface User {
  id: number;
  name: string;
  email: string;
  phone: string;
  city?: string | null;
  profilePhoto?: string | null;
  isVerified: boolean;
  rating?: number | null;
  listingsCount: number;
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

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    loadStoredAuth();
  }, []);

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
    const data = await apiLogin({ email, password });
    await AsyncStorage.setItem("kufa_token", data.token);
    await AsyncStorage.setItem("kufa_user", JSON.stringify(data.user));
    setToken(data.token);
    setUser(data.user as User);
  }, []);

  const handleRegister = useCallback(async (regData: { name: string; email: string; password: string; phone: string; city?: string }) => {
    const data = await apiRegister(regData);
    await AsyncStorage.setItem("kufa_token", data.token);
    await AsyncStorage.setItem("kufa_user", JSON.stringify(data.user));
    setToken(data.token);
    setUser(data.user as User);
  }, []);

  const logout = useCallback(async () => {
    await AsyncStorage.removeItem("kufa_token");
    await AsyncStorage.removeItem("kufa_user");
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
      const data = await getMyProfile();
      updateUser(data as User);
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
