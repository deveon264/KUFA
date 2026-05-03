import AsyncStorage from "@react-native-async-storage/async-storage";

/**
 * Per-user on-device draft of the multi-step "Open a Shop" wizard
 * (`/shop/apply`). The wizard collects 13+ text fields plus the URLs of
 * any photos / documents the user already uploaded. Without this draft a
 * back-out, app switch, or accidental kill loses every typed character —
 * even though the actual file uploads survive on the server.
 *
 * Keyed per user id so signing out + signing in as a different user does
 * not leak draft state across accounts. The version suffix on the key
 * lets us invalidate every draft cleanly if the FormState shape ever
 * changes in a non-backward-compatible way.
 */

const KEY_PREFIX = "kufa_shop_apply_draft_v1";

export interface ShopApplyDraft {
  /** Snapshot of the wizard's `FormState` (kept loose to survive future shape changes). */
  form: Record<string, unknown>;
  /** 0-based index into the wizard's `STEPS` array. */
  stepIdx: number;
  /** Unix ms — useful for future expiry and for debugging. */
  savedAt: number;
}

const keyFor = (userId: string | number): string => `${KEY_PREFIX}:${userId}`;

export async function loadShopApplyDraft(
  userId: string | number,
): Promise<ShopApplyDraft | null> {
  try {
    const raw = await AsyncStorage.getItem(keyFor(userId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as unknown;
    if (
      !parsed ||
      typeof parsed !== "object" ||
      typeof (parsed as ShopApplyDraft).stepIdx !== "number" ||
      typeof (parsed as ShopApplyDraft).form !== "object" ||
      (parsed as ShopApplyDraft).form === null
    ) {
      return null;
    }
    return parsed as ShopApplyDraft;
  } catch {
    return null;
  }
}

export async function saveShopApplyDraft(
  userId: string | number,
  draft: { form: Record<string, unknown>; stepIdx: number },
): Promise<void> {
  try {
    const payload: ShopApplyDraft = {
      form: draft.form,
      stepIdx: draft.stepIdx,
      savedAt: Date.now(),
    };
    await AsyncStorage.setItem(keyFor(userId), JSON.stringify(payload));
  } catch {
    // Persistence failures are non-fatal — the wizard still works in-memory.
  }
}

export async function clearShopApplyDraft(
  userId: string | number,
): Promise<void> {
  try {
    await AsyncStorage.removeItem(keyFor(userId));
  } catch {
    // Non-fatal — a stale key just gets overwritten on next save.
  }
}

/**
 * Removes every per-user shop-apply draft on the device. Used on sign-out
 * so a draft can never leak into a different account's session.
 */
export async function clearAllShopApplyDrafts(): Promise<void> {
  try {
    const keys = await AsyncStorage.getAllKeys();
    const drafts = keys.filter((k) => k.startsWith(`${KEY_PREFIX}:`));
    if (drafts.length === 0) return;
    await Promise.all(drafts.map((k) => AsyncStorage.removeItem(k)));
  } catch {
    // Non-fatal.
  }
}
