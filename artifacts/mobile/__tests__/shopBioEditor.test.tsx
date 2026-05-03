import React from "react";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, waitFor } from "@testing-library/react";

const mutateAsyncMock = vi.fn(
  async ({ data }: { data: { bio: string | null } }) => ({
    id: 1,
    bio: data.bio,
  }),
);

vi.mock("@workspace/api-client-react", () => ({
  ApiError: class ApiError extends Error {
    status = 0;
    data: unknown = null;
  },
  useUpdateMyShop: () => ({ mutateAsync: mutateAsyncMock, isPending: false }),
}));

import { ShopBioEditor, SHOP_BIO_MAX } from "@/components/ShopBioEditor";

function renderEditor(
  props: Partial<React.ComponentProps<typeof ShopBioEditor>> = {},
) {
  const onClose = vi.fn();
  const onSaved = vi.fn();
  const utils = render(
    <ShopBioEditor
      visible={true}
      initialBio={props.initialBio ?? null}
      onClose={onClose}
      onSaved={onSaved}
    />,
  );
  return { ...utils, onClose, onSaved };
}

describe("ShopBioEditor", () => {
  it("renders title, input, and a 0 / 1000 counter when bio is empty", () => {
    const { getByText, getByLabelText } = renderEditor();
    expect(getByText("Edit shop bio")).toBeTruthy();
    expect(getByLabelText("Shop bio")).toBeTruthy();
    expect(getByText(`0 / ${SHOP_BIO_MAX}`)).toBeTruthy();
  });

  it("seeds the input with the existing bio and reflects edits in the counter", () => {
    const { getByLabelText, getByText } = renderEditor({
      initialBio: "Hello world",
    });
    const input = getByLabelText("Shop bio") as HTMLTextAreaElement;
    expect(input.value).toBe("Hello world");
    expect(getByText(`11 / ${SHOP_BIO_MAX}`)).toBeTruthy();

    fireEvent.change(input, { target: { value: "Hi" } });
    expect(getByText(`2 / ${SHOP_BIO_MAX}`)).toBeTruthy();
  });

  it("calls the update mutation with trimmed text and reports the new bio", async () => {
    mutateAsyncMock.mockClear();
    const { getByLabelText } = renderEditor({ initialBio: "" });
    const input = getByLabelText("Shop bio") as HTMLTextAreaElement;
    fireEvent.change(input, {
      target: { value: "  Fresh kapana every Friday  " },
    });
    fireEvent.click(getByLabelText("Save shop bio"));

    await waitFor(() => {
      expect(mutateAsyncMock).toHaveBeenCalledWith({
        data: { bio: "Fresh kapana every Friday" },
      });
    });
  });

  it("sends null when saving an empty bio", async () => {
    mutateAsyncMock.mockClear();
    const { getByLabelText } = renderEditor({ initialBio: "old bio" });
    const input = getByLabelText("Shop bio") as HTMLTextAreaElement;
    fireEvent.change(input, { target: { value: "   " } });
    fireEvent.click(getByLabelText("Save shop bio"));

    await waitFor(() => {
      expect(mutateAsyncMock).toHaveBeenCalledWith({ data: { bio: null } });
    });
  });
});
