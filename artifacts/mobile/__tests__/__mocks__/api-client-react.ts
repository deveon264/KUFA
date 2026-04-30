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
