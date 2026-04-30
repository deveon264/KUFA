import React from "react";

export function useSafeAreaInsets() {
  return { top: 0, bottom: 0, left: 0, right: 0 };
}

export function SafeAreaProvider({ children }: { children?: React.ReactNode }) {
  return React.createElement(React.Fragment, null, children);
}

export function SafeAreaView({ children }: { children?: React.ReactNode }) {
  return React.createElement("div", null, children);
}

export default { useSafeAreaInsets, SafeAreaProvider, SafeAreaView };
