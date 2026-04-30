import React from "react";

interface SwipeableProps {
  children?: React.ReactNode;
  renderRightActions?: () => React.ReactNode;
  renderLeftActions?: () => React.ReactNode;
  friction?: number;
  rightThreshold?: number;
  overshootRight?: boolean;
  enableTrackpadTwoFingerGesture?: boolean;
}

export interface SwipeableHandle {
  close(): void;
  openLeft(): void;
  openRight(): void;
}

// Minimal Swipeable mock: renders the right-side actions in a separate
// container so tests can interact with them as if the user had already
// swiped the row open. Exposes a `close()` ref method to satisfy callers
// that programmatically close the row after pressing the action.
export const Swipeable = React.forwardRef<SwipeableHandle, SwipeableProps>(
  function Swipeable(props, ref) {
    React.useImperativeHandle(ref, () => ({
      close: () => {},
      openLeft: () => {},
      openRight: () => {},
    }));
    return React.createElement(
      "div",
      { "data-testid": "swipeable" },
      [
        React.createElement(
          "div",
          { key: "row", "data-testid": "swipeable-row" },
          props.children,
        ),
        props.renderRightActions
          ? React.createElement(
              "div",
              { key: "actions", "data-testid": "swipeable-right-actions" },
              props.renderRightActions(),
            )
          : null,
      ],
    );
  },
);

export const GestureHandlerRootView = ({ children }: { children?: React.ReactNode }) =>
  React.createElement("div", { "data-testid": "gesture-root" }, children);

export const PanGestureHandler = ({ children }: { children?: React.ReactNode }) =>
  React.createElement("div", null, children);

export const TapGestureHandler = ({ children }: { children?: React.ReactNode }) =>
  React.createElement("div", null, children);

export const State = {
  UNDETERMINED: 0,
  FAILED: 1,
  BEGAN: 2,
  CANCELLED: 3,
  ACTIVE: 4,
  END: 5,
};

export default {
  Swipeable,
  GestureHandlerRootView,
  PanGestureHandler,
  TapGestureHandler,
  State,
};
