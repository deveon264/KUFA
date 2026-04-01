import React, { useState } from "react";
import {
  StyleSheet,
  Text,
  View,
  TextInput,
  Pressable,
  ScrollView,
  Platform,
  Alert,
  ActivityIndicator,
} from "react-native";
import { Image } from "expo-image";
import { Feather } from "@expo/vector-icons";
import { router } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { LinearGradient } from "expo-linear-gradient";
import * as ImagePicker from "expo-image-picker";
import { useUpdateMyProfile } from "@workspace/api-client-react";

import { useColors, useTheme } from "@/context/ThemeContext";
import type { ColorPalette } from "@/constants/colors";
import { useAuth } from "@/context/AuthContext";
import { NAMIBIAN_CITIES } from "@/constants/categories";

export default function EditProfileScreen() {
  const colors = useColors();
  const { isDark } = useTheme();
  const styles = React.useMemo(() => createStyles(colors, isDark), [colors, isDark]);
  const insets = useSafeAreaInsets();
  const { user, token, refreshProfile } = useAuth();
  const webTopInset = Platform.OS === "web" ? 67 : 0;
  const webBottomInset = Platform.OS === "web" ? 34 : 0;

  const [name, setName] = useState(user?.name ?? "");
  const [phone, setPhone] = useState(user?.phone ?? "");
  const [city, setCity] = useState(user?.city ?? "");
  const [profilePhoto, setProfilePhoto] = useState(user?.profilePhoto ?? "");
  const [showCities, setShowCities] = useState(false);

  const updateProfile = useUpdateMyProfile({
    mutation: {
      onSuccess: async () => {
        await refreshProfile();
        Alert.alert("Success", "Profile updated successfully");
        router.back();
      },
      onError: (error: unknown) => {
        const msg = error instanceof Error ? error.message : "Failed to save";
        Alert.alert("Error", msg);
      },
    },
  });

  const saving = updateProfile.isPending;

  const pickPhoto = async () => {
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ["images"],
      allowsEditing: true,
      aspect: [1, 1],
      quality: 0.7,
    });
    if (!result.canceled) {
      setProfilePhoto(result.assets[0].uri);
    }
  };

  const removePhoto = () => {
    setProfilePhoto("");
  };

  const resizeImage = async (uri: string): Promise<string> => {
    if (uri.startsWith("data:")) return uri;
    try {
      const { manipulateAsync, SaveFormat } = await import("expo-image-manipulator");
      const result = await manipulateAsync(
        uri,
        [{ resize: { width: 400 } }],
        { compress: 0.7, format: SaveFormat.JPEG }
      );
      return result.uri;
    } catch {
      return uri;
    }
  };

  const convertToBase64Uri = async (uri: string): Promise<string> => {
    const optimizedUri = await resizeImage(uri);
    if (optimizedUri.startsWith("data:")) return optimizedUri;
    const response = await fetch(optimizedUri);
    const blob = await response.blob();
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onloadend = () => resolve(reader.result as string);
      reader.onerror = reject;
      reader.readAsDataURL(blob);
    });
  };

  const isLocalUri = (uri: string) =>
    uri.startsWith("file://") || uri.startsWith("ph://") || uri.startsWith("content://") ||
    (uri.startsWith("/") && !uri.startsWith("/api"));

  const handleSave = async () => {
    if (!name.trim()) {
      Alert.alert("Error", "Name is required");
      return;
    }

    let photoToSave: string | null = profilePhoto || null;
    if (photoToSave && isLocalUri(photoToSave)) {
      try {
        photoToSave = await convertToBase64Uri(photoToSave);
      } catch {
        Alert.alert("Error", "Failed to process profile photo");
        return;
      }
    }

    updateProfile.mutate({
      data: {
        name: name.trim(),
        phone: phone.trim(),
        city,
        profilePhoto: photoToSave,
      },
    });
  };

  return (
    <View style={styles.container}>
      <LinearGradient
        colors={colors.gradient as unknown as string[]}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 0 }}
        style={[styles.header, { paddingTop: insets.top + webTopInset + 8 }]}
      >
        <Pressable onPress={() => router.back()}>
          <Feather name="arrow-left" size={24} color={colors.white} />
        </Pressable>
        <Text style={styles.headerTitle}>Edit Profile</Text>
        <Pressable onPress={handleSave} disabled={saving}>
          {saving ? (
            <ActivityIndicator size="small" color={colors.white} />
          ) : (
            <Text style={styles.saveText}>Save</Text>
          )}
        </Pressable>
      </LinearGradient>

      <ScrollView
        style={styles.scroll}
        contentContainerStyle={{ paddingBottom: insets.bottom + webBottomInset + 40 }}
        keyboardShouldPersistTaps="handled"
      >
        <View style={styles.photoSection}>
          <View style={styles.photoContainer}>
            {profilePhoto && (profilePhoto.startsWith("data:") || profilePhoto.startsWith("http") || profilePhoto.startsWith("file://") || profilePhoto.startsWith("ph://") || profilePhoto.startsWith("content://")) ? (
              <Image source={{ uri: profilePhoto }} style={styles.avatar} contentFit="cover" />
            ) : (
              <LinearGradient
                colors={isDark ? ["#4A8C8A", "#B8896A"] : colors.gradient as unknown as string[]}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 1 }}
                style={styles.avatarPlaceholder}
              >
                <Feather name="user" size={40} color={colors.white} />
              </LinearGradient>
            )}
            {profilePhoto && (
              <Pressable style={styles.deleteIcon} onPress={removePhoto}>
                <Feather name="x" size={18} color={colors.white} />
              </Pressable>
            )}
          </View>
          <Pressable onPress={pickPhoto} style={styles.changePhotoRow}>
            <Feather name="camera" size={14} color={colors.primary} />
            <Text style={styles.changePhotoText}>Change Photo</Text>
          </Pressable>
        </View>

        <View style={styles.fieldGroup}>
          <Text style={styles.label}>Name *</Text>
          <TextInput
            style={styles.input}
            value={name}
            onChangeText={setName}
            placeholder="Your full name"
            placeholderTextColor={colors.textMuted}
          />
        </View>

        <View style={styles.fieldGroup}>
          <Text style={styles.label}>Phone</Text>
          <TextInput
            style={styles.input}
            value={phone}
            onChangeText={setPhone}
            placeholder="+264 XX XXX XXXX"
            placeholderTextColor={colors.textMuted}
            keyboardType="phone-pad"
          />
        </View>

        <View style={styles.fieldGroup}>
          <Text style={styles.label}>City</Text>
          <Pressable style={styles.input} onPress={() => setShowCities(!showCities)}>
            <Text style={city ? styles.inputText : styles.placeholderText}>
              {city || "Select your city"}
            </Text>
            <Feather name={showCities ? "chevron-up" : "chevron-down"} size={18} color={colors.textMuted} />
          </Pressable>
          {showCities && (
            <ScrollView
              style={styles.cityList}
              nestedScrollEnabled
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={true}
            >
              <Pressable
                style={[styles.cityItem, !city && styles.cityItemActive]}
                onPress={() => { setCity(""); setShowCities(false); }}
              >
                <Text style={[styles.cityItemText, !city && styles.cityItemTextActive, { fontStyle: "italic" }]}>
                  No city selected
                </Text>
              </Pressable>
              {NAMIBIAN_CITIES.map((c) => (
                <Pressable
                  key={c}
                  style={[styles.cityItem, city === c && styles.cityItemActive]}
                  onPress={() => { setCity(c); setShowCities(false); }}
                >
                  <Text style={[styles.cityItemText, city === c && styles.cityItemTextActive]}>{c}</Text>
                </Pressable>
              ))}
            </ScrollView>
          )}
        </View>
      </ScrollView>
    </View>
  );
}

