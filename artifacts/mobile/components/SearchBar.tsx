import React from "react";
import { StyleSheet, TextInput, View, Pressable } from "react-native";
import { Feather } from "@expo/vector-icons";
import Colors from "@/constants/colors";

interface SearchBarProps {
  value: string;
  onChangeText: (text: string) => void;
  onSubmit?: () => void;
  onFilterPress?: () => void;
  placeholder?: string;
}

export function SearchBar({ value, onChangeText, onSubmit, onFilterPress, placeholder }: SearchBarProps) {
  return (
    <View style={styles.container}>
      <View style={styles.searchBox}>
        <View style={styles.inputWrapper}>
          <Feather name="search" size={18} color={Colors.dark.textMuted} />
          <TextInput
            style={styles.input}
            value={value}
            onChangeText={onChangeText}
            onSubmitEditing={onSubmit}
            placeholder={placeholder || "Search KUFA..."}
            placeholderTextColor={Colors.dark.textMuted}
            returnKeyType="search"
          />
          {value.length > 0 && (
            <Pressable onPress={() => onChangeText("")}>
              <Feather name="x" size={16} color={Colors.dark.textMuted} />
            </Pressable>
          )}
        </View>
        {onFilterPress && (
          <>
            <View style={styles.divider} />
            <Pressable style={styles.filterButton} onPress={onFilterPress}>
              <Feather name="sliders" size={18} color={Colors.dark.primary} />
            </Pressable>
          </>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    paddingHorizontal: 16,
  },
  searchBox: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: Colors.dark.white,
    borderRadius: 12,
    height: 44,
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
    color: Colors.dark.text,
    height: "100%",
  },
  divider: {
    width: 1,
    height: 28,
    backgroundColor: Colors.dark.textMuted,
    opacity: 0.4,
  },
  filterButton: {
    width: 44,
    height: "100%",
    alignItems: "center",
    justifyContent: "center",
  },
});
