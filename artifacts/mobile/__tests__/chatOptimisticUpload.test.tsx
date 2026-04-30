// Locks in the optimistic photo / video / file send flow on the chat
// screen (see task-214). The chat screen inserts a placeholder bubble
// the moment the user taps Send, threads the bytes through customFetch
// with an AbortController, swaps the placeholder for the real server
// message on success (without a flash of empty list), and drops it on
// either user-cancel or network error. These tests pin all of those
// transitions end-to-end through the actual screen — not by poking at
// the helper callbacks directly — so a future regression in any one
// piece of the choreography is caught here.

import React from "react";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

// --- Module mocks (must precede the chat-screen import) ---------------

vi.mock("@/context/AuthContext", () => import("./__mocks__/auth-context"));

// RealtimeContext provides typing/last-read state and a sendTyping
// emitter. The optimistic upload flow doesn't depend on any of these,
// so a no-op stub keeps the screen mountable without dragging in the
// websocket/event-bus machinery.
vi.mock("@/context/RealtimeContext", () => ({
  useRealtime: () => ({
    sendTyping: vi.fn(),
  }),
  useConversationTyping: () => [] as number[],
  useConversationLastRead: () => null,
  RealtimeProvider: ({ children }: { children: React.ReactNode }) => children,
}));

// The chat screen calls triggerContextualPrompt("firstMessage") after a
// successful send to nudge the user toward enabling notifications. The
// prompt code-path isn't relevant to the optimistic-bubble assertions
// here, so it's stubbed to a no-op.
vi.mock("@/context/NotificationPermissionContext", () => ({
  useNotificationPermission: () => ({
    triggerContextualPrompt: vi.fn(async () => {}),
  }),
  NotificationPermissionProvider: ({ children }: { children: React.ReactNode }) =>
    children,
}));

// ImageViewer / RatingModal / TypingDots transitively pull in
// react-native-reanimated, react-native-gesture-handler, and the
// review-eligibility mutation — all of which are out of scope for the
// upload-flow assertions here, so they're stubbed to render nothing.
vi.mock("@/components/ImageViewer", () => ({ default: () => null }));
vi.mock("@/components/RatingModal", () => ({ RatingModal: () => null }));
vi.mock("@/components/TypingDots", () => ({ TypingDots: () => null }));

// expo-* native modules — only the bits chat actually calls need
// implementations. Picker functions are vi.fn so tests can drive them
// per-scenario; everything else is a no-op that keeps imports from
// blowing up under happy-dom.
vi.mock("expo-clipboard", () => ({
  setStringAsync: vi.fn(async () => true),
}));

vi.mock("expo-image", () => ({
  Image: (props: any) =>
    React.createElement("img", {
      "data-testid": "expo-image",
      src:
        typeof props.source === "object" && props.source && "uri" in props.source
          ? props.source.uri
          : undefined,
      alt: props.accessibilityLabel ?? "image",
    }),
}));

vi.mock("expo-video", () => ({
  VideoView: (props: any) =>
    React.createElement("div", {
      "data-testid": "expo-video",
      "data-uri": props.player?.__uri,
    }),
  useVideoPlayer: (uri: string) => ({ __uri: uri, loop: false }),
}));

// vi.mock factories are hoisted to the very top of the module, so any
// vi.fn instances they reference must be hoisted alongside via
// vi.hoisted (otherwise the factory runs before the const exists).
const { launchImageLibraryAsync, launchCameraAsync, requestCameraPermissionsAsync, getDocumentAsync } =
  vi.hoisted(() => {
    return {
      launchImageLibraryAsync: vi.fn(async () => ({ canceled: true } as const)),
      launchCameraAsync: vi.fn(async () => ({ canceled: true } as const)),
      requestCameraPermissionsAsync: vi.fn(async () => ({ status: "granted" } as const)),
      getDocumentAsync: vi.fn(async () => ({ canceled: true } as const)),
    };
  });
vi.mock("expo-image-picker", () => ({
  launchImageLibraryAsync,
  launchCameraAsync,
  requestCameraPermissionsAsync,
  UIImagePickerControllerQualityType: { High: 0 },
}));

