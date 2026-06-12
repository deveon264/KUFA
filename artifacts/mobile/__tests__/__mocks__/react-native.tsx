import React from "react";
import { vi } from "vitest";

type AppStateListener = (state: "active" | "background" | "inactive") => void;

const appStateListeners = new Set<AppStateListener>();

export const Platform = {
  OS: "ios" as "ios" | "android" | "web",
  select: <T,>(spec: { ios?: T; android?: T; web?: T; default?: T }): T | undefined =>
    spec[Platform.OS] ?? spec.default,
};

export const AppState = {
  currentState: "active" as "active" | "background" | "inactive",
  addEventListener(_event: "change", listener: AppStateListener) {
    appStateListeners.add(listener);
    return {
      remove() {
        appStateListeners.delete(listener);
      },
    };
  },
};

export const Linking = {
  openSettings: async () => {},
  openURL: async (_url?: string) => {},
};

export const Dimensions = {
  get: (_dim: "window" | "screen") => ({ width: 400, height: 800, scale: 2, fontScale: 1 }),
  addEventListener: () => ({ remove() {} }),
};

export const Share = {
  share: vi.fn(async (_content?: unknown) => ({ action: "sharedAction" as const })),
};

// ---------------------------------------------------------------------------
// React primitives used by tested components
//
// Strip RN-specific props that React DOM doesn't recognize so the tests
// don't get noisy warnings, and pass through useful ARIA/data attributes.
// ---------------------------------------------------------------------------

function rnPropsToDom(props: Record<string, any>): Record<string, any> {
  const {
    style: _style,
    accessibilityRole,
    accessibilityLabel,
    accessibilityHint,
    accessibilityLiveRegion,
    accessibilityState: _accessibilityState,
    onLongPress: _onLongPress,
    onPress: _onPress,
    onPressIn: _onPressIn,
    onPressOut: _onPressOut,
    delayLongPress: _delayLongPress,
    hitSlop: _hitSlop,
    numberOfLines: _numberOfLines,
    pointerEvents: _pointerEvents,
    tintColor: _tintColor,
    colors: _colors,
    refreshing: _refreshing,
    onRefresh: _onRefresh,
    refreshControl: _refreshControl,
    contentContainerStyle: _contentContainerStyle,
    showsVerticalScrollIndicator: _showsVerticalScrollIndicator,
    ItemSeparatorComponent: _ItemSeparatorComponent,
    ListEmptyComponent: _ListEmptyComponent,
    keyExtractor: _keyExtractor,
    renderItem: _renderItem,
    data: _data,
    testID,
    ...rest
  } = props;

  const out: Record<string, any> = { ...rest };
  if (accessibilityRole) out.role = accessibilityRole;
  if (accessibilityLabel) out["aria-label"] = accessibilityLabel;
  if (accessibilityHint) out["aria-description"] = accessibilityHint;
  if (accessibilityLiveRegion) out["aria-live"] = accessibilityLiveRegion;
  if (testID) out["data-testid"] = testID;
  return out;
}

export function View(props: any) {
  return React.createElement("div", rnPropsToDom(props), props.children);
}

export function Text(props: any) {
  return React.createElement("span", rnPropsToDom(props), props.children);
}

export const ActivityIndicator = (props: any) =>
  React.createElement(
    "div",
    {
      ...rnPropsToDom(props),
      role: props.accessibilityRole ?? "progressbar",
      "data-testid": props.testID ?? "ActivityIndicator",
    },
    null,
  );

// Pressable forwards onPress to onClick and exposes onLongPress via the
// `contextmenu` DOM event so tests can simulate a long-press without a
// real gesture system. Renders as <button> so tests can use both
// `.closest("button")` and `[role='button']` selectors.
export const Pressable = React.forwardRef<HTMLButtonElement, any>(function Pressable(
  props,
  ref,
) {
  const { onPress, onLongPress, children, disabled, ...rest } = props;
  const domProps = rnPropsToDom(rest);

  const handleClick = (e: React.MouseEvent<HTMLButtonElement>) => {
    if (disabled) return;
    onPress?.(e);
  };

  const handleContextMenu = (e: React.MouseEvent<HTMLButtonElement>) => {
    if (disabled) return;
    e.preventDefault();
    onLongPress?.(e);
  };

  return React.createElement(
    "button",
    {
      ...domProps,
      ref,
      type: "button",
      role: domProps.role ?? "button",
      "data-disabled": disabled ? "true" : undefined,
      "aria-disabled": disabled ? true : undefined,
      disabled: disabled ?? undefined,
      onClick: handleClick,
      onContextMenu: handleContextMenu,
    },
    typeof children === "function" ? children({ pressed: false }) : children,
  );
});

export function FlatList<T>(props: {
  data: ReadonlyArray<T> | null | undefined;
  renderItem: (info: { item: T; index: number }) => React.ReactNode;
  keyExtractor?: (item: T, index: number) => string;
  ItemSeparatorComponent?: React.ComponentType<any>;
  ListEmptyComponent?: React.ReactNode | React.ComponentType<any>;
  [key: string]: any;
}) {
  const data = props.data ?? [];
  if (data.length === 0 && props.ListEmptyComponent) {
    const Empty: any = props.ListEmptyComponent;
    return React.createElement(
      "div",
      { "data-testid": "flatlist-empty" },
      typeof Empty === "function" ? React.createElement(Empty) : Empty,
    );
  }
  const Sep = props.ItemSeparatorComponent;
  const items = data.map((item, index) => {
    const key = props.keyExtractor ? props.keyExtractor(item, index) : String(index);
    const node = props.renderItem({ item, index });
    return React.createElement(
      React.Fragment,
      { key },
      [
        React.createElement("div", { key: "row", "data-flatlist-row": index }, node),
        Sep && index < data.length - 1
          ? React.createElement(
              "div",
              { key: "sep", "data-flatlist-sep": index },
              React.createElement(Sep),
            )
          : null,
      ],
    );
  });
  return React.createElement("div", { "data-testid": "flatlist" }, items);
}

