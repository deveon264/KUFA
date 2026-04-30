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

// ---------------------------------------------------------------------------
// AppNotification & list query
// ---------------------------------------------------------------------------
//
// `notifications.test.tsx` drives the Notifications screen by seeding the
// list via `__setNotifications` and overriding the update-preference
// mutation with `__setUpdatePreferenceImpl`. This file owns the shared
// mock state for both flows so each test can configure them without
// re-mocking the module per-file.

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

export const getGetNotificationsQueryKey = (): readonly unknown[] => [
  "/api/notifications",
];
export const getGetNotificationsUnreadCountQueryKey = (): readonly unknown[] => [
  "/api/notifications/unread-count",
];
export const getGetNotificationPreferencesQueryKey = (params?: {
  pushToken?: string;
}): readonly unknown[] => ["/api/notification-preferences", params];

// ---------------------------------------------------------------------------
// Mark-read mutations
// ---------------------------------------------------------------------------

interface MutationResultLike<TArgs> {
  mutateAsync: (args: TArgs) => Promise<unknown>;
  isPending: boolean;
}

interface MarkReadArgs {
  id: number;
}

export const markNotificationReadMutateAsync = vi.fn(
  async (_args: MarkReadArgs) => ({ success: true }),
);
// Aliases kept for tests that imported the shorter name.
export const markNotificationReadMutate = markNotificationReadMutateAsync;
export const markReadMutateAsync = markNotificationReadMutateAsync;

export function useMarkNotificationRead(): MutationResultLike<MarkReadArgs> {
  return {
    mutateAsync: markNotificationReadMutateAsync,
    isPending: false,
  };
}

// Mirrors the server contract: returns the ids that were transitioned
// from unread to read so the screen's "Undo Mark all read" snackbar can
// post them back to /notifications/mark-unread. Tests can override the
// affected-ids list via __setMarkAllAffectedIds.
let markAllAffectedIds: number[] = [];
export function __setMarkAllAffectedIds(ids: number[]): void {
  markAllAffectedIds = ids;
}
export const markAllNotificationsReadMutateAsync = vi.fn(async () => ({
  success: true,
  affectedIds: markAllAffectedIds,
}));
// Alias kept for tests that imported the shorter name.
export const markAllNotificationsReadMutate = markAllNotificationsReadMutateAsync;
export const markAllReadMutateAsync = markAllNotificationsReadMutateAsync;

export function useMarkAllNotificationsRead(): MutationResultLike<void> {
  return {
    mutateAsync: markAllNotificationsReadMutateAsync,
    isPending: false,
  };
}

// ---------------------------------------------------------------------------
// "Undo Mark all read" — the screen calls this with the affectedIds
// returned by the previous read-all. Tests can override the impl to
// simulate a server failure via __setMarkUnreadImpl.
// ---------------------------------------------------------------------------

interface MarkUnreadArgs {
  data: { ids: number[] };
}
let markUnreadImpl: (args: MarkUnreadArgs) => Promise<unknown> = async () => ({
  success: true,
});
export function __setMarkUnreadImpl(
  fn: (args: MarkUnreadArgs) => Promise<unknown>,
): void {
  markUnreadImpl = fn;
}
export const markNotificationsUnreadMutateAsync = vi.fn(
  async (args: MarkUnreadArgs) => markUnreadImpl(args),
);
export function useMarkNotificationsUnread(): MutationResultLike<MarkUnreadArgs> {
  return {
    mutateAsync: markNotificationsUnreadMutateAsync,
    isPending: false,
  };
}

// ---------------------------------------------------------------------------
// Update-preference mutation
// ---------------------------------------------------------------------------

interface UpdatePreferenceArgs {
  data: { pushToken: string; category: string; enabled: boolean };
}

type UpdatePreferenceImpl = (args: UpdatePreferenceArgs) => Promise<unknown>;

let updatePreferenceImpl: UpdatePreferenceImpl = async () => ({});

export function __setUpdatePreferenceImpl(impl: UpdatePreferenceImpl): void {
  updatePreferenceImpl = impl;
}

export const updatePreferenceMutateAsync = vi.fn(
  async (args: UpdatePreferenceArgs) => updatePreferenceImpl(args),
);
// Alias kept for tests that imported the more specific name.
export const updateNotificationPreferenceMutate = updatePreferenceMutateAsync;

export function useUpdateNotificationPreference(): MutationResultLike<UpdatePreferenceArgs> {
  return {
    mutateAsync: updatePreferenceMutateAsync,
    isPending: false,
  };
}

// ---------------------------------------------------------------------------
// Reset
// ---------------------------------------------------------------------------

export function __resetApiClientReactMock(): void {
  notificationsQueryState = {
    data: { notifications: [] },
    isLoading: false,
    isRefetching: false,
  };
  updatePreferenceImpl = async () => ({});
  recordNotificationPermissionEvent.mockClear();
  registerPushToken.mockClear();
  unregisterPushToken.mockClear();
  refetchNotifications.mockClear();
  useGetNotifications.mockClear();
  markNotificationReadMutateAsync.mockClear();
  markAllNotificationsReadMutateAsync.mockClear();
  markNotificationsUnreadMutateAsync.mockClear();
  markAllAffectedIds = [];
  markUnreadImpl = async () => ({ success: true });
  updatePreferenceMutateAsync.mockClear();
}
