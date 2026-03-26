import React, { useRef, useEffect } from "react";
import { StyleSheet, Text, View, Pressable, ScrollView } from "react-native";
import { Feather } from "@expo/vector-icons";
import Colors from "@/constants/colors";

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

const ICON_MAP: Record<string, keyof typeof Feather.glyphMap> = {
  monitor: "monitor",
  truck: "truck",
  home: "home",
  grid: "grid",
  smartphone: "smartphone",
  "shopping-bag": "shopping-bag",
  coffee: "coffee",
  tool: "tool",
  briefcase: "briefcase",
  package: "package",
};

const ITEM_WIDTH = 72;
const ITEM_GAP = 12;
const PADDING_H = 16;

export function CategoryGrid({ categories, onSelect, selectedId }: CategoryGridProps) {
  const scrollRef = useRef<ScrollView>(null);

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
        const iconName = ICON_MAP[cat.icon] || "package";
        return (
          <Pressable
            key={cat.id}
            style={[styles.item, isSelected && styles.itemSelected]}
            onPress={() => onSelect(cat)}
          >
            <View style={[styles.iconContainer, isSelected && styles.iconSelected]}>
              <Feather
                name={iconName}
                size={22}
                color={isSelected ? Colors.dark.white : Colors.dark.accent}
              />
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

const styles = StyleSheet.create({
  scrollContent: {
    paddingHorizontal: PADDING_H,
    gap: ITEM_GAP,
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
    backgroundColor: "#E8F5F5",
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 0,
  },
  iconSelected: {
    backgroundColor: Colors.dark.accent,
    borderWidth: 2,
    borderColor: Colors.dark.accent,
  },
  label: {
    fontSize: 11,
    fontFamily: "Inter_500Medium",
    color: Colors.dark.textSecondary,
    textAlign: "center",
  },
  labelSelected: {
    color: Colors.dark.text,
    fontFamily: "Inter_600SemiBold",
  },
});