vi.mock("expo-document-picker", () => ({
  getDocumentAsync,
}));

vi.mock("expo-location", () => ({
  requestForegroundPermissionsAsync: vi.fn(async () => ({ status: "denied" })),
  getCurrentPositionAsync: vi.fn(async () => ({
    coords: { latitude: 0, longitude: 0 },
  })),
}));

vi.mock("expo-file-system/legacy", () => ({
  cacheDirectory: "file:///cache/",
  getInfoAsync: vi.fn(async () => ({ exists: false, size: 0 })),
  downloadAsync: vi.fn(async () => ({ headers: {} as Record<string, string> })),
}));

vi.mock("expo-sharing", () => ({
  isAvailableAsync: vi.fn(async () => false),
  shareAsync: vi.fn(async () => undefined),
}));

vi.mock("react-native-keyboard-controller", () => ({
  KeyboardAvoidingView: (props: any) =>
    React.createElement("div", { "data-testid": "kc-kav" }, props.children),
}));

// --- Imports that depend on the mocks above ---------------------------

import ChatScreen from "@/app/chat/[id]";
import { ThemeProvider } from "@/context/ThemeContext";
import { MockAuthProvider } from "./__mocks__/auth-context";
import {
  __resetApiClientReactMock,
  __setSendImageImpl,
  __setSendVideoImpl,
  __setSendFileImpl,
  __setMessagesForConv,
  __setConversations,
  sendImageMessage,
  sendVideoMessage,
  sendFileMessage,
  type ChatMessage,
} from "./__mocks__/api-client-react";
import {
  Alert,
  __getLastAlert,
  __resetReactNative,
} from "./__mocks__/react-native";
import { useLocalSearchParams, __resetExpoRouter } from "./__mocks__/expo-router";

// --- Helpers -----------------------------------------------------------

interface RenderOpts {
  id: string;
  receiverId?: string;
  listingId?: string;
  initialMessages?: ChatMessage[];
}

function renderChat(opts: RenderOpts) {
  const {
    id,
    receiverId = "42",
    listingId = "7",
    initialMessages,
  } = opts;

  // useLocalSearchParams is the chat screen's gateway to its route
  // params — id="new" picks the brand-new-conversation code path,
  // numeric id picks the existing-conversation path.
  (useLocalSearchParams as any).mockReturnValue({
    id,
    receiverId,
    listingId,
    otherUserName: "Alex",
    otherUserVerified: "0",
    listingTitle: "Vintage bike",
  });

  if (id !== "new" && initialMessages) {
    __setMessagesForConv(parseInt(id, 10), initialMessages);
  }

  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0, staleTime: 0 },
      mutations: { retry: false },
    },
  });

  const result = render(
    <QueryClientProvider client={queryClient}>
      <MockAuthProvider user={{ id: 1, email: "me@example.com" }} token="auth-token">
        <ThemeProvider>
          <ChatScreen />
        </ThemeProvider>
      </MockAuthProvider>
    </QueryClientProvider>,
  );

  return { ...result, queryClient };
}

// The chat input bar's "+" Pressable has no accessibility label —
// it's just a Feather "plus" icon — so we locate it via the icon's
// data attribute (the mocked icon stamps `data-icon-name` on its DOM
// node) and walk up to the wrapping <button>.
function clickAttachButton() {
  const plusIcon = document.querySelector('[data-icon-name="plus"]');
  const btn = plusIcon?.closest("button");
  if (!btn) throw new Error("attach button not found in chat header");
  fireEvent.click(btn);
}

// Open the attach menu and tap the gallery row to trigger the image
// picker. The picker mock controls what asset is returned.
async function pickImageAndConfirm(uri = "file:///mock-photo.jpg") {
  launchImageLibraryAsync.mockResolvedValueOnce({
    canceled: false,
    assets: [
      {
        uri,
        mimeType: "image/jpeg",
        fileName: "mock-photo.jpg",
        width: 1024,
        height: 768,
        type: "image",
      },
    ],
  } as any);

  clickAttachButton();
  const gallery = await screen.findByRole("button", { name: /Gallery/i });
  fireEvent.click(gallery);
  // The pre-send confirm modal opens once the picker resolves with an
  // asset. Tap Send to kick off the optimistic upload.
  const sendBtn = await screen.findByRole("button", { name: /^Send$/ });
  fireEvent.click(sendBtn);
}

