import { vi } from "vitest";

export interface User {
  id: number;
  email: string;
  name?: string;
}

export type RecordNotificationPermissionEventRequestEventType =
  | "explainer_shown"
  | "explainer_accept"
  | "explainer_decline"
  | "os_granted"
  | "os_denied"
  | "os_undetermined";

export const recordNotificationPermissionEvent = vi.fn(async () => {});
export const registerPushToken = vi.fn(async () => {});
export const unregisterPushToken = vi.fn(async () => {});

// --- AppNotification & list query --------------------------------------

export interface AppNotification {
  id: number;
  type: string;
  title: string;
  body: string;
  isRead: boolean;
  createdAt: string;
  metadata?: Record<string, unknown> | null;
}

let notifications: AppNotification[] = [];

export function __setNotifications(next: AppNotification[]): void {
  notifications = next;
}

export const refetchNotifications = vi.fn(async () => ({ data: { notifications } }));

export function useGetNotifications(_options?: unknown): {
  data: { notifications: AppNotification[] };
  isLoading: boolean;
  isRefetching: boolean;
  refetch: typeof refetchNotifications;
} {
  return {
    data: { notifications },
    isLoading: false,
    isRefetching: false,
    refetch: refetchNotifications,
  };
}

export const getGetNotificationsQueryKey = () => ["/api/notifications"] as const;
export const getGetNotificationsUnreadCountQueryKey = () =>
  ["/api/notifications/unread-count"] as const;
export const getGetNotificationPreferencesQueryKey = (params?: { pushToken?: string }) =>
  ["/api/notification-preferences", params] as const;

// --- Mark-read mutations -----------------------------------------------

export const markNotificationReadMutateAsync = vi.fn(async (_args: { id: number }) => ({
  success: true,
}));
export function useMarkNotificationRead() {
  return { mutateAsync: markNotificationReadMutateAsync, isPending: false };
}

export const markAllNotificationsReadMutateAsync = vi.fn(async () => ({ success: true }));
export function useMarkAllNotificationsRead() {
  return {
    mutateAsync: markAllNotificationsReadMutateAsync,
    isPending: false,
  };
}

// --- Update-preference mutation ----------------------------------------

interface UpdatePrefArgs {
  data: { pushToken: string; category: string; enabled: boolean };
}

let updatePreferenceImpl: (args: UpdatePrefArgs) => Promise<unknown> = async () => ({
  success: true,
});

export function __setUpdatePreferenceImpl(
  fn: (args: UpdatePrefArgs) => Promise<unknown>,
): void {
  updatePreferenceImpl = fn;
}

export const updatePreferenceMutateAsync = vi.fn(async (args: UpdatePrefArgs) => {
  return updatePreferenceImpl(args);
});

export function useUpdateNotificationPreference() {
  return { mutateAsync: updatePreferenceMutateAsync, isPending: false };
}

// --- Reset --------------------------------------------------------------

export function __resetApiClientReactMock(): void {
  notifications = [];
  recordNotificationPermissionEvent.mockClear();
  registerPushToken.mockClear();
  unregisterPushToken.mockClear();
  refetchNotifications.mockClear();
  markNotificationReadMutateAsync.mockClear();
  markAllNotificationsReadMutateAsync.mockClear();
  updatePreferenceMutateAsync.mockClear();
  updatePreferenceImpl = async () => ({ success: true });
}
