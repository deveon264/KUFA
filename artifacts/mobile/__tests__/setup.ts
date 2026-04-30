import { afterEach, vi } from "vitest";
import { __resetAsyncStorage } from "./__mocks__/async-storage";
import { __resetReactNative } from "./__mocks__/react-native";
import { __resetExpoNotifications } from "./__mocks__/expo-notifications";

afterEach(() => {
  __resetAsyncStorage();
  __resetReactNative();
  __resetExpoNotifications();
  vi.restoreAllMocks();
});
