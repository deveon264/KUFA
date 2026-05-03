import React, { createContext, useContext, useState, useEffect, useCallback } from "react";
import AsyncStorage from "@react-native-async-storage/async-storage";
import {
  login as apiLogin,
  register as apiRegister,
  getMyProfile,
  cancelAccountDeletion,
} from "@workspace/api-client-react";
import type { User } from "@workspace/api-client-react";
import {
  PUSH_TOKEN_STORAGE_KEY,
  unregisterPushTokenWithServer,
} from "@/lib/pushNotifications";
import { clearAllShopApplyDrafts } from "@/lib/shopApplyDraft";

const DELETION_NOTICE_STORAGE_KEY = "kufa_deletion_cancelled_notice";

interface StoredDeletionNotice {
  deletionScheduledAt: string | null;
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
  /**
   * When the user signs back in while their account had a pending
   * deletion, this is set to true after the client successfully calls
   * /users/cancel-deletion. UI surfaces (e.g. the home screen) read this
   * to show a friendly "deletion cancelled" banner. Call
   * `dismissDeletionCancelledNotice` to clear it once acknowledged.
   */
  deletionCancelledNotice: boolean;
  /**
   * ISO timestamp of when the deletion request was originally made
   * (mirrors `AuthResponse.deletionScheduledAt` from the login response).
   * Permanent removal happens 90 days after this timestamp. The home
   * screen banner uses this to tell the user how close they came to
   * losing their account. `null` when the field was missing on the
   * login response (older API, or no pending deletion at login time).
   */
  deletionScheduledAt: string | null;
  dismissDeletionCancelledNotice: () => void;
}

const AuthContext = createContext<AuthContextType | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [deletionCancelledNotice, setDeletionCancelledNotice] = useState(false);
  const [deletionScheduledAt, setDeletionScheduledAt] = useState<string | null>(null);

  useEffect(() => {
    loadStoredAuth();
  }, []);

  // Note: Expo push token registration is owned by NotificationPermissionProvider,
  // which only registers after the user has been shown an in-app explainer
  // and the OS-level permission has been granted.

  const loadStoredAuth = async () => {
    try {
      const storedToken = await AsyncStorage.getItem("kufa_token");
      const storedUser = await AsyncStorage.getItem("kufa_user");
      if (storedToken && storedUser) {
        setToken(storedToken);
        setUser(JSON.parse(storedUser));
      }
      // Rehydrate any pending "deletion cancelled" banner that was written
      // during a previous login but never acknowledged. Without this, an
      // app restart between login and the home screen would silently swallow
      // an important reassurance for the user.
      const storedNotice = await AsyncStorage.getItem(DELETION_NOTICE_STORAGE_KEY);
      if (storedNotice) {
        try {
          const parsed: StoredDeletionNotice = JSON.parse(storedNotice);
          setDeletionCancelledNotice(true);
          setDeletionScheduledAt(parsed.deletionScheduledAt ?? null);
        } catch {
          // Stored payload was corrupt — drop it so we don't keep retrying.
          await AsyncStorage.removeItem(DELETION_NOTICE_STORAGE_KEY);
        }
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
    setUser(data.user);

    // If the server reports a pending account deletion, confirm the
    // cancellation by calling /users/cancel-deletion and surface a banner
    // so the user knows their previous "delete in 90 days" request was
    // reverted. Wording is kept consistent with the deletion alert in
    // settings.tsx ("If you log back in before then, the deletion will be
    // cancelled."). Failure here is non-fatal — the next successful login
    // will re-prompt the same flow.
    if (data.pendingDeletion) {
      try {
        await cancelAccountDeletion();
        setDeletionCancelledNotice(true);
        setDeletionScheduledAt(data.deletionScheduledAt ?? null);
        // Persist so the banner survives an app restart between login and
        // the user actually seeing/dismissing it on the home screen.
        const payload: StoredDeletionNotice = {
          deletionScheduledAt: data.deletionScheduledAt ?? null,
        };
        try {
          await AsyncStorage.setItem(
            DELETION_NOTICE_STORAGE_KEY,
            JSON.stringify(payload),
          );
        } catch (storageErr) {
          console.warn("Failed to persist deletion-cancelled notice:", storageErr);
        }
      } catch (e) {
        console.warn("Failed to confirm cancel-deletion after login:", e);
      }
    }
  }, []);

  const handleRegister = useCallback(async (regData: { name: string; email: string; password: string; phone: string; city?: string }) => {
    const data = await apiRegister(regData);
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
    await AsyncStorage.removeItem(DELETION_NOTICE_STORAGE_KEY);
    // Task #257 — wipe any in-progress "Open a Shop" drafts so a draft
    // can never leak from one signed-in user into the next account on
    // the same device.
    await clearAllShopApplyDrafts();
    setToken(null);
    setUser(null);
    setDeletionCancelledNotice(false);
    setDeletionScheduledAt(null);
  }, []);

  const dismissDeletionCancelledNotice = useCallback(() => {
    setDeletionCancelledNotice(false);
    setDeletionScheduledAt(null);
    // Clear the persisted copy so the banner doesn't reappear on next launch.
    AsyncStorage.removeItem(DELETION_NOTICE_STORAGE_KEY).catch((e) => {
      console.warn("Failed to clear stored deletion-cancelled notice:", e);
    });
  }, []);

  const updateUser = useCallback((updatedUser: User) => {
    setUser(updatedUser);
    AsyncStorage.setItem("kufa_user", JSON.stringify(updatedUser));
  }, []);

  const refreshProfile = useCallback(async () => {
    if (!token) return;
    try {
      const data = await getMyProfile();
      updateUser(data);
    } catch (e) {
      console.error("Failed to refresh profile:", e);
    }
  }, [token, updateUser]);

  return (
    <AuthContext.Provider
      value={{
        user,
        token,
        isLoading,
        login: handleLogin,
        register: handleRegister,
        logout,
        updateUser,
        refreshProfile,
        deletionCancelledNotice,
        deletionScheduledAt,
        dismissDeletionCancelledNotice,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
}
