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
import { ThemeProvider } from "@/context/ThemeContext";
import { PUSH_TOKEN_STORAGE_KEY } from "@/lib/pushNotifications";
import { MockAuthProvider } from "./__mocks__/auth-context";
import { __seedAsyncStorage } from "./__mocks__/async-storage";
import {
  __setNotifications,
  __setUpdatePreferenceImpl,
  updatePreferenceMutateAsync,
  markNotificationReadMutateAsync,
  type AppNotification,
} from "./__mocks__/api-client-react";
import {
  Alert,
  __getAlertCalls,
  __getLastAlert,
  __pressAlertButton,
} from "./__mocks__/react-native";
import { router } from "./__mocks__/expo-router";

// --- Helpers -----------------------------------------------------------

function makeNotification(overrides: Partial<AppNotification> = {}): AppNotification {
  return {
    id: 1,
    userId: 1,
    type: "rating",
    title: "New 5-star rating",
    body: "Alex rated you 5 stars on your iPad listing.",
    isRead: false,
    metadata: null,
    createdAt: new Date(Date.now() - 60_000).toISOString(),
    ...overrides,
  };
}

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

interface RenderOpts {
  notifications?: AppNotification[];
  pushToken?: string | null | "default";
  user?: { id: number; email: string } | null;
  token?: string | null;
}

async function renderScreen(opts: RenderOpts = {}) {
  const {
    notifications,
    pushToken = "default",
    user = { id: 1, email: "u@example.com" },
    token = "auth-token",
  } = opts;

  if (notifications !== undefined) {
    __setNotifications(notifications);
  }
  if (pushToken === "default") {
    __seedAsyncStorage({ [PUSH_TOKEN_STORAGE_KEY]: "ExponentPushToken[ABC123]" });
  } else if (pushToken) {
    __seedAsyncStorage({ [PUSH_TOKEN_STORAGE_KEY]: pushToken });
  }

  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0, staleTime: 0 },
      mutations: { retry: false },
    },
  });

  const result = render(
    <QueryClientProvider client={queryClient}>
      <MockAuthProvider user={user} token={token}>
        <ThemeProvider>
          <NotificationsScreen />
        </ThemeProvider>
      </MockAuthProvider>
    </QueryClientProvider>,
  );

  // Wait for the FlatList to render the seeded data.
  await waitFor(() => {
    expect(result.container.querySelector("[data-testid='flatlist']")).toBeTruthy();
  });

  return { ...result, queryClient };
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
  vi.restoreAllMocks();
});

