import { describe, expect, it } from "vitest";

import {
  EXPLAINER_COOLDOWN_MS,
  EXPLAINER_STATE_STORAGE_KEY,
  LEGACY_EXPLAINER_SHOWN_STORAGE_KEY,
  MAX_EXPLAINER_PROMPTS,
  canShowExplainerNow,
  loadExplainerState,
  saveExplainerState,
  type ExplainerState,
} from "@/lib/pushNotifications";

import {
  __seedAsyncStorage,
  __snapshotAsyncStorage,
} from "./__mocks__/async-storage";

const NOW = 1_700_000_000_000;

function buildState(overrides: Partial<ExplainerState> = {}): ExplainerState {
  return {
    shownCount: 0,
    lastShownAt: null,
    triggers: {},
    ...overrides,
  };
}

describe("canShowExplainerNow", () => {
  it("returns true when nothing has been shown yet", () => {
    expect(canShowExplainerNow(buildState(), NOW)).toBe(true);
  });

  it("returns false once we've hit the per-install cap", () => {
    const atCap = buildState({
      shownCount: MAX_EXPLAINER_PROMPTS,
      lastShownAt: NOW - EXPLAINER_COOLDOWN_MS * 10,
    });
    expect(canShowExplainerNow(atCap, NOW)).toBe(false);

    const overCap = buildState({
      shownCount: MAX_EXPLAINER_PROMPTS + 5,
      lastShownAt: null,
    });
    expect(canShowExplainerNow(overCap, NOW)).toBe(false);
  });

  it("returns false while we are still inside the cooldown window", () => {
    const inCooldown = buildState({
      shownCount: 1,
      lastShownAt: NOW - (EXPLAINER_COOLDOWN_MS - 1),
    });
    expect(canShowExplainerNow(inCooldown, NOW)).toBe(false);

    const justBefore = buildState({
      shownCount: 2,
      lastShownAt: NOW - 1,
    });
    expect(canShowExplainerNow(justBefore, NOW)).toBe(false);
  });

  it("returns true once the cooldown has fully elapsed and we are below the cap", () => {
    const cooledDown = buildState({
      shownCount: 1,
      lastShownAt: NOW - EXPLAINER_COOLDOWN_MS,
    });
    expect(canShowExplainerNow(cooledDown, NOW)).toBe(true);

    const wellPast = buildState({
      shownCount: 2,
      lastShownAt: NOW - EXPLAINER_COOLDOWN_MS * 3,
    });
    expect(canShowExplainerNow(wellPast, NOW)).toBe(true);
  });
});

describe("loadExplainerState legacy migration", () => {
  it("returns the default state when storage is completely empty", async () => {
    const state = await loadExplainerState();
    expect(state).toEqual({
      shownCount: 0,
      lastShownAt: null,
      triggers: {},
    });
    // No state was synthesised into storage.
    expect(__snapshotAsyncStorage()).toEqual({});
  });

  it("migrates the legacy '1' boolean flag into shownCount=1 and removes the legacy key", async () => {
    __seedAsyncStorage({ [LEGACY_EXPLAINER_SHOWN_STORAGE_KEY]: "1" });

    const before = Date.now();
    const state = await loadExplainerState();
    const after = Date.now();

    expect(state.shownCount).toBe(1);
    expect(state.triggers).toEqual({});
    // We anchor lastShownAt to migration time so the cooldown still
    // applies, rather than instantly re-prompting returning users.
    expect(state.lastShownAt).not.toBeNull();
    expect(state.lastShownAt!).toBeGreaterThanOrEqual(before);
    expect(state.lastShownAt!).toBeLessThanOrEqual(after);

    const snapshot = __snapshotAsyncStorage();
    // Legacy key removed.
    expect(snapshot[LEGACY_EXPLAINER_SHOWN_STORAGE_KEY]).toBeUndefined();
    // New state persisted.
    expect(snapshot[EXPLAINER_STATE_STORAGE_KEY]).toBeDefined();
    expect(JSON.parse(snapshot[EXPLAINER_STATE_STORAGE_KEY]!)).toEqual({
      shownCount: 1,
      lastShownAt: state.lastShownAt,
      triggers: {},
    });
  });

  it("ignores unrelated legacy values and falls through to the default state", async () => {
    __seedAsyncStorage({ [LEGACY_EXPLAINER_SHOWN_STORAGE_KEY]: "0" });
    const state = await loadExplainerState();
    expect(state).toEqual({
      shownCount: 0,
      lastShownAt: null,
      triggers: {},
    });
    // Did not synthesise a migrated state for non-"1" legacy values.
    expect(__snapshotAsyncStorage()[EXPLAINER_STATE_STORAGE_KEY]).toBeUndefined();
  });

  it("prefers the new state object over the legacy flag when both are present", async () => {
    const persisted: ExplainerState = {
      shownCount: 2,
      lastShownAt: 12345,
      triggers: { firstListing: true },
    };
    __seedAsyncStorage({
      [EXPLAINER_STATE_STORAGE_KEY]: JSON.stringify(persisted),
      [LEGACY_EXPLAINER_SHOWN_STORAGE_KEY]: "1",
    });

    const state = await loadExplainerState();
    expect(state).toEqual(persisted);
    // We should NOT have wiped the legacy flag in this branch — only the
    // migration path touches it. Confirm the new state was returned
    // verbatim.
    expect(__snapshotAsyncStorage()[LEGACY_EXPLAINER_SHOWN_STORAGE_KEY]).toBe("1");
  });

  it("recovers from corrupt JSON by returning the default state", async () => {
    __seedAsyncStorage({
      [EXPLAINER_STATE_STORAGE_KEY]: "{not valid json",
    });
    const state = await loadExplainerState();
    expect(state).toEqual({
      shownCount: 0,
      lastShownAt: null,
      triggers: {},
    });
  });
});

describe("saveExplainerState", () => {
  it("round-trips through loadExplainerState", async () => {
    const persisted: ExplainerState = {
      shownCount: 2,
      lastShownAt: 999,
      triggers: { firstListing: true, firstMessage: true },
    };
    await saveExplainerState(persisted);
    const loaded = await loadExplainerState();
    expect(loaded).toEqual(persisted);
  });
});