const createStyles = (c: ColorPalette, isDark = false) => StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: c.background,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingBottom: 12,
  },
  headerTitle: {
    fontSize: 20,
    fontFamily: "Inter_700Bold",
    color: c.white,
  },
  saveText: {
    fontSize: 16,
    fontFamily: "Inter_600SemiBold",
    color: c.white,
  },
  scroll: {
    flex: 1,
    padding: 16,
  },
  photoSection: {
    alignItems: "center",
    paddingVertical: 24,
    gap: 8,
  },
  photoContainer: {
    position: "relative",
    alignItems: "center",
    justifyContent: "center",
  },
  avatar: {
    width: 100,
    height: 100,
    borderRadius: 50,
  },
  avatarPlaceholder: {
    width: 100,
    height: 100,
    borderRadius: 50,
    backgroundColor: c.surface,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 2,
    borderColor: c.border,
  },
  deleteIcon: {
    position: "absolute",
    top: 0,
    right: 0,
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: "rgba(80, 80, 80, 0.5)",
    alignItems: "center",
    justifyContent: "center",
  },
  changePhotoRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    marginTop: 4,
  },
  changePhotoText: {
    fontSize: 14,
    fontFamily: "Inter_600SemiBold",
    color: c.primary,
  },
  fieldGroup: {
    marginBottom: 20,
  },
  label: {
    fontSize: 13,
    fontFamily: "Inter_500Medium",
    color: c.textSecondary,
    marginBottom: 8,
  },
  input: {
    backgroundColor: isDark ? "#242928" : c.surface,
    borderRadius: 12,
    padding: 14,
    fontSize: 15,
    fontFamily: "Inter_400Regular",
    color: c.text,
    borderWidth: 1,
    borderColor: c.border,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  inputText: {
    fontSize: 15,
    fontFamily: "Inter_400Regular",
    color: c.text,
  },
  placeholderText: {
    fontSize: 15,
    fontFamily: "Inter_400Regular",
    color: c.textMuted,
  },
  cityList: {
    backgroundColor: isDark ? "#242928" : c.surface,
    borderRadius: 12,
    marginTop: 8,
    borderWidth: 1,
    borderColor: c.border,
    maxHeight: 200,
  },
  cityItem: {
    padding: 12,
    borderBottomWidth: 1,
    borderBottomColor: c.border,
  },
  cityItemActive: {
    backgroundColor: c.accentMuted,
  },
  cityItemText: {
    fontSize: 14,
    fontFamily: "Inter_400Regular",
    color: c.text,
  },
  cityItemTextActive: {
    color: c.accent,
    fontFamily: "Inter_500Medium",
  },
});
