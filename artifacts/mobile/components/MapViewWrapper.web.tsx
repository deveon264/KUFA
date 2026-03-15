import React from "react";
import { View, Text, StyleSheet } from "react-native";
import Colors from "@/constants/colors";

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
  return (
    <View style={[styles.webFallback, props.style]}>
      <Text style={styles.webText}>Map is available on your phone</Text>
      <Text style={styles.webSubtext}>Use the search bar above to find locations</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  webFallback: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: Colors.dark.surface,
  },
  webText: {
    fontSize: 16,
    fontFamily: "Inter_500Medium",
    color: Colors.dark.textMuted,
  },
  webSubtext: {
    fontSize: 13,
    fontFamily: "Inter_400Regular",
    color: Colors.dark.textMuted,
    marginTop: 4,
  },
});
