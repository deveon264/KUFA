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

import Colors from "@/constants/colors";
import { useAuth } from "@/context/AuthContext";
import { NAMIBIAN_CITIES } from "@/constants/categories";

export default function EditProfileScreen() {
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

  const handleSave = () => {
    if (!name.trim()) {
      Alert.alert("Error", "Name is required");
      return;
    }
    updateProfile.mutate({
      data: {
        name: name.trim(),
        phone: phone.trim(),
        city,
        profilePhoto: profilePhoto || undefined,
      },
    });
  };

  return (
    <View style={styles.container}>
      <LinearGradient
        colors={Colors.dark.gradient}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 0 }}
        style={[styles.header, { paddingTop: insets.top + webTopInset + 8 }]}
      >
        <Pressable onPress={() => router.back()}>
          <Feather name="arrow-left" size={24} color={Colors.dark.white} />
        </Pressable>
        <Text style={styles.headerTitle}>Edit Profile</Text>
        <Pressable onPress={handleSave} disabled={saving}>
          {saving ? (
            <ActivityIndicator size="small" color={Colors.dark.white} />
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
            {profilePhoto ? (
              <Image source={{ uri: profilePhoto }} style={styles.avatar} contentFit="cover" />
            ) : (
              <View style={styles.avatarPlaceholder}>
                <Feather name="user" size={40} color={Colors.dark.textMuted} />
              </View>
            )}
            {profilePhoto && (
              <Pressable style={styles.deleteIcon} onPress={removePhoto}>
                <Feather name="x" size={18} color={Colors.dark.white} />
              </Pressable>
            )}
          </View>
          <Pressable onPress={pickPhoto} style={styles.changePhotoRow}>
            <Feather name="camera" size={14} color={Colors.dark.primary} />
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
            placeholderTextColor={Colors.dark.textMuted}
          />
        </View>

        <View style={styles.fieldGroup}>
          <Text style={styles.label}>Phone</Text>
          <TextInput
            style={styles.input}
            value={phone}
            onChangeText={setPhone}
            placeholder="+264 XX XXX XXXX"
            placeholderTextColor={Colors.dark.textMuted}
            keyboardType="phone-pad"
          />
        </View>

        <View style={styles.fieldGroup}>
          <Text style={styles.label}>City</Text>
          <Pressable style={styles.input} onPress={() => setShowCities(!showCities)}>
            <Text style={city ? styles.inputText : styles.placeholderText}>
              {city || "Select your city"}
            </Text>
            <Feather name={showCities ? "chevron-up" : "chevron-down"} size={18} color={Colors.dark.textMuted} />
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

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: Colors.dark.background,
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
    color: Colors.dark.white,
  },
  saveText: {
    fontSize: 16,
    fontFamily: "Inter_600SemiBold",
    color: Colors.dark.white,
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
    backgroundColor: Colors.dark.surface,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 2,
    borderColor: Colors.dark.border,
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
    color: Colors.dark.primary,
  },
  fieldGroup: {
    marginBottom: 20,
  },
  label: {
    fontSize: 13,
    fontFamily: "Inter_500Medium",
    color: Colors.dark.textSecondary,
    marginBottom: 8,
  },
  input: {
    backgroundColor: Colors.dark.surface,
    borderRadius: 12,
    padding: 14,
    fontSize: 15,
    fontFamily: "Inter_400Regular",
    color: Colors.dark.text,
    borderWidth: 1,
    borderColor: Colors.dark.border,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  inputText: {
    fontSize: 15,
    fontFamily: "Inter_400Regular",
    color: Colors.dark.text,
  },
  placeholderText: {
    fontSize: 15,
    fontFamily: "Inter_400Regular",
    color: Colors.dark.textMuted,
  },
  cityList: {
    backgroundColor: Colors.dark.surface,
    borderRadius: 12,
    marginTop: 8,
    borderWidth: 1,
    borderColor: Colors.dark.border,
    maxHeight: 200,
  },
  cityItem: {
    padding: 12,
    borderBottomWidth: 1,
    borderBottomColor: Colors.dark.border,
  },
  cityItemActive: {
    backgroundColor: Colors.dark.primaryMuted,
  },
  cityItemText: {
    fontSize: 14,
    fontFamily: "Inter_400Regular",
    color: Colors.dark.text,
  },
  cityItemTextActive: {
    color: Colors.dark.primary,
    fontFamily: "Inter_500Medium",
  },
});
