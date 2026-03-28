import React, { useRef, useEffect, useMemo } from "react";
import { StyleSheet, Text, View, Pressable, ScrollView } from "react-native";
import { Feather, MaterialCommunityIcons } from "@expo/vector-icons";
import { useColors } from "@/context/ThemeContext";
import { CATEGORY_ICONS } from "@/constants/categories";
import type { ColorPalette } from "@/constants/colors";

interface Category {
  id: number;
  name: string;
  icon: string;
  listingsCount: number;
}

interface CategoryGridProps {
  categories: Category[];
  onSelect: (category: Category) => void;
  selectedId?: number;
}

const ITEM_WIDTH = 72;
const ITEM_GAP = 10;
const PADDING_H = 16;

export function CategoryGrid({ categories, onSelect, selectedId }: CategoryGridProps) {
  const scrollRef = useRef<ScrollView>(null);
  const colors = useColors();
  const styles = useMemo(() => createStyles(colors), [colors]);

  const initialOffset = useRef<number | null>(null);

  useEffect(() => {
    if (selectedId != null && categories.length > 0) {
      const index = categories.findIndex((c) => c.id === selectedId);
      if (index > 0) {
        const offset = Math.max(0, index * (ITEM_WIDTH + ITEM_GAP) - PADDING_H);
        initialOffset.current = offset;
        scrollRef.current?.scrollTo({ x: offset, animated: false });
      }
    }
  }, [selectedId, categories]);

  if (!categories || categories.length === 0) return null;
  return (
    <ScrollView
      ref={scrollRef}
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={styles.scrollContent}
      contentOffset={{ x: initialOffset.current ?? 0, y: 0 }}
    >
      {categories.map((cat) => {
        const isSelected = selectedId === cat.id;
        const iconInfo = CATEGORY_ICONS[cat.name] || { name: cat.icon || "package", set: "feather" as const };
        const iconColor = isSelected ? colors.white : colors.accent;
        return (
          <Pressable
            key={cat.id}
            style={[styles.item, isSelected && styles.itemSelected]}
            onPress={() => onSelect(cat)}
          >
            <View style={[styles.iconContainer, isSelected && styles.iconSelected]}>
              {iconInfo.set === "mci" ? (
                <MaterialCommunityIcons
                  name={iconInfo.name as any}
                  size={24}
                  color={iconColor}
                />
              ) : (
                <Feather
                  name={iconInfo.name as any}
                  size={22}
                  color={iconColor}
                />
              )}
            </View>
            <Text style={[styles.label, isSelected && styles.labelSelected]} numberOfLines={1}>
              {cat.name}
            </Text>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

const createStyles = (c: ColorPalette) =>
  StyleSheet.create({
    scrollContent: {
      paddingHorizontal: PADDING_H,
      gap: ITEM_GAP,
      paddingVertical: 4,
    },
    item: {
      alignItems: "center",
      width: ITEM_WIDTH,
      gap: 6,
    },
    itemSelected: {},
    iconContainer: {
      width: 52,
      height: 52,
      borderRadius: 16,
      backgroundColor: c.accentMuted,
      alignItems: "center",
      justifyContent: "center",
    },
    iconSelected: {
      backgroundColor: c.accent,
    },
    label: {
      fontSize: 11,
      fontFamily: "Inter_500Medium",
      color: c.textSecondary,
      textAlign: "center",
    },
    labelSelected: {
      color: c.accent,
      fontFamily: "Inter_600SemiBold",
    },
  });
