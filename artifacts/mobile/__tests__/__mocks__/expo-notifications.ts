import { vi } from "vitest";

export type PermissionStatus = "granted" | "denied" | "undetermined";

let currentStatus: PermissionStatus = "undetermined";
let requestedStatus: PermissionStatus = "granted";

export const AndroidImportance = {
  HIGH: 4,
  DEFAULT: 3,
};

export const getPermissionsAsync = vi.fn(async () => ({
  status: currentStatus,
}));

export const requestPermissionsAsync = vi.fn(async () => {
  currentStatus = requestedStatus;
  return { status: requestedStatus };
});

export const getExpoPushTokenAsync = vi.fn(async () => ({
  data: "ExponentPushToken[test-token]",
}));

export const setNotificationHandler = vi.fn();
export const setNotificationChannelAsync = vi.fn(async () => {});
export const setBadgeCountAsync = vi.fn(async () => {});

export function __setPermissionStatus(status: PermissionStatus): void {
  currentStatus = status;
}

export function __setRequestedStatus(status: PermissionStatus): void {
  requestedStatus = status;
}

export function __resetExpoNotifications(): void {
  currentStatus = "undetermined";
  requestedStatus = "granted";
  getPermissionsAsync.mockClear();
  requestPermissionsAsync.mockClear();
  getExpoPushTokenAsync.mockClear();
  setNotificationHandler.mockClear();
  setNotificationChannelAsync.mockClear();
  setBadgeCountAsync.mockClear();
}

export default {
  AndroidImportance,
  getPermissionsAsync,
  requestPermissionsAsync,
  getExpoPushTokenAsync,
  setNotificationHandler,
  setNotificationChannelAsync,
  setBadgeCountAsync,
};
