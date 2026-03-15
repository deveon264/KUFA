import React from "react";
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

export function CategoryGrid({ categories, onSelect, selectedId }: CategoryGridProps) {
  if (!categories || categories.length === 0) return null;
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={styles.scrollContent}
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
                color={isSelected ? Colors.dark.background : Colors.dark.primary}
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
    paddingHorizontal: 16,
    gap: 12,
  },
  item: {
    alignItems: "center",
    width: 72,
    gap: 6,
  },
  itemSelected: {},
  iconContainer: {
    width: 52,
    height: 52,
    borderRadius: 16,
    backgroundColor: Colors.dark.surface,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderColor: Colors.dark.border,
  },
  iconSelected: {
    backgroundColor: Colors.dark.primary,
    borderColor: Colors.dark.primary,
  },
  label: {
    fontSize: 11,
    fontFamily: "Inter_500Medium",
    color: Colors.dark.textSecondary,
    textAlign: "center",
  },
  labelSelected: {
    color: Colors.dark.primary,
  },
});
