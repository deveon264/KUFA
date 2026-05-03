import React, { useState, useEffect, useCallback } from "react";
import {
  StyleSheet,
  Text,
  View,
  Pressable,
  ActivityIndicator,
  Platform,
  TextInput,
  Alert,
  ScrollView,
} from "react-native";
import { Feather } from "@expo/vector-icons";
import { router, useLocalSearchParams } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { LinearGradient } from "expo-linear-gradient";
import * as Location from "expo-location";

import { useColors } from "@/context/ThemeContext";
import type { ColorPalette } from "@/constants/colors";
import MapViewWrapper from "@/components/MapViewWrapper";

type Region = { latitude: number; longitude: number; latitudeDelta: number; longitudeDelta: number };

export default function LocationPickerScreen() {
  const colors = useColors();
  const styles = React.useMemo(() => createStyles(colors), [colors]);
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ callback?: string }>();
  const webTopInset = Platform.OS === "web" ? 67 : 0;
  const webBottomInset = Platform.OS === "web" ? 34 : 0;

  const [loading, setLoading] = useState(true);
  const [selectedLocation, setSelectedLocation] = useState<{
    latitude: number;
    longitude: number;
  } | null>(null);
  const [locationName, setLocationName] = useState("");
  const [searchText, setSearchText] = useState("");
  const [region, setRegion] = useState<Region>({
    latitude: -22.5609,
    longitude: 17.0658,
    latitudeDelta: 0.01,
    longitudeDelta: 0.01,
  });

  useEffect(() => {
    (async () => {
      try {
        const { status } = await Location.requestForegroundPermissionsAsync();
        if (status === "granted") {
          const loc = await Location.getCurrentPositionAsync({
            accuracy: Location.Accuracy.High,
          });
          const coords = {
            latitude: loc.coords.latitude,
            longitude: loc.coords.longitude,
          };
          setSelectedLocation(coords);
          setRegion({
            ...coords,
            latitudeDelta: 0.005,
            longitudeDelta: 0.005,
          });
          await reverseGeocode(coords.latitude, coords.longitude);
        }
      } catch (e) {
        console.error("Location error:", e);
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  const reverseGeocode = async (lat: number, lng: number) => {
    try {
      const [place] = await Location.reverseGeocodeAsync({
        latitude: lat,
        longitude: lng,
      });
      if (place) {
        const parts = [place.name, place.street, place.city, place.region].filter(Boolean);
        setLocationName(parts.join(", ") || "Selected Location");
      } else {
        setLocationName("Selected Location");
      }
    } catch {
      setLocationName("Selected Location");
    }
  };

  const handleMapPress = useCallback(async (e: any) => {
    const { latitude, longitude } = e.nativeEvent.coordinate;
    setSelectedLocation({ latitude, longitude });
    await reverseGeocode(latitude, longitude);
  }, []);

  const handleConfirm = () => {
    if (!selectedLocation) return;
    const callback = (globalThis as any).__locationPickerCallback;
    if (callback) {
      (globalThis as any).__locationPickerCallback = null;
      callback({
        lat: selectedLocation.latitude.toString(),
        lng: selectedLocation.longitude.toString(),
        name: locationName,
      });
    }
    router.back();
  };

  const [searchResults, setSearchResults] = useState<Array<{ lat: number; lng: number; name: string }>>([]);
  const [searching, setSearching] = useState(false);

  const [userCoords, setUserCoords] = useState<{ lat: number; lng: number } | null>(null);

  useEffect(() => {
    if (selectedLocation && !userCoords) {
      setUserCoords({ lat: selectedLocation.latitude, lng: selectedLocation.longitude });
    }
  }, [selectedLocation, userCoords]);

  const nominatimSearch = async (query: string, loc: { lat: number; lng: number } | null, bounded: boolean, radius: number) => {
    let params = `q=${encodeURIComponent(query)}&format=json&limit=10&addressdetails=1`;
    if (loc) {
      params += `&viewbox=${loc.lng - radius},${loc.lat + radius},${loc.lng + radius},${loc.lat - radius}&bounded=${bounded ? 1 : 0}`;
    }
    const res = await fetch(
      `https://nominatim.openstreetmap.org/search?${params}`,
      { headers: { "User-Agent": "KUFA-App/1.0" } }
    );
    return res.json();
  };

  const handleSearch = useCallback(async () => {
    if (!searchText.trim()) return;
    setSearching(true);
    setSearchResults([]);
    try {
      const loc = userCoords || (selectedLocation ? { lat: selectedLocation.latitude, lng: selectedLocation.longitude } : null);
      const query = searchText.trim();

      let data: any[] = [];

      if (loc) {
        data = await nominatimSearch(query, loc, true, 0.5);

        if (data.length < 3) {
          const widerData = await nominatimSearch(query, loc, true, 2.0);
          const existingIds = new Set(data.map((d: any) => d.place_id));
          for (const item of widerData) {
            if (!existingIds.has(item.place_id)) {
              data.push(item);
            }
          }
        }

        if (data.length === 0) {
          data = await nominatimSearch(query, loc, false, 5.0);
        }
      } else {
        data = await nominatimSearch(query, null, false, 0);
      }

      if (loc && data.length > 0) {
        data.sort((a: any, b: any) => {
          const distA = Math.abs(parseFloat(a.lat) - loc.lat) + Math.abs(parseFloat(a.lon) - loc.lng);
          const distB = Math.abs(parseFloat(b.lat) - loc.lat) + Math.abs(parseFloat(b.lon) - loc.lng);
          return distA - distB;
        });
      }

      if (data.length > 0) {
        const results = data.slice(0, 5).map((item: any) => ({
          lat: parseFloat(item.lat),
          lng: parseFloat(item.lon),
          name: item.display_name,
        }));
        setSearchResults(results);

        if (results.length > 0) {
          const bounds = results.reduce(
            (acc: any, r: any) => ({
              minLat: Math.min(acc.minLat, r.lat),
              maxLat: Math.max(acc.maxLat, r.lat),
              minLng: Math.min(acc.minLng, r.lng),
              maxLng: Math.max(acc.maxLng, r.lng),
            }),
            { minLat: results[0].lat, maxLat: results[0].lat, minLng: results[0].lng, maxLng: results[0].lng }
          );
          const centerLat = (bounds.minLat + bounds.maxLat) / 2;
          const centerLng = (bounds.minLng + bounds.maxLng) / 2;
          const latDelta = Math.max(0.01, (bounds.maxLat - bounds.minLat) * 1.5);
          const lngDelta = Math.max(0.01, (bounds.maxLng - bounds.minLng) * 1.5);
          setRegion({
            latitude: centerLat,
            longitude: centerLng,
            latitudeDelta: latDelta,
            longitudeDelta: lngDelta,
          });
        }
      } else {
        Alert.alert("Not Found", "No results found. Try a different search term.");
      }
    } catch (e) {
      console.error("Search error:", e);
      Alert.alert("Error", "Search failed. Please try again.");
    } finally {
      setSearching(false);
    }
  }, [searchText, selectedLocation, userCoords]);

  const selectSearchResult = async (lat: number, lng: number, name?: string) => {
    setSelectedLocation({ latitude: lat, longitude: lng });
    setRegion({
      latitude: lat,
      longitude: lng,
      latitudeDelta: 0.005,
      longitudeDelta: 0.005,
    });
    if (name) {
      const shortName = name.split(",").slice(0, 3).join(",").trim();
      setLocationName(shortName);
    } else {
      await reverseGeocode(lat, lng);
    }
    setSearchResults([]);
    setSearchText("");
  };

  const handleMyLocation = useCallback(async () => {
    try {
      const loc = await Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.High,
      });
      const coords = {
        latitude: loc.coords.latitude,
        longitude: loc.coords.longitude,
      };
      setSelectedLocation(coords);
      setRegion({
        ...coords,
        latitudeDelta: 0.005,
        longitudeDelta: 0.005,
      });
      await reverseGeocode(coords.latitude, coords.longitude);
    } catch (e) {
      console.error("My location error:", e);
    }
  }, []);

  if (loading) {
    return (
      <View style={[styles.container, styles.center]}>
        <ActivityIndicator size="large" color="#F49B4D" />
        <Text style={styles.loadingText}>Getting your location...</Text>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <LinearGradient
        colors={colors.gradient}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 0 }}
        style={[styles.header, { paddingTop: insets.top + webTopInset + 8 }]}
      >
        <Pressable onPress={() => router.back()} style={styles.backButton}>
          <Feather name="arrow-left" size={22} color={colors.white} />
        </Pressable>
        <Text style={styles.headerTitle}>Pick Location</Text>
        <View style={{ width: 36 }} />
      </LinearGradient>

      <View style={styles.searchBar}>
        <Feather name="search" size={18} color={colors.textMuted} />
        <TextInput
          style={styles.searchInput}
          placeholder="Search for a place..."
          placeholderTextColor={colors.textMuted}
          value={searchText}
          onChangeText={setSearchText}
          onSubmitEditing={handleSearch}
          returnKeyType="search"
        />
        {searching && (
          <ActivityIndicator size="small" color="#F49B4D" />
        )}
        {!searching && searchText.length > 0 && (
          <Pressable onPress={() => { setSearchText(""); setSearchResults([]); }}>
            <Feather name="x" size={18} color={colors.textMuted} />
          </Pressable>
        )}
      </View>

      {searchResults.length > 0 && (
        <View style={styles.searchResultsContainer}>
          <ScrollView
            style={styles.searchResults}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode={Platform.OS === "ios" ? "interactive" : "on-drag"}
          >
            {searchResults.map((result, index) => (
              <Pressable
                key={index}
                style={({ pressed }) => [styles.searchResultItem, pressed && { opacity: 0.7 }]}
                onPress={() => selectSearchResult(result.lat, result.lng, result.name)}
              >
                <View style={styles.searchResultIcon}>
                  <Feather name="map-pin" size={16} color={colors.primary} />
                </View>
                <Text style={styles.searchResultText} numberOfLines={2}>
                  {result.name}
                </Text>
              </Pressable>
            ))}
          </ScrollView>
        </View>
      )}

      <View style={styles.mapContainer}>
        <MapViewWrapper
          region={region}
          onRegionChangeComplete={setRegion}
          onPress={handleMapPress}
          selectedLocation={selectedLocation}
          searchResults={searchResults}
          onMarkerDragEnd={(lat, lng) => {
            setSelectedLocation({ latitude: lat, longitude: lng });
            reverseGeocode(lat, lng);
          }}
          onSearchResultPress={(lat, lng, name) => selectSearchResult(lat, lng, name)}
          style={styles.map}
        />

        <Pressable style={styles.myLocationButton} onPress={handleMyLocation}>
          <Feather name="crosshair" size={22} color={colors.primary} />
        </Pressable>
      </View>

      <View style={[styles.bottomPanel, { paddingBottom: insets.bottom + webBottomInset + 12 }]}>
        {selectedLocation && (
          <View style={styles.locationInfo}>
            <View style={styles.locationIconWrap}>
              <Feather name="map-pin" size={20} color={colors.primary} />
            </View>
            <View style={styles.locationDetails}>
              <Text style={styles.locationNameText} numberOfLines={2}>
                {locationName}
              </Text>
              <Text style={styles.locationCoords}>
                {selectedLocation.latitude.toFixed(5)}, {selectedLocation.longitude.toFixed(5)}
              </Text>
            </View>
          </View>
        )}

        <Text style={styles.hint}>Tap on the map or drag the pin to adjust</Text>

        <Pressable
          style={[styles.confirmButton, !selectedLocation && styles.confirmDisabled]}
          onPress={handleConfirm}
          disabled={!selectedLocation}
        >
          <Feather name="check" size={20} color={colors.background} />
          <Text style={styles.confirmText}>Share This Location</Text>
        </Pressable>
      </View>
    </View>
  );
}

const createStyles = (c: ColorPalette) => StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: c.background,
  },
  center: {
    alignItems: "center",
    justifyContent: "center",
    gap: 12,
  },
  loadingText: {
    fontSize: 15,
    fontFamily: "Inter_400Regular",
    color: c.textMuted,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingBottom: 12,
  },
  backButton: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: "center",
    justifyContent: "center",
  },
  headerTitle: {
    fontSize: 20,
    fontFamily: "Inter_700Bold",
    color: c.white,
  },
  searchBar: {
    flexDirection: "row",
    alignItems: "center",
    margin: 12,
    paddingHorizontal: 14,
    paddingVertical: 10,
    backgroundColor: c.surface,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: c.border,
    gap: 10,
  },
  searchResultsContainer: {
    maxHeight: 200,
    marginHorizontal: 12,
    marginTop: -4,
    backgroundColor: c.surface,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: c.border,
    overflow: "hidden",
  },
  searchResults: {
    maxHeight: 200,
  },
  searchResultItem: {
    flexDirection: "row",
    alignItems: "center",
    padding: 12,
    gap: 10,
    borderBottomWidth: 1,
    borderBottomColor: c.border,
  },
  searchResultIcon: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: "rgba(74,222,128,0.15)",
    alignItems: "center",
    justifyContent: "center",
  },
  searchResultText: {
    flex: 1,
    fontSize: 13,
    fontFamily: "Inter_400Regular",
    color: c.text,
    lineHeight: 18,
  },
  searchInput: {
    flex: 1,
    fontSize: 15,
    fontFamily: "Inter_400Regular",
    color: c.text,
  },
  mapContainer: {
    flex: 1,
    position: "relative",
  },
  map: {
    flex: 1,
  },
  myLocationButton: {
    position: "absolute",
    right: 16,
    bottom: 16,
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: c.surface,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderColor: c.border,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.3,
    shadowRadius: 4,
    elevation: 5,
  },
  bottomPanel: {
    padding: 16,
    backgroundColor: c.tabBar,
    borderTopWidth: 1,
    borderTopColor: c.border,
    gap: 12,
  },
  locationInfo: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  locationIconWrap: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: "rgba(74,222,128,0.15)",
    alignItems: "center",
    justifyContent: "center",
  },
  locationDetails: {
    flex: 1,
    gap: 2,
  },
  locationNameText: {
    fontSize: 15,
    fontFamily: "Inter_500Medium",
    color: c.text,
  },
  locationCoords: {
    fontSize: 12,
    fontFamily: "Inter_400Regular",
    color: c.textMuted,
  },
  hint: {
    fontSize: 12,
    fontFamily: "Inter_400Regular",
    color: c.textMuted,
    textAlign: "center",
  },
  confirmButton: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    paddingVertical: 14,
    borderRadius: 12,
    backgroundColor: c.primary,
  },
  confirmDisabled: {
    opacity: 0.5,
  },
  confirmText: {
    fontSize: 15,
    fontFamily: "Inter_600SemiBold",
    color: c.background,
  },
});
