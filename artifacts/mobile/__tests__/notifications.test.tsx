import React from "react";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

vi.mock("@/context/AuthContext", () => import("./__mocks__/auth-context"));

import NotificationsScreen from "@/app/notifications";
import { PUSH_TOKEN_STORAGE_KEY } from "@/lib/pushNotifications";
import { MockAuthProvider } from "./__mocks__/auth-context";
import { __seedAsyncStorage } from "./__mocks__/async-storage";
import {
  __setNotifications,
  __setUpdatePreferenceImpl,
  updatePreferenceMutateAsync,
  type AppNotification,
} from "./__mocks__/api-client-react";
import {
  Alert,
  __getAlertCalls,
  __pressAlertButton,
} from "./__mocks__/react-native";
import { router } from "./__mocks__/expo-router";

const RATING_NOTIFICATION: AppNotification = {
  id: 101,
  type: "rating",
  title: "New 5-star review",
  body: "You got a glowing review on your bicycle listing.",
  isRead: false,
  createdAt: new Date(Date.now() - 60_000).toISOString(),
};

const SYSTEM_NOTIFICATION: AppNotification = {
  id: 102,
  type: "system",
  title: "Your password was changed",
  body: "If this wasn't you, please review your account.",
  isRead: false,
  createdAt: new Date(Date.now() - 120_000).toISOString(),
};

function renderScreen() {
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0, staleTime: 0 },
      mutations: { retry: false },
    },
  });
  return render(
    <QueryClientProvider client={client}>
      <MockAuthProvider user={{ id: 1, email: "u@example.com" }} token="auth-token">
        <NotificationsScreen />
      </MockAuthProvider>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  // Suppress noisy console warnings from the screen's defensive paths.
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  // Without `globals: true`, RTL's auto-cleanup is disabled. Clean up
  // mounted screens between tests so we don't end up with stale DOM
  // duplicates from prior renders.
  cleanup();
});

