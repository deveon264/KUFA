import { vi } from "vitest";

export const router = {
  push: vi.fn((_to: unknown) => {}),
  replace: vi.fn((_to: unknown) => {}),
  back: vi.fn(() => {}),
};

export function __resetExpoRouter(): void {
  router.push.mockClear();
  router.replace.mockClear();
  router.back.mockClear();
}

export default { router };