async function pickVideoAndConfirm(uri = "file:///mock-clip.mp4") {
  launchCameraAsync.mockResolvedValueOnce({
    canceled: false,
    assets: [
      {
        uri,
        mimeType: "video/mp4",
        fileName: "mock-clip.mp4",
        fileSize: 256_000,
        type: "video",
        duration: 5,
      },
    ],
  } as any);

  clickAttachButton();
  const camera = await screen.findByRole("button", { name: /Camera/i });
  fireEvent.click(camera);
  const sendBtn = await screen.findByRole("button", { name: /^Send$/ });
  fireEvent.click(sendBtn);
}

async function pickFile(name = "doc.pdf", uri = "file:///mock-doc.pdf") {
  getDocumentAsync.mockResolvedValueOnce({
    canceled: false,
    assets: [
      {
        uri,
        name,
        mimeType: "application/pdf",
        size: 64_000,
      },
    ],
  } as any);

  clickAttachButton();
  const fileBtn = await screen.findByRole("button", { name: /^File$/ });
  fireEvent.click(fileBtn);
}

// Convenience: deferred promise so a test can resolve / reject the
// in-flight upload at a precise moment.
function defer<T>() {
  let resolve!: (value: T) => void;
  let reject!: (err: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makeRealMessage(overrides: Partial<ChatMessage> = {}): ChatMessage {
  return {
    id: 1001,
    conversationId: 555,
    senderId: 1,
    text: "📷 Photo",
    imageUrl: "/uploads/photo-real.jpg",
    createdAt: new Date().toISOString(),
    ...overrides,
  };
}

// Helper to count the in-flight upload bubbles in the conversation.
// Both the image/video overlay and the file inline progress bar use
// accessibilityRole="progressbar" + a "Cancel upload" button, so this
// works for all three upload kinds.
function countCancelUploadButtons() {
  return screen.queryAllByRole("button", { name: /Cancel upload/i }).length;
}

// --- Lifecycle ---------------------------------------------------------

beforeEach(() => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  cleanup();
  __resetApiClientReactMock();
  __resetReactNative();
  __resetExpoRouter();
  launchImageLibraryAsync.mockReset();
  launchCameraAsync.mockReset();
  requestCameraPermissionsAsync.mockReset();
  requestCameraPermissionsAsync.mockImplementation(async () => ({ status: "granted" }) as any);
  getDocumentAsync.mockReset();
  __setConversations([]);
  vi.restoreAllMocks();
});

// --- Tests -------------------------------------------------------------

describe("chat optimistic upload flow", () => {
  // (a) — The placeholder bubble must show up the instant the user taps
  // Send in an existing conversation, before the upload actually
  // resolves. The bubble is what carries the live progress bar + the
  // cancel affordance, so missing it would leave the user staring at a
  // silent screen wondering whether their photo went through.
  it("shows an optimistic bubble immediately after Send in an existing conversation", async () => {
    const { promise } = defer<ChatMessage>();
    __setSendImageImpl(() => promise); // never resolves during this test

    renderChat({
      id: "555",
      initialMessages: [
        {
          id: 5,
          conversationId: 555,
          senderId: 42,
          text: "hey there",
          createdAt: new Date(Date.now() - 60_000).toISOString(),
        },
      ],
    });

    await screen.findByText("hey there");

    await pickImageAndConfirm();

    await waitFor(() => {
      expect(countCancelUploadButtons()).toBe(1);
    });

    // The optimistic bubble carries the picker URI as the bubble image
    // so the user sees their selected photo right away.
    const previews = screen.getAllByTestId("expo-image");
    expect(previews.some((img) => img.getAttribute("src") === "file:///mock-photo.jpg")).toBe(
      true,
    );

    expect(sendImageMessage).toHaveBeenCalledTimes(1);
    expect(sendImageMessage.mock.calls[0][0]).toMatchObject({
      conversationId: "555",
      receiverId: "42",
      listingId: "7",
    });
  });

  // (b) — Brand-new conversation. The screen has no convId yet (the
  // server assigns one in the upload response), so the placeholder
  // can't live in the react-query cache; it has to be parked in the
  // pendingNewConvMessages queue and merged into the messages memo. If
  // that path regressed, the user would tap Send and see *nothing*
  // until the upload finished — exactly the failure mode this whole
  // task is meant to prevent.
  it("shows an optimistic bubble as the first message in a brand-new conversation", async () => {
    const { promise } = defer<ChatMessage>();
    __setSendImageImpl(() => promise);

    renderChat({ id: "new" });

    // The empty-state copy renders before any send happens — proves
    // the screen is in the brand-new-conv branch.
    await screen.findByText("Start the conversation");

    await pickImageAndConfirm("file:///first-message.jpg");

    await waitFor(() => {
      expect(countCancelUploadButtons()).toBe(1);
    });

    // The send call goes out without a conversationId — that's the
    // signal to the server that this is the first message in a new
    // conversation.
    expect(sendImageMessage).toHaveBeenCalledTimes(1);
    expect(sendImageMessage.mock.calls[0][0]).toMatchObject({
      conversationId: undefined,
      receiverId: "42",
      listingId: "7",
    });
  });

  // (c) — The whole point of the optimistic flow: when the server
  // responds, the temp bubble must hand off to the real message
  // *without* the list briefly emptying. The screen achieves this by
  // writing the real message into the cache via setQueryData *before*
  // it fires invalidateQueries — so even though a refetch is in
  // flight, the UI shows the real bubble continuously.
  it("swaps the temp bubble for the real server message without a flash of empty list", async () => {
    const deferred = defer<ChatMessage>();
    __setSendImageImpl(() => deferred.promise);

    renderChat({ id: "555" });

    await pickImageAndConfirm("file:///pending.jpg");

    await waitFor(() => {
      expect(countCancelUploadButtons()).toBe(1);
    });

    // Mid-flight snapshot: the temp bubble is showing the local
    // picker URI on a real <img>.
    const beforePreviews = screen.getAllByTestId("expo-image");
    expect(beforePreviews.some((img) => img.getAttribute("src") === "file:///pending.jpg")).toBe(
      true,
    );

    // The post-success refetch will hit our queryFn — make sure it
    // returns the real message so the cache stays populated even
    // while the in-flight refetch resolves.
    const real = makeRealMessage({ id: 9001, conversationId: 555 });
    __setMessagesForConv(555, [real]);
    deferred.resolve(real);

    // The cancel button vanishes once the upload completes; that's
    // the signal that the temp bubble's overlay was torn down.
    await waitFor(() => {
      expect(countCancelUploadButtons()).toBe(0);
    });

    // No flash of empty list: the message bubble is still on screen,
    // now backed by the real image URL the server returned. We assert
    // the real URL is present (resolveImageUri prepends the API base
    // for relative paths, so we look for the trailing path segment
    // rather than an exact-equal match).
    const afterPreviews = screen.getAllByTestId("expo-image");
    expect(
      afterPreviews.some((img) => (img.getAttribute("src") ?? "").includes("photo-real.jpg")),
    ).toBe(true);

    // And the FlatList still has exactly one rendered row (the just-
    // swapped bubble) — proving we never emptied out between cache
    // writes.
    const list = document.querySelector("[data-testid='flatlist']")!;
    expect(list.querySelectorAll("[data-flatlist-row]").length).toBe(1);
  });

  // (d) — Tapping the cancel button on the temp bubble must abort the
  // in-flight request *and* drop the placeholder. This has to work in
  // both the existing-conversation path (placeholder lives in the
  // react-query cache) and the brand-new-conversation path
  // (placeholder lives in pendingNewConvMessages) since each is a
  // different cleanup call inside removeTempMessage.
  it("removes the temp bubble when the user cancels — existing conversation", async () => {
    let capturedSignal: AbortSignal | null = null;
    __setSendImageImpl((_args, opts) => {
      capturedSignal = opts?.signal ?? null;
      // Reject only when the signal aborts — otherwise hang so the
      // bubble stays in the "uploading…" state until the user cancels.
      return new Promise<ChatMessage>((_resolve, reject) => {
        opts?.signal?.addEventListener("abort", () => {
          const err = new Error("aborted");
          err.name = "AbortError";
          reject(err);
        });
      });
    });

    renderChat({ id: "555" });
    await pickImageAndConfirm();

    await waitFor(() => {
      expect(countCancelUploadButtons()).toBe(1);
    });

    expect(capturedSignal).not.toBeNull();
    expect(capturedSignal!.aborted).toBe(false);

    fireEvent.click(screen.getByRole("button", { name: /Cancel upload/i }));

    await waitFor(() => {
      expect(countCancelUploadButtons()).toBe(0);
    });
    expect(capturedSignal!.aborted).toBe(true);
    // Cancel is silent — no alert is raised on user-initiated abort.
    expect(__getLastAlert()).toBeNull();
  });

  it("removes the temp bubble when the user cancels — brand-new conversation", async () => {
    __setSendImageImpl((_args, opts) => {
      return new Promise<ChatMessage>((_resolve, reject) => {
        opts?.signal?.addEventListener("abort", () => {
          const err = new Error("aborted");
          err.name = "AbortError";
          reject(err);
        });
      });
    });

    renderChat({ id: "new" });
    await screen.findByText("Start the conversation");
    await pickImageAndConfirm("file:///cancel-me.jpg");

    await waitFor(() => {
      expect(countCancelUploadButtons()).toBe(1);
    });

    fireEvent.click(screen.getByRole("button", { name: /Cancel upload/i }));

    await waitFor(() => {
      expect(countCancelUploadButtons()).toBe(0);
    });
    // Brand-new conv: dropping the temp puts us back at the empty state.
    await screen.findByText("Start the conversation");
    expect(__getLastAlert()).toBeNull();
  });

  // (e) — When the upload itself fails (network drop, 5xx, etc.) the
  // user has to see an error alert with a "Try again" option AND the
  // optimistic bubble's fate has to be pinned so the bug surface is
  // unambiguous. The two halves of (e) — existing-conv and new-conv —
  // intentionally diverge:
  //   - In an existing conversation (task-213), the bubble persists
  //     with a red "Failed to send" indicator so the failure is not
  //     indistinguishable from a user-initiated cancel and the user
  //     can tap to retry/delete.
  //   - In a brand-new conversation, there is no real conv to anchor
  //     a failed bubble to, so the temp bubble is removed (otherwise
  //     it would orphan in the pending-new-conv buffer forever).
  // Both paths surface the same Alert.
  it("keeps the temp bubble in a 'Failed to send' state + shows alert on network failure (existing conv)", async () => {
    __setSendImageImpl(async () => {
      throw new Error("network down");
    });

    renderChat({ id: "555" });
    await pickImageAndConfirm("file:///fails.jpg");

    // The "Cancel upload" overlay flips off (no longer in flight)…
    await waitFor(() => {
      expect(countCancelUploadButtons()).toBe(0);
    });

    // …but the bubble itself is still rendered, now wearing the
    // failed-state indicator (task-213 behavior).
    const list = document.querySelector("[data-testid='flatlist']")!;
    expect(list.querySelectorAll("[data-flatlist-row]").length).toBe(1);
    expect(screen.getByText("Failed to send")).toBeTruthy();
    // The failed indicator is a Pressable announcing the error and
    // offering a tap-for-options affordance.
    expect(
      screen.getByRole("button", { name: /Upload failed.*Tap for options/i }),
    ).toBeTruthy();

    // The user-facing alert with the inline retry has to fire too.
    const lastAlert = __getLastAlert();
    expect(lastAlert).toBeDefined();
    expect(lastAlert!.title).toBe("Error");
    expect(lastAlert!.message).toBe("Failed to send image");
    const buttonTexts = (lastAlert!.buttons ?? []).map((b) => b.text);
    expect(buttonTexts).toEqual(expect.arrayContaining(["Cancel", "Try again"]));
  });

  it("removes the optimistic first-message bubble + shows alert on network failure (brand-new conv)", async () => {
    __setSendImageImpl(async () => {
      throw new Error("server 500");
    });

    renderChat({
      id: "new",
      receiverId: "501",
      listingId: "9001",
    });

    // Confirm the empty-state placeholder is what we start from.
    await screen.findByText("Start the conversation");

    await pickImageAndConfirm("file:///newfail.jpg");

    // After the failure resolves, the temp bubble has to be cleaned up
    // (no in-flight indicators, no message rows) — the empty-state
    // placeholder returns. Otherwise a brand-new convo would carry an
    // un-anchored failed bubble around forever (no convId to retry
    // against, no real list to write into).
    await waitFor(() => {
      expect(countCancelUploadButtons()).toBe(0);
    });
    // The FlatList mock collapses to data-testid="flatlist-empty" when
    // there are zero rows — its presence is a strict proof that no
    // ghost bubble survived the failure (and the empty placeholder is
    // back on screen).
    expect(document.querySelector("[data-testid='flatlist-empty']")).not.toBeNull();
    expect(document.querySelectorAll("[data-flatlist-row]").length).toBe(0);
    await screen.findByText("Start the conversation");
    // No lingering "Failed to send" indicator should be visible.
    expect(screen.queryByText("Failed to send")).toBeNull();

    const lastAlert = __getLastAlert();
    expect(lastAlert).toBeDefined();
    expect(lastAlert!.title).toBe("Error");
    expect(lastAlert!.message).toBe("Failed to send image");
    const buttonTexts = (lastAlert!.buttons ?? []).map((b) => b.text);
    expect(buttonTexts).toEqual(expect.arrayContaining(["Cancel", "Try again"]));
  });

  // --- Bonus video / file coverage ------------------------------------
  // The same choreography is shared across all three upload kinds —
  // pinning at least one happy-path video and one happy-path file
  // upload here protects against a regression where one kind keeps
  // working but another silently breaks (e.g. wrong cancel-button
  // selector on a video bubble, missing pendingNewConvMessages clear
  // for files, etc.).
  it("shows + swaps an optimistic video bubble on a successful video send", async () => {
    const deferred = defer<ChatMessage>();
    __setSendVideoImpl(() => deferred.promise);

    renderChat({ id: "555" });
    await pickVideoAndConfirm("file:///clip.mp4");

    await waitFor(() => {
      expect(countCancelUploadButtons()).toBe(1);
    });
    expect(sendVideoMessage).toHaveBeenCalledTimes(1);

    const realVideo = makeRealMessage({
      id: 9100,
      conversationId: 555,
      text: "🎥 Video",
      imageUrl: "/uploads/clip-real.mp4#video",
    });
    __setMessagesForConv(555, [realVideo]);
    deferred.resolve(realVideo);

    await waitFor(() => {
      expect(countCancelUploadButtons()).toBe(0);
    });
    const list = document.querySelector("[data-testid='flatlist']")!;
    expect(list.querySelectorAll("[data-flatlist-row]").length).toBe(1);
  });

  it("shows + cancels an optimistic file upload bubble", async () => {
    __setSendFileImpl((_args, opts) => {
      return new Promise<ChatMessage>((_resolve, reject) => {
        opts?.signal?.addEventListener("abort", () => {
          const err = new Error("aborted");
          err.name = "AbortError";
          reject(err);
        });
      });
    });

    renderChat({ id: "555" });
    await pickFile("contract.pdf", "file:///contract.pdf");

    await waitFor(() => {
      expect(countCancelUploadButtons()).toBe(1);
    });
    expect(sendFileMessage).toHaveBeenCalledTimes(1);
    // FileUploadInline shows "Uploading… N%" while in flight (the
    // bubble's "Tap to open" subtitle also flips to "Uploading…", so
    // we match the percentage-bearing line specifically).
    expect(screen.getByText(/Uploading…\s*\d+%/)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /Cancel upload/i }));

    await waitFor(() => {
      expect(countCancelUploadButtons()).toBe(0);
    });
  });
});

// Stop TS from complaining when the helpers above are tree-shakeable.
void within;
