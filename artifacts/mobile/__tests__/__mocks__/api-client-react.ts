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

// ---- AppNotification & list query --------------------------------------

export interface AppNotification {
  id: number;
  userId?: number;
  type: string;
  title: string;
  body: string;
  isRead: boolean;
  metadata?: Record<string, unknown> | null;
  createdAt: string;
}

export interface NotificationsResponse {
  notifications: AppNotification[];
}

interface NotificationsQueryState {
  data: NotificationsResponse | undefined;
  isLoading: boolean;
  isRefetching: boolean;
}

let notificationsQueryState: NotificationsQueryState = {
  data: { notifications: [] },
  isLoading: false,
  isRefetching: false,
};

export function __setNotifications(items: AppNotification[]): void {
  notificationsQueryState = {
    ...notificationsQueryState,
    data: { notifications: items },
  };
}

export function __setNotificationsQueryState(
  next: Partial<NotificationsQueryState>,
): void {
  notificationsQueryState = { ...notificationsQueryState, ...next };
}

export const refetchNotifications = vi.fn(async () => ({
  data: notificationsQueryState.data,
}));

export const useGetNotifications = vi.fn(
  (_opts?: { query?: { enabled?: boolean } }) => ({
    data: notificationsQueryState.data,
    isLoading: notificationsQueryState.isLoading,
    isRefetching: notificationsQueryState.isRefetching,
    refetch: refetchNotifications,
  }),
);

export const getGetNotificationsQueryKey = () =>
  ["/api/notifications"] as const;
export const getGetNotificationsUnreadCountQueryKey = () =>
  ["/api/notifications/unread-count"] as const;
export const getGetNotificationPreferencesQueryKey = (params?: {
  pushToken?: string;
}) => ["/api/notification-preferences", params] as const;

// ---- Mark-read mutations -----------------------------------------------

export const markNotificationReadMutateAsync = vi.fn(
  async (_args: { id: number }) => ({ success: true }),
);
// Alias kept for tests that imported the shorter name.
export const markNotificationReadMutate = markNotificationReadMutateAsync;

export function useMarkNotificationRead() {
  return { mutateAsync: markNotificationReadMutateAsync, isPending: false };
}

export const markAllNotificationsReadMutateAsync = vi.fn(async () => ({
  success: true,
}));
export const markAllNotificationsReadMutate = markAllNotificationsReadMutateAsync;

export function useMarkAllNotificationsRead() {
  return {
    mutateAsync: markAllNotificationsReadMutateAsync,
    isPending: false,
  };
}

// ---- Update-preference mutation ----------------------------------------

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
// Alias kept for tests that imported the more specific name.
export const updateNotificationPreferenceMutate = updatePreferenceMutateAsync;

export function useUpdateNotificationPreference() {
  return { mutateAsync: updatePreferenceMutateAsync, isPending: false };
}

// ---- Reset --------------------------------------------------------------

export function __resetApiClientReactMock(): void {
  notificationsQueryState = {
    data: { notifications: [] },
    isLoading: false,
    isRefetching: false,
  };
  recordNotificationPermissionEvent.mockClear();
  registerPushToken.mockClear();
  unregisterPushToken.mockClear();
  refetchNotifications.mockClear();
  useGetNotifications.mockClear();
  markNotificationReadMutateAsync.mockClear();
  markAllNotificationsReadMutateAsync.mockClear();
  updatePreferenceMutateAsync.mockClear();
  updatePreferenceImpl = async () => ({ success: true });
}
