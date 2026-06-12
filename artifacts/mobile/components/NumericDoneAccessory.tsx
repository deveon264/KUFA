import React from "react";
import {
  InputAccessoryView,
  Keyboard,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";

import { useColors } from "@/context/ThemeContext";
import type { ColorPalette } from "@/constants/colors";

export const NUMERIC_ACCESSORY_ID = "kufa-numeric-done";

export function NumericDoneAccessory({
  nativeID = NUMERIC_ACCESSORY_ID,
}: {
  nativeID?: string;
}) {
  const colors = useColors();

  if (Platform.OS !== "ios") return null;

  const styles = createStyles(colors);

  return (
    <InputAccessoryView nativeID={nativeID}>
      <View style={styles.bar}>
        <Pressable
          onPress={() => Keyboard.dismiss()}
          hitSlop={8}
          accessibilityRole="button"
          accessibilityLabel="Done"
          style={({ pressed }) => [styles.button, pressed && styles.buttonPressed]}
        >
          <Text style={styles.text}>Done</Text>
        </Pressable>
      </View>
    </InputAccessoryView>
  );
}

const createStyles = (colors: ColorPalette) =>
  StyleSheet.create({
    bar: {
      flexDirection: "row",
      justifyContent: "flex-end",
      alignItems: "center",
      backgroundColor: colors.surface,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: colors.pillBorder,
      paddingHorizontal: 12,
      paddingVertical: 8,
    },
    button: {
      paddingHorizontal: 14,
      paddingVertical: 6,
    },
    buttonPressed: {
      opacity: 0.6,
    },
    text: {
      color: colors.primary,
      fontSize: 16,
      fontFamily: "Inter_600SemiBold",
    },
  });
