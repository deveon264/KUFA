import { afterEach, vi } from "vitest";
import { cleanup } from "@testing-library/react";
import { __resetAsyncStorage } from "./__mocks__/async-storage";
import { __resetReactNative } from "./__mocks__/react-native";
import { __resetExpoNotifications } from "./__mocks__/expo-notifications";
import { __resetRouter } from "./__mocks__/expo-router";
import { __resetApiClientReactMock } from "./__mocks__/api-client-react";

afterEach(() => {
  cleanup();
  __resetAsyncStorage();
  __resetReactNative();
  __resetExpoNotifications();
  __resetRouter();
  __resetApiClientReactMock();
  vi.restoreAllMocks();
});
