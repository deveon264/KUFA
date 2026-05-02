// Pins the shop-branding image picker contract: the seller is offered
// both Take Photo (camera) and Choose from Library, the camera path
// asks for permission first, the library path skips permission, both
// paths feed the same `{uri}` shape into the upload pipeline, and any
// cancellation (action sheet, denied permission, picker close) returns
// `null` so the caller doesn't pop a spurious error toast.

import { describe, it, expect, vi, type Mock } from "vitest";

// `expo-image-picker` re-exports `expo-modules-core`, which trips on
// `__DEV__` under happy-dom. The helper only ever calls into the picker
// via injected deps, so a no-op module stub is enough to keep the
// default-export references importable.
vi.mock("expo-image-picker", () => ({
  requestCameraPermissionsAsync: vi.fn(),
  launchCameraAsync: vi.fn(),
  launchImageLibraryAsync: vi.fn(),
}));

import { pickShopBrandingAsset } from "@/lib/pickShopBrandingAsset";

function makeDeps(
  overrides: Partial<Parameters<typeof pickShopBrandingAsset>[1]> = {},
) {
  const requestCameraPermissions = vi.fn(async () => ({
    status: "granted",
    granted: true,
    expires: "never",
    canAskAgain: true,
  })) as any;
  const launchCamera = vi.fn(async () => ({
    canceled: false,
    assets: [{ uri: "file:///camera.jpg" }],
  })) as any;
  const launchLibrary = vi.fn(async () => ({
    canceled: false,
    assets: [{ uri: "file:///library.jpg" }],
  })) as any;
  const alert = vi.fn();
  return {
    chooseSource: vi.fn(async () => "library" as const),
    requestCameraPermissions,
    launchCamera,
    launchLibrary,
    alert,
    ...overrides,
  };
}

describe("pickShopBrandingAsset", () => {
  it("camera path: requests camera permission, launches camera, returns the captured asset", async () => {
    const deps = makeDeps({ chooseSource: vi.fn(async () => "camera" as const) });

    const result = await pickShopBrandingAsset("logo", deps);

    expect(deps.requestCameraPermissions).toHaveBeenCalledTimes(1);
    expect(deps.launchCamera).toHaveBeenCalledTimes(1);
    expect(deps.launchLibrary).not.toHaveBeenCalled();
    expect(deps.launchCamera).toHaveBeenCalledWith(
      expect.objectContaining({
        mediaTypes: ["images"],
        allowsEditing: true,
        aspect: [1, 1],
      }),
    );
    expect(result).toEqual({ uri: "file:///camera.jpg" });
  });

  it("library path: skips camera permission, launches the photo library, returns the picked asset", async () => {
    const deps = makeDeps({ chooseSource: vi.fn(async () => "library" as const) });

    const result = await pickShopBrandingAsset("banner", deps);

    expect(deps.requestCameraPermissions).not.toHaveBeenCalled();
    expect(deps.launchLibrary).toHaveBeenCalledTimes(1);
    expect(deps.launchCamera).not.toHaveBeenCalled();
    expect(deps.launchLibrary).toHaveBeenCalledWith(
      expect.objectContaining({
        mediaTypes: ["images"],
        allowsMultipleSelection: false,
        allowsEditing: true,
        aspect: [3, 1],
      }),
    );
    expect(result).toEqual({ uri: "file:///library.jpg" });
  });

  it("uses 1:1 aspect for logos and 3:1 aspect for banners on the camera path too", async () => {
    const camDeps = makeDeps({ chooseSource: vi.fn(async () => "camera" as const) });
    await pickShopBrandingAsset("banner", camDeps);
    expect(camDeps.launchCamera).toHaveBeenCalledWith(
      expect.objectContaining({ aspect: [3, 1] }),
    );
  });

  it("returns null without launching anything when the seller cancels the action sheet", async () => {
    const deps = makeDeps({ chooseSource: vi.fn(async () => "cancel" as const) });

    const result = await pickShopBrandingAsset("logo", deps);

    expect(result).toBeNull();
    expect(deps.requestCameraPermissions).not.toHaveBeenCalled();
    expect(deps.launchCamera).not.toHaveBeenCalled();
    expect(deps.launchLibrary).not.toHaveBeenCalled();
    expect(deps.alert).not.toHaveBeenCalled();
  });

  it("camera path: surfaces a single helpful alert and returns null when permission is denied", async () => {
    const deps = makeDeps({
      chooseSource: vi.fn(async () => "camera" as const),
      requestCameraPermissions: vi.fn(async () => ({
        status: "denied",
        granted: false,
        expires: "never",
        canAskAgain: false,
      })) as any,
    });

    const result = await pickShopBrandingAsset("logo", deps);

    expect(result).toBeNull();
    expect(deps.launchCamera).not.toHaveBeenCalled();
    expect(deps.alert).toHaveBeenCalledTimes(1);
    const [title, message] = (deps.alert as Mock).mock.calls[0];
    expect(title).toMatch(/camera/i);
    expect(message).toMatch(/library/i);
  });

  it("returns null when the seller cancels the camera capture", async () => {
    const deps = makeDeps({
      chooseSource: vi.fn(async () => "camera" as const),
      launchCamera: vi.fn(async () => ({
        canceled: true,
        assets: [],
      })) as any,
    });

    const result = await pickShopBrandingAsset("logo", deps);

    expect(result).toBeNull();
    expect(deps.alert).not.toHaveBeenCalled();
  });

  it("returns null when the seller cancels the library picker", async () => {
    const deps = makeDeps({
      chooseSource: vi.fn(async () => "library" as const),
      launchLibrary: vi.fn(async () => ({
        canceled: true,
        assets: [],
      })) as any,
    });

    const result = await pickShopBrandingAsset("banner", deps);

    expect(result).toBeNull();
    expect(deps.alert).not.toHaveBeenCalled();
  });
});
