import React from "react";

interface SwipeableProps {
  children?: React.ReactNode;
  renderRightActions?: () => React.ReactNode;
  renderLeftActions?: () => React.ReactNode;
}

// Minimal Swipeable: render the right-action UI alongside the row contents
// so tests can also exercise the swipe-to-mute affordance if needed. The
// notifications mute/undo tests target the long-press path on the row
// content.
export const Swipeable = React.forwardRef<HTMLDivElement, SwipeableProps>(
  ({ children, renderRightActions, renderLeftActions }, ref) => {
    const right: React.ReactNode = renderRightActions
      ? renderRightActions()
      : null;
    const left: React.ReactNode = renderLeftActions ? renderLeftActions() : null;
    return React.createElement(
      "div",
      { ref, "data-testid": "swipeable" } as React.HTMLAttributes<HTMLDivElement>,
      left,
      children,
      right,
    );
  },
);
Swipeable.displayName = "Swipeable";

export default { Swipeable };
