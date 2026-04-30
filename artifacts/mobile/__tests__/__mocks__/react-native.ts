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
  openURL: async () => {},
};

// --- Components ---------------------------------------------------------
//
// Minimal happy-dom-friendly stand-ins for the React Native primitives
// that the notifications screen renders. We preserve `accessibilityLabel`
// as `aria-label`/`data-testid` so tests can locate elements with
// @testing-library/react queries.

interface ViewProps {
  children?: React.ReactNode;
  style?: unknown;
  accessibilityLabel?: string;
  accessibilityRole?: string;
  accessibilityLiveRegion?: string;
  testID?: string;
}

export const View = React.forwardRef<HTMLDivElement, ViewProps>(
  ({ children, accessibilityLabel, accessibilityRole, accessibilityLiveRegion, testID }, ref) => {
    return React.createElement(
      "div",
      {
        ref,
        "aria-label": accessibilityLabel,
        role: accessibilityRole,
        "aria-live": accessibilityLiveRegion,
        "data-testid": testID ?? accessibilityLabel,
      } as React.HTMLAttributes<HTMLDivElement>,
      children,
    );
  },
);
View.displayName = "View";

interface TextProps {
  children?: React.ReactNode;
  style?: unknown;
  accessibilityLabel?: string;
  accessibilityRole?: string;
  numberOfLines?: number;
  testID?: string;
}

export const Text = React.forwardRef<HTMLSpanElement, TextProps>(
  ({ children, accessibilityLabel, accessibilityRole, testID }, ref) => {
    return React.createElement(
      "span",
      {
        ref,
        "aria-label": accessibilityLabel,
        role: accessibilityRole,
        "data-testid": testID ?? accessibilityLabel,
      } as React.HTMLAttributes<HTMLSpanElement>,
      children,
    );
  },
);
Text.displayName = "Text";

interface PressableProps {
  children?: React.ReactNode | ((state: { pressed: boolean }) => React.ReactNode);
  onPress?: (e?: unknown) => void;
  onLongPress?: (e?: unknown) => void;
  style?: unknown;
  disabled?: boolean;
  accessibilityLabel?: string;
  accessibilityRole?: string;
  testID?: string;
  hitSlop?: unknown;
  delayLongPress?: number;
}

export const Pressable = React.forwardRef<HTMLButtonElement, PressableProps>(
  (
    {
      children,
      onPress,
      onLongPress,
      disabled,
      accessibilityLabel,
      accessibilityRole,
      testID,
    },
    ref,
  ) => {
    return React.createElement(
      "button",
      {
        ref,
        type: "button",
        "aria-label": accessibilityLabel,
        role: accessibilityRole ?? "button",
        "data-testid": testID ?? accessibilityLabel,
        disabled,
        onClick: () => {
          if (disabled) return;
          onPress?.();
        },
        // happy-dom dispatches `contextmenu` for right-clicks. We use this
        // as the "long press" channel from tests.
        onContextMenu: (e: React.MouseEvent<HTMLButtonElement>) => {
          if (disabled) return;
          e.preventDefault();
          onLongPress?.(e);
        },
      } as React.ButtonHTMLAttributes<HTMLButtonElement>,
      typeof children === "function"
        ? (children as (s: { pressed: boolean }) => React.ReactNode)({ pressed: false })
        : children,
    );
  },
);
Pressable.displayName = "Pressable";

interface FlatListProps<T> {
  data: ReadonlyArray<T> | null | undefined;
  keyExtractor?: (item: T, index: number) => string;
  renderItem: (info: { item: T; index: number }) => React.ReactElement | null;
  ItemSeparatorComponent?: React.ComponentType<unknown>;
  ListEmptyComponent?: React.ComponentType<unknown> | React.ReactElement;
  contentContainerStyle?: unknown;
  refreshControl?: React.ReactNode;
  showsVerticalScrollIndicator?: boolean;
}

export function FlatList<T>({
  data,
  keyExtractor,
  renderItem,
  ItemSeparatorComponent,
  ListEmptyComponent,
}: FlatListProps<T>) {
  const items: T[] = Array.isArray(data) ? (data as T[]) : [];
  if (items.length === 0 && ListEmptyComponent) {
    if (React.isValidElement(ListEmptyComponent)) return ListEmptyComponent;
    const C = ListEmptyComponent as React.ComponentType<unknown>;
    return React.createElement(C, {});
  }
  const children = items.flatMap((item, index) => {
    const key = keyExtractor ? keyExtractor(item, index) : String(index);
    const node = renderItem({ item, index });
    if (!node) return [];
    const cloned = React.cloneElement(node, { key });
    if (ItemSeparatorComponent && index < items.length - 1) {
      return [
        cloned,
        React.createElement(ItemSeparatorComponent, { key: `sep-${key}` }),
      ];
    }
    return [cloned];
  });
  return React.createElement("div", { "data-testid": "flatlist" }, children);
}

export function ActivityIndicator(props: { size?: string; color?: string }) {
  return React.createElement("div", {
    role: "progressbar",
    "data-testid": "activity-indicator",
    "data-size": props.size,
  });
}

export function RefreshControl(_props: unknown) {
  return null;
}

export const StyleSheet = {
  create<T extends Record<string, unknown>>(styles: T): T {
    return styles;
  },
  flatten(style: unknown): unknown {
    if (Array.isArray(style)) return Object.assign({}, ...style.filter(Boolean));
    return style ?? {};
  },
  hairlineWidth: 1,
};

// --- Alert --------------------------------------------------------------
//
// Alert.alert is captured so tests can assert on the title/message and
// invoke specific buttons by label. This is the same shape RN uses:
// `Alert.alert(title, message?, buttons?, options?)`.

export interface AlertButton {
  text: string;
  style?: "default" | "cancel" | "destructive";
  onPress?: () => void;
}

export interface AlertCall {
  title: string;
  message?: string;
  buttons?: AlertButton[];
  options?: { cancelable?: boolean; onDismiss?: () => void };
}

const alertCalls: AlertCall[] = [];

function alertImpl(
  title: string,
  message?: string,
  buttons?: AlertButton[],
  options?: AlertCall["options"],
) {
  alertCalls.push({ title, message, buttons, options });
}

export const Alert = {
  alert: vi.fn(alertImpl),
};

export function __getAlertCalls(): AlertCall[] {
  return alertCalls;
}

export function __pressAlertButton(buttonText: string): void {
  // Walk most-recent-first so we operate on the alert that's currently
  // "on screen" from the user's perspective.
  for (let i = alertCalls.length - 1; i >= 0; i -= 1) {
    const call = alertCalls[i];
    const btn = call.buttons?.find((b) => b.text === buttonText);
    if (btn) {
      btn.onPress?.();
      return;
    }
  }
  throw new Error(
    `__pressAlertButton: no recent alert had a "${buttonText}" button. ` +
      `Recent alerts: ${alertCalls
        .map((c) => `[${c.title}: ${(c.buttons ?? []).map((b) => b.text).join(", ")}]`)
        .join(", ")}`,
  );
}

export function __resetReactNative(): void {
  appStateListeners.clear();
  Platform.OS = "ios";
  AppState.currentState = "active";
  alertCalls.length = 0;
  Alert.alert.mockClear();
  Alert.alert.mockImplementation(alertImpl);
}

export default {
  Platform,
  AppState,
  Linking,
  View,
  Text,
  Pressable,
  FlatList,
  ActivityIndicator,
  RefreshControl,
  StyleSheet,
  Alert,
};
