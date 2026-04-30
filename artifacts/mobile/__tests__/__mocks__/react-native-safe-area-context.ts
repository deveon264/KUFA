import React from "react";

export interface EdgeInsets {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

const insets: EdgeInsets = { top: 0, right: 0, bottom: 0, left: 0 };

export function useSafeAreaInsets(): EdgeInsets {
  return insets;
}

export const SafeAreaProvider = ({ children }: { children?: React.ReactNode }) =>
  React.createElement(React.Fragment, null, children);

export const SafeAreaView = ({ children }: { children?: React.ReactNode }) =>
  React.createElement("div", null, children);

export default {
  useSafeAreaInsets,
  SafeAreaProvider,
  SafeAreaView,
};
