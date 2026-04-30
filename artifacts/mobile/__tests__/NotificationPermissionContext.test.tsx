import React, { useEffect } from "react";
import { act, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/context/AuthContext", () => import("./__mocks__/auth-context"));

import {
  NotificationPermissionProvider,
  useNotificationPermission,
} from "@/context/NotificationPermissionContext";
import {
  EXPLAINER_COOLDOWN_MS,
  EXPLAINER_STATE_STORAGE_KEY,
  MAX_EXPLAINER_PROMPTS,
  type ExplainerState,
} from "@/lib/pushNotifications";

import { MockAuthProvider } from "./__mocks__/auth-context";
import {
  __seedAsyncStorage,
  __snapshotAsyncStorage,
} from "./__mocks__/async-storage";
import {
  __setPermissionStatus,
  type PermissionStatus,
} from "./__mocks__/expo-notifications";

type ContextValue = ReturnType<typeof useNotificationPermission>;

interface HarnessHandle {
  ctx: ContextValue;
}

function ContextCapture({ handle }: { handle: HarnessHandle }) {
  const ctx = useNotificationPermission();
  useEffect(() => {
    handle.ctx = ctx;
  }, [ctx, handle]);
  // First render must also populate so callers can read it synchronously.
  handle.ctx = ctx;
  return null;
}

interface RenderOptions {
  status?: PermissionStatus;
  initialState?: ExplainerState;
  user?: { id: number; email: string } | null;
  token?: string | null;
}

async function renderProvider(opts: RenderOptions = {}) {
  const {
    status = "undetermined",
    initialState,
    user = { id: 1, email: "u@example.com" },
    token = "auth-token",
  } = opts;

  __setPermissionStatus(status);
  if (initialState) {
    __seedAsyncStorage({
      [EXPLAINER_STATE_STORAGE_KEY]: JSON.stringify(initialState),
    });
  }

  const handle: HarnessHandle = { ctx: undefined as unknown as ContextValue };

  const result = render(
    <MockAuthProvider user={user} token={token}>
      <NotificationPermissionProvider>
        <ContextCapture handle={handle} />
      </NotificationPermissionProvider>
    </MockAuthProvider>,
  );

  // Wait for the explainer state to load and the initial OS-status read
  // to settle before any test logic runs.
  await waitFor(() => {
    expect(handle.ctx).toBeDefined();
    expect(handle.ctx.status).not.toBeNull();
  });

  return { handle, ...result };
}

function readPersistedTriggers(): ExplainerState["triggers"] {
  const raw = __snapshotAsyncStorage()[EXPLAINER_STATE_STORAGE_KEY];
  if (!raw) return {};
  return (JSON.parse(raw) as ExplainerState).triggers;
}

beforeEach(() => {
  // Suppress noisy console.warn from the production code paths under test
  // (e.g. warning that AsyncStorage is mocked / push isn't supported).
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("triggerContextualPrompt", () => {
  it("opens the explainer when status is undetermined and no gating applies, then burns the trigger so it never re-fires", async () => {
    // Pretend the user already saw the first-launch explainer once long
    // ago (so the auto-show effect won't fire on mount, and the cooldown
    // has elapsed).
    const { handle } = await renderProvider({
      status: "undetermined",
      initialState: {
        shownCount: 1,
        lastShownAt: Date.now() - EXPLAINER_COOLDOWN_MS - 1000,
        triggers: {},
      },
    });

    // Sanity: explainer should NOT auto-open, since shownCount > 0.
    expect(handle.ctx.explainerVisible).toBe(false);

    await act(async () => {
      await handle.ctx.triggerContextualPrompt("firstListing");
    });

    expect(handle.ctx.explainerVisible).toBe(true);
    expect(readPersistedTriggers().firstListing).toBe(true);

    // Dismiss the explainer to simulate the user closing it. The trigger
    // should still be burned and a second call must not re-open it.
    await act(async () => {
      await handle.ctx.dismissExplainer();
    });
    expect(handle.ctx.explainerVisible).toBe(false);

    await act(async () => {
      await handle.ctx.triggerContextualPrompt("firstListing");
    });
    expect(handle.ctx.explainerVisible).toBe(false);
  });

  it("burns the trigger and never opens the explainer when permission is already granted", async () => {
    const { handle } = await renderProvider({
      status: "granted",
      initialState: {
        shownCount: 0,
        lastShownAt: null,
        triggers: {},
      },
    });

    await act(async () => {
      await handle.ctx.triggerContextualPrompt("firstListing");
    });

    expect(handle.ctx.explainerVisible).toBe(false);
    expect(readPersistedTriggers().firstListing).toBe(true);

    // Subsequent calls remain a no-op.
    await act(async () => {
      await handle.ctx.triggerContextualPrompt("firstListing");
    });
    expect(handle.ctx.explainerVisible).toBe(false);
  });

  it("burns the trigger and never opens the explainer when permission is denied", async () => {
    const { handle } = await renderProvider({
      status: "denied",
      initialState: {
        shownCount: 1,
        lastShownAt: Date.now() - EXPLAINER_COOLDOWN_MS - 1000,
        triggers: {},
      },
    });

    await act(async () => {
      await handle.ctx.triggerContextualPrompt("firstMessage");
    });

    expect(handle.ctx.explainerVisible).toBe(false);
    expect(readPersistedTriggers().firstMessage).toBe(true);
  });

  it("burns the trigger and never opens the explainer when the per-install cap has been reached", async () => {
    const { handle } = await renderProvider({
      status: "undetermined",
      initialState: {
        shownCount: MAX_EXPLAINER_PROMPTS,
        lastShownAt: Date.now() - EXPLAINER_COOLDOWN_MS - 1000,
        triggers: {},
      },
    });

    await act(async () => {
      await handle.ctx.triggerContextualPrompt("firstListing");
    });

    // Explainer must never appear when capped, and the trigger is
    // burned so a future refactor can never start re-prompting on
    // every listing post.
    expect(handle.ctx.explainerVisible).toBe(false);
    expect(readPersistedTriggers().firstListing).toBe(true);

    // Repeated calls remain a no-op for as long as the cap holds.
    await act(async () => {
      await handle.ctx.triggerContextualPrompt("firstListing");
    });
    expect(handle.ctx.explainerVisible).toBe(false);
  });

  it("burns the trigger and never opens the explainer while the cooldown is still in effect", async () => {
    const { handle } = await renderProvider({
      status: "undetermined",
      initialState: {
        shownCount: 1,
        // Inside the cooldown window.
        lastShownAt: Date.now() - 1000,
        triggers: {},
      },
    });

    await act(async () => {
      await handle.ctx.triggerContextualPrompt("firstListing");
    });

    expect(handle.ctx.explainerVisible).toBe(false);
    // Burned: each contextual moment is a one-shot. We never silently
    // re-fire on the user's next listing post hoping the cooldown has
    // expired in the meantime — that's the nag we're protecting against.
    expect(readPersistedTriggers().firstListing).toBe(true);

    // Subsequent calls remain a no-op even after the cooldown expires.
    await act(async () => {
      await handle.ctx.triggerContextualPrompt("firstListing");
    });
    expect(handle.ctx.explainerVisible).toBe(false);
  });

  it("burns the trigger when the explainer is already visible (from the first-launch auto-show)", async () => {
    // Fresh install: status undetermined and shownCount=0 → auto-show
    // fires on mount.
    const { handle } = await renderProvider({
      status: "undetermined",
      initialState: {
        shownCount: 0,
        lastShownAt: null,
        triggers: {},
      },
    });

    await waitFor(() => {
      expect(handle.ctx.explainerVisible).toBe(true);
    });

    // Product code calls triggerContextualPrompt while the modal is
    // already on screen. The user is already seeing the explainer, so
    // there's nothing more to do — burn the trigger so we never try to
    // re-show it later for this same moment.
    await act(async () => {
      await handle.ctx.triggerContextualPrompt("firstListing");
    });

    expect(handle.ctx.explainerVisible).toBe(true);
    expect(readPersistedTriggers().firstListing).toBe(true);

    // After dismissing the auto-shown explainer, a follow-up call must
    // not re-open it — the trigger is gone.
    await act(async () => {
      await handle.ctx.dismissExplainer();
    });
    await act(async () => {
      await handle.ctx.triggerContextualPrompt("firstListing");
    });
    expect(handle.ctx.explainerVisible).toBe(false);
  });

  it("does not re-fire on a trigger that has already been burned in storage", async () => {
    const { handle } = await renderProvider({
      status: "undetermined",
      initialState: {
        shownCount: 1,
        lastShownAt: Date.now() - EXPLAINER_COOLDOWN_MS - 1000,
        triggers: { firstListing: true },
      },
    });

    await act(async () => {
      await handle.ctx.triggerContextualPrompt("firstListing");
    });

    expect(handle.ctx.explainerVisible).toBe(false);

    // But a *different* trigger should still be eligible.
    await act(async () => {
      await handle.ctx.triggerContextualPrompt("firstMessage");
    });
    expect(handle.ctx.explainerVisible).toBe(true);
    expect(readPersistedTriggers().firstMessage).toBe(true);
  });
});