describe("NotificationsScreen — tap, swipe, long-press", () => {
  it("tapping a row expands it and marks it read", async () => {
    const { container } = await renderScreen({
      notifications: [makeNotification({ id: 42, isRead: false })],
    });

    const titleSpan = await waitFor(() => {
      const span = Array.from(container.querySelectorAll("span")).find((el) =>
        el.textContent?.includes("New 5-star rating"),
      );
      expect(span).toBeTruthy();
      return span!;
    });

    const rowPressable = titleSpan.closest("[role='button']") as HTMLElement;
    expect(rowPressable).toBeTruthy();

    // The "Manage in Settings" link only renders while the row is expanded.
    expect(container.textContent).not.toContain("Manage in Settings");

    await act(async () => {
      fireEvent.click(rowPressable);
    });

    // Row is now expanded → "Manage in Settings" link is visible.
    await waitFor(() => {
      expect(container.textContent).toContain("Manage in Settings");
    });

    // Read-marking call fired with the correct id.
    await waitFor(() => {
      expect(markNotificationReadMutateAsync).toHaveBeenCalledWith({ id: 42 });
    });

    // Tapping again collapses the row.
    await act(async () => {
      fireEvent.click(rowPressable);
    });
    await waitFor(() => {
      expect(container.textContent).not.toContain("Manage in Settings");
    });
  });

  it("swipe-from-right reveals a Mute button that opens the same confirm flow as long-press", async () => {
    const { container } = await renderScreen({
      notifications: [
        makeNotification({ id: 7, type: "rating", title: "Rating from Sam" }),
      ],
    });

    // Swipeable mock always renders the right-actions container so tests
    // can simulate the post-swipe state.
    const actionsRegion = container.querySelector(
      "[data-testid='swipeable-right-actions']",
    ) as HTMLElement;
    expect(actionsRegion).toBeTruthy();

    const muteButton = actionsRegion.querySelector(
      "[role='button'][aria-label='Mute Rating from Sam']",
    ) as HTMLElement;
    expect(muteButton).toBeTruthy();

    await act(async () => {
      fireEvent.click(muteButton);
    });

    // The confirm alert is shown with a "Mute" destructive button.
    await waitFor(() => {
      const alert = __getLastAlert();
      expect(alert?.title).toBe("Stop notifications like this?");
      expect(alert?.buttons.some((b) => b.text === "Mute")).toBe(true);
    });

    // Confirm the mute.
    await act(async () => {
      __pressAlertButton("Mute");
    });

    // The same mute API call should fire as the long-press path.
    await waitFor(() => {
      expect(updatePreferenceMutateAsync).toHaveBeenCalledWith({
        data: {
          pushToken: "ExponentPushToken[ABC123]",
          category: "ratings",
          enabled: false,
        },
      });
    });

    // Snackbar should appear.
    await waitFor(() => {
      expect(container.textContent).toContain(
        'Muted "Ratings & reviews" notifications',
      );
    });
  });

  it("long-pressing a system notification shows the always-on alert and never calls the preferences API", async () => {
    const { container } = await renderScreen({
      notifications: [
        makeNotification({
          id: 5,
          type: "system",
          title: "Account update",
          body: "Your password was changed.",
        }),
      ],
    });

    const titleSpan = Array.from(container.querySelectorAll("span")).find((el) =>
      el.textContent === "Account update",
    )!;
    const rowPressable = titleSpan.closest("[role='button']") as HTMLElement;
    expect(rowPressable).toBeTruthy();

    await act(async () => {
      // contextmenu maps to onLongPress in the Pressable mock.
      fireEvent.contextMenu(rowPressable);
    });

    const alert = __getLastAlert();
    expect(alert?.title).toBe("Always-on notification");
    // The mute confirm flow must not be invoked, and no preferences write
    // should ever happen for system / account messages.
    expect(updatePreferenceMutateAsync).not.toHaveBeenCalled();

    // Make sure no confirm-mute prompt was shown.
    const allTitles = (Alert.alert as any).mock.calls.map(
      (c: any[]) => c[0],
    ) as string[];
    expect(allTitles).not.toContain("Stop notifications like this?");
  });

  it("long-pressing without a registered push token shows the setup alert and routes to /notification-preferences when the user taps Open settings", async () => {
    const { container } = await renderScreen({
      notifications: [
        makeNotification({ id: 9, type: "rating", title: "New rating" }),
      ],
      pushToken: null, // no registered device
    });

    const titleSpan = Array.from(container.querySelectorAll("span")).find((el) =>
      el.textContent === "New rating",
    )!;
    const rowPressable = titleSpan.closest("[role='button']") as HTMLElement;

    await act(async () => {
      fireEvent.contextMenu(rowPressable);
    });

    // Confirm-mute prompt fires first.
    await waitFor(() => {
      expect(__getLastAlert()?.title).toBe("Stop notifications like this?");
    });
    await act(async () => {
      __pressAlertButton("Mute");
    });

    // Then the "no push token" alert is shown, since storage has no token.
    await waitFor(() => {
      expect(__getLastAlert()?.title).toBe("Notifications aren't set up yet");
    });

    // No preferences mutation should fire when there's no registered device.
    expect(updatePreferenceMutateAsync).not.toHaveBeenCalled();

    // Pressing "Open settings" navigates to the dedicated screen.
    await act(async () => {
      __pressAlertButton("Open settings");
    });

    expect(router.push).toHaveBeenCalledWith("/notification-preferences");
  });

  it("a successful mute shows the snackbar with a working Settings deep-link", async () => {
    const { container } = await renderScreen({
      notifications: [
        makeNotification({ id: 11, type: "recommendation", title: "Try this" }),
      ],
    });

    const titleSpan = Array.from(container.querySelectorAll("span")).find((el) =>
      el.textContent === "Try this",
    )!;
    const rowPressable = titleSpan.closest("[role='button']") as HTMLElement;

    await act(async () => {
      fireEvent.contextMenu(rowPressable);
    });
    await act(async () => {
      __pressAlertButton("Mute");
    });

    await waitFor(() => {
      expect(updatePreferenceMutateAsync).toHaveBeenCalledWith({
        data: {
          pushToken: "ExponentPushToken[ABC123]",
          category: "recommendations",
          enabled: false,
        },
      });
    });

    // Snackbar copy reflects the muted category.
    const snackbarText = await waitFor(() => {
      const node = Array.from(container.querySelectorAll("span")).find((el) =>
        el.textContent?.includes('Muted "Recommendations" notifications'),
      );
      expect(node).toBeTruthy();
      return node!;
    });

    // The Settings link inside the snackbar deep-links to the right
    // category card on the preferences screen.
    const snackbarRoot = snackbarText.parentElement as HTMLElement;
    const settingsLink = Array.from(
      snackbarRoot.querySelectorAll("[role='button']"),
    ).find((el) => el.textContent?.trim() === "Settings") as HTMLElement;
    expect(settingsLink).toBeTruthy();

    await act(async () => {
      fireEvent.click(settingsLink);
    });

    expect(router.push).toHaveBeenCalledWith({
      pathname: "/notification-preferences",
      params: { category: "recommendations" },
    });
  });
});