export const RefreshControl = (props: any) =>
  React.createElement("div", { "data-testid": "refresh-control", ...rnPropsToDom(props) });

// Modal renders its children inline as a div when `visible` is true so
// tests can interact with the contents (e.g. the "Send" button on the
// pre-send photo / video confirm card). The `transparent` /
// `animationType` / `onRequestClose` props are RN-specific and dropped.
export function Modal(props: any) {
  if (!props.visible) return null;
  const { visible: _v, transparent: _t, animationType: _a, onRequestClose: _o, children, ...rest } = props;
  return React.createElement(
    "div",
    { ...rnPropsToDom(rest), "data-testid": props.testID ?? "modal" },
    children,
  );
}

// TextInput renders as a real <input>/<textarea> so tests can drive
// onChangeText through normal `change` events. Multiline maps to a
// textarea; otherwise an input.
export const TextInput = React.forwardRef<HTMLInputElement | HTMLTextAreaElement, any>(
  function TextInput(props, ref) {
    const {
      value,
      onChangeText,
      onChange,
      onFocus,
      onBlur,
      placeholder,
      placeholderTextColor: _placeholderTextColor,
      multiline,
      editable,
      maxLength,
      textAlignVertical: _textAlignVertical,
      ...rest
    } = props;
    const handleChange = (e: any) => {
      onChange?.(e);
      onChangeText?.(e.target.value);
    };
    const tag = multiline ? "textarea" : "input";
    return React.createElement(tag, {
      ...rnPropsToDom(rest),
      ref: ref as any,
      value: value ?? "",
      placeholder,
      disabled: editable === false ? true : undefined,
      maxLength,
      onChange: handleChange,
      onFocus,
      onBlur,
    });
  },
);

// KeyboardAvoidingView (the RN one) is a passthrough View — same as the
// expo-router / react-native-keyboard-controller wrappers tests use.
export const KeyboardAvoidingView = (props: any) =>
  React.createElement(
    "div",
    { ...rnPropsToDom(props), "data-testid": props.testID ?? "kav" },
    props.children,
  );

// ScrollView is also a passthrough — chat uses it inside the report
// modal, which the optimistic-upload tests don't exercise but the
// component still imports it from "react-native".
export const ScrollView = (props: any) =>
  React.createElement(
    "div",
    { ...rnPropsToDom(props), "data-testid": props.testID ?? "scrollview" },
    props.children,
  );

export const StyleSheet = {
  create<T extends Record<string, any>>(styles: T): T {
    return styles;
  },
  flatten(style: any): any {
    if (Array.isArray(style)) return Object.assign({}, ...style.filter(Boolean));
    return style ?? {};
  },
  hairlineWidth: 1,
  absoluteFill: {} as Record<string, unknown>,
  absoluteFillObject: {} as Record<string, unknown>,
};

// ---------------------------------------------------------------------------
// Alert instrumentation — `notifications.test.tsx` drives the confirm /
// failure dialogs by inspecting recorded calls and pressing labelled
// buttons. We back `Alert.alert` with a real recorder so both
// `Alert.alert.mock.calls` and the friendlier `__getAlertCalls()` /
// `__pressAlertButton()` helpers stay in sync.
// ---------------------------------------------------------------------------

export type AlertButton = {
  text: string;
  style?: "default" | "cancel" | "destructive";
  onPress?: () => void;
};

type AlertFn = (
  title: string,
  message?: string,
  buttons?: AlertButton[],
  options?: { cancelable?: boolean; onDismiss?: () => void },
) => void;

export const Alert = {
  alert: vi.fn<AlertFn>(),
};

export function __pressAlertButton(buttonText: string): boolean {
  const calls = (Alert.alert as any).mock.calls as Array<any[]>;
  if (calls.length === 0) return false;
  for (let i = calls.length - 1; i >= 0; i--) {
    const buttons: Array<{ text: string; onPress?: () => void }> = calls[i]?.[2] ?? [];
    const button = buttons.find((b) => b.text === buttonText);
    if (button) {
      button.onPress?.();
      return true;
    }
  }
  return false;
}

export function __getLastAlert(): {
  title: string;
  message?: string;
  buttons: Array<{ text: string; style?: string; onPress?: () => void }>;
} | null {
  const calls = (Alert.alert as any).mock.calls as Array<any[]>;
  if (calls.length === 0) return null;
  const [title, message, buttons] = calls[calls.length - 1];
  return { title, message, buttons: buttons ?? [] };
}

export function __getAlertCalls(): Array<{
  title: string;
  message?: string;
  buttons?: AlertButton[];
  options?: { cancelable?: boolean; onDismiss?: () => void };
}> {
  const calls = (Alert.alert as any).mock.calls as Array<any[]>;
  return calls.map(([title, message, buttons, options]) => ({
    title,
    message,
    buttons,
    options,
  }));
}

export function __resetReactNative(): void {
  appStateListeners.clear();
  Platform.OS = "ios";
  AppState.currentState = "active";
  (Alert.alert as any).mockReset();
}

export default {
  Platform,
  AppState,
  Linking,
  Dimensions,
  Share,
  View,
  Text,
  Pressable,
  ActivityIndicator,
  FlatList,
  RefreshControl,
  Modal,
  TextInput,
  KeyboardAvoidingView,
  ScrollView,
  StyleSheet,
  Alert,
};
