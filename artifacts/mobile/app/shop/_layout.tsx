import { Stack } from "expo-router";
import React from "react";

import { useColors } from "@/context/ThemeContext";

export default function ShopStackLayout() {
  const colors = useColors();
  return (
    <Stack
      screenOptions={{
        headerShown: false,
        contentStyle: { backgroundColor: colors.background },
        animation: "slide_from_right",
      }}
    >
      <Stack.Screen name="onboarding" />
      <Stack.Screen name="apply" />
      <Stack.Screen name="status" />
      <Stack.Screen name="dashboard" />
      <Stack.Screen name="manage-products" />
      <Stack.Screen name="add-shop-product" />
      <Stack.Screen name="edit-shop-product" />
      <Stack.Screen name="edit" />
      <Stack.Screen name="insights" />
      <Stack.Screen name="settings" />
    </Stack>
  );
}
