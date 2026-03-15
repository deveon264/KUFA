import React, { useState, useCallback } from "react";
import {
  StyleSheet,
  Text,
  View,
  FlatList,
  RefreshControl,
  Platform,
  ActivityIndicator,
} from "react-native";
import { Feather } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useFocusEffect } from "expo-router";

import Colors from "@/constants/colors";
import { API_BASE } from "@/constants/api";
import { useAuth } from "@/context/AuthContext";
import { ListingCard } from "@/components/ListingCard";

interface ListingSeller {
  id: number;
  name: string;
  isVerified: boolean;
  profilePhoto?: string | null;
  rating?: number | null;
}

interface SavedListing {
  id: number;
  title: string;
  price: number;
  city: string;
  images: string[];
  isFeatured: boolean;
  distance?: number | null;
  seller: ListingSeller;
  createdAt: string;
}

export default function SavedScreen() {
  const insets = useSafeAreaInsets();
  const { token } = useAuth();
  const [listings, setListings] = useState<SavedListing[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const webTopInset = Platform.OS === "web" ? 67 : 0;

  const fetchSaved = useCallback(async () => {
    if (!token) {
      setListings([]);
      setLoading(false);
      return;
    }
    try {
      const res = await fetch(`${API_BASE}/saved`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok) {
        const data: SavedListing[] = await res.json();
        setListings(data);
      }
    } catch (e) {
      console.error("Failed to load saved:", e);
    } finally {
      setLoading(false);
    }
  }, [token]);

  useFocusEffect(
    useCallback(() => {
      fetchSaved();
    }, [fetchSaved])
  );

  const onRefresh = async () => {
    setRefreshing(true);
    await fetchSaved();
    setRefreshing(false);
  };

  if (!token) {
    return (
      <View style={[styles.container, styles.center]}>
        <Feather name="heart" size={48} color={Colors.dark.textMuted} />
        <Text style={styles.emptyText}>Sign in to save items</Text>
      </View>
    );
  }

  if (loading) {
    return (
      <View style={[styles.container, styles.center]}>
        <ActivityIndicator size="large" color={Colors.dark.primary} />
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <View style={[styles.header, { paddingTop: insets.top + webTopInset + 12 }]}>
        <Text style={styles.title}>Saved Items</Text>
      </View>

      <FlatList
        data={listings}
        keyExtractor={(item) => item.id.toString()}
        numColumns={2}
        columnWrapperStyle={styles.row}
        renderItem={({ item }) => <ListingCard listing={item} />}
        contentContainerStyle={{ paddingTop: 8, paddingBottom: insets.bottom + 70 }}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor={Colors.dark.primary}
          />
        }
        ListEmptyComponent={
          <View style={styles.emptyContainer}>
            <Feather name="heart" size={48} color={Colors.dark.textMuted} />
            <Text style={styles.emptyText}>No saved items yet</Text>
            <Text style={styles.emptySubtext}>Tap the heart icon on any listing to save it</Text>
          </View>
        }
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: Colors.dark.background,
  },
  center: {
    alignItems: "center",
    justifyContent: "center",
    gap: 12,
  },
  header: {
    paddingHorizontal: 16,
    paddingBottom: 12,
  },
  title: {
    fontSize: 24,
    fontFamily: "Inter_700Bold",
    color: Colors.dark.text,
  },
  row: {
    paddingHorizontal: 16,
    justifyContent: "space-between",
  },
  emptyContainer: {
    alignItems: "center",
    paddingVertical: 60,
    gap: 12,
  },
  emptyText: {
    fontSize: 18,
    fontFamily: "Inter_600SemiBold",
    color: Colors.dark.textSecondary,
  },
  emptySubtext: {
    fontSize: 14,
    fontFamily: "Inter_400Regular",
    color: Colors.dark.textMuted,
  },
});