describe("NotificationsScreen — mute & undo flow", () => {
  it("long-press → confirm → mute shows a snackbar with both Undo and Settings", async () => {
    __setNotifications([RATING_NOTIFICATION]);
    await renderScreen({ pushToken: "ExpoToken[abc]" });

    const titleEl = await screen.findByText(RATING_NOTIFICATION.title);
    const rowButton = titleEl.closest("button");
    expect(rowButton).not.toBeNull();

    await act(async () => {
      fireEvent.contextMenu(rowButton!);
    });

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

    await waitFor(() => {
      expect(updatePreferenceMutateAsync).toHaveBeenCalledWith({
        data: {
          pushToken: "ExpoToken[abc]",
          category: "ratings",
          enabled: false,
        },
      });
    });

    expect(await screen.findByText(/Muted "Ratings & reviews" notifications/)).toBeTruthy();
    expect(screen.getByRole("button", { name: /Undo muting Ratings & reviews/i })).toBeTruthy();
    expect(screen.getByText("Settings")).toBeTruthy();
  });

  it("Undo issues PUT { enabled: true } and dismisses the snackbar", async () => {
    __setNotifications([RATING_NOTIFICATION]);
    await renderScreen({ pushToken: "ExpoToken[abc]" });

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

    const undoBtn = screen.getByRole("button", {
      name: /Undo muting Ratings & reviews/i,
    });

    await act(async () => {
      fireEvent.click(undoBtn);
    });

    await waitFor(() => {
      expect(updatePreferenceMutateAsync).toHaveBeenLastCalledWith({
        data: {
          pushToken: "ExpoToken[abc]",
          category: "ratings",
          enabled: true,
        },
      });
    });

    await waitFor(() => {
      expect(
        screen.queryByText(/Muted "Ratings & reviews" notifications/),
      ).toBeNull();
    });

    // Exactly two server calls: the mute and the undo.
    expect(updatePreferenceMutateAsync).toHaveBeenCalledTimes(2);
  });

  it("a failed mute surfaces the 'Couldn't mute' alert and never opens a snackbar", async () => {
    __setNotifications([RATING_NOTIFICATION]);
    __setUpdatePreferenceImpl(async () => {
      throw new Error("server boom");
    });

    await renderScreen({ pushToken: "ExpoToken[abc]" });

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
      expect(updatePreferenceMutateAsync).toHaveBeenCalledTimes(1);
      const last = __getAlertCalls()[__getAlertCalls().length - 1];
      expect(last.title).toBe("Couldn't mute");
    });

    expect(
      screen.queryByText(/Muted "Ratings & reviews" notifications/),
    ).toBeNull();
    expect(
      screen.queryByRole("button", { name: /Undo muting Ratings & reviews/i }),
    ).toBeNull();
  });

  it("a failed Undo surfaces the 'Couldn't undo' alert and keeps the snackbar visible", async () => {
    __setNotifications([RATING_NOTIFICATION]);
    await renderScreen({ pushToken: "ExpoToken[abc]" });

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

    await waitFor(() => {
      expect(__getAlertCalls().length).toBeGreaterThan(alertsBefore);
    });
    const failedAlert = __getAlertCalls()[__getAlertCalls().length - 1];
    expect(failedAlert.title).toBe("Couldn't undo");
    expect(failedAlert.message).toMatch(/turn these notifications back on/i);

    expect(
      screen.getByText(/Muted "Ratings & reviews" notifications/),
    ).toBeTruthy();
    expect(
      screen.getByRole("button", { name: /Undo muting Ratings & reviews/i }),
    ).toBeTruthy();
    expect(screen.getByText("Settings")).toBeTruthy();
  });

  it("long-press on an always-on (system) notification explains why and never calls the server", async () => {
    __setNotifications([SYSTEM_NOTIFICATION]);
    await renderScreen({ pushToken: "ExpoToken[abc]" });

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
