import { vi } from "vitest";

export const router = {
  push: vi.fn((_to: unknown) => {}),
  replace: vi.fn((_to: unknown) => {}),
  back: vi.fn(() => {}),
  navigate: vi.fn((_to: unknown) => {}),
  setParams: vi.fn((_params: unknown) => {}),
};

export const useRouter = () => router;
export const useLocalSearchParams = vi.fn(() => ({}));
export const useSegments = vi.fn(() => [] as string[]);
export const usePathname = vi.fn(() => "/");

export function __resetExpoRouter(): void {
  router.push.mockClear();
  router.replace.mockClear();
  router.back.mockClear();
  router.navigate.mockClear();
  router.setParams.mockClear();
}

export default {
  router,
  useRouter,
  useLocalSearchParams,
  useSegments,
  usePathname,
};
