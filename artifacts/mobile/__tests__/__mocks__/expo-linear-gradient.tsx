import React from "react";

export function LinearGradient({
  children,
  style: _style,
  colors: _colors,
  start: _start,
  end: _end,
  locations: _locations,
  ...rest
}: {
  children?: React.ReactNode;
  [key: string]: unknown;
}) {
  return React.createElement(
    "div",
    { "data-testid": "linear-gradient", ...rest },
    children,
  );
}

export default { LinearGradient };
