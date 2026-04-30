import React from "react";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

vi.mock("@/context/AuthContext", () => import("./__mocks__/auth-context"));

import NotificationsScreen from "@/app/notifications";
import { MockAuthProvider } from "./__mocks__/auth-context";
import { router } from "./__mocks__/expo-router";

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

describe("Notifications header gear shortcut", () => {
  it("renders the header gear with the 'Notification settings' accessibility label", () => {
    const { getByLabelText } = renderScreen();
    const gear = getByLabelText("Notification settings");
    // The shortcut must be reachable by screen readers via the documented
    // accessibility label and activatable as a button (not just a static
    // icon), so VoiceOver / TalkBack users get the same one-tap path.
    expect(gear.tagName).toBe("BUTTON");
  });

  it("navigates to /notification-preferences with no category param when tapped", () => {
    const { getByLabelText } = renderScreen();

    fireEvent.click(getByLabelText("Notification settings"));

    // The header shortcut must land at the top of the preferences screen,
    // never on a deep-linked category card. Asserting the exact bare-string
    // form catches regressions where someone wraps the call in
    // `{ pathname, params }` (which would scroll to a focused card).
    expect(router.push).toHaveBeenCalledTimes(1);
    expect(router.push).toHaveBeenCalledWith("/notification-preferences");
    expect(typeof router.push.mock.calls[0]?.[0]).toBe("string");
  });
});
