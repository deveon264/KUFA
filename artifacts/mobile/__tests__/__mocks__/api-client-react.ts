import { vi } from "vitest";
import { useQuery, useQueryClient } from "@tanstack/react-query";

export interface User {
  id: number;
  email: string;
  name?: string;
  isAdmin?: boolean;
}

// ---------------------------------------------------------------------------
// Admin shop-review hooks (Task #239)
// ---------------------------------------------------------------------------

export const AdminListShopsStatus = {
  pending: "pending",
  approved: "approved",
  rejected: "rejected",
  suspended: "suspended",
} as const;
export type AdminListShopsStatus =
  (typeof AdminListShopsStatus)[keyof typeof AdminListShopsStatus];

export interface Shop {
  id: number;
  ownerId: number;
  name: string;
  slug: string;
  bio?: string | null;
  logoUrl?: string | null;
  bannerUrl?: string | null;
  city?: string | null;
  vendorFirstName?: string | null;
  vendorLastName?: string | null;
  vendorImageUrl?: string | null;
  shopAddress?: string | null;
  tinNumber?: string | null;
  tinExpiresAt?: string | null;
  tinCertUrl?: string | null;
  tinCertMime?: string | null;
  termsAcceptedAt?: string | null;
  status: AdminListShopsStatus;
  rejectionReason?: string | null;
  subscriptionStatus: string;
  subscriptionStartsAt?: string | null;
  subscriptionEndsAt?: string | null;
  approvedAt?: string | null;
  ownerName?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AdminShopOwner {
  id: number;
  name: string;
  email: string;
  profilePhoto?: string | null;
  createdAt: string;
}

export const ShopReviewEventAction = {
  approve: "approve",
  reject: "reject",
  suspend: "suspend",
  unsuspend: "unsuspend",
} as const;
export type ShopReviewEventAction =
  (typeof ShopReviewEventAction)[keyof typeof ShopReviewEventAction];

export interface ShopReviewEvent {
  id: number;
  shopId: number;
  action: ShopReviewEventAction;
  actorId: number | null;
  actorName: string | null;
  reason: string | null;
  createdAt: string;
}

export interface AdminShopDetail {
  shop: Shop;
  owner: AdminShopOwner;
  events: ShopReviewEvent[];
}

export interface AdminPaginatedShops {
  shops: Shop[];
  total: number;
  page: number;
  totalPages: number;
}

interface AdminListBucketState {
  total: number;
  shops: Shop[];
}

const adminBuckets: Record<AdminListShopsStatus, AdminListBucketState> = {
  pending: { total: 0, shops: [] },
  approved: { total: 0, shops: [] },
  rejected: { total: 0, shops: [] },
  suspended: { total: 0, shops: [] },
};

// Memoization cache for `useAdminListShops` results. Real react-query
// returns stable references for unchanged data, but our naive mock
// recomputes on every render — without this cache, the consuming
// screen's `useEffect([data])` would loop forever (new object each
// render → setState → re-render → new object …) and OOM the test.
const adminListResultCache = new Map<string, AdminPaginatedShops>();

function getCachedAdminListResult(
  status: AdminListShopsStatus,
  page: number,
  limit: number,
): AdminPaginatedShops {
  const bucket = adminBuckets[status];
  const start = (page - 1) * limit;
  const slice = bucket.shops.slice(start, start + limit);
  const totalPages = Math.max(1, Math.ceil(bucket.total / limit));
  // Key includes the bucket's shop ids + total so we return the same
  // reference until the underlying bucket actually changes.
  const key = JSON.stringify({
    status,
    page,
    limit,
    total: bucket.total,
    ids: slice.map((s) => s.id),
  });
  const cached = adminListResultCache.get(key);
  if (cached) return cached;
  const value: AdminPaginatedShops = {
    shops: slice,
    total: bucket.total,
    page,
    totalPages,
  };
  adminListResultCache.set(key, value);
  return value;
}

export function __setAdminBucket(
  status: AdminListShopsStatus,
  shops: Shop[],
  total?: number,
): void {
  adminBuckets[status] = {
    shops,
    total: total ?? shops.length,
  };
  adminListResultCache.clear();
}

const adminShopDetailById: Record<number, AdminShopDetail> = {};
export function __setAdminShopDetail(detail: AdminShopDetail): void {
  adminShopDetailById[detail.shop.id] = detail;
}

export const getAdminListShopsQueryKey = (params?: {
  status?: AdminListShopsStatus;
  page?: number;
  limit?: number;
}): readonly unknown[] => ["/api/admin/shops", params];

export const getAdminGetShopByIdQueryKey = (id: number): readonly unknown[] => [
  "/api/admin/shops",
  id,
];

const adminListRefetchById = new Map<string, () => Promise<unknown>>();

export const useAdminListShops = vi.fn(
  (params: {
    status?: AdminListShopsStatus;
    page?: number;
    limit?: number;
  }) => {
    const status = params?.status ?? "pending";
    const limit = params?.limit ?? 20;
    const page = params?.page ?? 1;
    const data = getCachedAdminListResult(status, page, limit);
    const refetchKey = `${status}|${page}|${limit}`;
    let refetch = adminListRefetchById.get(refetchKey);
    if (!refetch) {
      refetch = vi.fn(async () => ({ data }));
      adminListRefetchById.set(refetchKey, refetch);
    }
    return {
      data,
      isLoading: false,
      isFetching: false,
      isError: false,
      refetch,
    };
  },
);

const adminDetailRefetchById = new Map<number, () => Promise<unknown>>();

export const useAdminGetShopById = vi.fn(
  (id: number, _opts?: { query?: { enabled?: boolean } }) => {
    const detail = adminShopDetailById[id];
    let refetch = adminDetailRefetchById.get(id);
    if (!refetch) {
      refetch = vi.fn(async () => ({ data: detail }));
      adminDetailRefetchById.set(id, refetch);
    }
    return {
      data: detail,
      isLoading: false,
      isFetching: false,
      isError: !detail,
      refetch,
    };
  },
);

interface AdminApproveArgs {
  id: number;
}
interface AdminRejectArgs {
  id: number;
  data: { reason: string };
}

let adminApproveImpl: (args: AdminApproveArgs) => Promise<unknown> = async () => ({});
let adminRejectImpl: (args: AdminRejectArgs) => Promise<unknown> = async () => ({});

export function __setAdminApproveImpl(
  fn: (args: AdminApproveArgs) => Promise<unknown>,
): void {
  adminApproveImpl = fn;
}
export function __setAdminRejectImpl(
  fn: (args: AdminRejectArgs) => Promise<unknown>,
): void {
  adminRejectImpl = fn;
}

export const adminApproveMutateAsync = vi.fn(
  async (args: AdminApproveArgs) => adminApproveImpl(args),
);
export const adminRejectMutateAsync = vi.fn(
  async (args: AdminRejectArgs) => adminRejectImpl(args),
);

interface AdminMutationLike<TArgs> {
  mutate: (
    args: TArgs,
    options?: {
      onSuccess?: (data: unknown) => void;
      onError?: (err: Error) => void;
    },
  ) => void;
  mutateAsync: (args: TArgs) => Promise<unknown>;
  isPending: boolean;
}

let adminApprovePending = false;
let adminRejectPending = false;

export function __setAdminApprovePending(value: boolean): void {
  adminApprovePending = value;
}
export function __setAdminRejectPending(value: boolean): void {
  adminRejectPending = value;
}

export const useAdminApproveShop = vi.fn(
  (): AdminMutationLike<AdminApproveArgs> => ({
    // Route through the spy so tests can assert call args via
    // `adminApproveMutateAsync.toHaveBeenCalledWith(...)`. The spy
    // delegates to `adminApproveImpl`, which tests can override via
    // `__setAdminApproveImpl` to simulate success / failure.
    mutate: (args, options) => {
      void (async () => {
        try {
          const result = await adminApproveMutateAsync(args);
          options?.onSuccess?.(result);
        } catch (err) {
          options?.onError?.(err instanceof Error ? err : new Error(String(err)));
        }
      })();
    },
    mutateAsync: adminApproveMutateAsync,
    isPending: adminApprovePending,
  }),
);

export const useAdminRejectShop = vi.fn(
  (): AdminMutationLike<AdminRejectArgs> => ({
    mutate: (args, options) => {
      void (async () => {
        try {
          const result = await adminRejectMutateAsync(args);
          options?.onSuccess?.(result);
        } catch (err) {
          options?.onError?.(err instanceof Error ? err : new Error(String(err)));
        }
      })();
    },
    mutateAsync: adminRejectMutateAsync,
    isPending: adminRejectPending,
  }),
);

// ---------------------------------------------------------------------------
// Moderation mutations (Task #5) — suspend ("Hide"), warn, and delete. Same
// spy + impl-setter + pending-setter shape as approve/reject so tests can
// assert call args and simulate success / failure / in-flight state.
// ---------------------------------------------------------------------------

interface AdminSuspendArgs {
  id: number;
}
interface AdminWarnArgs {
  id: number;
  data: { message: string };
}
interface AdminDeleteArgs {
  id: number;
}

let adminSuspendImpl: (args: AdminSuspendArgs) => Promise<unknown> = async () => ({});
let adminWarnImpl: (args: AdminWarnArgs) => Promise<unknown> = async () => ({});
let adminDeleteImpl: (args: AdminDeleteArgs) => Promise<unknown> = async () => ({});

export function __setAdminSuspendImpl(
  fn: (args: AdminSuspendArgs) => Promise<unknown>,
): void {
  adminSuspendImpl = fn;
}
export function __setAdminWarnImpl(
  fn: (args: AdminWarnArgs) => Promise<unknown>,
): void {
  adminWarnImpl = fn;
}
export function __setAdminDeleteImpl(
  fn: (args: AdminDeleteArgs) => Promise<unknown>,
): void {
  adminDeleteImpl = fn;
}

export const adminSuspendMutateAsync = vi.fn(
  async (args: AdminSuspendArgs) => adminSuspendImpl(args),
);
export const adminWarnMutateAsync = vi.fn(
  async (args: AdminWarnArgs) => adminWarnImpl(args),
);
export const adminDeleteMutateAsync = vi.fn(
  async (args: AdminDeleteArgs) => adminDeleteImpl(args),
);

let adminSuspendPending = false;
let adminWarnPending = false;
let adminDeletePending = false;

export function __setAdminSuspendPending(value: boolean): void {
  adminSuspendPending = value;
}
export function __setAdminWarnPending(value: boolean): void {
  adminWarnPending = value;
}
export function __setAdminDeletePending(value: boolean): void {
  adminDeletePending = value;
}

function makeAdminMutationHook<TArgs>(
  spy: (args: TArgs) => Promise<unknown>,
  getPending: () => boolean,
) {
  return (): AdminMutationLike<TArgs> => ({
    mutate: (args, options) => {
      void (async () => {
        try {
          const result = await spy(args);
          options?.onSuccess?.(result);
        } catch (err) {
          options?.onError?.(err instanceof Error ? err : new Error(String(err)));
        }
      })();
    },
    mutateAsync: spy,
    isPending: getPending(),
  });
}

export const useAdminSuspendShop = vi.fn(
  makeAdminMutationHook<AdminSuspendArgs>(
    adminSuspendMutateAsync,
    () => adminSuspendPending,
  ),
);
export const useAdminWarnShop = vi.fn(
  makeAdminMutationHook<AdminWarnArgs>(
    adminWarnMutateAsync,
    () => adminWarnPending,
  ),
);
export const useAdminDeleteShop = vi.fn(
  makeAdminMutationHook<AdminDeleteArgs>(
    adminDeleteMutateAsync,
    () => adminDeletePending,
  ),
);

export function __resetAdminMocks(): void {
  for (const key of Object.keys(adminBuckets) as AdminListShopsStatus[]) {
    adminBuckets[key] = { total: 0, shops: [] };
  }
  for (const key of Object.keys(adminShopDetailById)) {
    delete adminShopDetailById[Number(key)];
  }
  adminListResultCache.clear();
  adminListRefetchById.clear();
  adminDetailRefetchById.clear();
  adminApproveImpl = async () => ({});
  adminRejectImpl = async () => ({});
  adminSuspendImpl = async () => ({});
  adminWarnImpl = async () => ({});
  adminDeleteImpl = async () => ({});
  adminApprovePending = false;
  adminRejectPending = false;
  adminSuspendPending = false;
  adminWarnPending = false;
  adminDeletePending = false;
  adminApproveMutateAsync.mockClear();
  adminRejectMutateAsync.mockClear();
  adminSuspendMutateAsync.mockClear();
  adminWarnMutateAsync.mockClear();
  adminDeleteMutateAsync.mockClear();
  useAdminListShops.mockClear();
  useAdminGetShopById.mockClear();
  useAdminApproveShop.mockClear();
  useAdminRejectShop.mockClear();
  useAdminSuspendShop.mockClear();
  useAdminWarnShop.mockClear();
  useAdminDeleteShop.mockClear();
}

// ---------------------------------------------------------------------------
// useGetMyOwnedShops (Task #265 / #267) — drives /shop/picker.tsx so admins
// who own ≥2 storefronts can pick which one to manage. Tests seed the
// list via __setMyOwnedShops and override loading state with
// __setMyOwnedShopsQueryState when needed.
// ---------------------------------------------------------------------------

interface MyOwnedShopsResponse {
  shops: Shop[];
}

interface MyOwnedShopsQueryState {
  data: MyOwnedShopsResponse | undefined;
  isLoading: boolean;
  isSuccess: boolean;
  isError: boolean;
}

let myOwnedShopsState: MyOwnedShopsQueryState = {
  data: { shops: [] },
  isLoading: false,
  isSuccess: true,
  isError: false,
};

export function __setMyOwnedShops(shops: Shop[]): void {
  myOwnedShopsState = {
    ...myOwnedShopsState,
    data: { shops },
    isSuccess: true,
    isLoading: false,
    isError: false,
  };
}

export function __setMyOwnedShopsQueryState(
  next: Partial<MyOwnedShopsQueryState>,
): void {
  myOwnedShopsState = { ...myOwnedShopsState, ...next };
}

export const refetchMyOwnedShops = vi.fn(async () => ({
  data: myOwnedShopsState.data,
}));

export const useGetMyOwnedShops = vi.fn(
  (_opts?: { query?: { staleTime?: number; enabled?: boolean } }) => ({
    data: myOwnedShopsState.data,
    isLoading: myOwnedShopsState.isLoading,
    isSuccess: myOwnedShopsState.isSuccess,
    isError: myOwnedShopsState.isError,
    refetch: refetchMyOwnedShops,
  }),
);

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
// Chat hooks — exercised by `chatOptimisticUpload.test.tsx` to drive the
// optimistic photo / video / file send flow on the chat screen. The
// `useGetMessages` hook is wired through the real react-query so the
// screen's `queryClient.setQueryData` writes (insert temp bubble, swap
// in real server message, drop on cancel/error) propagate back to the
// component as actual re-renders. The send-* upload functions are
// vi.fn-backed so tests can assert call args and resolve / reject the
// promise on demand to drive the optimistic reconciliation.
// ---------------------------------------------------------------------------

export type CustomFetchOptions = {
  signal?: AbortSignal;
  onUploadProgress?: (event: { loaded: number; total: number; ratio: number }) => void;
};

export interface ChatMessage {
  id: number;
  conversationId: number;
  senderId: number;
  text: string;
  imageUrl?: string | null;
  locationLat?: string | null;
  locationLng?: string | null;
  locationName?: string | null;
  replyToId?: number | null;
  replyTo?: { id: number; senderId: number; text: string } | null;
  createdAt: string;
}

// Per-conversation seed list. The chat-screen mutates the react-query
// cache directly via setQueryData; queryFn returns the cache value back
// (when present) so a refetch triggered by `invalidateQueries` doesn't
// blow away an optimistic temp bubble. When no cache entry exists yet
// (e.g. brand-new conv just got its real id), queryFn falls back to this
// seed list.
const messagesByConv: Record<number, ChatMessage[]> = {};
export function __setMessagesForConv(convId: number, msgs: ChatMessage[]): void {
  messagesByConv[convId] = msgs;
}

export const getGetMessagesQueryKey = (id: number): readonly unknown[] => [
  "/api/messages",
  id,
];
export const getGetConversationsQueryKey = (): readonly unknown[] => [
  "/api/conversations",
];
export const getGetUnreadCountQueryKey = (): readonly unknown[] => [
  "/api/conversations/unread-count",
];
export const getCheckReviewEligibilityQueryKey = (id: number): readonly unknown[] => [
  "/api/reviews/eligibility",
  id,
];

export function useGetMessages(
  id: number,
  opts?: { query?: { enabled?: boolean; refetchOnWindowFocus?: boolean; staleTime?: number } },
) {
  const queryClient = useQueryClient();
  const queryKey = getGetMessagesQueryKey(id);
  const enabled = opts?.query?.enabled !== false && id > 0;
  return useQuery({
    queryKey,
    queryFn: async () => {
      const current = queryClient.getQueryData<ChatMessage[]>(queryKey);
      if (current !== undefined) return current;
      return messagesByConv[id] ?? [];
    },
    enabled,
    refetchOnWindowFocus: false,
    staleTime: 0,
    gcTime: 0,
  });
}

let conversationsList: unknown[] = [];
export function __setConversations(list: unknown[]): void {
  conversationsList = list;
}
export function useGetConversations(
  _params?: unknown,
  opts?: { query?: { enabled?: boolean } },
) {
  return useQuery({
    queryKey: getGetConversationsQueryKey(),
    queryFn: async () => conversationsList,
    enabled: opts?.query?.enabled !== false,
    staleTime: 0,
    gcTime: 0,
  });
}

let reviewEligibility: { canReview: boolean; alreadyReviewed?: boolean } = {
  canReview: false,
  alreadyReviewed: false,
};
export function __setReviewEligibility(value: typeof reviewEligibility): void {
  reviewEligibility = value;
}
export function useCheckReviewEligibility(
  _id: number,
  opts?: { query?: { enabled?: boolean } },
) {
  const enabled = opts?.query?.enabled !== false;
  return useQuery({
    queryKey: ["/api/reviews/eligibility", _id],
    queryFn: async () => reviewEligibility,
    enabled,
    staleTime: 0,
    gcTime: 0,
  });
}

interface SendMessageArgs {
  data: Record<string, unknown>;
}
export const sendMessageMutateAsync = vi.fn(async (_args: SendMessageArgs) => ({
  id: 1,
  conversationId: 1,
  senderId: 1,
  text: "ok",
  createdAt: new Date().toISOString(),
}));
export function useSendMessage(): MutationResultLike<SendMessageArgs> {
  return { mutateAsync: sendMessageMutateAsync, isPending: false };
}

export const blockUserMutateAsync = vi.fn(async (_args: { id: number }) => ({}));
export function useBlockUser(): MutationResultLike<{ id: number }> {
  return { mutateAsync: blockUserMutateAsync, isPending: false };
}

export const reportUserMutateAsync = vi.fn(async (_args: unknown) => ({}));
export function useReportUser(): MutationResultLike<unknown> {
  return { mutateAsync: reportUserMutateAsync, isPending: false };
}

export const deleteConversationMutateAsync = vi.fn(
  async (_args: { id: number }) => ({}),
);
export function useDeleteConversation(): MutationResultLike<{ id: number }> {
  return { mutateAsync: deleteConversationMutateAsync, isPending: false };
}

export const markConversationReadMutateAsync = vi.fn(
  async (_args: { id: number; data: { lastReadMessageId: number } }) => ({
    success: true,
  }),
);
export function useMarkConversationRead(): MutationResultLike<{
  id: number;
  data: { lastReadMessageId: number };
}> {
  return { mutateAsync: markConversationReadMutateAsync, isPending: false };
}

// ---------------------------------------------------------------------------
// send-image / send-video / send-file uploaders. These are NOT react-query
// hooks — the chat screen calls them as bare async functions so it can
// thread an AbortController + onUploadProgress through. Tests override
// the impl via __setSend{Image,Video,File}Impl to control timing and
// resolution.
// ---------------------------------------------------------------------------

type SendImageArgs = {
  image: unknown;
  text?: string;
  conversationId?: string;
  receiverId: string;
  listingId: string;
  replyToId?: string;
};
type SendVideoArgs = {
  video: unknown;
  conversationId?: string;
  receiverId: string;
  listingId: string;
  replyToId?: string;
};
type SendFileArgs = {
  file: unknown;
  fileName: string;
  conversationId?: string;
  receiverId: string;
  listingId: string;
  replyToId?: string;
};

let sendImageImpl: (
  args: SendImageArgs,
  opts?: CustomFetchOptions,
) => Promise<ChatMessage> = async () => {
  throw new Error("sendImageMessage impl not configured for this test");
};
let sendVideoImpl: (
  args: SendVideoArgs,
  opts?: CustomFetchOptions,
) => Promise<ChatMessage> = async () => {
  throw new Error("sendVideoMessage impl not configured for this test");
};
let sendFileImpl: (
  args: SendFileArgs,
  opts?: CustomFetchOptions,
) => Promise<ChatMessage> = async () => {
  throw new Error("sendFileMessage impl not configured for this test");
};

export function __setSendImageImpl(
  fn: (args: SendImageArgs, opts?: CustomFetchOptions) => Promise<ChatMessage>,
): void {
  sendImageImpl = fn;
}
export function __setSendVideoImpl(
  fn: (args: SendVideoArgs, opts?: CustomFetchOptions) => Promise<ChatMessage>,
): void {
  sendVideoImpl = fn;
}
export function __setSendFileImpl(
  fn: (args: SendFileArgs, opts?: CustomFetchOptions) => Promise<ChatMessage>,
): void {
  sendFileImpl = fn;
}

export const sendImageMessage = vi.fn(
  async (args: SendImageArgs, opts?: CustomFetchOptions) => sendImageImpl(args, opts),
);
export const sendVideoMessage = vi.fn(
  async (args: SendVideoArgs, opts?: CustomFetchOptions) => sendVideoImpl(args, opts),
);
export const sendFileMessage = vi.fn(
  async (args: SendFileArgs, opts?: CustomFetchOptions) => sendFileImpl(args, opts),
);

// useCreateReview is imported by RatingModal — chat tests stub the
// component out entirely, but we expose this so existing usage keeps
// type-checking and any future chat/rating test paths work.
export const createReviewMutateAsync = vi.fn(async (_args: unknown) => ({}));
export function useCreateReview(): MutationResultLike<unknown> {
  return { mutateAsync: createReviewMutateAsync, isPending: false };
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
  // Chat hook resets
  for (const key of Object.keys(messagesByConv)) {
    delete messagesByConv[Number(key)];
  }
  conversationsList = [];
  reviewEligibility = { canReview: false, alreadyReviewed: false };
  sendImageImpl = async () => {
    throw new Error("sendImageMessage impl not configured for this test");
  };
  sendVideoImpl = async () => {
    throw new Error("sendVideoMessage impl not configured for this test");
  };
  sendFileImpl = async () => {
    throw new Error("sendFileMessage impl not configured for this test");
  };
  sendImageMessage.mockClear();
  sendVideoMessage.mockClear();
  sendFileMessage.mockClear();
  sendMessageMutateAsync.mockClear();
  blockUserMutateAsync.mockClear();
  reportUserMutateAsync.mockClear();
  deleteConversationMutateAsync.mockClear();
  markConversationReadMutateAsync.mockClear();
  createReviewMutateAsync.mockClear();
  myOwnedShopsState = {
    data: { shops: [] },
    isLoading: false,
    isSuccess: true,
    isError: false,
  };
  refetchMyOwnedShops.mockClear();
  useGetMyOwnedShops.mockClear();
  __resetAdminMocks();
}
