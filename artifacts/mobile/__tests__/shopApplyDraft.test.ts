import { describe, expect, it } from "vitest";
import {
  __seedAsyncStorage,
  __snapshotAsyncStorage,
} from "./__mocks__/async-storage";
import {
  clearAllShopApplyDrafts,
  clearShopApplyDraft,
  loadShopApplyDraft,
  saveShopApplyDraft,
} from "../lib/shopApplyDraft";

describe("shopApplyDraft helper", () => {
  it("round-trips a draft for a given user id", async () => {
    await saveShopApplyDraft(7, {
      form: { name: "Test Shop", bio: "hello" },
      stepIdx: 2,
    });
    const loaded = await loadShopApplyDraft(7);
    expect(loaded).not.toBeNull();
    expect(loaded?.stepIdx).toBe(2);
    expect(loaded?.form).toEqual({ name: "Test Shop", bio: "hello" });
    expect(typeof loaded?.savedAt).toBe("number");
  });

  it("returns null when no draft exists for the user", async () => {
    expect(await loadShopApplyDraft(99)).toBeNull();
  });

  it("returns null on malformed payloads", async () => {
    __seedAsyncStorage({ "kufa_shop_apply_draft_v1:5": "not-json" });
    expect(await loadShopApplyDraft(5)).toBeNull();
    __seedAsyncStorage({
      "kufa_shop_apply_draft_v1:5": JSON.stringify({ form: null, stepIdx: 0 }),
    });
    expect(await loadShopApplyDraft(5)).toBeNull();
  });

  it("clears only the targeted user's draft", async () => {
    await saveShopApplyDraft(1, { form: { a: 1 }, stepIdx: 0 });
    await saveShopApplyDraft(2, { form: { b: 2 }, stepIdx: 1 });
    await clearShopApplyDraft(1);
    expect(await loadShopApplyDraft(1)).toBeNull();
    expect(await loadShopApplyDraft(2)).not.toBeNull();
  });

  it("clearAllShopApplyDrafts wipes every per-user draft but leaves unrelated keys", async () => {
    await saveShopApplyDraft(1, { form: { a: 1 }, stepIdx: 0 });
    await saveShopApplyDraft(2, { form: { b: 2 }, stepIdx: 1 });
    __seedAsyncStorage({
      ...__snapshotAsyncStorage(),
      kufa_token: "abc",
      kufa_user: '{"id":1}',
    });
    await clearAllShopApplyDrafts();
    const remaining = __snapshotAsyncStorage();
    const draftKeys = Object.keys(remaining).filter((k) =>
      k.startsWith("kufa_shop_apply_draft_v1:"),
    );
    expect(draftKeys).toEqual([]);
    expect(remaining.kufa_token).toBe("abc");
    expect(remaining.kufa_user).toBe('{"id":1}');
  });
});
