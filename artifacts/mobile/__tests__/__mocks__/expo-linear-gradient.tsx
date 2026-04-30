import React from "react";

interface LinearGradientProps {
  children?: React.ReactNode;
  colors?: readonly string[];
  start?: { x: number; y: number };
  end?: { x: number; y: number };
  locations?: readonly number[];
  style?: unknown;
}

export function LinearGradient({
  children,
  style: _style,
  colors: _colors,
  start: _start,
  end: _end,
  locations: _locations,
  ...rest
}: LinearGradientProps & Record<string, unknown>): React.ReactElement {
  return (
    <div data-testid="LinearGradient" {...(rest as Record<string, unknown>)}>
      {children}
    </div>
  );
}

export default { LinearGradient };
