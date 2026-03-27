import React, { useMemo } from "react";
import { StyleSheet, TextInput, View, Pressable } from "react-native";
import { Feather } from "@expo/vector-icons";
import { useColors } from "@/context/ThemeContext";
import type { ColorPalette } from "@/constants/colors";

interface SearchBarProps {
  value: string;
  onChangeText: (text: string) => void;
  onSubmit?: () => void;
  onFilterPress?: () => void;
  placeholder?: string;
}

export function SearchBar({ value, onChangeText, onSubmit, onFilterPress, placeholder }: SearchBarProps) {
  const colors = useColors();
  const styles = useMemo(() => createStyles(colors), [colors]);

  return (
    <View style={styles.container}>
      <View style={styles.searchBox}>
        <View style={styles.inputWrapper}>
          <Feather name="search" size={18} color={colors.textMuted} />
          <TextInput
            style={styles.input}
            value={value}
            onChangeText={onChangeText}
            onSubmitEditing={onSubmit}
            placeholder={placeholder || "Search KUFA..."}
            placeholderTextColor={colors.textMuted}
            returnKeyType="search"
          />
          {value.length > 0 && (
            <Pressable onPress={() => onChangeText("")}>
              <Feather name="x" size={16} color={colors.textMuted} />
            </Pressable>
          )}
        </View>
        {onFilterPress && (
          <>
            <View style={styles.divider} />
            <Pressable style={styles.filterButton} onPress={onFilterPress}>
              <Feather name="sliders" size={18} color={colors.accent} />
            </Pressable>
          </>
        )}
      </View>
    </View>
  );
}

const createStyles = (c: ColorPalette) =>
  StyleSheet.create({
    container: {
      paddingHorizontal: 16,
    },
    searchBox: {
      flexDirection: "row",
      alignItems: "center",
      backgroundColor: c.card,
      borderRadius: 14,
      height: 46,
      overflow: "hidden",
    },
    inputWrapper: {
      flex: 1,
      flexDirection: "row",
      alignItems: "center",
      paddingHorizontal: 14,
      gap: 10,
      height: "100%",
    },
    input: {
      flex: 1,
      fontSize: 15,
      fontFamily: "Inter_400Regular",
      color: c.text,
      height: "100%",
    },
    divider: {
      width: 1,
      height: 24,
      backgroundColor: c.border,
    },
    filterButton: {
      width: 46,
      height: "100%",
      alignItems: "center",
      justifyContent: "center",
    },
  });
