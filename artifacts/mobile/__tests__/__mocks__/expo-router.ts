import * as React from "react";
import { vi } from "vitest";

export const router = {
  push: vi.fn((_to: unknown) => {}),
  replace: vi.fn((_to: unknown) => {}),
  back: vi.fn(() => {}),
  navigate: vi.fn((_to: unknown) => {}),
  setParams: vi.fn((_params: unknown) => {}),
};

// Alias kept for tests that imported it under the explicit `__routerMock` name.
export const __routerMock = router;

// `<Redirect />` from expo-router fires `router.replace(href)` on mount.
// Mirroring that here lets gate-style layouts (e.g. /admin) be tested
// by asserting `router.replace` was called with the destination.
export const Redirect = ({ href }: { href: string }) => {
  React.useEffect(() => {
    router.replace(href);
  }, [href]);
  return null;
};

export const useRouter = () => router;
export const useLocalSearchParams = vi.fn(() => ({}));
export const useSegments = vi.fn(() => [] as string[]);
export const usePathname = vi.fn(() => "/");

// useFocusEffect runs the supplied effect once on mount, mirroring the
// happy-path behaviour expo-router exposes — there's no real navigation
// focus event in jsdom/happy-dom so this is the closest faithful stub.
export const useFocusEffect = (effect: React.EffectCallback) => {
  React.useEffect(() => {
    const cleanup = effect();
    return typeof cleanup === "function" ? cleanup : undefined;
  }, [effect]);
};

export function __resetExpoRouter(): void {
  router.push.mockReset();
  router.replace.mockReset();
  router.back.mockReset();
  router.navigate.mockReset();
  router.setParams.mockReset();
}

// Alias for the older helper name some tests imported.
export const __resetRouter = __resetExpoRouter;

export default {
  router,
  Redirect,
  useRouter,
  useLocalSearchParams,
  useSegments,
  usePathname,
  useFocusEffect,
};
