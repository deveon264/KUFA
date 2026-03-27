import React from "react";
import { View, Text, StyleSheet } from "react-native";
import { useColors } from "@/context/ThemeContext";
import type { ColorPalette } from "@/constants/colors";

interface MapViewWrapperProps {
  region: any;
  onRegionChangeComplete: (region: any) => void;
  onPress: (e: any) => void;
  selectedLocation: { latitude: number; longitude: number } | null;
  searchResults: Array<{ lat: number; lng: number; name: string }>;
  onMarkerDragEnd: (lat: number, lng: number) => void;
  onSearchResultPress: (lat: number, lng: number, name: string) => void;
  style?: any;
}

export default function MapViewWrapper(props: MapViewWrapperProps) {
  const colors = useColors();
  const styles = React.useMemo(() => createStyles(colors), [colors]);
  return (
    <View style={[styles.webFallback, props.style]}>
      <Text style={styles.webText}>Map is available on your phone</Text>
      <Text style={styles.webSubtext}>Use the search bar above to find locations</Text>
    </View>
  );
}

const createStyles = (c: ColorPalette) => StyleSheet.create({
  webFallback: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: c.surface,
  },
  webText: {
    fontSize: 16,
    fontFamily: "Inter_500Medium",
    color: c.textMuted,
  },
  webSubtext: {
    fontSize: 13,
    fontFamily: "Inter_400Regular",
    color: c.textMuted,
    marginTop: 4,
  },
});
