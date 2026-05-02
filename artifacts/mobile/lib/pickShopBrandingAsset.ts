import { Alert } from "react-native";
import * as ImagePicker from "expo-image-picker";

export type ShopBrandingKind = "logo" | "banner";

export interface PickedShopBrandingAsset {
  uri: string;
}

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
  } = {},
): Promise<PickedShopBrandingAsset | null> {
  const chooseSource = deps.chooseSource ?? defaultChooseSource;
  const requestCameraPermissions =
    deps.requestCameraPermissions ?? ImagePicker.requestCameraPermissionsAsync;
  const launchCamera = deps.launchCamera ?? ImagePicker.launchCameraAsync;
  const launchLibrary =
    deps.launchLibrary ?? ImagePicker.launchImageLibraryAsync;
  const alert = deps.alert ?? ((title, msg) => Alert.alert(title, msg));

  const source = await chooseSource();
  if (source === "cancel") return null;

  const aspect: [number, number] = kind === "logo" ? [1, 1] : [3, 1];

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
    return { uri: result.assets[0].uri };
  }

  // Library path
  const result = await launchLibrary({
    mediaTypes: ["images"],
    allowsMultipleSelection: false,
    allowsEditing: true,
    aspect,
    quality: 0.85,
  });
  if (result.canceled || result.assets.length === 0) return null;
  return { uri: result.assets[0].uri };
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