describe("Notifications screen — mute & undo flow", () => {
  it("long-press → confirm → mute shows a snackbar with both Undo and Settings", async () => {
    __seedAsyncStorage({ [PUSH_TOKEN_STORAGE_KEY]: "ExpoToken[abc]" });
    __setNotifications([RATING_NOTIFICATION]);

    renderScreen();

    // The row Pressable owns the long-press; aria-label is "Notification:
    // <title>" — actually the row uses accessibilityLabel implicitly so
    // we locate it by visible text.
    const titleEl = await screen.findByText(RATING_NOTIFICATION.title);
    const rowButton = titleEl.closest("button");
    expect(rowButton).not.toBeNull();

    // Trigger the long-press via the contextmenu hook the mocked
    // Pressable wires to onLongPress.
    await act(async () => {
      fireEvent.contextMenu(rowButton!);
    });

    // The confirm dialog should be staged on Alert.alert. Press "Mute".
    await waitFor(() => {
      expect(__getAlertCalls().length).toBeGreaterThan(0);
    });
    const confirmCall = __getAlertCalls()[0];
    expect(confirmCall.title).toBe("Stop notifications like this?");
    expect(confirmCall.buttons?.map((b) => b.text)).toEqual(
      expect.arrayContaining(["Cancel", "Mute"]),
    );

    await act(async () => {
      __pressAlertButton("Mute");
    });

    // The PUT to update the preference should fire with enabled:false
    // for the matching category ("ratings" for rating notifications).
    await waitFor(() => {
      expect(updatePreferenceMutateAsync).toHaveBeenCalledWith({
        data: {
          pushToken: "ExpoToken[abc]",
          category: "ratings",
          enabled: false,
        },
      });
    });

    // Snackbar must appear with both Undo and Settings buttons.
    expect(await screen.findByText(/Muted "Ratings & reviews" notifications/)).toBeTruthy();
    expect(screen.getByRole("button", { name: /Undo muting Ratings & reviews/i })).toBeTruthy();
    expect(screen.getByText("Settings")).toBeTruthy();
  });

  it("Undo issues PUT { enabled: true } and dismisses the snackbar", async () => {
    __seedAsyncStorage({ [PUSH_TOKEN_STORAGE_KEY]: "ExpoToken[abc]" });
    __setNotifications([RATING_NOTIFICATION]);

    renderScreen();

    const titleEl = await screen.findByText(RATING_NOTIFICATION.title);
    const rowButton = titleEl.closest("button")!;

    await act(async () => {
      fireEvent.contextMenu(rowButton);
    });
    await waitFor(() => expect(__getAlertCalls().length).toBeGreaterThan(0));
    await act(async () => {
      __pressAlertButton("Mute");
    });

    await waitFor(() => {
      expect(updatePreferenceMutateAsync).toHaveBeenCalledWith({
        data: {
          pushToken: "ExpoToken[abc]",
          category: "ratings",
          enabled: false,
        },
      });
    });

    const snackbarText = await screen.findByText(
      /Muted "Ratings & reviews" notifications/,
    );
    expect(snackbarText).toBeTruthy();

    // Press Undo. We locate the button via its accessibility label.
    const undoBtn = screen.getByRole("button", {
      name: /Undo muting Ratings & reviews/i,
    });

    await act(async () => {
      fireEvent.click(undoBtn);
    });

    // Verify the undo PUT carries enabled: true for the same category +
    // device.
    await waitFor(() => {
      expect(updatePreferenceMutateAsync).toHaveBeenLastCalledWith({
        data: {
          pushToken: "ExpoToken[abc]",
          category: "ratings",
          enabled: true,
        },
      });
    });

    // Snackbar dismisses on success.
    await waitFor(() => {
      expect(
        screen.queryByText(/Muted "Ratings & reviews" notifications/),
      ).toBeNull();
    });

    // Exactly two server calls: the mute and the undo.
    expect(updatePreferenceMutateAsync).toHaveBeenCalledTimes(2);
  });

  it("a failed mute surfaces the 'Couldn't mute' alert and never opens a snackbar", async () => {
    __seedAsyncStorage({ [PUSH_TOKEN_STORAGE_KEY]: "ExpoToken[abc]" });
    __setNotifications([RATING_NOTIFICATION]);
    __setUpdatePreferenceImpl(async () => {
      throw new Error("server boom");
    });

    renderScreen();

    const titleEl = await screen.findByText(RATING_NOTIFICATION.title);
    const rowButton = titleEl.closest("button")!;

    await act(async () => {
      fireEvent.contextMenu(rowButton);
    });
    await waitFor(() => expect(__getAlertCalls().length).toBeGreaterThan(0));
    await act(async () => {
      __pressAlertButton("Mute");
    });

    // PUT was attempted, but failed — the failure alert must appear.
    await waitFor(() => {
      expect(updatePreferenceMutateAsync).toHaveBeenCalledTimes(1);
      const last = __getAlertCalls()[__getAlertCalls().length - 1];
      expect(last.title).toBe("Couldn't mute");
    });

    // No snackbar (no successful mute means there's nothing to undo).
    expect(
      screen.queryByText(/Muted "Ratings & reviews" notifications/),
    ).toBeNull();
    expect(
      screen.queryByRole("button", { name: /Undo muting Ratings & reviews/i }),
    ).toBeNull();
  });

  it("a failed Undo surfaces the 'Couldn't undo' alert and keeps the snackbar visible", async () => {
    __seedAsyncStorage({ [PUSH_TOKEN_STORAGE_KEY]: "ExpoToken[abc]" });
    __setNotifications([RATING_NOTIFICATION]);

    renderScreen();

    // Long-press → confirm Mute (this first call must succeed).
    const titleEl = await screen.findByText(RATING_NOTIFICATION.title);
    const rowButton = titleEl.closest("button")!;
    await act(async () => {
      fireEvent.contextMenu(rowButton);
    });
    await waitFor(() => expect(__getAlertCalls().length).toBeGreaterThan(0));
    await act(async () => {
      __pressAlertButton("Mute");
    });
    await waitFor(() =>
      expect(updatePreferenceMutateAsync).toHaveBeenCalledTimes(1),
    );
    await screen.findByText(/Muted "Ratings & reviews" notifications/);

    // Now arrange the next PUT (the undo) to fail server-side.
    __setUpdatePreferenceImpl(async () => {
      throw new Error("network exploded");
    });
    const alertsBefore = __getAlertCalls().length;

    const undoBtn = screen.getByRole("button", {
      name: /Undo muting Ratings & reviews/i,
    });
    await act(async () => {
      fireEvent.click(undoBtn);
    });

    // The failed-undo alert ("Couldn't undo") must appear.
    await waitFor(() => {
      expect(__getAlertCalls().length).toBeGreaterThan(alertsBefore);
    });
    const failedAlert = __getAlertCalls()[__getAlertCalls().length - 1];
    expect(failedAlert.title).toBe("Couldn't undo");
    expect(failedAlert.message).toMatch(/turn these notifications back on/i);

    // Snackbar remains visible so the user can try again or use Settings.
    expect(
      screen.getByText(/Muted "Ratings & reviews" notifications/),
    ).toBeTruthy();
    expect(
      screen.getByRole("button", { name: /Undo muting Ratings & reviews/i }),
    ).toBeTruthy();
    expect(screen.getByText("Settings")).toBeTruthy();
  });

  it("long-press without a registered push token sends the user to notification settings instead of muting", async () => {
    // No push token in storage simulates a device that hasn't completed
    // notification setup yet.
    __setNotifications([RATING_NOTIFICATION]);

    renderScreen();

    const titleEl = await screen.findByText(RATING_NOTIFICATION.title);
    const rowButton = titleEl.closest("button")!;

    await act(async () => {
      fireEvent.contextMenu(rowButton);
    });
    await waitFor(() => expect(__getAlertCalls().length).toBeGreaterThan(0));
    // Confirm dialog still shows ("Stop notifications like this?"); user
    // taps Mute.
    await act(async () => {
      __pressAlertButton("Mute");
    });

    // Then we should see the "Notifications aren't set up yet" alert and
    // the server PUT must NOT have fired.
    await waitFor(() => {
      const last = __getAlertCalls()[__getAlertCalls().length - 1];
      expect(last.title).toBe("Notifications aren't set up yet");
    });
    expect(updatePreferenceMutateAsync).not.toHaveBeenCalled();

    // Tapping "Open settings" routes to the notification preferences
    // screen.
    await act(async () => {
      __pressAlertButton("Open settings");
    });
    expect(router.push).toHaveBeenCalledWith("/notification-preferences");
  });

  it("long-press on an always-on (system) notification explains why and never calls the server", async () => {
    __seedAsyncStorage({ [PUSH_TOKEN_STORAGE_KEY]: "ExpoToken[abc]" });
    __setNotifications([SYSTEM_NOTIFICATION]);

    renderScreen();

    const titleEl = await screen.findByText(SYSTEM_NOTIFICATION.title);
    const rowButton = titleEl.closest("button")!;

    await act(async () => {
      fireEvent.contextMenu(rowButton);
    });

    await waitFor(() => {
      const calls = __getAlertCalls();
      expect(calls.length).toBeGreaterThan(0);
      expect(calls[0].title).toBe("Always-on notification");
    });
    expect(Alert.alert).toHaveBeenCalledTimes(1);
    expect(updatePreferenceMutateAsync).not.toHaveBeenCalled();
  });
});
