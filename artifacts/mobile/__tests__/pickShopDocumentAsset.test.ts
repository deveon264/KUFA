// Pins the TIN-compliance document picker contract: filter the system
// picker to PDF/Word/image mimes, reject oversize files with a friendly
// alert, reject KNOWN-bad mimes with a friendly alert, allow unknown
// mimes through (trusting the server's magic-byte sniff), pass through
// cancellation as `null` without alerting.

import { describe, it, expect, vi, type Mock } from "vitest";

vi.mock("expo-document-picker", () => ({
  getDocumentAsync: vi.fn(),
}));

import {
  pickShopDocumentAsset,
  SHOP_DOCUMENT_ACCEPTED_MIMES,
} from "@/lib/pickShopDocumentAsset";

function makeDeps(
  overrides: Partial<Parameters<typeof pickShopDocumentAsset>[0]> = {},
) {
  const pick = vi.fn(async () => ({
    canceled: false,
    assets: [
      {
        uri: "file:///cert.pdf",
        name: "cert.pdf",
        size: 12_345,
        mimeType: "application/pdf",
      },
    ],
  })) as any;
  const alert = vi.fn();
  return { pick, alert, ...overrides };
}

describe("pickShopDocumentAsset", () => {
  it("filters the system picker to PDF/Word/image mimes and returns the picked asset", async () => {
    const deps = makeDeps();
    const result = await pickShopDocumentAsset(deps);

    expect(deps.pick).toHaveBeenCalledTimes(1);
    expect(deps.pick).toHaveBeenCalledWith(
      expect.objectContaining({
        type: SHOP_DOCUMENT_ACCEPTED_MIMES,
        multiple: false,
        copyToCacheDirectory: true,
      }),
    );
    expect(result).toEqual({
      uri: "file:///cert.pdf",
      name: "cert.pdf",
      size: 12_345,
      mimeType: "application/pdf",
    });
    expect(deps.alert).not.toHaveBeenCalled();
  });

  it("returns null without alerting when the seller cancels the system picker", async () => {
    const deps = makeDeps({
      pick: vi.fn(async () => ({ canceled: true, assets: null })) as any,
    });
    const result = await pickShopDocumentAsset(deps);
    expect(result).toBeNull();
    expect(deps.alert).not.toHaveBeenCalled();
  });

  it("rejects an explicitly-unsupported mime with a friendly alert + returns null", async () => {
    const deps = makeDeps({
      pick: vi.fn(async () => ({
        canceled: false,
        assets: [
          {
            uri: "file:///evil.exe",
            name: "evil.exe",
            size: 100,
            mimeType: "application/x-msdownload",
          },
        ],
      })) as any,
    });

    const result = await pickShopDocumentAsset(deps);

    expect(result).toBeNull();
    expect(deps.alert).toHaveBeenCalledTimes(1);
    const [title] = (deps.alert as Mock).mock.calls[0];
    expect(title).toMatch(/unsupported/i);
  });

  it("allows an unknown (null) mime through — server's magic-byte sniff is the source of truth", async () => {
    const deps = makeDeps({
      pick: vi.fn(async () => ({
        canceled: false,
        assets: [
          {
            uri: "file:///cert.pdf",
            name: "cert.pdf",
            size: 100,
            // Some Android pickers don't return a mime at all.
            mimeType: undefined,
          },
        ],
      })) as any,
    });

    const result = await pickShopDocumentAsset(deps);

    expect(result).toMatchObject({ uri: "file:///cert.pdf", mimeType: null });
    expect(deps.alert).not.toHaveBeenCalled();
  });

  it("rejects an oversize file with a 'too large' alert + returns null", async () => {
    const deps = makeDeps({
      pick: vi.fn(async () => ({
        canceled: false,
        assets: [
          {
            uri: "file:///huge.pdf",
            name: "huge.pdf",
            size: 5 * 1024 * 1024,
            mimeType: "application/pdf",
          },
        ],
      })) as any,
      maxBytes: 2 * 1024 * 1024,
    });

    const result = await pickShopDocumentAsset(deps);

    expect(result).toBeNull();
    expect(deps.alert).toHaveBeenCalledTimes(1);
    const [title] = (deps.alert as Mock).mock.calls[0];
    expect(title).toMatch(/too large/i);
  });

  it("does not block when size is unknown — the server cap will catch it", async () => {
    const deps = makeDeps({
      pick: vi.fn(async () => ({
        canceled: false,
        assets: [
          {
            uri: "file:///cert.pdf",
            name: "cert.pdf",
            // Some pickers don't return a size pre-upload.
            size: undefined,
            mimeType: "application/pdf",
          },
        ],
      })) as any,
    });

    const result = await pickShopDocumentAsset(deps);

    expect(result).toMatchObject({ uri: "file:///cert.pdf", size: null });
    expect(deps.alert).not.toHaveBeenCalled();
  });
});
