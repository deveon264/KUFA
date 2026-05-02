import { Alert } from "react-native";
import * as ImagePicker from "expo-image-picker";

/**
 * Asset slots the seller can fill from the registration / edit flow.
 *  - "logo"    → square, used on shop tiles and the storefront header
 *  - "banner"  → 3:1 wide, used as the storefront banner strip
 *  - "vendor"  → square headshot of the human behind the shop, surfaced on
 *                the public storefront and admin review screens (Task #238)
 */
export type ShopBrandingKind = "logo" | "banner" | "vendor";

export interface PickedShopBrandingAsset {
  uri: string;
}

/**
 * Task #238 tightened the shop image cap to 2 MB to keep storage costs
 * predictable and seller data plans intact. Exported so the apply screen
 * (and tests) share the constant with the picker.
 */
export const SHOP_BRANDING_MAX_BYTES = 2 * 1024 * 1024;

/**
 * Prompt the seller to either take a new photo or pick one from their
 * library, then return the chosen asset's URI ready for upload through
 * `useUploadShopImage`. Returns `null` when the user cancels at any
 * step (action sheet, camera permission denial, or the picker itself)
 * so the caller can no-op without an alert spam.
 *
 * The aspect ratio is locked to 1:1 for logos and 3:1 for banners so
 * what the seller sees in the cropper matches what buyers see on the
 * storefront banner strip / shop card.
 *
 * Camera permission is handled inline: if the user denies it, we surface
 * a single non-blocking alert and return `null` so the caller doesn't
 * also pop a "failed to upload" toast.
 */
export async function pickShopBrandingAsset(
  kind: ShopBrandingKind,
  deps: {
    chooseSource?: () => Promise<"camera" | "library" | "cancel">;
    requestCameraPermissions?: typeof ImagePicker.requestCameraPermissionsAsync;
    launchCamera?: typeof ImagePicker.launchCameraAsync;
    launchLibrary?: typeof ImagePicker.launchImageLibraryAsync;
    alert?: (title: string, message?: string) => void;
    /** Bytes. Defaults to {@link SHOP_BRANDING_MAX_BYTES}. */
    maxBytes?: number;
  } = {},
): Promise<PickedShopBrandingAsset | null> {
  const chooseSource = deps.chooseSource ?? defaultChooseSource;
  const requestCameraPermissions =
    deps.requestCameraPermissions ?? ImagePicker.requestCameraPermissionsAsync;
  const launchCamera = deps.launchCamera ?? ImagePicker.launchCameraAsync;
  const launchLibrary =
    deps.launchLibrary ?? ImagePicker.launchImageLibraryAsync;
  const alert = deps.alert ?? ((title, msg) => Alert.alert(title, msg));
  const maxBytes = deps.maxBytes ?? SHOP_BRANDING_MAX_BYTES;

  const source = await chooseSource();
  if (source === "cancel") return null;

  // Logos and vendor headshots are both square; only banners are wide.
  const aspect: [number, number] = kind === "banner" ? [3, 1] : [1, 1];

  let asset: { uri: string; fileSize?: number | null } | undefined;

  if (source === "camera") {
    const perm = await requestCameraPermissions();
    if (perm.status !== "granted") {
      alert(
        "Camera unavailable",
        "We need camera access to take a new photo. You can grant it in Settings, or pick from your library instead.",
      );
      return null;
    }
    const result = await launchCamera({
      mediaTypes: ["images"],
      allowsEditing: true,
      aspect,
      quality: 0.85,
    });
    if (result.canceled || result.assets.length === 0) return null;
    asset = result.assets[0];
  } else {
    // Library path
    const result = await launchLibrary({
      mediaTypes: ["images"],
      allowsMultipleSelection: false,
      allowsEditing: true,
      aspect,
      quality: 0.85,
    });
    if (result.canceled || result.assets.length === 0) return null;
    asset = result.assets[0];
  }

  if (!asset) return null;

  // Pre-flight size check: expo-image-picker exposes `fileSize` on most
  // platforms (web, modern iOS/Android). When it's missing the server's
  // 413 still backstops us, but surfacing the error inline is much
  // friendlier than an opaque upload failure mid-spinner. Only block on
  // a known-too-large value; null/undefined falls through.
  const size = typeof asset.fileSize === "number" ? asset.fileSize : null;
  if (size !== null && size > maxBytes) {
    const mb = (size / (1024 * 1024)).toFixed(1);
    alert(
      "Image too large",
      `That photo is ${mb}MB. Please pick one under ${(
        maxBytes /
        (1024 * 1024)
      ).toFixed(0)}MB.`,
    );
    return null;
  }

  return { uri: asset.uri };
}

function defaultChooseSource(): Promise<"camera" | "library" | "cancel"> {
  return new Promise((resolve) => {
    Alert.alert(
      "Add photo",
      undefined,
      [
        { text: "Take Photo", onPress: () => resolve("camera") },
        { text: "Choose from Library", onPress: () => resolve("library") },
        {
          text: "Cancel",
          style: "cancel",
          onPress: () => resolve("cancel"),
        },
      ],
      { cancelable: true, onDismiss: () => resolve("cancel") },
    );
  });
}
