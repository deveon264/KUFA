import React from "react";

export const useSafeAreaInsets = () => ({
  top: 0,
  bottom: 0,
  left: 0,
  right: 0,
});

export const SafeAreaProvider = ({ children }: any) =>
  React.createElement(React.Fragment, null, children);

export const SafeAreaView = ({ children }: any) =>
  React.createElement("div", null, children);

export default {
  useSafeAreaInsets,
  SafeAreaProvider,
  SafeAreaView,
};
